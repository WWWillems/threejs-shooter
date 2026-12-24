/**
 * Bots: clients without a socket. `BotDriver` seats them and ticks them;
 * `BotBrain` decides, from what `BotSenses` and `BotMemory` tell it, and acts
 * only through `applyIntent` like every other player, so hybrid authority
 * holds for them too (ADR 0003). Imported as `@threejs-shooter/shared/bots`, a
 * subpath, so it can depend on the room.
 */
export { BotBrain, type BotClient, type BotState } from "./BotBrain";
export { BotDriver, BOT_FILL_PER_TEAM, type BotDriverOptions } from "./BotDriver";
export {
  BOT_DIFFICULTIES,
  BOT_NAMES,
  BOT_STYLES,
  DEFAULT_BOT_PROFILE,
  profileFor,
  type BotDifficulty,
  type BotProfile,
  type BotStyle,
} from "./BotProfile";
export { BotSenses, type BotView, type SeenEnemy, type SeenPickup } from "./BotSenses";
export type { BotObservation } from "../room/botObservation";
