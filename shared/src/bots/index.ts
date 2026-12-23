/**
 * Bots: clients without a socket. They read room state directly, decide with a
 * utility-scored state machine, and act only through `applyIntent` like every
 * other player, so hybrid authority holds for them too (ADR 0003). Imported as
 * `@threejs-shooter/shared/bots`, a subpath, so it can depend on the room.
 */
export { BotBrain, type BotClient, type BotState } from "./BotBrain";
export { BotDriver, BOT_FILL_PER_TEAM, type BotDriverOptions } from "./BotDriver";
export {
  BOT_NAMES,
  DEFAULT_BOT_PROFILE,
  SINGLE_PLAYER_BOT_PROFILE,
  type BotProfile,
} from "./BotProfile";
export { BotSenses, type BotView, type SeenEnemy, type SeenPickup } from "./BotSenses";
export type { BotObservation } from "../room/botObservation";
