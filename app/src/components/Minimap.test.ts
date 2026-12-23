import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { onMap } from "./Minimap";
import { CameraController } from "./CameraController";

describe("onMap", () => {
  it("is turned the way the camera looks: up on the map is up on the screen", () => {
    const camera = new THREE.PerspectiveCamera(24, 16 / 9, .1, 200), player = new THREE.Object3D();
    new CameraController(camera, player).snap(1);
    camera.updateMatrixWorld();
    const centre = new THREE.Vector3().project(camera);
    for (const [x, z] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1]]) {
      const onScreen = new THREE.Vector3(x, 0, z).project(camera).sub(centre), spot = onMap({ x, z });
      expect(Math.hypot(spot.x, spot.y)).toBeCloseTo(Math.hypot(x, z));
      for (const [map, screen] of [[spot.x, onScreen.x], [-spot.y, onScreen.y]]) {
        if (Math.abs(map) > 1e-6) expect(Math.sign(map)).toBe(Math.sign(screen));
        else expect(screen).toBeCloseTo(0, 3);
      }
    }
  });
});
