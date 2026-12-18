import { MathUtils, Raycaster, Vector2, Vector3 } from 'three';
import { loadZombieAssets } from './zombie-assets.js';
import { createZombieNavigation, dropPosition } from './zombie-navigation.js';
import { createLandingDust } from './zombie-dust.js';
import { createZombieBlood } from './zombie-blood.js';
import { createZombieContactShadow } from './zombie-contact-shadow.js';
import { createFootsteps } from './footstep-audio.js';
import scaryOne from '../sounds/zombies/scary_zombie_noise.mp3?url';
import scaryTwo from '../sounds/zombies/scary_zombie_noise_2.mp3?url';
import scaryThree from '../sounds/zombies/zombie_noise_3.mp3?url';
import parasiteVoice from '../sounds/zombies/parasite_noise.mp3?url';
import hurtOne from '../sounds/zombies/zombie_hurt1.mp3?url';
import hurtTwo from '../sounds/zombies/zombie_hurt2.mp3?url';
import heavyHurt from '../sounds/zombies/big_zombie_hurt.mp3?url';
import headshotUrl from '../sounds/zombies/zombie_headshot_hit.mp3?url';
import parasiteHeadshotOne from '../sounds/zombies/big_zombie_headshot_2.mp3?url';
import parasiteHeadshotTwo from '../sounds/zombies/big_zombie_headshot_3.mp3?url';
import impactUrl from '../sounds/bullet_hit_zombie_.mp3?url';
import landingUrl from '../sounds/zombies/landing.wav?url';

const regular = ['yaku', 'girl', 'cop'];
const shambler = { health: 98, run: 3.5, reach: 1.56, damage: 14, legLimit: 29, attack: 0.61 };
const types = {
  parasite: { health: 240, run: 3.2, reach: 1.8, damage: 32, legLimit: 70, attack: 0.66 },
  warzombie: { health: 84, run: 4.25, reach: 1.65, damage: 19, legLimit: 26, attack: 0.56 },
};
const groans = [scaryOne, scaryTwo, scaryThree].map(url => ({ url }));
const parasiteGroans = [{ url: parasiteVoice }, ...groans];
const hurts = [hurtOne, hurtTwo].map(url => ({ url }));
const parasiteHurts = [{ url: heavyHurt }, ...hurts];
const impact = { url: impactUrl };
const headshotImpact = { url: headshotUrl };
const parasiteHeadshots = [parasiteHeadshotOne, parasiteHeadshotTwo].map(url => ({ url }));
const landing = { url: landingUrl };
const roofSpeed = 3.7;
const corpseFadeTime = 3;
const zones = [
  ['Head', 'HeadTop_End', 0.112, 'head'],
  ['Hips', 'Spine2', 0.215, 'body'],
  ['Spine2', 'Neck', 0.19, 'body'],
  ['LeftArm', 'LeftForeArm', 0.083, 'body'], ['RightArm', 'RightForeArm', 0.083, 'body'],
  ['LeftForeArm', 'LeftHand', 0.066, 'body'], ['RightForeArm', 'RightHand', 0.066, 'body'],
  ['LeftUpLeg', 'LeftLeg', 0.104, 'leg'], ['RightUpLeg', 'RightLeg', 0.104, 'leg'],
  ['LeftLeg', 'LeftFoot', 0.083, 'leg'], ['RightLeg', 'RightFoot', 0.083, 'leg'],
];

const flatDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export function loadSurvivalAssets({ audio, anisotropy, prepareActor, onProgress }) {
  for (const cue of new Set([...parasiteGroans, ...parasiteHurts, impact, headshotImpact, ...parasiteHeadshots, landing])) {
    audio.queue(cue);
  }
  return loadZombieAssets(anisotropy, prepareActor, onProgress);
}

export function createMapSurvival(map, assets, audio) {
  return createSurvival(map.root, map, createZombieNavigation(map), assets, audio);
}

export function createSurvival(scene, city, navigation, assets, audio) {
  const random = Math.random;
  const dust = createLandingDust(scene);
  const blood = createZombieBlood(scene, city.collision);
  const footstep = createFootsteps(audio);
  const voiceBags = new Map();
  const zombies = [];
  const corpses = [];
  const queued = [];
  const reserved = new Set();
  const raycaster = new Raycaster();
  const reticle = new Vector2();
  const from = new Vector3();
  const to = new Vector3();
  const target = new Vector3();
  const step = new Vector3();
  const steering = new Vector3();
  const rayPoint = new Vector3();
  const segmentPoint = new Vector3();
  const woundNormal = new Vector3();
  let wave = 0;
  let health = 100;
  let kills = 0;
  let rest = 0;
  let clock = 0;
  let nextSpawn = 0;
  let regularIndex = 0;
  let stagedCount = 0;
  let previousVoice;
  let nextVoice = 0;
  let lastLane;
  let damage = 0;
  let parasiteHit = false;
  let parasiteHeadshotIndex = Math.floor(random() * parasiteHeadshots.length);

  function beginWave() {
    wave++;
    const count = Math.min(4 + (wave - 1) * 2, 20);
    if (wave >= 2) queued.push('warzombie');
    if (wave >= 3) queued.splice(1, 0, 'parasite');
    while (queued.length < count) {
      const slot = queued.length;
      if (wave >= 4 && slot % 7 === 4) queued.push('warzombie');
      else if (wave >= 6 && slot % 9 === 7) queued.push('parasite');
      else queued.push(regular[regularIndex++ % regular.length]);
    }
    nextSpawn = 0.28;
  }

  function disposeZombie(zombie) {
    zombie.contactShadow?.dispose();
    zombie.actor.dispose();
  }

  function reset() {
    for (const zombie of new Set([...zombies, ...corpses])) disposeZombie(zombie);
    zombies.length = corpses.length = queued.length = 0;
    reserved.clear();
    dust.clear();
    blood.clear();
    voiceBags.clear();
    previousVoice = undefined;
    nextVoice = 0;
    parasiteHeadshotIndex = Math.floor(random() * parasiteHeadshots.length);
    audio.clearSpatial();
    wave = kills = rest = damage = regularIndex = stagedCount = clock = 0;
    parasiteHit = false;
    health = 100;
    lastLane = undefined;
  }

  function playVoice(zombie, eye, hurt = false, volume = 0.7) {
    if (clock < nextVoice || clock < zombie.voiceReady) return;
    const heavy = zombie.name === 'parasite';
    const pool = hurt ? (heavy ? parasiteHurts : hurts) : (heavy ? parasiteGroans : groans);
    let bag = voiceBags.get(pool);
    if (!bag?.some(cue => cue !== previousVoice)) {
      bag = [...pool];
      voiceBags.set(pool, bag);
    }
    const choices = bag.filter(cue => cue !== previousVoice);
    const cue = choices[Math.floor(random() * choices.length)];
    from.copy(zombie.actor.root.position).y += zombie.crawl ? 0.38 : zombie.actor.height * 0.87;
    const rate = (heavy ? 0.78 : 0.93) + random() * 0.23;
    const duration = audio.playAt(cue, from, {
      muffled: navigation.occluded(eye, from), volume, rate, attack: hurt ? 0.07 : 0.20,
    });
    if (!duration) return;
    bag.splice(bag.indexOf(cue), 1);
    previousVoice = cue;
    nextVoice = clock + duration + 0.55 + random() * 0.5;
    zombie.voiceReady = clock + duration + 0.45;
  }

  function spawnHidden(eye, point, height) {
    to.subVectors(point, eye).setY(0).normalize();
    for (const fraction of [0.08, 0.40, 0.68, 0.98]) {
      for (const side of [-0.39, 0, 0.39]) {
        from.copy(point).y += height * fraction;
        from.x += to.z * side;
        from.z -= to.x * side;
        if (!navigation.occluded(eye, from)) return false;
      }
    }
    return true;
  }

  function spawn(feet, eye) {
    const name = queued[0];
    const actorHeight = assets.height(name);
    const lanes = navigation.lanes.filter(lane => {
      if (reserved.has(lane) || feet.distanceTo(lane.street) < 4.25) return false;
      if (zombies.some(zombie => zombie.actor.root.position.distanceTo(lane.street) < 1.5)) return false;
      return spawnHidden(eye, lane.staging, actorHeight);
    });
    if (!lanes.length) return false;
    const draw = lane => {
      let concealedDrop = 0;
      if (!lane.walkIn) {
        dropPosition(from, lane, 0.65).y += 0.85;
        if (navigation.occluded(eye, from)) concealedDrop = 9;
      }
      return flatDistance(feet, lane.street) + concealedDrop + (lastLane === lane ? 10 : 0) + random() * 5;
    };
    const lane = lanes.map(lane => ({ lane, score: draw(lane) })).sort((a, b) => a.score - b.score)[0].lane;
    queued.shift();
    const stats = types[name] ?? shambler;
    const actor = assets.create(name);
    const drop = name === 'parasite' ? 'Heavy' : stagedCount % 4 === 2 ? 'Low' : 'Quick';
    const zombie = {
      actor, name, stats, lane, drop, crawl: false, state: lane.walkIn ? 'hunt' : 'roof',
      health: stats.health, legDamage: 0, time: 0,
      flight: lane.walkIn ? 0 : Math.sqrt((lane.lip.y - lane.street.y) * 2 / 12.5),
      roofTime: lane.walkIn ? 0 : flatDistance(lane.staging, lane.lip) / roofSpeed, recovery: 0, stun: 0, nextStun: 0,
      voiceReady: 0, voiceTime: 2.6 + random() * 3.5,
      facing: lane.walkIn ? 0 : Math.atan2(lane.street.x - lane.lip.x, lane.street.z - lane.lip.z),
      speed: 0, replan: 0, path: [], flank: stagedCount % 2 ? 1 : -1,
    };
    stagedCount++;
    actor.root.position.copy(lane.staging);
    actor.root.rotation.y = zombie.facing;
    scene.add(actor.root);
    if (city.indoor) zombie.contactShadow = createZombieContactShadow(scene, city.collision);
    actor.play('run', { fade: 0 });
    playVoice(zombie, eye, false, 1.15);
    zombies.push(zombie);
    if (!lane.walkIn) reserved.add(lane);
    lastLane = lane;
    return true;
  }

  function die(zombie) {
    if (zombie.state === 'dead') return;
    reserved.delete(zombie.lane);
    zombie.state = 'dead';
    zombie.time = 0;
    zombie.deathDuration = zombie.actor.play(zombie.crawl ? 'lowDeath' : zombie.name === 'warzombie' ? 'collapse' : 'death');
    corpses.push(zombie);
  }

  function landed(zombie) {
    reserved.delete(zombie.lane);
    const { actor, lane, name, drop } = zombie;
    actor.root.position.copy(lane.street);
    dust.spawn(lane.street, name === 'parasite');
    audio.playAt(landing, lane.street, {
      rate: name === 'parasite' ? 0.73 : 0.97 + random() * 0.13,
      volume: name === 'parasite' ? 1.35 : 0.82,
    });
    if (zombie.health <= 0) {
      die(zombie);
      return;
    }
    zombie.state = 'land';
    zombie.time = 0;
    zombie.recovery = drop === 'Low' ? 0.32 : drop === 'Heavy' ? 0.37 : 0.24;
    zombie.speed = Math.min(zombie.stats.run, 3.5);
    actor.play('land' + drop, { fade: 0.08, duration: zombie.recovery });
  }

  function updateEntry(zombie) {
    const { actor, lane } = zombie;
    if (zombie.state === 'roof') {
      const progress = MathUtils.clamp(1 - zombie.time / zombie.roofTime, 0, 1) * (lane.runway.length - 1);
      const index = Math.floor(progress);
      actor.root.position.lerpVectors(lane.runway[index], lane.runway[Math.ceil(progress)], progress - index);
      if (!zombie.preparing && zombie.time >= zombie.roofTime - 0.14) {
        zombie.preparing = true;
        actor.play('takeoff' + zombie.drop, { duration: 0.14, fade: 0.07 });
      }
      if (zombie.time < zombie.roofTime) return roofSpeed / 2.9;
      zombie.state = 'air';
      zombie.time -= zombie.roofTime;
      actor.play('drop' + zombie.drop, { fade: 0.07, duration: zombie.flight });
    }
    const t = Math.min(1, zombie.time / zombie.flight);
    dropPosition(actor.root.position, lane, t);
    if (t >= 1) landed(zombie);
    return 0;
  }

  function canAttack(zombie, feet, eye, approach = 0) {
    const { actor, stats } = zombie;
    const position = actor.root.position;
    const y = feet.y - position.y;
    if (y > (zombie.crawl ? 0.40 : 1.05) || y < -0.9 || flatDistance(position, feet) > (zombie.crawl ? 1.06 : stats.reach) + approach) return false;
    const toward = Math.atan2(feet.x - position.x, feet.z - position.z);
    const difference = Math.atan2(Math.sin(toward - zombie.facing), Math.cos(toward - zombie.facing));
    if (Math.abs(difference) > 0.82) return false;
    from.copy(position).y += zombie.crawl ? 0.33 : actor.height * 0.65;
    to.copy(feet).y = zombie.crawl ? feet.y + 0.25 : MathUtils.lerp(feet.y, eye.y, 0.59);
    return !navigation.occluded(from, to);
  }

  function face(zombie, x, z, dt) {
    const angle = Math.atan2(x, z);
    const delta = Math.atan2(Math.sin(angle - zombie.facing), Math.cos(angle - zombie.facing));
    const limit = (zombie.crawl ? 3.5 : zombie.name === 'parasite' ? 3.0 : 7.5) * dt;
    zombie.facing += MathUtils.clamp(delta, -limit, limit);
    zombie.actor.root.rotation.y = zombie.facing;
  }

  function updateAttack(zombie, dt, feet, eye) {
    const position = zombie.actor.root.position;
    if (!zombie.contacted) {
      face(zombie, feet.x - position.x, feet.z - position.z, dt);
      if (!zombie.crawl && zombie.lunge > 0 && flatDistance(position, feet) > 0.76) {
        const travel = Math.min(dt * 2.5, zombie.lunge);
        zombie.lunge -= travel;
        tryStep(zombie, travel);
      }
    }
    if (!zombie.contacted && zombie.time >= zombie.contact) {
      zombie.contacted = true;
      if (canAttack(zombie, feet, eye) && health > 0) {
        const strike = zombie.crawl ? Math.min(12, zombie.stats.damage) : zombie.stats.damage;
        damage += Math.min(strike, health);
        health = Math.max(0, health - strike);
        if (zombie.name === 'parasite') parasiteHit = true;
      }
    }
    if (zombie.time >= zombie.attackTime) {
      zombie.state = 'hunt';
      zombie.time = 0;
      zombie.recovery = zombie.crawl ? 0.20 : zombie.name === 'warzombie' ? 0.12 : 0.16;
      zombie.actor.play(zombie.crawl ? 'crawl' : 'run', { fade: 0.10 });
    }
  }

  function tryStep(zombie, distance) {
    const position = zombie.actor.root.position;
    const floor = navigation.ground(position.x + Math.sin(zombie.facing) * distance,
      position.z + Math.cos(zombie.facing) * distance, position.y);
    if (floor && Math.abs(floor.y - position.y) <= 0.27 && navigation.clear(floor, zombie.actor.height)) {
      position.copy(floor);
    }
  }

  function hunt(zombie, dt, feet, eye) {
    const { actor, name, stats } = zombie;
    const position = actor.root.position;
    const distance = flatDistance(position, feet);
    zombie.recovery = Math.max(0, zombie.recovery - dt);
    const reach = zombie.crawl ? 1.06 : stats.reach;
    const approach = zombie.crawl ? 0 : 0.24;
    if (distance <= reach + approach) {
      face(zombie, feet.x - position.x, feet.z - position.z, dt);
      if (!zombie.recovery && canAttack(zombie, feet, eye, approach)) {
        zombie.state = 'attack';
        zombie.time = 0;
        zombie.contacted = false;
        zombie.attackTime = zombie.crawl ? 0.73 : stats.attack;
        zombie.contact = zombie.attackTime * (zombie.crawl ? 0.48 : 0.60);
        zombie.lunge = zombie.crawl ? 0 : 0.32;
        actor.play(zombie.crawl ? 'bite' : 'attack', { duration: zombie.attackTime, fade: 0.08 });
        playVoice(zombie, eye, false, 0.78);
        return 0;
      }
    }

    const bodyHeight = zombie.crawl ? 0.60 : actor.height;
    const gait = zombie.crawl ? 'crawl' : 'run';
    const pace = zombie.crawl ? 0.75 : stats.run;
    target.copy(feet);
    if (name === 'warzombie' && distance > 3.1 && distance < 9) {
      const x = feet.x - position.x;
      const z = feet.z - position.z;
      const side = Math.min(2.25, distance * 0.4) * zombie.flank / distance;
      target.x += z * side;
      target.z -= x * side;
      const flank = navigation.nearest(target, 1.65);
      target.copy(flank ? flank.point : feet);
    }

    zombie.replan -= dt;
    if (zombie.replan <= 0) {
      zombie.replan = 0.42 + random() * 0.18;
      zombie.direct = position.distanceTo(target) < 14 && navigation.canWalk(position, target, bodyHeight);
      zombie.path = zombie.direct ? [] : navigation.route(position, target);
    }
    while (zombie.path.length && position.distanceTo(zombie.path[0]) < (city.floorsAt ? 0.23 : 0.38)) zombie.path.shift();
    const goal = zombie.path[0] ?? target;
    steering.subVectors(goal, position);
    steering.y = 0;
    if (steering.lengthSq() > 0.0001) steering.normalize();
    for (const other of zombies) {
      if (other === zombie || !['hunt', 'attack', 'land'].includes(other.state)) continue;
      const next = other.actor.root.position;
      const spacing = flatDistance(position, next);
      if (spacing > 0.001 && spacing < 0.90 && Math.abs(position.y - next.y) < 0.8) {
        const weight = (0.90 - spacing) * 1.05 / spacing;
        steering.x += (position.x - next.x) * weight;
        steering.z += (position.z - next.z) * weight;
      }
    }
    steering.clampLength(0, 1);
    zombie.stun = Math.max(0, zombie.stun - dt);
    const desired = (distance > reach * 0.68 || Math.abs(position.y - feet.y) > 0.65) ? pace * (zombie.stun > 0 ? 0.62 : 1) : 0;
    zombie.speed = MathUtils.lerp(zombie.speed, desired, 1 - Math.exp(-8.5 * dt));
    const travel = Math.min(flatDistance(position, goal), zombie.speed * dt);
    let moved = 0;
    if (travel > 0.0005) {
      from.copy(position).addScaledVector(steering, travel);
      let floor = navigation.ground(from.x, from.z, position.y);
      if (!floor || Math.abs(floor.y - position.y) > 0.38 || !navigation.clear(floor, bodyHeight)) {
        step.subVectors(goal, position).setY(0).normalize();
        from.copy(position).addScaledVector(step, travel);
        floor = navigation.ground(from.x, from.z, position.y);
        if (floor && (Math.abs(floor.y - position.y) > 0.38 || !navigation.clear(floor, bodyHeight))) floor = undefined;
      }
      if (floor) {
        moved = flatDistance(position, floor);
        face(zombie, floor.x - position.x, floor.z - position.z, dt);
        position.copy(floor);
      } else {
        zombie.replan = 0;
      }
    }
    actor.play(gait);
    zombie.voiceTime -= dt;
    if (zombie.voiceTime <= 0) {
      zombie.voiceTime = 2.7 + random() * 4.6;
      playVoice(zombie, eye);
    }
    return MathUtils.clamp(moved / dt / (zombie.crawl ? 0.56 : 2.9), 0, 2.2);
  }

  function updateZombie(zombie, dt, feet, eye) {
    if (zombie.state === 'dead') return;
    zombie.time += dt;
    let rate = 0;
    if (zombie.state === 'roof' || zombie.state === 'air') rate = updateEntry(zombie);
    else if (zombie.state === 'land' || zombie.state === 'collapse') {
      if (zombie.state === 'land' && zombie.time < zombie.recovery * 0.55) {
        tryStep(zombie, dt * zombie.speed * (1 - zombie.time / zombie.recovery) * 0.6);
      }
      if (zombie.time >= zombie.recovery) {
        zombie.state = 'hunt';
        zombie.time = 0;
        zombie.recovery = 0;
        zombie.actor.play(zombie.crawl ? 'crawl' : 'run', { fade: 0.10 });
      }
    } else if (zombie.state === 'hunt') rate = hunt(zombie, dt, feet, eye);
    else if (zombie.state === 'attack') updateAttack(zombie, dt, feet, eye);
    if (zombie.actor.update(dt, rate)) {
      const gait = zombie.crawl && zombie.state !== 'roof' ? 'crawl' : 'run';
      const position = zombie.actor.root.position;
      from.copy(position).y += 0.14;
      footstep(gait, {
        muffled: navigation.occluded(eye, from),
        volume: gait === 'crawl' ? 0.19 : zombie.name === 'parasite' ? 0.55 : 0.46,
        rate: (zombie.name === 'parasite' ? 0.76 : 0.90) + random() * 0.19,
      }, position);
    }
  }

  function update(dt, feet, eye) {
    if (dt <= 0 || health <= 0) return false;
    damage = 0;
    parasiteHit = false;
    clock += dt;
    let resupply = false;
    if (!wave) beginWave();
    if (rest > 0) {
      rest = Math.max(0, rest - dt);
      if (!rest) beginWave();
    } else {
      nextSpawn -= dt;
      const cap = Math.min(8, 4 + Math.floor((wave - 1) / 2));
      if (queued.length && zombies.length < cap && nextSpawn <= 0) {
        nextSpawn = spawn(feet, eye) ? Math.max(0.68, 1.65 - wave * 0.13) : 0.32;
      }
    }
    for (const zombie of zombies) {
      updateZombie(zombie, dt, feet, eye);
      zombie.contactShadow?.update(zombie.actor.root.position);
    }
    for (let i = zombies.length - 1; i >= 0; i--) if (zombies[i].state === 'dead') zombies.splice(i, 1);
    for (let i = corpses.length - 1; i >= 0; i--) {
      const corpse = corpses[i];
      const animationTime = Math.min(dt, Math.max(0, corpse.deathDuration - corpse.time));
      if (animationTime > 0) corpse.actor.update(animationTime);
      corpse.time += dt;
      const fade = (corpse.time - corpse.deathDuration) / corpseFadeTime;
      if (fade >= 1) {
        disposeZombie(corpse);
        corpses.splice(i, 1);
      } else if (fade > 0) {
        corpse.actor.fade(1 - fade);
        corpse.contactShadow?.fade(1 - fade);
      }
    }
    if (!rest && !queued.length && !zombies.length && health > 0) {
      rest = 12;
      health = Math.min(100, health + 30);
      resupply = true;
    }
    dust.update(dt);
    blood.update(dt);
    return resupply;
  }

  function getParasiteThreat(camera, eye) {
    camera.updateMatrixWorld();
    let threat = 0;
    for (const zombie of zombies) {
      if (zombie.name !== 'parasite' || zombie.health <= 0) continue;
      const { actor } = zombie;
      from.copy(actor.root.position).y += zombie.crawl ? 0.38 : actor.height * 0.65;
      const proximity = MathUtils.clamp((12 - from.distanceTo(eye)) / 9, 0, 1);
      if (proximity <= threat) continue;
      to.copy(from).project(camera);
      if (Math.abs(to.x) > 1 || Math.abs(to.y) > 1 || Math.abs(to.z) > 1) continue;
      if (!navigation.occluded(eye, from)) threat = proximity;
    }
    return threat;
  }

  function fire(camera, baseDamage) {
    camera.updateMatrixWorld();
    raycaster.setFromCamera(reticle, camera);
    const ray = raycaster.ray;
    const solid = city.collision.rayIntersect(ray);
    let limit = solid?.distance ?? Infinity;
    let victim;
    let hitZone;
    for (const zombie of zombies) {
      if (zombie.health <= 0) continue;
      const { actor } = zombie;
      from.copy(actor.root.position).y += actor.height * 0.48;
      if (ray.distanceSqToPoint(from) > 1.8 ** 2) continue;
      actor.root.updateMatrixWorld(true);
      for (const [a, b, width, zone] of zones) {
        const first = actor.bones.get(a);
        const second = actor.bones.get(b);
        if (!first || !second) continue;
        from.setFromMatrixPosition(first.matrixWorld);
        to.setFromMatrixPosition(second.matrixWorld);
        const radius = width * actor.height / 1.85;
        const distanceSquared = ray.distanceSqToSegment(from, to, rayPoint, segmentPoint);
        if (distanceSquared >= radius ** 2) continue;
        const depth = Math.max(0, rayPoint.distanceTo(ray.origin) - Math.sqrt(radius ** 2 - distanceSquared));
        if (depth >= limit) continue;
        limit = depth;
        victim = zombie;
        hitZone = zone;
        ray.at(depth, woundNormal).sub(segmentPoint).normalize();
      }
    }
    if (!victim) return null;
    const headshot = hitZone === 'head';
    const parasite = victim.name === 'parasite';
    let strength = baseDamage;
    if (headshot) strength = parasite ? baseDamage * 2.5 : victim.health;
    else if (hitZone === 'leg') strength *= 0.65;
    victim.health = Math.max(0, victim.health - strength);
    ray.at(limit, rayPoint);
    woundNormal.addScaledVector(ray.direction, -0.35).normalize();
    rayPoint.addScaledVector(woundNormal, 0.015);
    blood.burst(rayPoint, woundNormal, headshot || victim.health === 0);
    const cue = parasite ? parasiteHeadshots[parasiteHeadshotIndex] : headshotImpact;
    if (headshot && audio.playAt(cue, rayPoint, { impact: true, rate: 0.94 + random() * 0.12, volume: 1.12 })) {
      if (parasite) parasiteHeadshotIndex = (parasiteHeadshotIndex + 1) % parasiteHeadshots.length;
    } else {
      audio.playAt(impact, rayPoint, { impact: true, rate: 0.88 + random() * 0.24, volume: 0.98 });
    }
    if (!headshot) playVoice(victim, camera.position, true);
    if (victim.health === 0) {
      kills++;
      if (victim.state !== 'air') die(victim);
      return hitZone;
    }
    if (hitZone === 'leg') victim.legDamage += strength;
    if (!victim.crawl && victim.legDamage >= victim.stats.legLimit) {
      victim.crawl = true;
      if (victim.state !== 'air' && victim.state !== 'roof') {
        victim.state = 'collapse';
        victim.time = 0;
        victim.recovery = 0.58;
        victim.actor.play('trip', { fade: 0.15, duration: 0.58 });
      }
    } else if (clock >= victim.nextStun) {
      victim.stun = victim.name === 'parasite' ? 0.07 : 0.12;
      victim.nextStun = clock + 0.48;
    }
    return hitZone;
  }

  return {
    update, fire, reset, getParasiteThreat,
    get wave() { return wave; },
    get health() { return health; },
    get kills() { return kills; },
    get damage() { return damage; },
    get parasiteHit() { return parasiteHit; },
    get rest() { return rest; },
    get remaining() { return queued.length + zombies.filter(zombie => zombie.health > 0).length; },
  };
}
