import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import flashModelUrl from '../assets/jkm_muzzleflash/muzzleflash.obj?url';
import flashTextureUrl from '../assets/jkm_muzzleflash/muzzleflash.png?url';

const flashDuration = 62;
const lightDuration = 50;

export function createMuzzleFlash(scene, viewLayer) {
  const light = new THREE.PointLight(0xffaa55, 0, 4, 2);
  light.layers.enable(viewLayer);
  scene.add(light);
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const lightDirection = new THREE.Vector3();
  const twist = new THREE.Quaternion();
  const flashAxis = new THREE.Vector3(0, 0, -1);
  const barrelDirection = new THREE.Vector3();
  let mesh;
  let material;
  let core;
  let weapon;
  let firstFrame;
  let roll;
  const load = Promise.allSettled([
    new OBJLoader().loadAsync(flashModelUrl),
    new THREE.TextureLoader().loadAsync(flashTextureUrl),
  ]).then(([model, texture]) => {
    if (model.status !== 'fulfilled' || texture.status !== 'fulfilled') {
      if (texture.status === 'fulfilled') texture.value.dispose();
      if (model.status === 'fulfilled') model.value.traverse(node => {
        node.geometry?.dispose();
        node.material?.dispose();
      });
      return;
    }
    texture.value.colorSpace = THREE.SRGBColorSpace;
    // The supplied texture has a black background and the mesh points down local -Z.
    material = new THREE.MeshBasicMaterial({
      map: texture.value,
      color: 0xffdfb0,
      side: THREE.DoubleSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        float atlasEdge = min(vMapUv.y, min(1.0 - vMapUv.y, abs(vMapUv.y - 0.4742)));
        float sideEdge = min(vMapUv.x, 1.0 - vMapUv.x);
        diffuseColor.a *= smoothstep(0.0, 0.085, sideEdge) * smoothstep(0.0, 0.08, atlasEdge);
      `);
    };
    mesh = model.value;
    mesh.traverse(node => {
      if (!node.isMesh) return;
      node.material.dispose();
      node.material = material;
      node.layers.set(viewLayer);
    });
    mesh.visible = false;

    const face = new THREE.PlaneGeometry(2, 2);
    const uv = face.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 0.48 + uv.getY(i) * 0.52);
    const coreMaterial = material.clone();
    coreMaterial.color.setHex(0xffebce);
    coreMaterial.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        vec2 edge = min(vMapUv - vec2(0.0, 0.48), vec2(1.0) - vMapUv);
        diffuseColor.a *= smoothstep(0.0, 0.075, edge.x) * smoothstep(0.0, 0.07, edge.y);
      `);
    };
    core = new THREE.Mesh(face, coreMaterial);
    core.layers.set(viewLayer);
    core.visible = false;
    scene.add(mesh, core);
  });

  return {
    load,
    fire(firingWeapon) {
      weapon = firingWeapon;
      firstFrame = undefined;
      roll = Math.random() * Math.PI * 2;
    },
    update(now, camera, playing) {
      if (!playing) weapon = undefined;
      firstFrame ??= now;
      const elapsed = now - firstFrame;
      if (elapsed >= flashDuration) weapon = undefined;
      const active = Boolean(weapon?.mount.visible);
      const flashFade = 1 - THREE.MathUtils.smoothstep(elapsed, 12, flashDuration);
      light.intensity = active ? 2 * Math.max(1 - elapsed / lightDuration, 0) ** 2 : 0;
      if (mesh) mesh.visible = core.visible = active;
      if (!active) return;

      weapon.muzzle.getWorldPosition(position);
      weapon.muzzle.getWorldQuaternion(rotation);
      barrelDirection.copy(flashAxis).applyQuaternion(rotation);
      light.position.copy(position).addScaledVector(barrelDirection, 0.15);
      if (!mesh) return;
      const scale = weapon.config.muzzle.flashScale * (0.85 + 0.15 * flashFade);
      twist.setFromAxisAngle(flashAxis, roll);
      mesh.position.copy(position);
      mesh.quaternion.copy(rotation).multiply(twist);
      mesh.scale.setScalar(scale);
      material.opacity = 0.52 * flashFade;

      // Face the player so the bright core is visible looking straight down the sights.
      lightDirection.subVectors(camera.position, position).normalize();
      core.position.copy(position).addScaledVector(barrelDirection, scale * 0.72)
        .addScaledVector(lightDirection, scale * 0.12);
      core.quaternion.copy(camera.quaternion).multiply(twist);
      core.scale.setScalar(scale * 0.82);
      core.material.opacity = flashFade;
    },
  };
}
