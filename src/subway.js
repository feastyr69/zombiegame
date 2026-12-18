import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Octree } from 'three/addons/math/Octree.js';
import { addSubwayReflection } from './subway-reflection.js';
import { createSubwayLightingCache } from './subway-lighting-cache.js';
import subwayUrl from '../models/map3.glb?url';

// The exporter marks opaque and cutout texture atlases as blended.
const cutoutMaterials = new Set([
  'TextureMaterial', 'TextureMaterial_2', 'TextureMaterial_3', 'TextureMaterial_4',
  'TextureMaterial_5', 'TextureMaterial_6', 'TextureMaterial_7', 'TextureMaterial_9',
]);
const entrances = [
  { x: 11.2, y: -3.69, z: -15.75 },
  { x: 27.1, y: -3.64, z: -15.25 },
];

const haloSize = 48;
const haloPixels = new Uint8Array(haloSize * haloSize * 4);
for (let y = 0; y < haloSize; y++) {
  for (let x = 0; x < haloSize; x++) {
    const horizontal = Math.max(0, Math.abs((x + 0.5) / haloSize * 2 - 1) - 0.5) * 2;
    const vertical = (y + 0.5) / haloSize * 2 - 1;
    const falloff = Math.max(0, 1 - Math.hypot(horizontal, vertical));
    const offset = (y * haloSize + x) * 4;
    haloPixels.fill(255, offset, offset + 3);
    haloPixels[offset + 3] = Math.round(255 * falloff ** 3);
  }
}
const tubeHalo = new THREE.DataTexture(haloPixels, haloSize, haloSize);
tubeHalo.magFilter = tubeHalo.minFilter = THREE.LinearFilter;
tubeHalo.needsUpdate = true;

function addFixture(parent, mount, outward, color, intensity, range, length, shadowLights, cacheShadow = false) {
  const fixture = new THREE.Group();
  fixture.position.copy(mount);
  fixture.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), outward);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(length, 0.09, 0.22),
    new THREE.MeshStandardMaterial({ color: 0x32383b, roughness: 0.78 }));
  housing.position.y = -0.045;
  const tube = new THREE.Mesh(new THREE.BoxGeometry(length * 0.88, 0.04, 0.12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.4) }));
  tube.position.y = -0.1;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tubeHalo, color, opacity: 0.32, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glow.position.y = -0.14;
  if (outward.y === 0) glow.material.rotation = Math.PI / 2;
  glow.scale.set(length * 1.8, 0.6, 1);
  // Wall lights aim into the stairwell and down, with limited spill behind the fixture.
  const light = new THREE.SpotLight(color, intensity, range, outward.y === 0 ? 0.96 : Math.PI / 3, 0.55);
  light.position.y = -0.17;
  fixture.add(housing, tube, glow, light);
  light.target.position.set(0, -3, 0);
  if (outward.y === 0) {
    light.target.position.add(new THREE.Vector3(0, -2, 0)
      .applyQuaternion(fixture.quaternion.clone().invert()));
  }
  fixture.add(light.target);
  if (shadowLights) {
    light.castShadow = true;
    light.userData.cachedStationShadow = cacheShadow;
    light.shadow.autoUpdate = false;
    light.shadow.mapSize.setScalar(512);
    light.shadow.camera.near = 0.22;
    light.shadow.bias = -0.00035;
    light.shadow.normalBias = 0.028;
    light.shadow.radius = 2;
    shadowLights.push(light);
  }
  parent.add(fixture);
}

function addStationLighting(root, collision, shadowLights) {
  root.add(new THREE.HemisphereLight(0xcbd9eb, 0x8e8176, 1.28));
  const ray = new THREE.Ray();
  const downward = new THREE.Vector3(0, -1, 0);
  for (const [x, z, startY] of [[20, -55, 0.85], [19, -45, 4.15], [19, -38, 4.15],
    [19, -32, 4.15], [19, -16.8, 4.15]]) {
    ray.origin.set(x, startY, z);
    ray.direction.set(0, 1, 0);
    const ceiling = collision.rayIntersect(ray);
    if (ceiling && ceiling.distance < 4.5) {
      addFixture(root, ceiling.position, downward, 0xd5e6ff, 88, 12, 1.8, shadowLights, z === -45 || z === -16.8);
    }
  }
  for (const [x, y, z, side, color, shadow] of [
    [11.25, 3.55, -26, -1, 0xc9dfff], [11.25, 1.5, -22, -1, 0xc9dfff, true],
    [11.25, -0.6, -18, -1, 0xc9dfff], [27.1, 3.9, -26, 1, 0xffe0ba],
    [27.1, 1.7, -22, 1, 0xffe0ba, true], [27.1, -0.3, -18, 1, 0xffe0ba],
  ]) {
    ray.origin.set(x, y, z);
    ray.direction.set(side, 0, 0);
    const wall = collision.rayIntersect(ray);
    if (wall && wall.distance < 2.8) {
      addFixture(root, wall.position, new THREE.Vector3(-side, 0, 0), color, 32, 7, 0.62,
        shadow ? shadowLights : undefined);
    }
  }
}

function addDarkRecesses(model) {
  // The original mesh ends at these openings, including the balcony above the stairs.
  const exits = [
    { x: 20.05, y: -3.74, z: -62.05, yaw: Math.PI, width: 5.6, height: 10.8, depth: 1.75 },
    { x: 17.38, y: 3.20, z: -11.65, yaw: 0, width: 12.9, height: 3.8, depth: 1.8, tilt: 0.0115 },
    { x: 23.45, y: 3.26, z: -13.12, yaw: Math.PI / 2, width: 4.3, height: 3.8, depth: 1.7 },
    { x: 10.23, y: 3.12, z: -13.77, yaw: -Math.PI / 2, width: 2.8, height: 3.8, depth: 1.55 },
    { x: 11.64, y: 3.13, z: -14.94, yaw: Math.PI, width: 3.25, height: 3.8, depth: 1.4 },
  ];
  const lining = new THREE.MeshPhysicalMaterial({
    color: 0x42484b, roughness: 1, specularIntensity: 0.16, vertexColors: true,
  });
  for (const { x, y, z, yaw, width, height, depth, tilt = 0 } of exits) {
    const recess = new THREE.Group();
    recess.position.set(x, y, z);
    recess.rotation.set(0, yaw, tilt, 'YXZ');
    model.add(recess);
    const panel = (w, h, d, px, py, pz) => {
      const geometry = new THREE.BoxGeometry(w, h, d, 1, 1, 8);
      const vertices = geometry.getAttribute('position');
      const colors = new Float32Array(vertices.count * 3);
      for (let i = 0; i < vertices.count; i++) {
        const progress = THREE.MathUtils.clamp((vertices.getZ(i) + pz) / depth, 0, 1);
        colors.fill(0.003 + 0.997 * (1 - progress) ** 3, i * 3, i * 3 + 3);
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mesh = new THREE.Mesh(geometry, lining);
      mesh.position.set(px, py, pz);
      recess.add(mesh);
    };
    const length = depth + 0.2;
    const center = (depth - 0.2) / 2;
    panel(width, 0.24, length, 0, -0.12, center);
    panel(width, 0.22, length, 0, height, center);
    panel(0.2, height, length, -width / 2, height / 2, center);
    panel(0.2, height, length, width / 2, height / 2, center);
    panel(width + 0.2, height, 0.25, 0, height / 2, depth);
  }
}

function addLowerLandings(model, shadowLights) {
  const wall = new THREE.MeshStandardMaterial({ color: 0x4b4844, roughness: 0.94 });
  const floor = new THREE.MeshStandardMaterial({ color: 0x323437, roughness: 0.88 });
  const markers = [];
  for (const { x, y, z } of entrances) {
    const room = new THREE.Group();
    room.position.set(x, y, z);
    model.add(room);
    const box = (width, height, length, dx, dy, dz, material = wall) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, length), material);
      mesh.position.set(dx, dy, dz);
      room.add(mesh);
    };
    box(3.8, 0.24, 5.5, 0, -0.12, 2.6, floor);
    box(0.2, 2.8, 5.2, -1.9, 1.4, 2.75);
    box(0.2, 2.8, 5.2, 1.9, 1.4, 2.75);
    box(3.8, 2.8, 0.2, 0, 1.4, 5.25);
    box(3.8, 0.2, 5.2, 0, 2.85, 2.75);
    // A return wall hides the staging area while leaving room to walk around it.
    box(2.15, 2.8, 0.25, -0.85, 1.4, 2.35);
    addFixture(room, new THREE.Vector3(0.75, 2.75, 0.85),
      new THREE.Vector3(0, -1, 0), 0xc7d8ee, 30, 6, 0.82, shadowLights);
    markers.push(new THREE.Vector3(x - 0.8, y, z + 3.9));
  }
  return markers;
}

// Smooth collision surfaces follow the two rendered stair flights.
const flights = [
  { left: 9.65, right: 12.82, runs: [[-30.15, 3.12], [-29.2, 3.28], [-15.72, -3.35], [-15.10, -3.69]] },
  { left: 25.35, right: 29.35, runs: [[-29.75, 3.31], [-28.8, 3.46], [-15.2, -3.3], [-14.52, -3.64]] },
];

function stairHeight(x, z) {
  for (const { left, right, runs } of flights) {
    if (x < left || x > right) continue;
    for (let i = 1; i < runs.length; i++) {
      const [back, high] = runs[i - 1];
      const [front, low] = runs[i];
      if (z >= back && z <= front) return THREE.MathUtils.lerp(high, low, (z - back) / (front - back));
    }
  }
}

function buildPlayerCollision(model) {
  const ramps = flights.map(({ left, right, runs }) => {
    const positions = [];
    for (let i = 1; i < runs.length; i++) {
      const [back, high] = runs[i - 1];
      const [front, low] = runs[i];
      positions.push(left, high, back, left, low, front, right, low, front,
        left, high, back, right, low, front, right, high, back);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return new THREE.Mesh(geometry);
  });
  for (const ramp of ramps) model.add(ramp);
  try {
    return new Octree().fromGraphNode(model);
  } finally {
    for (const ramp of ramps) {
      ramp.removeFromParent();
      ramp.geometry.dispose();
    }
  }
}

export async function loadSubway(scene, anisotropy) {
  let model;
  try {
    ({ scene: model } = await new GLTFLoader().loadAsync(subwayUrl));
  } catch (cause) {
    throw new Error('Could not load Subway Station.', { cause });
  }
  const root = new THREE.Group();
  root.add(model);
  const shadowLights = [];
  const entryPoints = addLowerLandings(model, shadowLights);
  addDarkRecesses(model);
  const materials = new Set();
  const reflectiveWalls = [];
  model.traverse(object => {
    if (!object.isMesh) return;
    const meshMaterials = [].concat(object.material);
    for (const material of meshMaterials) {
      if (materials.has(material)) continue;
      if (material.map) material.map.anisotropy = anisotropy;
      if (cutoutMaterials.has(material.name)) {
        material.transparent = false;
        material.alphaTest = 0.5;
        material.depthWrite = true;
      }
      if (material.map && !material.transparent && material.isMeshStandardMaterial) {
        // The main terrazzo atlas and the polished trim have separate finishes.
        // Keep the broader highlights off concrete and the textured stair treads.
        if (material.name === 'TextureMaterial_6') {
          material.userData.subwayEnvironmentSpecular = 0.075;
          material.roughness = 0.46;
          material.clearcoat = 0.40;
          material.clearcoatRoughness = 0.27;
        } else if (material.name === 'TextureMaterial_9') {
          material.userData.subwayEnvironmentSpecular = 0.36;
          material.roughness = 0.54;
          material.clearcoat = 0.34;
          material.clearcoatRoughness = 0.40;
          reflectiveWalls.push(material);
        } else if (material.name === 'TextureMaterial_5') {
          material.userData.subwayEnvironmentSpecular = 0.28;
          material.roughness = 0.61;
          reflectiveWalls.push(material);
        } else {
          material.userData.subwayEnvironmentSpecular = 0.22;
          material.roughness = Math.max(0.70, material.roughness);
        }
      }
      materials.add(material);
    }
    // The zero-opacity back faces still contribute to collision.
    object.visible = meshMaterials.some(material => material.opacity > 0);
    object.castShadow = meshMaterials.some(material => !material.transparent);
    object.receiveShadow = true;
  });

  const box = new THREE.Box3().setFromObject(model, true);
  const bounds = { left: Math.floor(box.min.x), right: Math.ceil(box.max.x),
    back: Math.floor(box.min.z), front: Math.ceil(box.max.z) };
  const collision = new Octree().fromGraphNode(model);
  const playerCollision = buildPlayerCollision(model);
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const hit = new THREE.Vector3();
  function floorsAt(x, z) {
    ray.origin.set(x, box.max.y + 1, z);
    const triangles = [];
    const floors = [];
    collision.getRayTriangles(ray, triangles);
    for (const triangle of triangles) {
      triangle.getNormal(hit);
      if (hit.y < 0.72 || !ray.intersectTriangle(triangle.a, triangle.b, triangle.c, true, hit)) continue;
      if (floors.some(point => Math.abs(point.y - hit.y) < 0.04)) continue;
      floors.push(hit.clone());
    }
    const stair = stairHeight(x, z);
    if (stair === undefined) return floors;
    return [...floors.filter(point => Math.abs(point.y - stair) > 0.42), new THREE.Vector3(x, stair, z)];
  }
  const survivalSpawn = floorsAt(19, -33).find(point => Math.abs(point.y - 3.2) < 0.2);
  if (!survivalSpawn) throw new Error('The subway concourse has no floor at the player start.');

  addStationLighting(root, collision, shadowLights);
  const lightingCache = createSubwayLightingCache(root, reflectiveWalls);
  const reflection = addSubwayReflection(root, model, floorsAt);
  scene.add(root);
  return { root, model, materials, bounds, collision, playerCollision, floorsAt, entryPoints, survivalSpawn, indoor: true,
    shadowLights, reflection, lightingCache, spawn: survivalSpawn, lookAt: new THREE.Vector3(25, 3.8, -28),
    fallLimit: box.min.y - 2 };
}
