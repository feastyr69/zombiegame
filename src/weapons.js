import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import rifleUrl from '../models/animated_fps_m4a4.glb?url';
import pistolUrl from '../models/animatedpistol.glb?url';

const configs = [
  {
    name: 'Rifle', file: 'animated_fps_m4a4.glb', url: rifleUrl, capacity: 30, reserve: 120,
    automatic: true, interval: 0.12, reloadDuration: 2.6, eyeHeight: 1.58,
    recoil: { pitch: 126, yaw: 25, kick: 2.25 },
    hip: { position: [0.036, -0.022, 0.0107], pitch: -0.0321, yaw: -0.040 },
    aim: { position: [-0.0465, 0.00308, 0.012], pitch: -0.00047, yaw: 0 },
    sprint: { position: [0.12, -0.16, -0.195], pitch: -0.17, yaw: 0.22, roll: 0.11 },
    rifleMeshes: ['Object_130', 'Object_132'],
    finish: { name: 'weapon_rif_m4a4', roughness: [0.25, 0.83], metalness: 0.77 },
    muzzle: { bone: 'Base_078', position: [-0.0661, 0.2716, -0.4863], forward: [-0.131, 0.421, -0.898], flashScale: 0.095 },
  },
  {
    name: 'Pistol', file: 'animatedpistol.glb', url: pistolUrl, capacity: 12, reserve: 48,
    automatic: false, interval: 0.24, eyeHeight: 1.56,
    recoil: { pitch: 156, yaw: 15, kick: 2.8 },
    hip: { position: [0.098, -0.038, 0.045], pitch: 0.0349, yaw: 0.0662 },
    aim: { position: [-0.00038, 0.00045, 0.115], pitch: -0.00352, yaw: 0.00563, roll: -0.34 },
    helper: 'Shapes_101',
    finish: { name: 'None.001', roughness: [0.24, 0.84], metalness: 0.79 },
    muzzle: { bone: 'Base_77', position: [-0.0066, 0.1031, -0.1233], forward: [-0.136, 0.418, -0.898], flashScale: 0.062 },
  },
];

function prepareModel(scene, config, anisotropy) {
  if (config.rifleMeshes) {
    // The rifle body and magazine vertices were exported in a different
    // coordinate space from the skin bind pose. Correct them before skinning.
    const correction = new THREE.Matrix4().makeScale(-0.0001, -0.0001, -0.0001);
    for (const name of config.rifleMeshes) {
      const geometry = scene.getObjectByName(name).geometry;
      geometry.applyMatrix4(correction);
      const index = geometry.index;
      for (let i = 0; i < index.count; i += 3) {
        const second = index.getX(i + 1);
        index.setX(i + 1, index.getX(i + 2));
        index.setX(i + 2, second);
      }
      index.needsUpdate = true;
      const tangents = geometry.getAttribute('tangent');
      if (tangents) {
        for (let i = 0; i < tangents.count; i++) tangents.setW(i, -tangents.getW(i));
        tangents.needsUpdate = true;
      }
    }
  }
  if (config.helper) {
    // The authoring camera proxies are meshes and should not render.
    scene.getObjectByName(config.helper).visible = false;
  }
  const reflectiveMaterials = new Set();
  const environmentMaterials = new Set();
  const prepared = new Set();
  scene.traverse(node => {
    if (!node.isMesh) return;
    if (node.isSkinnedMesh) node.frustumCulled = false;
    node.castShadow = node.receiveShadow = true;
    const { material } = node;
    if (prepared.has(material)) return;
    prepared.add(material);
    environmentMaterials.add(material);
    material.envMapIntensity = material.name === config.finish.name ? 1.65 : 0.45;
    for (const texture of [material.map, material.normalMap, material.roughnessMap]) {
      if (texture) texture.anisotropy = anisotropy;
    }
    if (material.name === config.finish.name) {
      material.metalness = config.finish.metalness;
      material.roughness = 1;
      material.envMapIntensity = 1.65;
      const [min, max] = config.finish.roughness;
      material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
          #include <roughnessmap_fragment>
          roughnessFactor = mix(${min}, ${max}, roughnessFactor);
        `).replace('#include <metalnessmap_fragment>', `
          #include <metalnessmap_fragment>
          // The packed metal channel is flat. The authored roughness separates smooth steel from matte areas.
          metalnessFactor *= 1.0 - 0.86 * smoothstep(0.31, 0.63, roughnessFactor);
        `);
      };
      material.customProgramCacheKey = () => `weapon-roughness-${min}-${max}`;
      reflectiveMaterials.add(material);
    }
  });
  return { reflectiveMaterials, environmentMaterials };
}

function viewPose({ position, pitch, yaw, roll = 0 }) {
  return {
    position: new THREE.Vector3(...position),
    orientation: new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll)),
  };
}

class Weapon {
  constructor(config, { scene, animations }, anisotropy) {
    this.config = config;
    this.resetAmmo();
    this.mount = new THREE.Group();
    ({ reflectiveMaterials: this.reflectiveMaterials, environmentMaterials: this.environmentMaterials } =
      prepareModel(scene, config, anisotropy));
    const facing = new THREE.Group();
    // Pivot around the authored eye height so camera offsets never move the rig
    // relative to the weapon or change how its animations are applied.
    facing.position.y = -config.eyeHeight;
    facing.rotation.y = Math.PI;
    const { bone, position, forward } = config.muzzle;
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.fromArray(position);
    this.muzzle.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, -1), new THREE.Vector3().fromArray(forward).normalize(),
    );
    scene.getObjectByName(bone).add(this.muzzle);
    facing.add(scene);
    this.mount.add(facing);
    this.mount.visible = false;
    this.mixer = new THREE.AnimationMixer(scene);
    this.actions = new Map();
    for (const clip of animations) {
      this.actions.set(clip.name.split('|').at(-1), this.mixer.clipAction(clip));
    }
    for (const name of ['Hide', 'Reload', 'Shoot', 'Take']) {
      if (!this.actions.has(name)) throw new Error(`Missing ${name} animation`);
    }
    this.hip = viewPose(config.hip);
    this.aim = viewPose(config.aim);
    this.sprint = config.sprint ? viewPose(config.sprint) : null;
    this.readyPosition = this.hip.position.clone();
    this.readyOrientation = this.hip.orientation.clone();
    this.place(0);
    this.finish = null;
    this.playingActions = new Set();
    this.transition = null;
  }

  resetAmmo() {
    this.ammo = this.config.capacity;
    this.reserve = this.config.reserve;
  }

  place(aimAmount, kick = 0) {
    this.mount.position.lerpVectors(this.readyPosition, this.aim.position, aimAmount);
    this.mount.quaternion.slerpQuaternions(this.readyOrientation, this.aim.orientation, aimAmount);
    this.mount.position.z += kick;
    this.mount.rotateX(kick * 0.65);
  }

  play(name, { loop = false, duration, pose, done = null, blend = 0 } = {}) {
    const action = this.actions.get(name);
    if (!blend) {
      this.mixer.stopAllAction();
      this.playingActions.clear();
      this.transition = null;
    }
    const weights = new Map();
    if (blend) {
      for (const active of this.playingActions) weights.set(active, active.getEffectiveWeight());
    }
    this.finish = done;
    this.action = action;
    // A quick reversal can select a clip that is still fading out. Keep
    // its playhead and take the new blend from the weights of this frame.
    if (!(weights.get(action) > 0)) {
      action.reset().setEffectiveTimeScale(1);
      action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
      action.clampWhenFinished = true;
      if (duration) action.setDuration(duration);
      if (pose !== undefined) {
        action.time = pose * action.getClip().duration;
        action.paused = true;
      }
    }
    const initialWeight = weights.size ? (weights.get(action) ?? 0) : 1;
    action.setEffectiveWeight(initialWeight);
    action.play();
    this.playingActions.add(action);
    if (weights.size) {
      weights.set(action, initialWeight);
      this.transition = { weights, duration: blend, elapsed: 0 };
    }
    this.mixer.update(0);
  }

  idle(blend = 0) {
    const hasIdle = this.actions.has('Idle');
    this.play(hasIdle ? 'Idle' : 'Take', { pose: hasIdle ? 0 : 1, blend });
  }

  update(dt) {
    const fade = this.transition;
    if (fade) {
      fade.elapsed = Math.min(fade.elapsed + dt, fade.duration);
      const progress = THREE.MathUtils.smoothstep(fade.elapsed, 0, fade.duration);
      for (const [action, weight] of fade.weights) {
        action.setEffectiveWeight(THREE.MathUtils.lerp(weight, Number(action === this.action), progress));
        if (fade.elapsed === fade.duration && action !== this.action) {
          action.stop();
          this.playingActions.delete(action);
        }
      }
      if (fade.elapsed === fade.duration) this.transition = null;
    }
    this.mixer.update(dt);
    if (this.finish && this.action.paused && !this.transition) {
      const finish = this.finish;
      this.finish = null;
      finish();
    }
  }
}

export function createWeaponLoader(camera, anisotropy) {
  const loader = new GLTFLoader();
  loader.register(parser => ({
    name: 'RooftopSurvivalRifleNormal',
    loadTexture(index) {
      const rifle = parser.json.materials?.find(material => material.name === configs[0].finish.name);
      if (index !== rifle?.normalTexture?.index || typeof createImageBitmap !== 'function') return null;
      const image = parser.json.images[parser.json.textures[index].source];
      if (image.bufferView === undefined) return null;

      // Decode this unusually large embedded image directly instead of fetching a temporary blob URL.
      // Its fixed 4K square source exceeds the size needed by the first-person view.
      return parser.getDependency('bufferView', image.bufferView)
        .then(buffer => createImageBitmap(new Blob([buffer], { type: image.mimeType }), {
          colorSpaceConversion: 'none',
          premultiplyAlpha: 'none',
          resizeWidth: 2048,
          resizeHeight: 2048,
          resizeQuality: 'high',
        }))
        .then(bitmap => {
          const texture = new THREE.Texture(bitmap);
          texture.flipY = false;
          texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
          texture.needsUpdate = true;
          parser.associations.set(texture, { textures: index });
          return texture;
        })
        .catch(() => parser.loadTexture(index));
    },
  }));
  const weapons = [];
  return async function loadWeapons() {
    const results = await Promise.allSettled(configs.map(async (config, index) => {
      if (weapons[index]) return;
      try {
        const weapon = new Weapon(config, await loader.loadAsync(config.url), anisotropy);
        weapon.mount.traverse(node => { node.layers.mask = camera.layers.mask; });
        camera.add(weapon.mount);
        weapons[index] = weapon;
      } catch (error) {
        throw new Error(`Could not load ${config.file}.`, { cause: error });
      }
    }));
    const errors = results.filter(result => result.status === 'rejected');
    if (errors.length) throw new Error(errors.map(result => result.reason.message).join(' '));
    return weapons;
  };
}
