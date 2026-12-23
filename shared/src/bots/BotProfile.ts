/**
 * The knobs that make one bot easier or harder. A profile is data only; the
 * brain reads it every think. Tune here, never in the brain.
 */
export interface BotProfile {
  /** Decisions per second. Steering along the current path runs every tick regardless. */
  thinkHz: number;
  /** Aim error, degrees of yaw, applied per shot as a uniform offset in [-x, x]. */
  aimErrorDeg: number;
  /** How long a freshly spotted enemy is safe before the bot opens fire, ms. */
  reactionMs: number;
  /**
   * Bots never squeeze the trigger faster than this, ms, whatever the weapon
   * allows. Automatic weapons in a bot's hands would otherwise be lethal.
   */
  minShotIntervalMs: number;
  /** Farthest an enemy can be and still be noticed, metres. */
  viewDistance: number;
  /** The bot closes in until it is within this range, then holds position. */
  engageRange: number;
  /** Below this range the bot backs off while firing. */
  tooCloseRange: number;
  /** Below this fraction of max HP the bot leaves a fight to look for health. */
  lowHealthFraction: number;
  /** Chance per think, while engaging at range, to lob a grenade instead of shooting. */
  grenadeChance: number;
  /** Farthest a pickup can be to be worth a detour, metres of path. */
  lootDetour: number;
  /** How long a dead bot waits before asking to respawn, ms. */
  respawnDelayMs: number;
  /** Chance per think that an idle bot picks a new place to wander to. */
  wanderChance: number;
}

export const DEFAULT_BOT_PROFILE: BotProfile = {
  thinkHz: 10,
  aimErrorDeg: 10,
  reactionMs: 500,
  minShotIntervalMs: 220,
  viewDistance: 28,
  engageRange: 11,
  tooCloseRange: 4,
  lowHealthFraction: 0.35,
  grenadeChance: 0.015,
  lootDetour: 14,
  respawnDelayMs: 2000,
  wanderChance: 0.25,
};

/** A forgiving profile for the offline match, where bots should teach rather than dominate. */
export const SINGLE_PLAYER_BOT_PROFILE: BotProfile = {
  ...DEFAULT_BOT_PROFILE,
  thinkHz: 6,
  aimErrorDeg: 24,
  reactionMs: 900,
  minShotIntervalMs: 350,
  viewDistance: 22,
  engageRange: 9,
  grenadeChance: 0.005,
  lootDetour: 10,
  respawnDelayMs: 2500,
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
