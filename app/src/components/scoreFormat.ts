import { matchRulesFor, type MatchMode } from "@threejs-shooter/shared";

/** How a mode's objective score reads on the HUD and the board: `12` kills, `$1,500`. */
export function formatObjectiveScore(mode: MatchMode, value: number): string {
  switch (mode) {
    case "deathmatch":
      return String(value);
    case "money-run":
      return `$${value.toLocaleString("en-US")}`;
    default: {
      const unhandled: never = mode;
      throw new Error(`Unhandled match mode: ${String(unhandled)}`);
    }
  }
}

/** The one-line rule reminder next to the round clock. */
export function objectiveHint(mode: MatchMode): string {
  const rules = matchRulesFor(mode);
  switch (mode) {
    case "deathmatch":
      return `first to ${rules.scoreLimit}`;
    case "money-run":
      return "most money wins";
    default: {
      const unhandled: never = mode;
      throw new Error(`Unhandled match mode: ${String(unhandled)}`);
    }
  }
}

/** The mode's name as players see it. */
export function matchModeTitle(mode: MatchMode): string {
  switch (mode) {
    case "deathmatch":
      return "Deathmatch";
    case "money-run":
      return "Money Run";
    default: {
      const unhandled: never = mode;
      throw new Error(`Unhandled match mode: ${String(unhandled)}`);
    }
  }
}
