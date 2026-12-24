import type { PickupSpec, PlayerSnapshot } from "../types";
import type { Cloud } from "../sim/grenade";
import type { CrateSpec } from "../sim/mapLayout";
import type { InteractionState } from "../sim/interactions";
import type { MatchState } from "../sim/match";
import type { MoneyBagSnapshot, MoneyRunLayout } from "../sim/moneyRun";
import type { PropSpec } from "../sim/props";
import type { SpawnPoint } from "../sim/spawnPoints";
import type { Footstep } from "./sightings";

export interface BotInteractionObservation {
  readonly specs: ReadonlyMap<string, Readonly<PropSpec>>;
  readonly states: ReadonlyMap<string, Readonly<InteractionState>>;
}

/** Money Run as a bot sees it: the places, and every bag with who holds it. */
export interface BotMoneyObservation {
  readonly layout: Readonly<MoneyRunLayout>;
  readonly bags: readonly Readonly<MoneyBagSnapshot>[];
}

export interface BotObservation {
  readonly players: ReadonlyMap<string, Readonly<PlayerSnapshot>>;
  /** `stashed`: it is the contents of a stash. */
  readonly pickups: ReadonlyMap<string, { readonly spec: Readonly<PickupSpec>; readonly stashed: boolean }>;
  readonly crates: ReadonlyMap<string, { readonly spec: Readonly<CrateSpec> }>;
  readonly clouds: ReadonlyMap<string, Readonly<Cloud>>;
  readonly interactions: BotInteractionObservation;
  /** Players an alarm is giving away to the other team. */
  readonly caught: ReadonlySet<string>;
  readonly spawnPoints: readonly Readonly<SpawnPoint>[];
  /** The steps everybody took last tick; `BotSenses` lets a bot hear the ones within earshot. */
  readonly footsteps: readonly Readonly<Footstep>[];
  readonly match: Readonly<Pick<MatchState, "phase">>;
  /** `null` outside Money Run. */
  readonly money: BotMoneyObservation | null;
}
