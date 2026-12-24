import { SIGHT_RANGE, type WeaponId } from "../sim";

/**
 * The knobs that make one bot easier, harder or different. A profile is data
 * only; the brain reads it every think. Tune here, never in the brain.
 *
 * What a bot plays with is a difficulty (how good) coloured by a style (how it
 * likes to fight): see `profileFor`.
 */
export interface BotProfile {
  /** Decisions per second. Steering along the current path runs every tick regardless. */
  thinkHz: number;

  // ---- Shooting ------------------------------------------------------------

  /** How far off the first shot at a new target can be, degrees. */
  aimErrorDeg: number;
  /** How far off shots still are once the aim has settled, degrees. */
  steadyErrorDeg: number;
  /** Time in which most of the first error is gone, ms. */
  settleMs: number;
  /** How much of the right lead on a moving target it gives, 0..1. */
  lead: number;
  /** How long a freshly spotted enemy nearby is safe before the bot opens fire, ms. Longer far away and behind it. */
  reactionMs: number;
  /** Bots never squeeze the trigger faster than this with a single-shot weapon, ms. */
  minShotIntervalMs: number;
  /** An automatic weapon fires this many rounds at a time (from, to), then rests for `burstPauseMs`. */
  burst: readonly [number, number];
  burstPauseMs: number;
  /** Farthest an enemy can be and still be noticed, metres. */
  viewDistance: number;
  /** Farthest it opens fire of its own accord, metres. Shot at from further, it shoots back. */
  fireRange: number;
  /** So many of a team fire at the same enemy at a time; the others keep moving until it is their turn. */
  attackers: number;
  /** Chance per think, while engaging at range, to lob a grenade instead of shooting. */
  grenadeChance: number;
  /** A weapon it reaches for whenever the range makes any sense. */
  favourite?: WeaponId;

  // ---- Moving --------------------------------------------------------------

  /** The distance it likes to fight at, metres. */
  engageRange: number;
  /** Below this range the bot backs off while firing. */
  tooCloseRange: number;
  /** Chance that the next moment of a firefight is a sidestep instead of standing to shoot. */
  strafe: number;
  /** Chance that it crouches when it does stand to shoot. */
  crouch: number;
  /** How fast it turns, degrees per second. */
  turnRate: number;
  /** Whether it runs flat out when there is nothing to shoot at and somewhere to be. */
  sprints: boolean;

  // ---- Deciding ------------------------------------------------------------

  /** Below this fraction of max HP the bot leaves a fight to look for health. */
  lowHealthFraction: number;
  /** Chance to get behind something when the magazine runs dry or a hit hurts. */
  coverChance: number;
  /** How far it goes to look where a shot, a sound or a teammate's warning came from, metres. */
  curiosity: number;
  /** How many of the nearest teammates come to help when somebody spots an enemy. */
  helpers: number;
  /** Chance to come at a known enemy from the side instead of straight on. */
  flank: number;
  /** Chance to creep past an alarm instead of setting it off. */
  stealth: number;
  /** How long it keeps watch at the end of a patrol leg (from, to), ms. */
  linger: readonly [number, number];
  /** Farthest a pickup can be to be worth a detour, metres of path. */
  lootDetour: number;
  /** How long a dead bot waits before asking to respawn, ms. */
  respawnDelayMs: number;
}

export type BotDifficulty = "easy" | "normal" | "hard";
export const BOT_DIFFICULTIES: readonly BotDifficulty[] = ["easy", "normal", "hard"];

const NORMAL: BotProfile = {
  thinkHz: 8,
  aimErrorDeg: 32,
  steadyErrorDeg: 21,
  settleMs: 900,
  lead: 0.6,
  reactionMs: 750,
  minShotIntervalMs: 480,
  burst: [2, 4],
  burstPauseMs: 1400,
  viewDistance: SIGHT_RANGE,
  fireRange: 20,
  attackers: 2,
  grenadeChance: 0.006,
  engageRange: 10,
  tooCloseRange: 4,
  strafe: 0.7,
  crouch: 0.25,
  turnRate: 420,
  sprints: true,
  lowHealthFraction: 0.35,
  coverChance: 0.65,
  curiosity: 26,
  helpers: 2,
  flank: 0.4,
  stealth: 0.4,
  linger: [600, 2200],
  lootDetour: 12,
  respawnDelayMs: 2500,
};

/** How good the bots are. "Normal" is about as deadly as the one preset there was before (ADR 0007). */
export const DIFFICULTY_PROFILES: Record<BotDifficulty, BotProfile> = {
  easy: {
    ...NORMAL,
    thinkHz: 6,
    aimErrorDeg: 42,
    steadyErrorDeg: 28,
    settleMs: 1500,
    lead: 0.2,
    reactionMs: 1100,
    minShotIntervalMs: 800,
    burst: [1, 3],
    burstPauseMs: 1700,
    fireRange: 16,
    attackers: 1,
    grenadeChance: 0.003,
    strafe: 0.6,
    turnRate: 300,
    sprints: false,
    coverChance: 0.35,
    curiosity: 18,
    helpers: 1,
    flank: 0.15,
    stealth: 0.1,
    respawnDelayMs: 3500,
  },
  normal: NORMAL,
  hard: {
    ...NORMAL,
    thinkHz: 10,
    aimErrorDeg: 20,
    steadyErrorDeg: 11,
    settleMs: 600,
    lead: 0.9,
    reactionMs: 450,
    minShotIntervalMs: 320,
    burst: [3, 5],
    burstPauseMs: 850,
    fireRange: 26,
    attackers: 3,
    grenadeChance: 0.015,
    engageRange: 11,
    strafe: 0.85,
    turnRate: 600,
    coverChance: 0.85,
    curiosity: 35,
    helpers: 3,
    flank: 0.6,
    stealth: 0.75,
    lootDetour: 14,
    respawnDelayMs: 2000,
  },
};

export const DEFAULT_BOT_PROFILE: BotProfile = DIFFICULTY_PROFILES.normal;

/**
 * How a bot likes to fight. `rusher` closes in with a shotgun, `marksman` holds
 * a street from a distance, `careful` hugs cover and looks after itself,
 * `flanker` comes from the side, `steady` does a bit of everything.
 */
export type BotStyle = "steady" | "rusher" | "marksman" | "careful" | "flanker";
/** One team's worth: dealt out so that no two bots of a full team are alike. */
export const BOT_STYLES: readonly BotStyle[] = ["steady", "rusher", "marksman", "careful", "flanker"];

const STYLES: Record<BotStyle, (base: BotProfile) => Partial<BotProfile>> = {
  steady: () => ({}),
  rusher: (base) => ({
    favourite: "shotgun",
    engageRange: 6,
    tooCloseRange: 2.5,
    strafe: Math.min(1, base.strafe + 0.15),
    crouch: 0,
    lowHealthFraction: 0.2,
    coverChance: base.coverChance * 0.4,
    curiosity: base.curiosity * 1.4,
    stealth: 0,
    linger: [0, 300],
  }),
  marksman: (base) => ({
    favourite: "precision",
    aimErrorDeg: base.aimErrorDeg * 0.8,
    steadyErrorDeg: base.steadyErrorDeg * 0.75,
    minShotIntervalMs: base.minShotIntervalMs * 1.3,
    burst: [1, 2],
    fireRange: base.fireRange + 6,
    engageRange: base.engageRange + 7,
    tooCloseRange: 8,
    strafe: base.strafe * 0.6,
    crouch: 0.7,
    curiosity: base.curiosity * 0.6,
    linger: [2500, 6000],
  }),
  careful: (base) => ({
    engageRange: base.engageRange + 2,
    tooCloseRange: 6,
    crouch: 0.4,
    lowHealthFraction: 0.5,
    coverChance: Math.min(1, base.coverChance * 1.5),
    curiosity: base.curiosity * 0.7,
    stealth: Math.min(1, base.stealth + 0.25),
    linger: [1500, 3500],
  }),
  flanker: (base) => ({
    engageRange: base.engageRange - 2,
    strafe: Math.min(1, base.strafe + 0.1),
    curiosity: base.curiosity * 1.2,
    flank: Math.min(1, base.flank + 0.45),
    stealth: Math.min(1, base.stealth + 0.25),
    linger: [200, 900],
  }),
};

export const profileFor = (difficulty: BotDifficulty, style: BotStyle): BotProfile => {
  const base = DIFFICULTY_PROFILES[difficulty];
  return { ...base, ...STYLES[style](base) };
};

/** Noir names for the bots; the driver deals them out in seeded order. */
export const BOT_NAMES: readonly string[] = [
  "Vesper",
  "Marlowe",
  "Sable",
  "Kowalski",
  "Delacroix",
  "Ash",
  "Lorna",
  "Rourke",
  "Halloran",
  "Cyd",
  "Moxie",
  "Dutch",
  "Ines",
  "Ferris",
  "Nadia",
  "Slade",
];
