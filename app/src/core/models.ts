import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadColorTexture, loadDataTexture, loadTextureSet } from './textures';
import { WEATHERED } from './wallGrime';
import { GLOSSY } from './bakedLight';

/** What buildings are made of: these age with the street. */
const BUILDING_SURFACES = new Set(['brick-soot', 'corrugated-rust', 'weathered-concrete', 'weathered-plaster']);

/** How bright vehicle lamps are next to their painted colour. */
const VEHICLE_LAMP_GLOW = 2.5;

const loader = new GLTFLoader();
const sources = new Map<string, Promise<THREE.Group>>();
const materials = new Map<string, THREE.MeshStandardMaterial>();

/**
 * Looks up (and caches) the PBR material for a generated texture slug, e.g.
 * `brick-soot` or `weathered-concrete`. Shared with code that builds raw
 * geometry (like the boundary walls) so it matches the buildings exactly.
 */
export function surface(name: string): THREE.MeshStandardMaterial | undefined {
  const slug = name.replace(/\.\d+$/, '');
  const cached = materials.get(slug);
  if (cached) return cached;
  let material: THREE.MeshStandardMaterial;
  if (slug === 'dock-tarpaulin') {
    const maps = loadTextureSet(slug, { repeat: 1 });
    for (const texture of Object.values(maps)) texture.flipY = false;
    material = new THREE.MeshStandardMaterial({ map: maps.basecolor, normalMap: maps.normal, roughnessMap: maps.roughness, aoMap: maps.ao, normalScale: new THREE.Vector2(.3,.3) });
  } else if (slug === 'gang-charcoal-canvas' || slug === 'gang-cargo-canvas') {
    const maps = loadTextureSet('gang-charcoal-canvas', { repeat: 3 });
    for (const texture of Object.values(maps)) texture.flipY = false;
    material = new THREE.MeshStandardMaterial({
      map: maps.basecolor, normalMap: maps.normal, roughnessMap: maps.roughness,
      aoMap: maps.ao, normalScale: new THREE.Vector2(.15, .15), aoMapIntensity: .35,
      color: slug === 'gang-cargo-canvas' ? 0xb9b5a1 : 0xffffff,
    });
  } else if (slug === 'crate-planks') {
    const maps = loadTextureSet(slug, { repeat: 1 });
    for (const texture of Object.values(maps)) texture.flipY = false;
    material = new THREE.MeshStandardMaterial({ map: maps.basecolor, normalMap: maps.normal,
      normalScale: new THREE.Vector2(.45, .45), roughnessMap: maps.roughness, aoMap: maps.ao });
  } else if (slug === 'trash-bag-plastic' || slug === 'oil-barrel-steel' || slug === 'forklift-yellow') {
    const maps = loadTextureSet(slug);
    for (const texture of Object.values(maps)) texture.flipY = false;
    material = new THREE.MeshStandardMaterial({
      map: maps.basecolor, normalMap: maps.normal, roughnessMap: maps.roughness,
      aoMap: maps.ao, aoMapIntensity: .65,
      normalScale: new THREE.Vector2(.65, .65),
      metalness: slug === 'trash-bag-plastic' ? 0 : slug === 'oil-barrel-steel' ? .5 : .25,
    });
  } else if (slug === 'utility-pole-timber' || slug === 'fence-galvanized-steel') {
    const maps = loadTextureSet(slug);
    for (const texture of Object.values(maps)) texture.flipY = false;
    material = new THREE.MeshStandardMaterial({
      map: maps.basecolor, normalMap: maps.normal, roughnessMap: maps.roughness,
      aoMap: maps.ao, aoMapIntensity: .5,
      normalScale: new THREE.Vector2(.55, .55),
      metalness: slug === 'utility-pole-timber' ? 0 : .7,
    });
  } else if (
    slug === 'brick-soot' ||
    slug === 'corrugated-rust' ||
    slug === 'weathered-concrete'
  ) {
    // Building UVs are box-projected in world metres in Blender, so they run past 0-1.
    const maps = loadTextureSet(slug, { repeat: 1 });
    for (const texture of Object.values(maps)) texture.flipY = false;
    material = new THREE.MeshStandardMaterial({
      map: maps.basecolor,
      normalMap: maps.normal,
      roughnessMap: maps.roughness,
      aoMap: maps.ao,
      aoMapIntensity: .7,
      normalScale: new THREE.Vector2(
        slug === 'corrugated-rust' ? .7 : .55,
        slug === 'corrugated-rust' ? .7 : .55
      ),
      metalness: slug === 'corrugated-rust' ? .45 : 0,
    });
  } else if (slug === 'noir-coat-wool') {
    const maps = loadTextureSet(slug, { repeat: 3 });
    for (const texture of Object.values(maps)) texture.flipY = false;
    material = new THREE.MeshStandardMaterial({ map: maps.basecolor, normalMap: maps.normal,
      normalScale: new THREE.Vector2(.18, .18), roughnessMap: maps.roughness, aoMap: maps.ao,
      aoMapIntensity: .35, roughness: 1 });
  } else if (slug === 'noir-team-a' || slug === 'noir-team-b') {
    // Unique (non-tiling) character atlas; ORM packs occlusion, roughness and metalness.
    const base = `/textures/${slug}/${slug}`;
    const map = loadColorTexture(`${base}_basecolor.jpg`);
    const normalMap = loadDataTexture(`${base}_normal.jpg`);
    const orm = loadDataTexture(`${base}_orm.jpg`);
    for (const texture of [map, normalMap, orm]) { texture.flipY = false; texture.anisotropy = 4; }
    // Negative Y: the baked map is V-up, glTF UVs run V-down.
    material = new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(1, -1),
      aoMap: orm, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1 });
  } else if (slug === 'noir-vehicles' || slug === 'noir-vehicle-lamps') {
    // One atlas for all vehicles, laid out like the characters'. Lamps glow in their own painted colours.
    const base = '/textures/noir-vehicles/noir-vehicles';
    const map = loadColorTexture(`${base}_basecolor.webp`);
    const normalMap = loadDataTexture(`${base}_normal.webp`);
    const orm = loadDataTexture(`${base}_orm.webp`);
    for (const texture of [map, normalMap, orm]) { texture.flipY = false; texture.anisotropy = 4; }
    material = new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(1, -1),
      aoMap: orm, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1 });
    if (slug === 'noir-vehicle-lamps') {
      material.emissive.set(0xffffff);
      material.emissiveMap = map;
      material.emissiveIntensity = VEHICLE_LAMP_GLOW;
    }
    Object.assign(material.defines ??= {}, GLOSSY);
  } else if (slug === 'weathered-plaster') {
    const map = loadColorTexture('/textures/concrete/concrete_diffuse.jpg', { repeat: [3, 2] });
    const normalMap = loadDataTexture('/textures/concrete/concrete_normal.jpg', { repeat: [3, 2] });
    map.flipY = normalMap.flipY = false;
    material = new THREE.MeshStandardMaterial({ map, normalMap, roughness: .94,
      normalScale: new THREE.Vector2(.6, .6) });
  } else if (slug === 'district-window') {
    // Lamplight behind a dirty shade. Any brighter and tone mapping bleaches it to flat cream.
    material = new THREE.MeshStandardMaterial({ color: 0x2a1c10, roughness: .5, emissive: 0xffa850, emissiveIntensity: .42 });
  } else return undefined;
  if (BUILDING_SURFACES.has(slug)) Object.assign(material.defines ??= {}, WEATHERED);
  materials.set(slug, material);
  return material;
}

/** Cached geometry/materials are shared by props; removing an instance only detaches it. */
export function attachModel(parent: THREE.Object3D, name: string, onReady?: (model: THREE.Group) => void): void {
  let source = sources.get(name);
  if (!source) {
    source = loader.loadAsync(`/models/${name}.glb`).then(({ scene, animations }) => {
      scene.animations = animations;
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = object.receiveShadow = true;
        const resolve = (material: THREE.Material) => surface(material.name) ?? material;
        object.material = Array.isArray(object.material) ? object.material.map(resolve) : resolve(object.material);
      });
      return scene;
    });
    sources.set(name, source);
  }
  void source.then((source) => {
    const model = cloneSkeleton(source) as THREE.Group;
    model.name = name;
    parent.add(model);
    onReady?.(model);
  }).catch((error: unknown) => console.error(`Could not load ${name}`, error));
}

/** Wait for currently requested static models and their attachment callbacks. */
export async function whenModelsReady(): Promise<void> {
  await Promise.allSettled([...sources.values()]);
}
