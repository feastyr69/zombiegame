import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import flashModelUrl from '../assets/jkm_muzzleflash/muzzleflash.obj?url';
import flashTextureUrl from '../assets/jkm_muzzleflash/muzzleflash.png?url';

const flashDuration = 52;
const lightDuration = 46;
const flashColor = 0xffb475;
const rifleFlash = { worldRange: 4.2, worldIntensity: 8.5, viewIntensity: 1.55, size: 1.32, opacity: 1 };
const pistolFlash = { worldRange: 3, worldIntensity: 5.6, viewIntensity: 1.1, size: 1.22, opacity: 0.82 };

const subwayRifleFlash = { ...rifleFlash, worldRange: 9.0, worldIntensity: 58, worldDuration: 70 };
const subwayPistolFlash = { ...pistolFlash, worldRange: 7.0, worldIntensity: 38, worldDuration: 66 };

export function createMuzzleFlash(scene, viewLayer) {
  const worldLight = new THREE.PointLight(flashColor, 0, rifleFlash.worldRange, 2);
  worldLight.visible = false;
  worldLight.castShadow = true;
  worldLight.shadow.autoUpdate = false;
  worldLight.shadow.mapSize.setScalar(256);
  worldLight.shadow.camera.near = 0.025;
  worldLight.shadow.bias = -0.0002;
  worldLight.shadow.normalBias = 0.003;
  // The view pass needs a softer pulse on the hands and weapon surfaces.
  const viewLight = new THREE.PointLight(flashColor, 0, 1.4, 2);
  viewLight.layers.set(viewLayer);
  scene.add(worldLight, viewLight);
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const emitterRay = new THREE.Ray();
  const twist = new THREE.Quaternion();
  const flashAxis = new THREE.Vector3(0, 0, -1);
  const barrelDirection = new THREE.Vector3();
  let mesh;
  let material;
  let core;
  let weapon;
  let firstFrame;
  let roll;
  let pulse = 0;
  let viewPulse = 0;
  let profile = rifleFlash;
  let subway = false;
  let collision;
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
      color: new THREE.Color(0xffb978).multiplyScalar(8.4),
      side: THREE.DoubleSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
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
    coreMaterial.color.setHex(0xfff3e0).multiplyScalar(12.5);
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
    get needsWorldShadow() {
      return worldLight.visible && worldLight.castShadow && worldLight.shadow.needsUpdate;
    },
    setShadowEnabled(enabled) {
      worldLight.castShadow = enabled;
      // Allocate a valid cube shadow map on the next world pass, even between shots.
      worldLight.shadow.needsUpdate = enabled;
      if (!enabled && worldLight.shadow.map) {
        worldLight.shadow.map.dispose();
        worldLight.shadow.map = null;
      }
    },
    setSubway(active) {
      subway = active;
      weapon = undefined;
      pulse = viewPulse = 0;
    },
    setCollision(octree) {
      collision = octree;
      worldLight.visible = true;
      worldLight.shadow.needsUpdate = true;
    },
    setViewPass(viewPass) {
      worldLight.intensity = viewPass ? 0 : profile.worldIntensity * pulse;
      viewLight.intensity = viewPass ? profile.viewIntensity * viewPulse : 0;
    },
    fire(firingWeapon) {
      weapon = firingWeapon;
      profile = subway
        ? (weapon.config.automatic ? subwayRifleFlash : subwayPistolFlash)
        : (weapon.config.automatic ? rifleFlash : pistolFlash);
      firstFrame = undefined;
      roll = Math.random() * Math.PI * 2;
    },
    update(now, camera, playing) {
      if (!playing) weapon = undefined;
      firstFrame ??= now;
      const elapsed = now - firstFrame;
      const worldDuration = profile.worldDuration ?? lightDuration;
      if (elapsed >= Math.max(flashDuration, worldDuration)) weapon = undefined;
      const active = Boolean(weapon?.mount.visible);
      const flashFade = 1 - THREE.MathUtils.smoothstep(elapsed, 12, flashDuration);
      pulse = active ? Math.max(1 - elapsed / worldDuration, 0) ** 2 : 0;
      viewPulse = active ? Math.max(1 - elapsed / lightDuration, 0) ** 2 : 0;
      if (mesh) mesh.visible = core.visible = active && elapsed < flashDuration;
      if (!active) return;

      weapon.muzzle.getWorldPosition(position);
      weapon.muzzle.getWorldQuaternion(rotation);
      barrelDirection.copy(flashAxis).applyQuaternion(rotation);
      const muzzleScale = weapon.config.muzzle.flashScale;
      const scale = muzzleScale * profile.size * (0.85 + 0.15 * flashFade);
      viewLight.position.copy(position).addScaledVector(barrelDirection, muzzleScale * 0.45);
      worldLight.distance = profile.worldRange;
      worldLight.position.copy(position).addScaledVector(barrelDirection, muzzleScale * 1.05);
      emitterRay.origin.copy(camera.position);
      emitterRay.direction.subVectors(worldLight.position, camera.position);
      const emitterDistance = emitterRay.direction.length();
      emitterRay.direction.normalize();
      const obstruction = collision?.rayIntersect(emitterRay);
      if (obstruction && obstruction.distance < emitterDistance) {
        emitterRay.at(Math.max(0, obstruction.distance - 0.035), worldLight.position);
      }
      worldLight.shadow.needsUpdate = worldLight.castShadow && pulse > 0;
      if (!mesh) return;
      twist.setFromAxisAngle(flashAxis, roll);
      mesh.position.copy(position);
      mesh.quaternion.copy(rotation).multiply(twist);
      mesh.scale.setScalar(scale * 0.8);
      material.opacity = 0.74 * profile.opacity * flashFade;

      // Face the player so the bright core is visible looking straight down the sights.
      core.position.copy(position).addScaledVector(barrelDirection, muzzleScale);
      core.quaternion.copy(camera.quaternion).multiply(twist);
      core.scale.setScalar(scale * 0.59);
      core.material.opacity = 0.98 * profile.opacity * flashFade;
    },
  };
}
