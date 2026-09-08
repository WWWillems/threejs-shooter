import * as THREE from 'three';
import type { PropType } from '@threejs-shooter/shared';
import { attachModel } from '../core/models';

/** Static yard dressing; the shared prop definitions own gameplay collision. */
export function addYardProp(scene: THREE.Scene, type: PropType, position: THREE.Vector3): THREE.Group {
  const group = new THREE.Group();
  group.position.copy(position);
  group.name = type;
  if(type === 'fence-gate') {
    const frame=new THREE.Group();frame.name='GateFrame';group.add(frame);attachModel(frame,'noir-lift-gate-frame');
    const panel=new THREE.Group();panel.name='MovingGate';group.add(panel);attachModel(panel,'noir-lift-gate-panel');
  } else attachModel(group, `noir-${type}`, model => {
    if (type !== 'pawn-store') return;
    const pulse = new THREE.PointLight(0xff4828, 8, 9, 2);
    pulse.position.set(-4.8,4.8,-4); group.add(pulse);
    model.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      const adapt = (material: THREE.Material) => {
        if (!material.name.startsWith('pawn-neon') || !(material instanceof THREE.MeshStandardMaterial)) return material;
        const neon = material.clone();
        object.onBeforeRender = () => {
          const t = performance.now() * .001;
          const flicker = Math.sin(t * 1.7) > .97 ? .18 + Math.abs(Math.sin(t * 39)) * .5 : .9 + Math.sin(t * 8) * .1;
          neon.emissiveIntensity = 4 * flicker; pulse.intensity = 8 * flicker;
        };
        return neon;
      };
      object.material = Array.isArray(object.material) ? object.material.map(adapt) : adapt(object.material);
    });
  });
  scene.add(group);
  return group;
}
