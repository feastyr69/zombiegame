import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Octree } from 'three/addons/math/Octree.js';
import { addStreetDetail } from './street-detail.js';
import cityUrl from '../models/map.glb?url';
import lightmapUrl from '../models/lightmap.png?url';

export const cityViewDistance = 160;

// The model's overhead lines are at about 2.4 units above the street datum.
const cityScale = 3;
const bounds = {
  left: -7 * cityScale, right: 7.7 * cityScale,
  back: -7 * cityScale, front: 7.5 * cityScale,
};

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
  const group = new THREE.Group();
  scene.add(group);
  const targets = [];
  const steel = new THREE.MeshStandardMaterial({ color: 0x353838, roughness: 0.8 });
  const active = new THREE.MeshStandardMaterial({ color: 0xbb6230, roughness: 0.8 });
  const inactiveColor = new THREE.Color(0x53605c);
  const center = new THREE.MeshStandardMaterial({ color: 0xe1d3b5, emissive: 0xe1d3b5, emissiveIntensity: 0.15 });
  const ray = new THREE.Raycaster();
  const crosshair = new THREE.Vector2();

  for (const [x, z, radius] of [[-3.25, -2.5, 0.36], [3.9, -0.4, 0.34], [-0.3, -5.75, 0.38]]) {
    const stand = new THREE.Group();
    stand.position.copy(groundAt(x * cityScale, z * cityScale));
    const target = { hit: false, plate: null };
    const add = (geometry, material, y, depth = 0, isTarget = false) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(0, y, depth);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.practiceTarget = true;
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
    group.add(stand);
  }

  return {
    collision: new Octree().fromGraphNode(group),
    setVisible(visible) { group.visible = visible; },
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

async function loadAsset(loader, url, filename) {
  try {
    return await loader.loadAsync(url);
  } catch (cause) {
    throw new Error(`Could not load ${filename}.`, { cause });
  }
}

export async function loadCity(scene, anisotropy = 1) {
  const loader = new GLTFLoader();
  const [{ scene: model }, lightmap] = await Promise.all([
    loadAsset(loader, cityUrl, 'map.glb'),
    loadAsset(new THREE.TextureLoader(), lightmapUrl, 'lightmap.png'),
  ]);
  lightmap.channel = 2;
  lightmap.flipY = false;
  lightmap.colorSpace = THREE.SRGBColorSpace;
  lightmap.anisotropy = anisotropy;
  lightmap.needsUpdate = true;

  const city = new THREE.Group();
  model.scale.multiplyScalar(cityScale);
  model.updateMatrixWorld(true);
  const surfaces = [];
  const fencePanels = [];
  const materials = new Set();
  let ground;
  model.traverse(object => {
    if (!object.isMesh) return;
    const { material } = object;
    if (material.name === 'Material.007') ground = object;
    const isFence = material.name === 'Material.006';
    if (!materials.has(material)) {
      material.lightMap = lightmap;
      material.lightMapIntensity = 0;
      if (material.map) material.map.anisotropy = anisotropy;
      if (material.name === 'Material.007') material.roughness = 0.93;
      if (material.normalMap) material.normalScale.multiplyScalar(0.55);
      if (isFence) {
        material.transparent = false;
        material.depthWrite = true;
        material.alphaTest = 0.5;
      }
      materials.add(material);
    }
    object.castShadow = object.receiveShadow = true;
    if (isFence) {
      fencePanels.push(object);
    } else {
      surfaces.push(object);
    }
  });
  if (!ground) throw new Error('Missing city ground mesh in map.glb.');

  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  const modelTop = new THREE.Box3().setFromObject(model).max.y;
  const walls = surfaces.filter(mesh => /^Material\.00[123]$/.test(mesh.material.name));
  function overhead(x, z, meshes) {
    ray.ray.origin.set(x, modelTop + 1, z);
    return ray.intersectObjects(meshes, false)[0];
  }

  function groundAt(x, z) {
    const hit = overhead(x, z, [ground]);
    if (!hit) throw new Error(`City terrain is missing at ${x}, ${z}`);
    return hit.point;
  }

  const spawn = groundAt(-3 * cityScale, 5.5 * cityScale);
  const survivalSpawn = groundAt(-6, 8);
  city.add(model);
  const collision = buildCollision(city, fencePanels);
  const targets = createTargets(city, surfaces, groundAt);
  const practiceCollision = {
    capsuleIntersect(capsule) {
      const wall = collision.capsuleIntersect(capsule);
      const target = targets.collision.capsuleIntersect(capsule);
      return target && (!wall || target.depth > wall.depth) ? target : wall;
    },
    rayIntersect(ray) {
      const wall = collision.rayIntersect(ray);
      const target = targets.collision.rayIntersect(ray);
      return target && (!wall || target.distance < wall.distance) ? target : wall;
    },
  };
  addStreetDetail(city, ground, walls, groundAt);
  scene.add(city);
  return {
    targets, spawn, survivalSpawn, bounds, collision, practiceCollision, model, root: city, materials, groundAt,
    roofAt(x, z) { return overhead(x, z, walls)?.point; },
  };
}
