import type { HeardFootstep, PlayerSnapshot, SightLines, SpottedEnemy, Vec3 } from "@threejs-shooter/shared";

/**
 * Opponents are sent already when moving this far, both of them, could bring
 * them into view, metres: what a running player covers in a quarter of a second,
 * while a report travels and waits to be drawn. The client does the exact
 * check, frame by frame.
 */
const ABOUT_TO_APPEAR = 2.4;

/** How far the loudest footstep carries, metres. */
const EARSHOT = 25;
/** Metres per footstep, and how loud it is. The client's own footsteps go by the same loudness. */
const GAITS = {
  crouching: { stride: 1.1, loudness: 0.2 },
  walking: { stride: 1.5, loudness: 0.65 },
  running: { stride: 2.2, loudness: 1 },
};
/** Faster than this is running, m/s. */
const RUN_SPEED = 7.5;
/** More than this in one tick is a spawn, not a step, metres. */
const TELEPORT = 3;

type Observed = Pick<PlayerSnapshot, "id" | "team" | "status" | "position" | "pose">;

/** Who knows about whom right now. */
export interface Sightings {
  /** Whether `viewer` may be told where `target` is: teammates always, enemies in view or about to be. */
  knows(viewer: Observed, target: Observed): boolean;
  /** The living enemies that `viewer`'s living teammates can see, or that an alarm gives away. */
  spottedFor(viewer: Observed): SpottedEnemy[];
}

/** Look at every pair of opponents once; sight is mutual. `caught`: whom an alarm is giving away. */
export function lookAround(players: readonly Observed[], lines: SightLines, caught: ReadonlySet<string> = new Set()): Sightings {
  const near = new Set<string>(), seen = new Set<string>();
  const lookouts = new Map(players.map(({ id, position }) => [id, position ? lines.lookouts(position, ABOUT_TO_APPEAR) : []]));
  for (const one of players) for (const other of players) {
    if (one.team !== "blue" || other.team === "blue" || !one.position || !other.position) continue;
    const inView = lines.between(one.position, other.position);
    if (!inView && !lines.anyClear(lookouts.get(one.id)!, lookouts.get(other.id)!)) continue;
    for (const key of [`${one.id} ${other.id}`, `${other.id} ${one.id}`]) {
      near.add(key);
      if (inView) seen.add(key);
    }
  }
  return {
    knows: (viewer, target) => viewer.team === target.team || near.has(`${viewer.id} ${target.id}`),
    spottedFor: (viewer) => {
      const mates = players.filter(({ id, team, status }) => id !== viewer.id && team === viewer.team && status === "alive");
      return players.flatMap(({ id, team, status, position }) =>
        position && status === "alive" && team !== viewer.team && (caught.has(id) || mates.some((mate) => seen.has(`${mate.id} ${id}`)))
          ? [{ id, x: position.x, z: position.z }] : []);
    },
  };
}

/** A step somebody took: a heard one, plus whose it was. */
export interface Footstep extends HeardFootstep {
  playerId: string;
}

/** Whether a footstep carries as far as `listener`. Players and bots both hear by this. */
export const audible = (listener: Vec3, { x, z, loudness }: HeardFootstep): boolean =>
  Math.hypot(x - listener.x, z - listener.z) <= EARSHOT * loudness;

/** Turns players moving into footsteps, for the ones who can hear but not see them. */
export class Footsteps {
  private readonly walked = new Map<string, { at: Vec3; metres: number }>();

  /** The feet that landed since the last call, `dt` seconds ago. */
  step(players: Iterable<Observed>, dt: number): Footstep[] {
    const landed: Footstep[] = [], present = new Set<string>();
    for (const { id, status, position, pose } of players) {
      if (status !== "alive" || !position) continue;
      present.add(id);
      const last = this.walked.get(id);
      const moved = last ? Math.hypot(position.x - last.at.x, position.z - last.at.z) : 0;
      const { stride, loudness } = pose?.crouched ? GAITS.crouching : moved / dt > RUN_SPEED ? GAITS.running : GAITS.walking;
      let metres = moved > TELEPORT ? 0 : (last?.metres ?? 0) + moved;
      // Nothing lands in the middle of a dodge roll or a jump.
      const airborne = (pose?.roll ?? 0) > 0 || pose?.grounded === false;
      if (metres >= stride && !airborne) {
        metres %= stride;
        // To the metre: enough to hear where it came from, too little to aim at.
        landed.push({ playerId: id, x: Math.round(position.x), z: Math.round(position.z), loudness });
      }
      this.walked.set(id, { at: { ...position }, metres });
    }
    for (const id of this.walked.keys()) if (!present.has(id)) this.walked.delete(id);
    return landed;
  }
}

/** The footsteps within earshot of `viewer` made by enemies whose whereabouts they are not told. */
export function heardBy(viewer: Observed, footsteps: readonly Footstep[], players: ReadonlyMap<string, Observed>, sightings: Sightings): HeardFootstep[] {
  const { position } = viewer;
  if (!position) return [];
  return footsteps.flatMap((step) => {
    const walker = players.get(step.playerId);
    if (!walker || sightings.knows(viewer, walker) || !audible(position, step)) return [];
    return [{ x: step.x, z: step.z, loudness: step.loudness }];
  });
}
