import * as THREE from 'three';

/** Fixed light slots avoid recompiling every PBR shader as lamps enter/leave view. */
export class LocalLights {
  private sources: (THREE.SpotLight | THREE.PointLight)[] = [];
  private readonly spots: THREE.SpotLight[] = [];
  private readonly points: THREE.PointLight[] = [];
  private readonly position = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly matrix = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  constructor(private readonly scene: THREE.Scene) {
    for (let i = 0; i < 6; i++) {
      const light = new THREE.SpotLight();
      light.name = 'Budgeted spot'; light.userData.lightSlot = true;
      light.castShadow = i < 2;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.autoUpdate = false;
      light.shadow.camera.near = .5;
      light.shadow.bias = -.0002; light.shadow.normalBias = .035;
      scene.add(light, light.target); this.spots.push(light);
    }
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight();
      light.name = 'Budgeted point'; light.userData.lightSlot = true;
      scene.add(light); this.points.push(light);
    }
  }
  update(camera: THREE.Camera, _now: number): void {
    // Discover before every render: newly spawned muzzle/pickup lights must
    // never temporarily increase the shader's light count.
    this.sources.length = 0;
    this.scene.traverse(object => {
      if ((object instanceof THREE.SpotLight || object instanceof THREE.PointLight) && !object.userData.lightSlot) {
        this.sources.push(object); object.visible = false;
      }
    });
    this.scene.updateMatrixWorld(); camera.updateMatrixWorld();
    camera.getWorldDirection(this.direction);
    this.focus.copy(camera.position).addScaledVector(this.direction,
      Math.abs(this.direction.y) > .01 ? -camera.position.y / this.direction.y : 20);
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const candidates = this.sources.filter(light => {
      // Ignore sources in hidden/removed props, but not the hidden source itself.
      let parent = light.parent;
      while (parent && parent !== this.scene) { if (!parent.visible) return false; parent = parent.parent; }
      if (!parent || light.intensity <= 0) return false;
      light.getWorldPosition(this.sphere.center); this.sphere.radius = light.distance || 25;
      return this.frustum.intersectsSphere(this.sphere);
    });
    // Cache each distance once, rather than updating world transforms inside
    // the sort comparator. Hysteresis prevents two almost-equidistant lamps
    // repeatedly trading the last shadow slot during small camera movements.
    const previous = new Set([...this.spots, ...this.points].map(slot => slot.userData.source));
    const scores = new Map(candidates.map(light => [light.id,
      light.getWorldPosition(this.position).distanceToSquared(this.focus) * (previous.has(light.id) ? .8 : 1)]));
    candidates.sort((a,b) => scores.get(a.id)! - scores.get(b.id)!);
    const spotCandidates = candidates.filter((l): l is THREE.SpotLight => l instanceof THREE.SpotLight);
    const previousShadows = new Set(this.spots.slice(0, 2).map(slot => slot.userData.source));
    const shadowSources = spotCandidates.filter(light => light.castShadow).sort((a,b) =>
      scores.get(a.id)! * (previousShadows.has(a.id) ? .8 : 1) - scores.get(b.id)! * (previousShadows.has(b.id) ? .8 : 1)).slice(0, 2);
    const spots: (THREE.SpotLight | undefined)[] = [shadowSources[0], shadowSources[1],
      ...spotCandidates.filter(light => !shadowSources.includes(light)).slice(0, 4)];
    const points = candidates.filter((l): l is THREE.PointLight => l instanceof THREE.PointLight);
    for (let i = 0; i < this.spots.length; i++) {
      const slot = this.spots[i], source = spots[i];
      slot.intensity = source?.intensity ?? 0;
      if (!source) continue;
      source.getWorldPosition(slot.position); source.target.getWorldPosition(slot.target.position);
      slot.color.copy(source.color); slot.distance = source.distance; slot.decay = source.decay;
      slot.angle = source.angle; slot.penumbra = source.penumbra;
      if (slot.castShadow) slot.shadow.needsUpdate = true;
      slot.userData.source = source.id;
    }
    for (let i = 0; i < this.points.length; i++) {
      const slot = this.points[i], source = points[i];
      slot.intensity = source?.intensity ?? 0;
      slot.userData.source = source?.id;
      if (!source) continue;
      source.getWorldPosition(slot.position); slot.color.copy(source.color);
      slot.distance = source.distance; slot.decay = source.decay;
    }
  }
}
