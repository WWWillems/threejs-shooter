import { NavGrid, buildingBox, pavementOf, propBoxes, shopBox, type AABB, type BankZone, type MapLayout, type Team } from "@threejs-shooter/shared";
import { angleOf, type SightHorizon } from "../core/sightHorizon";
import { CAMERA_ANGLE } from "./CameraController";

/** From the middle to the rim, metres. */
const RANGE = 34;
/** An enemy nobody sees any more stays this long where they were last seen, fading, ms. */
const MEMORY_MS = 2500;
/** Resolution of the drawn map, pixels per metre: finer than the widget, because it is turned and scaled. */
const DETAIL = 8;
/** Kept free inside the rim for marks pinned to it, pixels. */
const RIM = 9;
const MARK = 4;

const TEAM_COLOR: Record<Team, string> = { blue: "#6aa6d8", red: "#e0654f" };
const STREET = "#33383e", PAVEMENT = "#4b5158", BUILDING = "#1c2025", BUILDING_EDGE = "#6a7078", IN_VIEW = "rgba(255, 214, 150, .13)", MONEY = "#f2c94c", GATE = "#d9cba6", STASH = "#e39a4e";

interface Place { x: number; z: number }

/** A player on the map; `yaw` is the way they face, if we can tell. */
export interface MinimapPlayer extends Place {
  id: string;
  team: Team;
  yaw?: number;
}

/** What stands on the map and changes: gates with how they lie, alarms with whom they work for, stashes. */
export interface MinimapFixtures {
  gates: readonly (Place & { rotation: number; half: number; open: boolean; held: boolean })[];
  alarms: readonly (Place & { team: Team | null; range: number; ringing: boolean })[];
  stashes: readonly (Place & { full: boolean })[];
}

/** What there is to show this frame. */
export interface MinimapView {
  self: MinimapPlayer;
  horizon: SightHorizon;
  teammates: Iterable<MinimapPlayer>;
  /** Enemies in view of us or of a teammate. */
  enemies: Iterable<MinimapPlayer>;
  /** Whether an enemy has died since they were seen. */
  isDead(id: string): boolean;
  fixtures: MinimapFixtures;
  /** Money Run: bags on the ground, banks, and who walks around with a bag. */
  bags: Iterable<Place>;
  banks: Iterable<BankZone>;
  carries(id: string): boolean;
}

/**
 * The map in the corner: the player in the middle, up on the map is up on the
 * screen. Shows the team, the enemies the team can see, and what lies in our own
 * view; an enemy who slips away fades from where they were last seen.
 */
export class Minimap {
  readonly element = document.createElement("div");
  private readonly canvas = document.createElement("canvas");
  private readonly context = this.canvas.getContext("2d")!;
  private readonly ground: { image: HTMLCanvasElement; minX: number; minZ: number };
  private readonly remembered = new Map<string, MinimapPlayer & { seenAt: number }>();

  constructor(map: MapLayout) {
    this.ground = drawGround(map);
    this.element.className = "minimap";
    this.element.setAttribute("role", "img");
    this.element.setAttribute("aria-label", "Minimap");
    const north = document.createElement("span");
    north.className = "minimap-north";
    north.textContent = "N";
    const { x, y } = onMap({ x: 0, z: -1 });
    north.style.left = `${50 + 50 * x}%`;
    north.style.top = `${50 + 50 * y}%`;
    this.element.append(this.canvas, north);
  }

  /** Forget everyone: a new round, or a new match. */
  clear(): void {
    this.remembered.clear();
  }

  update(view: MinimapView, now: number): void {
    const size = this.canvas.clientWidth;
    if (size === 0) return; // hidden
    const sharpness = Math.min(window.devicePixelRatio, 2), pixels = Math.round(size * sharpness);
    if (this.canvas.width !== pixels) this.canvas.width = this.canvas.height = pixels;
    const { context } = this, { self } = view, half = size / 2, scale = (half - 1) / RANGE;
    context.setTransform(sharpness, 0, 0, sharpness, half * sharpness, half * sharpness);
    context.clearRect(-half, -half, size, size);

    context.save();
    context.beginPath();
    context.arc(0, 0, half - 1, 0, Math.PI * 2);
    context.clip();
    this.drawGroundAround(self, scale);
    this.drawView(view.horizon, self, scale);
    context.restore();

    const at = (place: Place): { x: number; y: number } => {
      const { x, y } = onMap({ x: place.x - self.x, z: place.z - self.z });
      return { x: x * scale, y: y * scale };
    };
    /** Moved onto the rim if it is further out. */
    const pinned = (place: Place): { x: number; y: number; far: boolean } => {
      const { x, y } = at(place), out = Math.hypot(x, y) / (half - RIM);
      return out > 1 ? { x: x / out, y: y / out, far: true } : { x, y, far: false };
    };

    this.drawFixtures(view.fixtures, at, half - RIM, scale, now);
    for (const bank of view.banks) {
      const spot = pinned(bank.position);
      // Our own bank is always worth finding; theirs only when it is close.
      if (spot.far && bank.team !== self.team) continue;
      this.ring(spot, spot.far ? MARK : bank.radius * scale, TEAM_COLOR[bank.team]);
    }
    for (const bag of view.bags) this.money(pinned(bag));
    for (const mate of view.teammates) {
      const spot = pinned(mate);
      this.friend(spot, TEAM_COLOR[mate.team], spot.far ? undefined : mate.yaw);
      if (view.carries(mate.id)) this.ring(spot, MARK + 2.5, MONEY);
    }
    for (const enemy of view.enemies) this.remembered.set(enemy.id, { ...enemy, seenAt: now });
    for (const [id, enemy] of this.remembered) {
      const age = (now - enemy.seenAt) / MEMORY_MS;
      if (age >= 1 || view.isDead(id)) {
        this.remembered.delete(id);
        continue;
      }
      const spot = at(enemy);
      if (Math.hypot(spot.x, spot.y) > half - RIM) continue;
      context.globalAlpha = 1 - age;
      this.enemy(spot, TEAM_COLOR[enemy.team], age === 0);
      if (view.carries(id)) this.ring(spot, MARK + 2.5, MONEY);
      context.globalAlpha = 1;
    }
    this.self(self.yaw ?? 0);
  }

  private drawGroundAround(self: Place, scale: number): void {
    const { context, ground } = this;
    context.fillStyle = "#0d0f12";
    context.fillRect(-1e3, -1e3, 2e3, 2e3);
    context.save();
    context.rotate(CAMERA_ANGLE);
    context.scale(scale / DETAIL, scale / DETAIL);
    context.drawImage(ground.image, (ground.minX - self.x) * DETAIL, (ground.minZ - self.z) * DETAIL);
    context.restore();
  }

  private drawFixtures({ gates, alarms, stashes }: MinimapFixtures, at: (place: Place) => { x: number; y: number }, reach: number, scale: number, now: number): void {
    const { context } = this;
    const inside = ({ x, y }: { x: number; y: number }): boolean => Math.hypot(x, y) <= reach;
    for (const { x, z, rotation, half, open, held } of gates) {
      const [from, to] = [-half, half].map((k) => at({ x: x + Math.cos(rotation) * k, z: z - Math.sin(rotation) * k }));
      if (!inside(from) || !inside(to)) continue;
      context.strokeStyle = held && now % 400 < 250 ? TEAM_COLOR.red : GATE;
      context.lineWidth = 2.5;
      // Up, only its posts are left.
      context.setLineDash(open ? [2.5, Math.max(0, Math.hypot(to.x - from.x, to.y - from.y) - 5)] : []);
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      context.stroke();
    }
    context.setLineDash([]);
    for (const alarm of alarms) {
      const spot = at(alarm);
      if (!inside(spot)) continue;
      const color = alarm.team ? TEAM_COLOR[alarm.team] : BUILDING_EDGE;
      context.globalAlpha = alarm.ringing ? (now % 500 < 300 ? 1 : .3) : .55;
      this.ring(spot, alarm.range * scale, color);
      context.globalAlpha = 1;
      context.fillStyle = color;
      context.beginPath();
      context.arc(spot.x, spot.y, 1.8, 0, Math.PI * 2);
      context.fill();
    }
    for (const stash of stashes) {
      const { x, y } = at(stash);
      if (!inside({ x, y })) continue;
      context.fillStyle = context.strokeStyle = STASH;
      context.lineWidth = 1.2;
      if (stash.full) context.fillRect(x - 3.5, y - 2.5, 7, 5);
      else context.strokeRect(x - 3, y - 2, 6, 4);
    }
  }

  private drawView(horizon: SightHorizon, self: Place, scale: number): void {
    const { context } = this, { distances, from } = horizon;
    const origin = onMap({ x: from.x - self.x, z: from.z - self.z });
    context.beginPath();
    for (let i = 0; i < distances.length; i += 2) {
      const angle = angleOf(i), { x, y } = onMap({ x: Math.cos(angle) * distances[i], z: Math.sin(angle) * distances[i] });
      context.lineTo((origin.x + x) * scale, (origin.y + y) * scale);
    }
    context.closePath();
    context.fillStyle = IN_VIEW;
    context.fill();
  }

  /** A dot with a nose pointing the way they face. */
  private friend({ x, y }: { x: number; y: number }, color: string, yaw?: number): void {
    const { context } = this;
    context.fillStyle = color;
    context.beginPath();
    context.arc(x, y, MARK - .5, 0, Math.PI * 2);
    context.fill();
    if (yaw === undefined) return;
    const nose = facing(yaw);
    context.beginPath();
    context.moveTo(x + nose.x * 7.5, y + nose.y * 7.5);
    context.lineTo(x - nose.y * 2.6 + nose.x * 2.5, y + nose.x * 2.6 + nose.y * 2.5);
    context.lineTo(x + nose.y * 2.6 + nose.x * 2.5, y - nose.x * 2.6 + nose.y * 2.5);
    context.fill();
  }

  /** A diamond, so friend and foe differ by more than colour; hollow once out of sight. */
  private enemy({ x, y }: { x: number; y: number }, color: string, inView: boolean): void {
    const { context } = this, r = MARK + 1;
    context.beginPath();
    context.moveTo(x, y - r);
    context.lineTo(x + r, y);
    context.lineTo(x, y + r);
    context.lineTo(x - r, y);
    context.closePath();
    if (inView) {
      context.fillStyle = color;
      context.fill();
    } else {
      context.strokeStyle = color;
      context.lineWidth = 1.5;
      context.stroke();
    }
  }

  private money({ x, y }: { x: number; y: number }): void {
    const { context } = this;
    context.fillStyle = MONEY;
    context.beginPath();
    context.arc(x, y, 6, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#1a1408";
    context.font = "700 10px Inter, system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText("$", x, y + .5);
  }

  private ring({ x, y }: { x: number; y: number }, radius: number, color: string): void {
    const { context } = this;
    context.strokeStyle = color;
    context.lineWidth = 1.5;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.stroke();
  }

  private self(yaw: number): void {
    const { context } = this, nose = facing(yaw);
    context.beginPath();
    context.moveTo(nose.x * 8, nose.y * 8);
    context.lineTo(-nose.x * 5 - nose.y * 5, -nose.y * 5 + nose.x * 5);
    context.lineTo(-nose.x * 2, -nose.y * 2);
    context.lineTo(-nose.x * 5 + nose.y * 5, -nose.y * 5 - nose.x * 5);
    context.closePath();
    context.fillStyle = "#f3efe6";
    context.strokeStyle = "#0d0f12";
    context.lineWidth = 1;
    context.fill();
    context.stroke();
  }
}

/** A direction or offset in the world as it runs on the map: right and down, turned like the camera. */
export function onMap({ x, z }: Place): { x: number; y: number } {
  const cos = Math.cos(CAMERA_ANGLE), sin = Math.sin(CAMERA_ANGLE);
  return { x: x * cos - z * sin, y: x * sin + z * cos };
}

const facing = (yaw: number): { x: number; y: number } => onMap({ x: -Math.sin(yaw), z: -Math.cos(yaw) });

/** The map from above, north up: where one can walk, on street or pavement, and the buildings around it. */
function drawGround(map: MapLayout): { image: HTMLCanvasElement; minX: number; minZ: number } {
  const grid = NavGrid.forMap(map);
  // Gates come and go; they are drawn as they are.
  for (const { id, type } of map.props) if (type === "fence-gate") grid.clearDynamic(id);
  const corner = grid.toWorld({ cx: 0, cz: 0 }), cell = grid.cellSize;
  const minX = corner.x - cell / 2, minZ = corner.z - cell / 2;
  const image = document.createElement("canvas");
  image.width = Math.ceil(grid.width * cell * DETAIL);
  image.height = Math.ceil(grid.depth * cell * DETAIL);
  const context = image.getContext("2d")!, { heightAt } = pavementOf(map);
  context.scale(DETAIL, DETAIL);
  context.translate(-minX, -minZ);
  for (let cz = 0; cz < grid.depth; cz++) for (let cx = 0; cx < grid.width; cx++) {
    if (grid.isBlocked(cx, cz)) continue;
    const { x, z } = grid.toWorld({ cx, cz });
    context.fillStyle = heightAt(x, z) > 0 ? PAVEMENT : STREET;
    // A hair over, or the seams between cells show.
    context.fillRect(x - cell / 2, z - cell / 2, cell + .02, cell + .02);
  }
  const buildings: AABB[] = [shopBox(map), ...map.buildings.map(buildingBox),
    ...map.props.filter(({ type }) => type === "bank" || type === "pawn-store").flatMap(propBoxes)];
  context.lineWidth = .35;
  context.fillStyle = BUILDING;
  context.strokeStyle = BUILDING_EDGE;
  for (const { min, max } of buildings) {
    context.fillRect(min.x, min.z, max.x - min.x, max.z - min.z);
    context.strokeRect(min.x, min.z, max.x - min.x, max.z - min.z);
  }
  return { image, minX, minZ };
}
