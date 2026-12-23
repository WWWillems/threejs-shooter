import type * as THREE from "three";
import { SightLines, initialInteractions, type MapLayout, type Vec3 } from "@threejs-shooter/shared";
import type { WorldColliders } from "../environment/WorldColliders";
import type { Replication } from "../net/Replication";
import { SightHorizon } from "../core/sightHorizon";

/**
 * What the local player can see from where they stand this very frame. The
 * server already leaves out enemies who are nowhere near in view; this settles
 * the last metres, so someone appears exactly when they step out.
 */
export class PlayerSight {
  readonly horizon = new SightHorizon();
  private readonly lines: SightLines;
  private tick = -1;

  constructor(
    private readonly map: MapLayout,
    private readonly world: WorldColliders,
    private readonly replication: Replication,
    private readonly player: THREE.Object3D
  ) {
    this.lines = new SightLines(map);
  }

  update(): void {
    this.takeStock();
    const { position } = this.player;
    this.horizon.update(position, this.world.groundAt(position.x, position.z), this.lines.blockers);
  }

  canSee(position: Vec3): boolean {
    return this.lines.between(this.player.position, position);
  }

  /** Crates, props and smoke only change when the server says so. */
  private takeStock(): void {
    const { latest } = this.replication;
    if (latest?.tick === this.tick) return;
    this.tick = latest?.tick ?? -1;
    const states = new Map((latest?.interactions ?? initialInteractions(this.map.props)).map((state) => [state.id, state]));
    this.lines.refresh({
      crates: this.map.crates.filter(({ id }) => this.world.hasCrate(id)),
      props: this.map.props.flatMap((spec) => {
        const state = states.get(spec.id);
        return state ? [{ spec, state }] : [];
      }),
      clouds: latest?.clouds ?? [],
    });
  }
}
