import { MathUtils, Raycaster, Vector2, Vector3 } from 'three';
import { loadZombieAssets } from './zombie-assets.js';
import { createZombieNavigation, dropPosition } from './zombie-navigation.js';
import { createLandingDust } from './zombie-dust.js';
import groanOne from '../sounds/zombies/groan-1.mp3?url';
import groanTwo from '../sounds/zombies/groan-2.mp3?url';
import groanThree from '../sounds/zombies/groan-3.mp3?url';
import landingUrl from '../sounds/zombies/landing.wav?url';
import stepOne from '../sounds/zombies/step-1.ogg?url';
import stepTwo from '../sounds/zombies/step-2.ogg?url';

const regular = ['yaku', 'girl', 'cop'];
const shambler = { health: 98, walk: 0.84, run: 2.85, reach: 1.15, damage: 14, legLimit: 29 };
const types = {
  parasite: { health: 240, walk: 0.92, run: 2.6, reach: 1.42, damage: 32, legLimit: 70 },
  warzombie: { health: 84, walk: 1.0, run: 4.65, reach: 1.05, damage: 19, legLimit: 26 },
};
const groans = [groanOne, groanTwo, groanThree].map(url => ({ url }));
const steps = [stepOne, stepTwo].map(url => ({ url }));
const landing = { url: landingUrl };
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

export async function loadSurvival({ scene, city, audio, anisotropy }) {
  for (const cue of [...groans, ...steps, landing]) audio.queue(cue);
  const assets = await loadZombieAssets(anisotropy);
  return createSurvival(scene, city, createZombieNavigation(city), assets, audio);
}

export function createSurvival(scene, city, navigation, assets, audio) {
  const random = Math.random;
  const dust = createLandingDust(scene);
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
  let wave = 0;
  let health = 100;
  let kills = 0;
  let rest = 0;
  let clock = 0;
  let nextSpawn = 0;
  let regularIndex = 0;
  let stagedCount = 0;
  let lastLane;
  let damage = 0;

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

  function reset() {
    for (const zombie of new Set([...zombies, ...corpses])) zombie.actor.dispose();
    zombies.length = corpses.length = queued.length = 0;
    reserved.clear();
    dust.clear();
    audio.clearSpatial();
    wave = kills = rest = damage = regularIndex = stagedCount = clock = 0;
    health = 100;
    lastLane = undefined;
  }

  function playVoice(zombie, position, muffled, volume = 0.65) {
    const index = zombie.voice++ % groans.length;
    audio.playAt(groans[index], position, {
      muffled, volume,
      rate: zombie.name === 'parasite' ? 0.68 + random() * 0.10 : 0.94 + random() * 0.19,
    });
  }

  function spawn(feet, eye) {
    const lanes = navigation.lanes.filter(lane => {
      if (reserved.has(lane) || flatDistance(feet, lane.street) < 4.25) return false;
      if (zombies.some(zombie => flatDistance(zombie.actor.root.position, lane.street) < 1.5)) return false;
      from.copy(lane.staging).y += 1.05;
      to.copy(lane.staging).y += 1.9;
      return navigation.occluded(eye, from) && navigation.occluded(eye, to);
    });
    if (!lanes.length) return false;
    const draw = lane => {
      dropPosition(from, lane, 0.65).y += 0.85;
      const concealedDrop = navigation.occluded(eye, from) ? 9 : 0;
      return flatDistance(feet, lane.street) + concealedDrop + (lastLane === lane ? 10 : 0) + random() * 5;
    };
    const lane = lanes.map(lane => ({ lane, score: draw(lane) })).sort((a, b) => a.score - b.score)[0].lane;
    const name = queued.shift();
    const stats = types[name] ?? shambler;
    const actor = assets.create(name);
    const low = name !== 'parasite' && name !== 'warzombie' && stagedCount % 5 === 2;
    const drop = low ? 'Low' : name === 'parasite' || (name !== 'warzombie' && stagedCount % 3 === 2) ? 'Heavy' : 'Quick';
    const zombie = {
      actor, name, stats, lane, drop, crawl: low, state: 'roof',
      health: stats.health, legDamage: 0, time: 0, footsteps: 0,
      flight: Math.sqrt((lane.lip.y - lane.street.y) * 2 / 12.5),
      roofTime: 0.62 + random() * 0.53, recovery: 0, stun: 0,
      voice: stagedCount % groans.length, voiceTime: 3.2 + random() * 3,
      facing: Math.atan2(lane.street.x - lane.lip.x, lane.street.z - lane.lip.z),
      speed: 0, replan: 0, burst: 0, path: [], flank: stagedCount % 2 ? 1 : -1,
    };
    stagedCount++;
    actor.root.position.copy(lane.staging);
    actor.root.rotation.y = zombie.facing;
    actor.root.visible = false;
    scene.add(actor.root);
    actor.play('takeoff' + drop, { fade: 0, frozen: true });
    from.copy(lane.staging).y += 1.22;
    playVoice(zombie, from, true, 1.25);
    zombies.push(zombie);
    reserved.add(lane);
    lastLane = lane;
    return true;
  }

  function die(zombie) {
    if (zombie.state === 'dead') return;
    reserved.delete(zombie.lane);
    zombie.state = 'dead';
    zombie.time = 0;
    zombie.actor.play(zombie.crawl ? 'lowDeath' : zombie.name === 'warzombie' ? 'collapse' : 'death');
    corpses.push(zombie);
    if (corpses.length > 6) corpses.shift().actor.dispose();
  }

  function landed(zombie) {
    reserved.delete(zombie.lane);
    const { actor, lane, name, drop } = zombie;
    actor.root.position.copy(lane.street);
    actor.root.visible = true;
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
    zombie.recovery = drop === 'Low' ? 0.64 : drop === 'Heavy' ? 0.49 : 0.35;
    actor.play('land' + drop, { fade: 0.08, duration: zombie.recovery });
  }

  function updateEntry(zombie, eye) {
    const { actor, lane } = zombie;
    if (zombie.state === 'roof') {
      const approach = MathUtils.smoothstep(zombie.time, 0.1, zombie.roofTime);
      actor.root.position.lerpVectors(lane.staging, lane.lip, approach);
      if (zombie.time < zombie.roofTime - 0.16) return;
      if (!zombie.preparing) {
        zombie.preparing = true;
        actor.play('takeoff' + zombie.drop, { duration: 0.16, fade: 0 });
      }
      if (zombie.time < zombie.roofTime) return;
      zombie.state = 'air';
      zombie.time = 0;
      actor.play('drop' + zombie.drop, { fade: 0.10, duration: zombie.flight });
    }
    const t = Math.min(1, zombie.time / zombie.flight);
    dropPosition(actor.root.position, lane, t);
    from.copy(actor.root.position).y += 0.85;
    if (t >= 0.18 && (!navigation.occluded(eye, from) || t >= 0.44)) actor.root.visible = true;
    if (t >= 1) landed(zombie);
  }

  function canAttack(zombie, feet, eye) {
    const { actor, stats } = zombie;
    const position = actor.root.position;
    const y = feet.y - position.y;
    if (y > (zombie.crawl ? 0.40 : 1.05) || y < -0.9 || flatDistance(position, feet) > stats.reach) return false;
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
    if (zombie.time < zombie.contact * 0.48) face(zombie, feet.x - position.x, feet.z - position.z, dt);
    if (!zombie.contacted && zombie.time >= zombie.contact) {
      zombie.contacted = true;
      if (canAttack(zombie, feet, eye) && health > 0) {
        const strike = zombie.crawl ? Math.min(12, zombie.stats.damage) : zombie.stats.damage;
        damage += Math.min(strike, health);
        health = Math.max(0, health - strike);
      }
    }
    if (zombie.time >= zombie.attackTime) {
      zombie.state = 'hunt';
      zombie.time = 0;
      zombie.recovery = zombie.name === 'warzombie' ? 0.23 : 0.39;
    }
  }

  function hunt(zombie, dt, feet, eye) {
    const { actor, name, stats } = zombie;
    const position = actor.root.position;
    const distance = flatDistance(position, feet);
    zombie.recovery = Math.max(0, zombie.recovery - dt);
    if (distance <= stats.reach * 1.15) {
      face(zombie, feet.x - position.x, feet.z - position.z, dt);
      if (!zombie.recovery && canAttack(zombie, feet, eye)) {
        zombie.state = 'attack';
        zombie.time = 0;
        zombie.contacted = false;
        zombie.attackTime = zombie.crawl ? 1.12 : name === 'parasite' ? 1.38 : name === 'warzombie' ? 0.81 : 1.04;
        zombie.contact = zombie.attackTime * (zombie.crawl ? 0.51 : 0.65);
        actor.play(zombie.crawl ? 'bite' : 'attack', { duration: zombie.attackTime, fade: 0.13 });
        from.copy(position).y += zombie.crawl ? 0.32 : actor.height * 0.8;
        playVoice(zombie, from, false, 0.6);
        return;
      }
    }

    const bodyHeight = zombie.crawl ? 0.60 : 1.95;
    const rush = name === 'warzombie' ? distance > 2.1 && (clock + zombie.flank * 0.67) % 3.7 < 2.65 :
      name === 'parasite' ? distance > 2.2 && distance < 7.8 && clock % 4.4 < 1.22 : distance < 9 && distance > 2.2;
    const pace = zombie.crawl ? 0.75 : rush ? stats.run : stats.walk;
    target.copy(feet);
    if (name === 'warzombie' && distance > 3.1 && distance < 9 && rush) {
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
      zombie.direct = flatDistance(position, target) < 14 && navigation.canWalk(position, target, bodyHeight);
      zombie.path = zombie.direct ? [] : navigation.route(position, target);
    }
    while (zombie.path.length && flatDistance(position, zombie.path[0]) < 0.38) zombie.path.shift();
    const goal = zombie.path[0] ?? target;
    steering.subVectors(goal, position);
    steering.y = 0;
    if (steering.lengthSq() > 0.0001) steering.normalize();
    for (const other of zombies) {
      if (other === zombie || !['hunt', 'attack', 'land'].includes(other.state)) continue;
      const next = other.actor.root.position;
      const spacing = flatDistance(position, next);
      if (spacing > 0.001 && spacing < 0.90) {
        const weight = (0.90 - spacing) * 1.05 / spacing;
        steering.x += (position.x - next.x) * weight;
        steering.z += (position.z - next.z) * weight;
      }
    }
    steering.clampLength(0, 1);
    zombie.stun = Math.max(0, zombie.stun - dt);
    const desired = distance > stats.reach * 0.82 ? pace * (zombie.stun > 0 ? 0.4 : 1) : 0;
    zombie.speed = MathUtils.lerp(zombie.speed, desired, 1 - Math.exp(-8.5 * dt));
    const travel = Math.min(flatDistance(position, goal), zombie.speed * dt);
    let moved = 0;
    if (travel > 0.0005) {
      from.copy(position).addScaledVector(steering, travel);
      let floor = navigation.ground(from.x, from.z);
      if (!floor || Math.abs(floor.y - position.y) > 0.38 || !navigation.clear(floor, bodyHeight)) {
        step.subVectors(goal, position).setY(0).normalize();
        from.copy(position).addScaledVector(step, travel);
        floor = navigation.ground(from.x, from.z);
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
    const gait = zombie.crawl ? 'crawl' : rush && moved > 0.002 ? 'run' : 'walk';
    actor.play(gait);
    const stride = gait === 'crawl' ? 0.46 : gait === 'run' ? 1.4 : 0.47;
    zombie.footsteps += moved;
    if (zombie.footsteps >= stride) {
      zombie.footsteps %= stride;
      audio.playAt(steps[Math.floor(random() * steps.length)], position, {
        volume: name === 'parasite' ? 0.76 : zombie.crawl ? 0.28 : 0.51,
        muffled: navigation.occluded(eye, position),
        rate: name === 'parasite' ? 0.78 : name === 'warzombie' ? 1.14 : 0.94,
      });
    }
    zombie.voiceTime -= dt;
    if (zombie.voiceTime <= 0) {
      zombie.voiceTime = 3.0 + random() * 4;
      from.copy(position).y += zombie.crawl ? 0.35 : actor.height * 0.87;
      playVoice(zombie, from, navigation.occluded(eye, from));
    }
    return MathUtils.clamp(moved / dt / (gait === 'run' ? 3.3 : gait === 'crawl' ? 0.46 : 0.45), 0.04, 2.15);
  }

  function updateZombie(zombie, dt, feet, eye) {
    if (zombie.state === 'dead') return;
    zombie.time += dt;
    let rate;
    if (zombie.state === 'roof' || zombie.state === 'air') updateEntry(zombie, eye);
    else if (zombie.state === 'land' || zombie.state === 'collapse') {
      if (zombie.time >= zombie.recovery) {
        zombie.state = 'hunt';
        zombie.time = 0;
        zombie.recovery = 0.18;
      }
    } else if (zombie.state === 'hunt') rate = hunt(zombie, dt, feet, eye);
    else if (zombie.state === 'attack') updateAttack(zombie, dt, feet, eye);
    zombie.actor.update(dt, rate);
  }

  function update(dt, feet, eye) {
    if (dt <= 0 || health <= 0) return false;
    damage = 0;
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
        nextSpawn = spawn(feet, eye) ? Math.max(0.95, 2.35 - wave * 0.15) : 0.32;
      }
    }
    for (const zombie of zombies) updateZombie(zombie, dt, feet, eye);
    for (let i = zombies.length - 1; i >= 0; i--) if (zombies[i].state === 'dead') zombies.splice(i, 1);
    for (let i = corpses.length - 1; i >= 0; i--) {
      const corpse = corpses[i];
      corpse.time += dt;
      if (corpse.time > 12) {
        corpse.actor.dispose();
        corpses.splice(i, 1);
      } else if (corpse.time < 3.4) corpse.actor.update(dt);
    }
    if (!rest && !queued.length && !zombies.length && health > 0) {
      rest = 12;
      health = Math.min(100, health + 30);
      resupply = true;
    }
    dust.update(dt);
    return resupply;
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
      if (zombie.health <= 0 || zombie.state === 'roof' || !zombie.actor.root.visible) continue;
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
        const distanceSquared = ray.distanceSqToSegment(from, to, rayPoint);
        if (distanceSquared >= radius ** 2) continue;
        const depth = rayPoint.distanceTo(ray.origin) - Math.sqrt(radius ** 2 - distanceSquared);
        if (depth >= limit) continue;
        limit = depth;
        victim = zombie;
        hitZone = zone;
      }
    }
    if (!victim) return false;
    const strength = baseDamage * (hitZone === 'head' ? 1.9 : hitZone === 'leg' ? 0.65 : 1);
    victim.health = Math.max(0, victim.health - strength);
    if (victim.health === 0) {
      kills++;
      if (victim.state !== 'air') die(victim);
      return true;
    }
    if (hitZone === 'leg') victim.legDamage += strength;
    if (!victim.crawl && victim.legDamage >= victim.stats.legLimit) {
      victim.crawl = true;
      if (victim.state !== 'air') {
        victim.state = 'collapse';
        victim.time = 0;
        victim.recovery = 0.58;
        victim.actor.play('trip', { fade: 0.15, duration: 0.58 });
      }
    } else victim.stun = victim.name === 'parasite' ? 0.09 : 0.24;
    return true;
  }

  return {
    update, fire, reset,
    get wave() { return wave; },
    get health() { return health; },
    get kills() { return kills; },
    get damage() { return damage; },
    get rest() { return rest; },
    get remaining() { return queued.length + zombies.filter(zombie => zombie.health > 0).length; },
  };
}
