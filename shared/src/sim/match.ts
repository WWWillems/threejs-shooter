import type { Team, TeamCounts, TeamScores } from "./teams";

/**
 * Match pacing. One round is one match: the room loops
 *
 *   warmup -> countdown -> active -> round-end -> countdown -> ...
 *
 * and falls back to warmup whenever a team has nobody on it. The state
 * machine is a pure reducer over the server clock, the team head-count and
 * the team scores; `GameRoom` performs the side effects (world reset,
 * broadcasts, intent gating) for each transition it reports.
 *
 * What a round is *about* is the mode. Every mode keeps the kill totals
 * (`teamScores`); the **objective score** is what decides the round: kills
 * again in deathmatch, banked money in Money Run. The reducer only compares
 * numbers; the room knows where they come from.
 */
export type MatchPhase = "warmup" | "countdown" | "active" | "round-end";

export type RoundWinner = Team | "draw";

/** The rule set a room plays by. Fixed for the life of the room. */
export type MatchMode = "deathmatch" | "money-run";

export const MATCH_MODES: readonly MatchMode[] = ["deathmatch", "money-run"];

export const isMatchMode = (value: unknown): value is MatchMode =>
  MATCH_MODES.includes(value as MatchMode);

export interface MatchRules {
  mode: MatchMode;
  /** Objective score that ends the round immediately; `null` for timeboxed only. */
  scoreLimit: number | null;
  /** Length of the active round, ms. */
  roundMs: number;
  /** How long the results screen stays up, ms. */
  roundEndMs: number;
  /** Frozen-at-spawn countdown before the round starts, ms. */
  countdownMs: number;
}

export const DEATHMATCH_RULES: MatchRules = {
  mode: "deathmatch",
  scoreLimit: 30,
  roundMs: 8 * 60_000,
  roundEndMs: 8_000,
  countdownMs: 5_000,
};

/** Money Run is timeboxed: the round always runs its full length. */
export const MONEY_RUN_RULES: MatchRules = {
  mode: "money-run",
  scoreLimit: null,
  roundMs: 8 * 60_000,
  roundEndMs: 8_000,
  countdownMs: 5_000,
};

export const DEFAULT_MATCH_RULES: MatchRules = DEATHMATCH_RULES;

/** The rules a mode plays by, by default. */
export function matchRulesFor(mode: MatchMode): MatchRules {
  switch (mode) {
    case "deathmatch":
      return DEATHMATCH_RULES;
    case "money-run":
      return MONEY_RUN_RULES;
    default: {
      const unhandled: never = mode;
      throw new Error(`Unhandled match mode: ${String(unhandled)}`);
    }
  }
}

export interface RoundResult {
  winner: RoundWinner;
  /** Team kills when the round ended. */
  teamScores: TeamScores;
  /** The mode's objective score when the round ended (kills in deathmatch). */
  objectiveScores: TeamScores;
}

export interface MatchState {
  phase: MatchPhase;
  /** Server clock at which the current phase ends; `null` while in warmup. */
  phaseEndsAt: number | null;
  /** Set during `round-end`, `null` in every other phase. */
  result: RoundResult | null;
}

export interface MatchInput {
  /** Server clock, ms. */
  now: number;
  teamCounts: TeamCounts;
  /** Kills per team. */
  teamScores: TeamScores;
  /** What the round is decided on; the same object as `teamScores` in deathmatch. */
  objectiveScores: TeamScores;
}

export interface MatchTransition {
  from: MatchPhase;
  to: MatchPhase;
  /** The world (scores, players, crates, pickups, grenades) starts over. */
  reset: boolean;
}

export interface MatchStep {
  state: MatchState;
  /** `null` when the phase did not change this step. */
  transition: MatchTransition | null;
}

export const initialMatchState = (): MatchState => ({
  phase: "warmup",
  phaseEndsAt: null,
  result: null,
});

/** Both teams have at least one player: a round can be played. */
export const canPlayRound = (counts: TeamCounts): boolean =>
  counts.blue > 0 && counts.red > 0;

/**
 * The team ahead on the objective; on a tie the team ahead on kills; else a
 * draw. In deathmatch both scores are the kills, so this is just "more kills".
 */
export function roundWinner(objectiveScores: TeamScores, teamScores: TeamScores = objectiveScores): RoundWinner {
  const lead = leader(objectiveScores) ?? leader(teamScores);
  return lead ?? "draw";
}

const leader = (scores: TeamScores): Team | null => {
  if (scores.blue === scores.red) return null;
  return scores.blue > scores.red ? "blue" : "red";
};

/** Players may move around: only while a round is in play, not between rounds. */
export const movementAllowed = (phase: MatchPhase): boolean =>
  phase === "warmup" || phase === "active";

/** Shooting, grenades, pickups and damage happen. */
export const combatAllowed = (phase: MatchPhase): boolean =>
  phase === "warmup" || phase === "active";

/** Advance the match by one step. At most one transition per call. */
export function stepMatch(
  state: MatchState,
  input: MatchInput,
  rules: MatchRules = DEFAULT_MATCH_RULES
): MatchStep {
  const { now, teamCounts, teamScores, objectiveScores } = input;
  const playable = canPlayRound(teamCounts);
  const expired = state.phaseEndsAt !== null && now >= state.phaseEndsAt;

  const go = (to: MatchPhase, phaseEndsAt: number | null, reset: boolean, result: RoundResult | null = null): MatchStep => ({
    state: { phase: to, phaseEndsAt, result },
    transition: { from: state.phase, to, reset },
  });
  const stay: MatchStep = { state, transition: null };

  switch (state.phase) {
    case "warmup":
      return playable ? go("countdown", now + rules.countdownMs, true) : stay;
    case "countdown":
      if (!playable) return go("warmup", null, false);
      return expired ? go("active", now + rules.roundMs, false) : stay;
    case "active": {
      const limitReached =
        rules.scoreLimit !== null &&
        Math.max(objectiveScores.blue, objectiveScores.red) >= rules.scoreLimit;
      if (!limitReached && !expired) return stay;
      return go("round-end", now + rules.roundEndMs, false, {
        winner: roundWinner(objectiveScores, teamScores),
        teamScores: { ...teamScores },
        objectiveScores: { ...objectiveScores },
      });
    }
    case "round-end":
      if (!expired) return stay;
      return playable
        ? go("countdown", now + rules.countdownMs, true)
        : go("warmup", null, true);
    default: {
      const unhandled: never = state.phase;
      throw new Error(`Unhandled match phase: ${String(unhandled)}`);
    }
  }
}
