import type { PickupSpec, PlayerSnapshot } from "../types";
import type { Cloud } from "../sim/grenade";
import type { CrateSpec } from "../sim/mapLayout";
import type { InteractionState } from "../sim/interactions";
import type { MatchState } from "../sim/match";
import type { PropSpec } from "../sim/props";
import type { SpawnPoint } from "../sim/spawnPoints";

export interface BotInteractionObservation {
  readonly specs: ReadonlyMap<string, Readonly<PropSpec>>;
  readonly states: ReadonlyMap<string, Readonly<InteractionState>>;
}

export interface BotObservation {
  readonly players: ReadonlyMap<string, Readonly<PlayerSnapshot>>;
  readonly pickups: ReadonlyMap<string, { readonly spec: Readonly<PickupSpec> }>;
  readonly crates: ReadonlyMap<string, { readonly spec: Readonly<CrateSpec> }>;
  readonly clouds: ReadonlyMap<string, Readonly<Cloud>>;
  readonly interactions: BotInteractionObservation;
  readonly spawnPoints: readonly Readonly<SpawnPoint>[];
  readonly match: Readonly<Pick<MatchState, "phase">>;
}
