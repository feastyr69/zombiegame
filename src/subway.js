import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Octree } from 'three/addons/math/Octree.js';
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

function addLowerLandings(model) {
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
    const light = new THREE.PointLight(0xb6c8eb, 13, 8);
    light.position.set(0.75, 2.5, 0.75);
    room.add(light);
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
  const entryPoints = addLowerLandings(model);
  const materials = new Set();
  model.traverse(object => {
    if (!object.isMesh) return;
    const meshMaterials = [].concat(object.material);
    for (const material of meshMaterials) {
      if (material.map) material.map.anisotropy = anisotropy;
      if (cutoutMaterials.has(material.name)) {
        material.transparent = false;
        material.alphaTest = 0.5;
        material.depthWrite = true;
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

  for (const [x, y, z, color, intensity] of [
    [19, 5.6, -32, 0xc8ddff, 38],
    [12, 5.2, -29, 0xd2deee, 29],
    [27, 5.2, -28, 0xffdfbb, 34],
    [11, 1.6, -23, 0xc8ddff, 22],
    [27, 1.6, -23, 0xffdfbb, 22],
  ]) {
    const light = new THREE.PointLight(color, intensity, 11);
    light.position.set(x, y, z);
    root.add(light);
  }
  scene.add(root);
  return { root, model, materials, bounds, collision, playerCollision, floorsAt, entryPoints, survivalSpawn,
    spawn: survivalSpawn, lookAt: new THREE.Vector3(25, 3.8, -28),
    fallLimit: box.min.y - 2 };
}
