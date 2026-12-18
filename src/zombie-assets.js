import {
  AnimationClip, AnimationMixer, Box3, Group, LoopOnce, LoopRepeat, MathUtils,
  MeshStandardMaterial, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack,
} from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

import parasiteUrl from '../models/zombie/Parasite L Starkie.fbx?url';
import warzombieUrl from '../models/zombie/Warzombie F Pedroso.fbx?url';
import yakuUrl from '../models/zombie/Yaku J Ignite.fbx?url';
import girlUrl from '../models/zombie/Zombiegirl W Kurniawan.fbx?url';
import copUrl from '../models/zombie/copzombie_l_actisdato.fbx?url';
import jump1Url from '../models/zombie/anims/jump1.fbx?url';
import jump3Url from '../models/zombie/anims/jump3.fbx?url';
import jump4Url from '../models/zombie/anims/jump4.fbx?url';
import runUrl from '../models/zombie/anims/zombie run.fbx?url';
import crawlUrl from '../models/zombie/anims/zombie crawl.fbx?url';
import attackUrl from '../models/zombie/anims/zombie attack.fbx?url';
import biteUrl from '../models/zombie/anims/zombie biting (2).fbx?url';
import deathUrl from '../models/zombie/anims/zombie death.fbx?url';
import fallUrl from '../models/zombie/anims/zombie dying.fbx?url';

const models = {
  parasite: { url: parasiteUrl, height: 2.28 },
  warzombie: { url: warzombieUrl, height: 1.91 },
  yaku: { url: yakuUrl, height: 1.84 },
  girl: { url: girlUrl, height: 1.76 },
  cop: { url: copUrl, height: 1.89 },
};

const actions = {
  run: { url: runUrl, loop: true },
  crawl: { url: crawlUrl, loop: true },
  attack: { url: attackUrl, start: 0.42, end: 1.53 },
  bite: { url: biteUrl, start: 0.42, end: 1.33 },
  death: { url: deathUrl },
  collapse: { url: fallUrl, end: 2.34 },
  trip: { url: fallUrl, end: 1.16 },
  lowDeath: { url: deathUrl, start: 1.42 },
  takeoffLow: { url: jump1Url, start: 0.38, end: 0.72, drop: true },
  dropLow: { url: jump1Url, start: 0.72, end: 1.34, drop: true },
  landLow: { url: jump1Url, start: 1.34, end: 1.97, drop: true },
  takeoffHeavy: { url: jump3Url, start: 1.16, end: 1.53, drop: true },
  dropHeavy: { url: jump3Url, start: 1.53, end: 2.02, drop: true },
  landHeavy: { url: jump3Url, start: 2.02, end: 2.49, drop: true },
  takeoffQuick: { url: jump4Url, end: 0.13, drop: true },
  dropQuick: { url: jump4Url, start: 0.13, end: 0.77, drop: true },
  landQuick: { url: jump4Url, start: 0.77, drop: true },
};

const footfalls = {
  run: [0.16, 0.66],
  crawl: [0.2, 0.7],
};

const canonicalName = name => name.replace(/^mixamorig\d*:*/i, '');

function primaryBones(model, rename = false) {
  const bones = new Map();
  model.traverse(node => {
    if (!node.isBone) return;
    const name = canonicalName(node.name);
    if (node.parent?.isBone && canonicalName(node.parent.name) === name) return;
    bones.set(name, node);
  });
  if (rename) {
    // Several skins bind to identically named child bones at zero offset.
    // Drive their common parent so body, eyes and clothing follow together.
    for (const [name, bone] of bones) bone.name = 'Actor' + name;
  }
  return bones;
}

function sourceSamples(model) {
  const clip = model.animations[0];
  if (!clip?.duration) throw new Error('Animation has no playable frames.');
  const bones = primaryBones(model);
  const bindPose = new Map(Array.from(bones, ([name, bone]) => [name, bone.quaternion.clone()]));
  const hip = bones.get('Hips');
  const hipHeight = hip.position.y;
  const feet = ['LeftToeBase', 'RightToeBase'].map(name => bones.get(name));
  const mixer = new AnimationMixer(model);
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();

  const count = Math.ceil(clip.duration * 30) + 1;
  const frames = [];
  for (let i = 0; i < count; i++) {
    const time = clip.duration * i / (count - 1);
    mixer.setTime(time);
    model.updateMatrixWorld(true);
    frames.push({
      time,
      hip: hip.position.y,
      foot: Math.min(feet[0].matrixWorld.elements[13], feet[1].matrixWorld.elements[13]),
      rotations: new Map(Array.from(bones, ([name, bone]) => [name, bone.quaternion.clone()])),
    });
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(model);
  return { frames, bindPose, hipHeight, duration: clip.duration };
}

function retarget(name, recipe, source, target) {
  const start = recipe.start ?? 0;
  const end = recipe.end ?? source.duration;
  const count = Math.ceil((end - start) * 30) + 1;
  const times = [];
  const hips = [];
  const rotations = new Map();
  for (const [boneName, bone] of target) {
    const bind = source.bindPose.get(boneName);
    if (bind) rotations.set(boneName, {
      offset: bone.quaternion.clone().multiply(bind.clone().invert()),
      values: [],
    });
  }
  const hip = target.get('Hips');
  const ratio = hip.position.y / source.hipHeight;
  const pose = new Quaternion();
  for (let i = 0; i < count; i++) {
    const time = (end - start) * i / (count - 1);
    const sample = (start + time) / source.duration * (source.frames.length - 1);
    const left = source.frames[Math.min(Math.floor(sample), source.frames.length - 1)];
    const right = source.frames[Math.min(Math.ceil(sample), source.frames.length - 1)];
    const alpha = sample % 1;
    const groundOffset = recipe.drop ? Math.max(0, MathUtils.lerp(left.foot, right.foot, alpha)) : 0;
    times.push(time);
    hips.push(hip.position.x, (MathUtils.lerp(left.hip, right.hip, alpha) - groundOffset) * ratio, hip.position.z);
    for (const [boneName, rotation] of rotations) {
      pose.copy(left.rotations.get(boneName)).slerp(right.rotations.get(boneName), alpha);
      pose.premultiply(rotation.offset).normalize();
      rotation.values.push(pose.x, pose.y, pose.z, pose.w);
    }
  }
  const tracks = [new VectorKeyframeTrack('ActorHips.position', times, hips)];
  for (const [bone, rotation] of rotations) {
    tracks.push(new QuaternionKeyframeTrack('Actor' + bone + '.quaternion', times, rotation.values));
  }
  return new AnimationClip(name, end - start, tracks);
}

function prepareModel(model, height, anisotropy) {
  const bounds = new Box3().setFromObject(model, true);
  const scale = height / (bounds.max.y - bounds.min.y);
  model.scale.multiplyScalar(scale);
  model.position.y -= bounds.min.y * scale;
  model.animations = [];
  const materials = new Map();
  const prepare = source => {
    if (materials.has(source)) return materials.get(source);
    const material = new MeshStandardMaterial({
      color: source.map ? 0xffffff : source.color,
      map: source.map,
      normalMap: source.normalMap,
      roughness: 0.84,
      metalness: 0,
      transparent: source.transparent,
      opacity: source.opacity,
      side: source.side,
      alphaMap: source.alphaMap,
      alphaTest: source.transparent && source.opacity >= 0.95 ? 0.25 : source.alphaTest,
    });
    if (material.map) material.map.anisotropy = anisotropy;
    materials.set(source, material);
    source.dispose();
    return material;
  };
  model.traverse(node => {
    if (!node.isSkinnedMesh) return;
    node.material = Array.isArray(node.material) ? node.material.map(prepare) : prepare(node.material);
    node.frustumCulled = false;
    node.castShadow = node.receiveShadow = true;
  });
  return primaryBones(model, true);
}

export async function loadZombieAssets(anisotropy, prepareActor, onProgress = () => {}) {
  const loader = new FBXLoader();
  const sourceUrls = [...new Set(Object.values(actions).map(action => action.url))];
  const total = sourceUrls.length + Object.keys(models).length;
  let completed = 0;
  const load = async (url, name) => {
    try {
      const result = await loader.loadAsync(url);
      onProgress(++completed, total);
      return result;
    } catch (cause) {
      throw new Error('Could not load zombie asset ' + name + '.', { cause });
    }
  };
  const [sources, templates] = await Promise.all([
    Promise.all(sourceUrls.map(async url => [url, sourceSamples(await load(url, url.split('/').at(-1)))])),
    Promise.all(Object.entries(models).map(async ([name, spec]) => [name, await load(spec.url, name)])),
  ]);
  const sampled = new Map(sources);
  const rigs = new Map(templates.map(([name, model]) => {
    const target = prepareModel(model, models[name].height, anisotropy);
    prepareActor?.(model);
    const clips = Object.entries(actions).map(([key, recipe]) =>
      retarget(key, recipe, sampled.get(recipe.url), target));
    return [name, { model, clips }];
  }));

  return {
    height(name) { return models[name].height; },
    create(name) {
      const rig = rigs.get(name);
      const root = new Group();
      const model = clone(rig.model);
      root.add(model);
      const mixer = new AnimationMixer(model);
      const clips = new Map(rig.clips.map(clip => [clip.name, mixer.clipAction(clip)]));
      const bones = new Map();
      model.traverse(node => {
        if (node.isBone && node.name.startsWith('Actor')) bones.set(node.name.slice(5), node);
      });
      let active;
      let transition;
      let fadeMaterials;
      return {
        root,
        bones,
        height: models[name].height,
        play(key, { fade = 0.12, duration } = {}) {
          const next = clips.get(key);
          if (next === active) return next.getClip().duration / next.getEffectiveTimeScale();
          const loop = actions[key].loop;
          const weights = new Map([...clips.values()].filter(action => action.isScheduled())
            .map(action => [action, action.getEffectiveWeight()]));
          next.reset().setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
          next.clampWhenFinished = true;
          if (duration) next.setDuration(duration);
          next.setEffectiveWeight(weights.get(next) ?? (weights.size && fade ? 0 : 1)).play();
          active = next;
          transition = weights.size && fade ? { weights, fade, elapsed: 0 } : undefined;
          if (!transition) for (const other of weights.keys()) if (other !== next) other.stop();
          mixer.update(0);
          return duration ?? next.getClip().duration;
        },
        update(dt, rate = 1) {
          if (transition) {
            transition.elapsed += dt;
            const weight = MathUtils.smoothstep(transition.elapsed, 0, transition.fade);
            for (const [action, start] of transition.weights) {
              if (action !== active) action.setEffectiveWeight(start * (1 - weight));
              if (action !== active && weight >= 1) action.stop();
            }
            active.setEffectiveWeight(MathUtils.lerp(transition.weights.get(active) ?? 0, 1, weight));
            if (weight >= 1) transition = undefined;
          }
          const clip = active?.getClip();
          const beats = footfalls[clip?.name];
          const previous = active?.time ?? 0;
          if (beats) active.setEffectiveTimeScale(rate);
          mixer.update(dt);
          if (!beats || rate <= 0) return false;
          const end = previous + dt * rate;
          return beats.some(phase => {
            const beat = phase * clip.duration;
            return (beat > previous && beat <= end) || beat + clip.duration <= end;
          });
        },
        fade(amount) {
          if (!fadeMaterials) {
            fadeMaterials = new Map();
            const cloneMaterial = source => {
              if (fadeMaterials.has(source)) return fadeMaterials.get(source);
              const material = source.clone();
              material.transparent = true;
              material.depthWrite = false;
              fadeMaterials.set(source, material);
              return material;
            };
            model.traverse(mesh => {
              if (!mesh.isSkinnedMesh) return;
              mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cloneMaterial) : cloneMaterial(mesh.material);
              mesh.castShadow = false;
            });
            prepareActor?.(model);
          }
          for (const [source, material] of fadeMaterials) {
            material.opacity = source.opacity * amount;
            material.alphaTest = source.alphaTest * amount;
          }
        },
        dispose() {
          if (fadeMaterials) for (const material of fadeMaterials.values()) material.dispose();
          mixer.stopAllAction();
          mixer.uncacheRoot(model);
          root.removeFromParent();
        },
      };
    },
  };
}
