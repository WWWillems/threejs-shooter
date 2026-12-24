import { GAME_EVENTS } from "../events";
import type { Vec3 } from "../types";
import { alarmRange, interactionDistance, interactionReach, type InteractionState, type PropSpec, type Rng } from "../sim";
import type { BotObservation } from "../room/botObservation";
import { flatDistance } from "./BotBody";
import type { BotClient } from "./BotBrain";
import type { BotProfile } from "./BotProfile";
import type { BotView } from "./BotSenses";

/** Chance to pull a smoke generator within reach, per think, when it would help. */
const PULL_SMOKE = 0.5;
/** Chance to shut the gate we just went through when nobody is after us. */
const SHUT_BEHIND = 0.4;
/** Closer to the middle of a gate than this we are going through; further than that we are clear of it. Metres. */
const IN_GATE = 1.1, CLEAR_OF_GATE = 1.8;
/** A teammate this close to a gate is about to need it, metres. */
const HOLD_GATE = 7;
/** Duck this far before an alarm would notice us, metres. */
const DUCK_EARLY = 0.6;

export interface Prop {
  prop: Readonly<PropSpec>;
  state: Readonly<InteractionState>;
}

export function* propsOfType(world: BotObservation, type: PropSpec["type"]): Generator<Prop> {
  const { specs, states } = world.interactions;
  for (const state of states.values()) {
    const prop = specs.get(state.id);
    if (prop?.type === type) yield { prop, state };
  }
}

/** What a bot does with the things it walks past: smoke generators, gates and alarms. */
export class BotHands {
  /** The gate we are going through, and whether we mean to shut it behind us. */
  private gate: { id: string; shut: boolean } | null = null;
  /** The alarm we are close to, and whether we mean to get past it unnoticed. */
  private alarm: { id: string; creep: boolean } | null = null;

  constructor(
    private readonly client: BotClient,
    private readonly profile: BotProfile,
    private readonly rng: Rng
  ) {}

  reset(): void {
    this.gate = this.alarm = null;
  }

  /** Use what is within reach. `fighting`: somebody is in view; `chased`: we want whoever is behind us kept there. */
  use(view: BotView, world: BotObservation, { fighting, chased }: { fighting: boolean; chased: boolean }): void {
    if (fighting || chased) this.pullSmoke(view, world);
    this.shutGate(view, world, chased);
    if (fighting) return;
    for (const { prop, state } of propsOfType(world, "alarm-zone")) {
      if (state.team !== view.self.team && within(prop, view.position, interactionReach(prop))) this.press(prop);
    }
  }

  /** Whether to creep: an alarm that would give us away is right here, and we have the patience. */
  creeps(view: BotView, world: BotObservation): boolean {
    let close = false;
    for (const { prop, state } of propsOfType(world, "alarm-zone")) {
      if (!state.team || state.team === view.self.team || state.active > 0) continue;
      if (!within(prop, view.position, alarmRange(prop) + DUCK_EARLY)) continue;
      close = true;
      if (this.alarm?.id !== prop.id) this.alarm = { id: prop.id, creep: this.rng.next() < this.profile.stealth };
    }
    if (!close) this.alarm = null;
    return this.alarm?.creep ?? false;
  }

  private pullSmoke(view: BotView, world: BotObservation): void {
    for (const { prop, state } of propsOfType(world, "smoke-zone")) {
      if (state.cooldown > 0 || !within(prop, view.position, interactionReach(prop))) continue;
      if (this.rng.next() < PULL_SMOKE) this.press(prop);
      return;
    }
  }

  private shutGate(view: BotView, world: BotObservation, chased: boolean): void {
    for (const { prop, state } of propsOfType(world, "fence-gate")) {
      const distance = interactionDistance(prop.position, view.position);
      if (distance < IN_GATE && this.gate?.id !== prop.id) {
        this.gate = { id: prop.id, shut: chased || this.rng.next() < SHUT_BEHIND };
      } else if (this.gate?.id === prop.id && distance > CLEAR_OF_GATE) {
        const wanted = view.teammates.some(({ position }) => flatDistance(position!, prop.position) < HOLD_GATE);
        if (this.gate.shut && state.targetOpen && !wanted) this.press(prop);
        this.gate = null;
      }
    }
  }

  private press({ id }: Pick<PropSpec, "id">): void {
    this.client.send(GAME_EVENTS.WORLD.INTERACT, { id });
  }
}

const within = (prop: Readonly<PropSpec>, position: Vec3, metres: number): boolean => interactionDistance(prop.position, position) <= metres;
