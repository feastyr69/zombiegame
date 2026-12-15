import * as THREE from 'three';

export const bounds = { left: -6, right: 6, back: -24, front: 5 };

export function createRange(scene) {
  const surfaces = [];
  const targets = [];
  const material = (color, metalness = 0.15) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness: 0.68 });

  const concrete = material(0x38484b);
  const steel = material(0x253336, 0.55);
  const stripe = material(0xc88a38);
  const pale = material(0x83a8a8);
  const lightStrip = new THREE.MeshBasicMaterial({ color: 0xffe8c4 });
  const active = new THREE.MeshStandardMaterial({
    color: 0xe4a04a, emissive: 0xc46016, emissiveIntensity: 0.22, roughness: 0.45,
  });
  const inactive = material(0x52696b);
  const targetFace = material(0x242d32);
  const white = material(0xd6e4e0);

  function box(size, position, finish, solid = false) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), finish);
    mesh.position.set(...position);
    scene.add(mesh);
    if (solid) surfaces.push(mesh);
    return mesh;
  }

  scene.background = new THREE.Color(0x182225);
  scene.fog = new THREE.FogExp2(0x182225, 0.025);
  scene.add(new THREE.HemisphereLight(0xc8e8ff, 0x756356, 2.5));
  const fill = new THREE.DirectionalLight(0xffe6c3, 2.15);
  fill.position.set(1, 6, 4);
  scene.add(fill);

  box([12, 0.25, 29], [0, -0.125, -9.5], concrete, true);
  box([12, 0.25, 29], [0, 4.6, -9.5], steel, true);
  box([12.5, 4.5, 0.25], [0, 2.25, -24.125], concrete, true);
  box([12.5, 4.5, 0.25], [0, 2.25, 5.125], concrete, true);
  for (const side of [-1, 1]) {
    box([0.25, 4.5, 29], [6.125 * side, 2.25, -9.5], concrete, true);
    box([0.035, 0.12, 29], [5.97 * side, 0.7, -9.5], stripe);
    box([0.04, 0.4, 29], [5.97 * side, 0.24, -9.5], steel);
    for (let z = -22; z <= 3; z += 5) {
      box([0.25, 4.5, 0.26], [5.85 * side, 2.25, z], steel);
      box([0.08, 0.1, 2.1], [5.78 * side, 3.3, z], lightStrip);
    }
  }

  for (let z = -22; z <= 3; z += 5) {
    box([12, 0.18, 0.32], [0, 4.43, z], steel);
    box([2.6, 0.06, 0.19], [0, 4.32, z], lightStrip);
    const light = new THREE.PointLight(0xffefd3, 23, 12, 2);
    light.position.set(0, 4.1, z);
    scene.add(light);
  }
  for (let z = -22; z <= 4; z += 2) {
    for (const x of [-4.5, -1.5, 1.5, 4.5]) {
      box([0.035, 0.008, 0.8], [x, 0.005, z], pale);
    }
  }
  box([10.5, 0.01, 0.075], [0, 0.008, 0], stripe);

  for (const [x, z, radius] of [[-2.6, -7, 0.44], [0, -13, 0.48], [2.6, -20, 0.52]]) {
    box([0.8, 0.12, 0.52], [x, 0.06, z], steel, true);
    box([0.12, 1.13, 0.12], [x, 0.61, z], steel, true);
    const target = { hit: false, parts: [] };
    function disc(size, depth, finish) {
      const mesh = new THREE.Mesh(new THREE.CircleGeometry(size, 48), finish);
      mesh.position.set(x, 1.58, z + depth);
      mesh.userData.target = target;
      finish.side = THREE.DoubleSide;
      scene.add(mesh);
      surfaces.push(mesh);
      return mesh;
    }
    target.parts.push(disc(radius, 0.01, active), disc(radius * 0.38, 0.014, active));
    disc(radius * 0.85, 0.012, targetFace);
    disc(radius * 0.17, 0.016, white);
    targets.push(target);
  }

  const ray = new THREE.Raycaster();
  const center = new THREE.Vector2();
  return {
    fire(camera) {
      camera.updateMatrixWorld();
      ray.setFromCamera(center, camera);
      const target = ray.intersectObjects(surfaces, false)[0]?.object.userData.target;
      if (!target) return false;
      target.hit = true;
      for (const part of target.parts) part.material = inactive;
      return true;
    },
    get score() {
      return targets.filter(target => target.hit).length;
    },
    reset() {
      for (const target of targets) {
        target.hit = false;
        for (const part of target.parts) part.material = active;
      }
    },
  };
}
