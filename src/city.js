import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { addEveningLighting } from './evening-lighting.js';
import { Octree } from 'three/addons/math/Octree.js';
import cityUrl from '../models/abandoned_city_street_for_games.glb?url';
import streetlightUrl from '../models/rusty_streetlight.glb?url';

export const cityViewDistance = 160;

// The model's overhead lines are at about 2.4 units above the street datum.
const cityScale = 3;
const bounds = {
  left: -7 * cityScale, right: 7.7 * cityScale,
  back: -7 * cityScale, front: 7.5 * cityScale,
};
const stretchedFenceRails = /^Plane(?:00[15678])?_Material003_0$/;

function tuneCityTextures(material, isGround, anisotropy, textures) {
  for (const map of [material.map, material.normalMap, material.roughnessMap, material.metalnessMap]) {
    if (!map || textures.has(map)) continue;
    textures.add(map);
    map.anisotropy = anisotropy;
    if (isGround) {
      map.repeat.multiplyScalar(cityScale);
    } else {
      map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    }
    map.needsUpdate = true;
  }
  if (material.normalMap) material.normalScale.multiplyScalar(0.65);
}

function buildCollision(model, fencePanels) {
  // The chain-link panels are single sheets. Give the capsule a face to
  // collide with on either side without changing how the panels render.
  const reverseFaces = fencePanels.map(panel => {
    const geometry = panel.geometry.clone();
    const indices = geometry.index.array;
    for (let i = 0; i < indices.length; i += 3) {
      [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
    }
    const back = new THREE.Mesh(geometry, panel.material);
    panel.add(back);
    return back;
  });
  try {
    return new Octree().fromGraphNode(model);
  } finally {
    for (const face of reverseFaces) {
      face.removeFromParent();
      face.geometry.dispose();
    }
  }
}

function createTargets(scene, surfaces, groundAt) {
  const targets = [];
  const steel = new THREE.MeshStandardMaterial({ color: 0x353838, metalness: 0.35, roughness: 0.8 });
  const active = new THREE.MeshStandardMaterial({ color: 0xbb6230, roughness: 0.8 });
  const inactiveColor = new THREE.Color(0x53605c);
  const center = new THREE.MeshStandardMaterial({
    color: 0xe1d3b5, roughness: 0.85, emissive: 0xb88755, emissiveIntensity: 0.18,
  });
  const ray = new THREE.Raycaster();
  const crosshair = new THREE.Vector2();

  for (const [x, z, radius] of [[-3.25, -2.5, 0.36], [3.9, -0.4, 0.34], [-0.3, -5.75, 0.38]]) {
    const stand = new THREE.Group();
    stand.position.copy(groundAt(x * cityScale, z * cityScale));
    const target = { hit: false, plate: null };
    const add = (geometry, material, y, depth = 0, isTarget = false) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(0, y, depth);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (isTarget) mesh.userData.target = target;
      stand.add(mesh);
      surfaces.push(mesh);
      return mesh;
    };

    add(new THREE.BoxGeometry(0.68, 0.14, 0.54), steel, 0.04);
    add(new THREE.BoxGeometry(0.07, 1.4, 0.07), steel, 0.7);
    const plate = new THREE.CylinderGeometry(radius, radius, 0.045, 40);
    plate.rotateX(Math.PI / 2);
    target.plate = add(plate, active.clone(), 1.4, 0.045, true);
    add(new THREE.CircleGeometry(radius * 0.24, 24), center, 1.4, 0.069, true);
    targets.push(target);
    scene.add(stand);
  }

  return {
    firstCenter: targets[0].plate.getWorldPosition(new THREE.Vector3()),
    fire(camera) {
      camera.updateMatrixWorld();
      ray.setFromCamera(crosshair, camera);
      const target = ray.intersectObjects(surfaces, false)[0]?.object.userData.target;
      if (!target) return false;
      target.hit = true;
      target.plate.material.color.copy(inactiveColor);
      return true;
    },
    targetCount: targets.length,
    get score() {
      return targets.filter(target => target.hit).length;
    },
    reset() {
      for (const target of targets) {
        target.hit = false;
        target.plate.material.color.copy(active.color);
      }
    },
  };
}

export async function loadCity(scene, anisotropy = 1) {
  const city = new THREE.Group();
  try {
    const loader = new GLTFLoader();
    const [{ scene: model }, { scene: streetlight }] = await Promise.all([
      loader.loadAsync(cityUrl),
      loader.loadAsync(streetlightUrl).catch(cause => {
        throw new Error('Could not load rusty_streetlight.glb.', { cause });
      }),
    ]);
    model.scale.multiplyScalar(cityScale);
    model.updateMatrixWorld(true);
    const surfaces = [];
    const fencePanels = [];
    const materials = new Set();
    const textures = new Set();
    const railMaterial = new THREE.MeshStandardMaterial({
      color: 0x68645b, metalness: 0.22, roughness: 0.84, side: THREE.DoubleSide,
    });
    let ground;
    model.traverse(object => {
      if (!object.isMesh) return;
      const isGround = object.material.name === 'Material.007';
      if (isGround) ground = object;
      // The fence rails use a thin, visibly stretched strip of the wall atlas.
      if (stretchedFenceRails.test(object.name)) object.material = railMaterial;
      if (!materials.has(object.material)) {
        materials.add(object.material);
        tuneCityTextures(object.material, isGround, anisotropy, textures);
      }
      object.receiveShadow = true;
      // The fence's transparent sheet should not cast an opaque rectangle.
      if (object.material.transparent) {
        fencePanels.push(object);
      } else {
        object.castShadow = true;
        surfaces.push(object);
      }
    });
    if (!ground) throw new Error('Missing city ground mesh');

    const ray = new THREE.Raycaster();
    ray.ray.direction.set(0, -1, 0);
    const modelTop = new THREE.Box3().setFromObject(model).max.y;
    function groundAt(x, z) {
      ray.ray.origin.set(x, modelTop + 1, z);
      const hit = ray.intersectObject(ground, false)[0];
      if (!hit) throw new Error(`City terrain is missing at ${x}, ${z}`);
      return hit.point;
    }

    const spawn = groundAt(-3 * cityScale, 5.5 * cityScale);
    city.add(model);
    const targets = createTargets(city, surfaces, groundAt);
    const collision = buildCollision(city, fencePanels);
    const outskirts = new THREE.Mesh(new THREE.PlaneGeometry(cityViewDistance * 2, cityViewDistance * 2),
      new THREE.MeshStandardMaterial({ color: 0x555553, roughness: 1 }));
    outskirts.rotation.x = -Math.PI / 2;
    outskirts.position.y = -0.52 * cityScale;
    outskirts.receiveShadow = true;
    city.add(outskirts);
    city.updateMatrixWorld(true);
    scene.add(city);
    const groundBounds = new THREE.Box3().setFromObject(ground);
    const lighting = addEveningLighting(scene, groundAt, spawn, cityViewDistance, streetlight, bounds, groundBounds);
    return { targets, spawn, bounds, collision, lighting, occlusionExclusions: [lighting.sky, ...fencePanels] };
  } catch (error) {
    if (error.message === 'Could not load rusty_streetlight.glb.') throw error;
    throw new Error('Could not load abandoned_city_street_for_games.glb.', { cause: error });
  }
}
