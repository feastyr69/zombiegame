import * as THREE from 'three';
import { cityViewDistance, loadCity } from './city.js';
import { createDaylight } from './daylight.js';
import { createFrameEffects } from './frame-effects.js';
import { createMuzzleFlash } from './muzzle-flash.js';
import { createPlayer } from './player.js';
import { PlayerFeel, sprintSpeed } from './player-feel.js';
import { PlayerVitals } from './player-vitals.js';
import { createVitalsAudio } from './vitals-audio.js';
import { createWeaponAudio } from './weapon-audio.js';
import { createFootsteps, queueFootsteps } from './footstep-audio.js';
import { createWeaponLoader } from './weapons.js';
import './style.css';

const worldFov = { ready: 62, sprint: 66, aim: 38 };
const weaponFov = { ready: 57, aim: 50 };
const sprintBlend = 0.12;
const renderScales = [1, 0.85, 0.7];
const viewLayer = 1;

const elements = Object.fromEntries(
  ['viewport', 'menu', 'title', 'message', 'start', 'lighting', 'hud', 'weapon', 'magazine', 'reserve',
    'action', 'hits', 'reticle', 'stamina', 'stamina-status', 'practice', 'leave', 'mode-title',
    'wave-status', 'survival-score', 'target-score', 'remaining', 'reset-hint', 'health-panel',
    'health-value', 'health', 'damage'].map(id => [id, document.getElementById(id)]),
);

function createRenderer() {
  try {
    return new THREE.WebGLRenderer({ antialias: true, alpha: false });
  } catch {
    elements.message.textContent = 'This range needs a desktop browser with WebGL 2 enabled.';
    return null;
  }
}

const renderer = createRenderer();
if (renderer) startRange(renderer);

function startRange(renderer) {
  const audio = createWeaponAudio();
  const playVitals = createVitalsAudio(audio);
  queueFootsteps(audio);
  const playFootstep = createFootsteps(audio);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(worldFov.ready, 1, 0.04, cityViewDistance);
  camera.rotation.order = 'YXZ';

  const viewCamera = new THREE.PerspectiveCamera(weaponFov.ready, 1, 0.01, 12);
  viewCamera.layers.set(viewLayer);
  // The parent camera includes both caster layers, while the world camera only draws the city.
  const shadowCamera = new THREE.ArrayCamera([camera]);
  shadowCamera.layers.enable(viewLayer);
  scene.add(viewCamera);
  const weaponLights = new THREE.Group();
  for (const [position, color, intensity] of [
    [[-0.55, 0.85, 0.95], 0xffefe2, 2.3],
    [[0.65, 0.55, -1.2], 0xa6c7f3, 1.1],
  ]) {
    const light = new THREE.DirectionalLight(color, intensity);
    light.layers.set(viewLayer);
    light.position.fromArray(position);
    light.target.position.set(0, -0.2, -0.55);
    weaponLights.add(light, light.target);
  }
  const weaponBounce = new THREE.HemisphereLight(0xdbe5ef, 0xb8a696, 0.45);
  weaponBounce.layers.set(viewLayer);
  weaponLights.add(weaponBounce);
  weaponLights.visible = false;
  viewCamera.add(weaponLights);
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const loadWeapons = createWeaponLoader(viewCamera, Math.min(anisotropy, 16));
  const muzzleFlash = createMuzzleFlash(scene, viewLayer);
  const frameEffects = createFrameEffects(renderer);
  let editingLighting = false;
  const daylight = createDaylight(renderer, scene, camera, viewLayer, closeLighting);

  function closeLighting() {
    editingLighting = false;
    daylight.gui.hide();
    elements.menu.hidden = false;
    elements.lighting.focus();
  }

  elements.lighting.addEventListener('click', () => {
    editingLighting = true;
    elements.menu.hidden = true;
    daylight.gui.show();
    daylight.gui.domElement.querySelector('.title').focus();
  });
  window.addEventListener('keydown', event => {
    if (editingLighting && event.code === 'Escape') closeLighting();
  }, true);

  renderer.setClearColor(0x151515);
  renderer.autoClear = false;
  const cityAnisotropy = THREE.MathUtils.clamp(anisotropy, 1, 8);
  const canvas = renderer.domElement;
  elements.viewport.append(canvas);
  let scaleIndex = 0;
  let sampleTime = 0;
  let sampleFrames = 0;
  let slowWindows = 0;
  const resize = () => {
    scaleIndex = 0;
    sampleTime = sampleFrames = slowWindows = 0;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1));
    renderer.setSize(window.innerWidth, window.innerHeight);
    for (const lens of [camera, viewCamera]) {
      lens.aspect = window.innerWidth / window.innerHeight;
      lens.updateProjectionMatrix();
    }
  };
  window.addEventListener('resize', resize);
  resize();

  const keys = new Set();
  const movementKeys = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
    'KeyC', 'Space', 'KeyR', 'KeyT', 'Digit1', 'Digit2',
  ]);
  const position = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const feet = new THREE.Vector3();
  const listenerForward = new THREE.Vector3();
  const listenerUp = new THREE.Vector3();
  const sway = new THREE.Quaternion();
  const feel = new PlayerFeel();
  const vitals = new PlayerVitals();
  let city;
  let player;
  let weapons;
  let survival;
  let survivalLoad;
  let survivalError;
  let baseReady = false;
  let mode;
  let pendingMode;
  let gameOver = false;
  let damageFlash = 0;
  let activeIndex = 0;
  let started = false;
  let loadingFailed = false;
  let phase = 'idle';
  let firing = false;
  let aiming = false;
  let sprinting = false;
  let jumpRequested = false;
  let footstepDistance = 0;
  let aimAmount = 0;
  let baseFov = worldFov.ready;
  let lookYaw = 0;
  let lookPitch = 0;
  let hitTime = 0;
  let headshotMarker = false;
  let lastTime;

  const current = () => weapons[activeIndex];
  const playing = () => document.pointerLockElement === canvas && !document.hidden;
  const crouched = () => keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight');
  const available = () => ['idle', 'sprintStart', 'sprint', 'sprintEnd'].includes(phase);
  const leavingSprint = () => phase.startsWith('sprint') || current().transition ? sprintBlend : 0;

  function applyAim(amount) {
    aimAmount = amount;
    camera.fov = THREE.MathUtils.lerp(baseFov, worldFov.aim, amount);
    viewCamera.fov = THREE.MathUtils.lerp(weaponFov.ready, weaponFov.aim, amount);
    camera.updateProjectionMatrix();
    viewCamera.updateProjectionMatrix();
    elements.reticle.style.setProperty('--aim-amount', amount);
  }

  function applyCameraPose() {
    player.getEyePosition(eye);
    feel.applyCamera(camera, eye, lookYaw, lookPitch, aimAmount, mode === 'survival' ? vitals : undefined);
  }

  function updateStaminaHUD() {
    const value = Math.round(feel.stamina * 100);
    if (elements.stamina.value !== value) elements.stamina.value = value;
    elements['stamina-status'].toggleAttribute('hidden', !feel.exhausted);
  }

  function updateHUD() {
    const weapon = current();
    elements.weapon.textContent = weapon.config.name;
    elements.magazine.textContent = weapon.ammo;
    elements.reserve.textContent = ` / ${weapon.reserve}`;
    elements.hits.textContent = `${city.targets.score} / ${city.targets.targetCount}`;
    elements.action.textContent = phase === 'reload' ? 'Reloading…' :
      weapon.ammo === 0 ? (weapon.reserve ? 'R  Reload' : mode === 'survival' ? 'Out of ammo' : 'T  Refill ammo') : '';
    elements.reticle.classList.toggle('hit', hitTime > 0);
    elements.reticle.classList.toggle('headshot', hitTime > 0 && headshotMarker);
  }

  function updateSurvivalHUD() {
    const health = String(survival.health);
    const remaining = String(survival.remaining);
    const status = survival.rest > 0 ? `Resupply · Next wave in ${Math.ceil(survival.rest)}s` : `Wave ${Math.max(1, survival.wave)}`;
    if (elements['health-value'].textContent !== health) {
      elements['health-value'].textContent = health;
      elements.health.value = survival.health;
    }
    if (elements.remaining.textContent !== remaining) elements.remaining.textContent = remaining;
    if (elements['wave-status'].textContent !== status) elements['wave-status'].textContent = status;
    elements.damage.style.setProperty('--damage', damageFlash.toFixed(3));
  }

  function idle(blend = 0) {
    phase = 'idle';
    current().idle(blend);
    updateHUD();
  }

  function take() {
    phase = 'switch';
    current().mount.visible = true;
    current().play('Take', { done: idle });
    updateHUD();
  }

  function equip(index) {
    if (index === activeIndex || !available()) return;
    const previous = current();
    const blend = leavingSprint();
    phase = 'switch';
    previous.play('Hide', {
      blend,
      done() {
        previous.mount.visible = false;
        activeIndex = index;
        take();
      },
    });
  }

  function reload() {
    const weapon = current();
    if (!available() || weapon.ammo === weapon.config.capacity || !weapon.reserve) return;
    const duration = weapon.config.reloadDuration ?? weapon.actions.get('Reload').getClip().duration;
    const blend = leavingSprint();
    phase = 'reload';
    weapon.play('Reload', {
      blend,
      duration,
      done() {
        const transferred = Math.min(weapon.reserve, weapon.config.capacity - weapon.ammo);
        weapon.ammo += transferred;
        weapon.reserve -= transferred;
        idle();
      },
    });
    audio.play(weapon.config.name, 'reload', duration);
    updateHUD();
  }

  function fire() {
    const weapon = current();
    if (!available() || sprinting || !weapon.ammo) return;
    const blend = leavingSprint();
    phase = 'shoot';
    weapon.ammo--;
    audio.play(weapon.config.name, 'fire');
    const hit = mode === 'survival' ? survival.fire(camera, weapon.config.automatic ? 34 : 25) : city.targets.fire(camera);
    if (hit) {
      headshotMarker = hit === 'head';
      hitTime = headshotMarker ? 0.22 : 0.16;
    }
    feel.fire(weapon.config.recoil, mode === 'survival' ? vitals.stress : 0);
    weapon.play('Shoot', { duration: weapon.config.interval, blend, done: idle });
    muzzleFlash.fire(weapon);
    updateHUD();
  }

  function reset() {
    if (mode !== 'practice' || phase !== 'idle') return;
    city.targets.reset();
    for (const weapon of weapons) weapon.resetAmmo();
    feel.refillStamina();
    updateStaminaHUD();
    hitTime = 0;
    headshotMarker = false;
    updateHUD();
  }

  function updateSprint() {
    const weapon = current();
    if (!available() || !weapon.actions.has('Run')) return;
    if (sprinting && (phase === 'idle' || phase === 'sprintEnd')) {
      phase = 'sprintStart';
      weapon.play('RunStart', { duration: 0.32, blend: sprintBlend, done() {
        phase = 'sprint';
        weapon.play('Run', { loop: true, blend: sprintBlend });
      } });
    } else if (!sprinting && (phase === 'sprintStart' || phase === 'sprint')) {
      phase = 'sprintEnd';
      weapon.play('RunEnd', { duration: 0.28, blend: sprintBlend, done: () => idle(sprintBlend) });
    }
  }

  function update(dt) {
    const duck = player.setCrouched(crouched(), dt);
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const strafe = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const shiftHeld = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const jump = jumpRequested && !duck;
    const wantsSprint = shiftHeld && forward > 0 && !duck && !aiming && available() &&
      !feel.exhausted && player.grounded && !jump;
    const ads = aiming && (phase === 'idle' || phase === 'shoot');
    const speed = duck ? 1.9 : wantsSprint ? sprintSpeed : ads ? 2.4 : 3.8;
    direction.set(strafe, 0, -forward).normalize()
      .applyAxisAngle(THREE.Object3D.DEFAULT_UP, lookYaw).multiplyScalar(speed);
    if (dt > 0) {
      const groundAcceleration = direction.lengthSq() > 0 ? 12 : 18;
      const acceleration = player.grounded ? groundAcceleration : 4;
      velocity.lerp(direction, 1 - Math.exp(-acceleration * dt));
      if (velocity.lengthSq() < 0.000001) velocity.set(0, 0, 0);
      const distance = player.move(velocity, dt, jump);
      jumpRequested = false;
      sprinting = feel.update(dt, { distance, grounded: player.grounded, sprint: wantsSprint, shiftHeld, crouched: duck });
      if (player.grounded && distance / dt > 0.3) {
        const stride = duck ? 0.85 : sprinting ? 1.77 : 1.30;
        footstepDistance += distance;
        if (footstepDistance >= stride) {
          footstepDistance %= stride;
          playFootstep(sprinting ? 'run' : 'walk', {
            volume: duck ? 0.13 : sprinting ? 0.36 : 0.29,
            rate: (duck ? 0.8 : 0.93) + Math.random() * 0.16,
          });
        }
      } else {
        footstepDistance = 0;
      }
      updateStaminaHUD();
    }

    const blend = 1 - Math.exp(-14 * dt);
    baseFov = THREE.MathUtils.lerp(baseFov, sprinting ? worldFov.sprint : worldFov.ready, blend);
    const nextAim = THREE.MathUtils.lerp(aimAmount, Number(ads), blend);
    applyAim(nextAim < 0.001 ? 0 : nextAim > 0.999 ? 1 : nextAim);
    applyCameraPose();

    if (mode === 'survival' && dt > 0) {
      player.getFeetPosition(feet);
      listenerForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      listenerUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
      audio.listen(camera.position, listenerForward, listenerUp);
      if (survival.update(dt, feet, eye)) {
        for (const weapon of weapons) weapon.reserve = weapon.config.reserve;
        updateHUD();
      }
      damageFlash = Math.max(Math.min(0.92, survival.damage / 24), damageFlash - dt * 1.65);
      updateSurvivalHUD();
      if (survival.health <= 0) {
        gameOver = true;
        showPause();
        document.exitPointerLock();
        return;
      }
      vitals.update(dt, {
        effort: feel.runBlend,
        stamina: feel.stamina,
        crouched: duck,
        damage: survival.damage,
        parasiteHit: survival.parasiteHit,
        parasiteThreat: survival.getParasiteThreat(camera, eye),
      });
      applyCameraPose();
      playVitals(vitals);
    }

    updateSprint();
    const weapon = current();
    const sprintPose = sprinting ? weapon.sprint : null;
    const ready = sprintPose ?? weapon.hip;
    position.copy(ready.position);
    const roll = feel.applyWeapon(position, sprintPose);
    sway.set(0, 0, Math.sin(roll / 2), Math.cos(roll / 2)).premultiply(ready.orientation);
    weapon.readyPosition.lerp(position, blend);
    weapon.readyOrientation.slerp(sway, blend);
    weapon.place(aimAmount, feel.kick.value);
    weapon.update(dt);
    if (firing && current().config.automatic) fire();
    if (hitTime > 0) {
      hitTime -= dt;
      if (hitTime <= 0) {
        headshotMarker = false;
        elements.reticle.classList.remove('hit', 'headshot');
      }
    }
  }

  function clearInput() {
    sampleTime = sampleFrames = slowWindows = 0;
    keys.clear();
    firing = false;
    aiming = false;
    sprinting = false;
    jumpRequested = false;
    footstepDistance = 0;
    velocity.set(0, 0, 0);
    feel.clearMotion();
    lastTime = undefined;
  }

  function showPause() {
    clearInput();
    audio.setPlaying(false);
    baseFov = worldFov.ready;
    applyAim(0);
    if (started) {
      applyCameraPose();
      const weapon = current();
      weapon.readyPosition.copy(weapon.hip.position);
      weapon.readyOrientation.copy(weapon.hip.orientation);
      weapon.place(0);
      renderer.shadowMap.needsUpdate = true;
    }
    elements.hud.hidden = true;
    elements.menu.hidden = editingLighting;
    if (gameOver) {
      elements.title.textContent = 'Overrun';
      elements.message.textContent = `Reached wave ${survival.wave} · ${survival.kills} infected cleared`;
      elements.start.textContent = 'Restart Survival';
    } else if (started) {
      elements.title.textContent = 'Paused';
      elements.message.textContent = 'Resume to return to the city.';
      elements.start.textContent = mode === 'survival' ? 'Resume Survival' : 'Resume Range';
    }
    if (started) elements.start.disabled = false;
    elements.leave.hidden = !started;
    elements.practice.hidden = started;
  }

  function placePlayer(collision, spawn = city.spawn) {
    player = createPlayer({ collision, bounds: city.bounds, spawn });
    player.getEyePosition(camera.position);
    camera.lookAt(city.targets.firstCenter);
    lookYaw = camera.rotation.y;
    lookPitch = camera.rotation.x;
  }

  function startSession(nextMode) {
    clearInput();
    vitals.reset();
    mode = nextMode;
    started = true;
    gameOver = false;
    activeIndex = 0;
    hitTime = damageFlash = 0;
    headshotMarker = false;
    feel.refillStamina();
    updateStaminaHUD();
    survival?.reset();
    city.targets.reset();
    const inSurvival = mode === 'survival';
    city.targets.setVisible(!inSurvival);
    const collision = inSurvival ? city.collision : city.practiceCollision;
    placePlayer(collision, inSurvival ? city.survivalSpawn : city.spawn);
    muzzleFlash.setCollision(collision);
    for (const weapon of weapons) {
      weapon.resetAmmo();
      weapon.mount.visible = false;
      weapon.readyPosition.copy(weapon.hip.position);
      weapon.readyOrientation.copy(weapon.hip.orientation);
      weapon.place(0);
    }
    elements['mode-title'].textContent = inSurvival ? 'Survival' : 'Practice range';
    for (const id of ['wave-status', 'survival-score', 'health-panel']) elements[id].hidden = !inSurvival;
    for (const id of ['target-score', 'reset-hint']) elements[id].hidden = inSurvival;
    if (inSurvival) updateSurvivalHUD();
    else elements.damage.style.removeProperty('--damage');
    take();
  }

  document.addEventListener('pointerlockchange', () => {
    if (!playing()) {
      showPause();
      return;
    }
    if (!started || gameOver) startSession(pendingMode);
    elements.menu.hidden = true;
    elements.hud.hidden = false;
    audio.setPlaying(true);
  });
  window.addEventListener('blur', () => {
    if (document.pointerLockElement === canvas) {
      showPause();
      document.exitPointerLock();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (started || document.pointerLockElement === canvas)) {
      showPause();
      if (document.pointerLockElement === canvas) document.exitPointerLock();
    }
  });
  const lockError = () => {
    elements.message.textContent = 'Mouse capture was blocked. Click to try again.';
  };
  document.addEventListener('pointerlockerror', lockError);

  window.addEventListener('keydown', event => {
    if (!playing() || !movementKeys.has(event.code)) return;
    event.preventDefault();
    keys.add(event.code);
    if (event.repeat) return;
    switch (event.code) {
      case 'Space': jumpRequested = true; break;
      case 'KeyR': reload(); break;
      case 'Digit1': equip(0); break;
      case 'Digit2': equip(1); break;
      case 'KeyT': reset(); break;
    }
  });
  window.addEventListener('keyup', event => keys.delete(event.code));
  document.addEventListener('mousemove', event => {
    if (!playing()) return;
    const sensitivity = THREE.MathUtils.lerp(0.0021, 0.00135, aimAmount);
    lookYaw -= event.movementX * sensitivity;
    lookPitch = THREE.MathUtils.clamp(lookPitch - event.movementY * sensitivity, -1.48, 1.48);
    applyCameraPose();
  });
  canvas.addEventListener('mousedown', event => {
    if (!playing()) return;
    if (event.button === 0) {
      firing = true;
      fire();
    }
    if (event.button === 2) aiming = true;
  });
  window.addEventListener('mouseup', event => {
    if (event.button === 0) firing = false;
    if (event.button === 2) aiming = false;
  });
  canvas.addEventListener('contextmenu', event => event.preventDefault());

  async function load() {
    loadingFailed = false;
    elements.start.disabled = true;
    elements.practice.disabled = true;
    elements.message.textContent = 'Loading the city, rifle, and pistol…';
    const results = await Promise.allSettled([
      city ?? loadCity(scene, cityAnisotropy).then(loaded => {
        city = loaded;
        daylight.setCity(city);
        muzzleFlash.setCollision(city.practiceCollision);
        elements.lighting.disabled = false;
        placePlayer(city.practiceCollision);
      }),
      weapons ?? loadWeapons().then(loaded => {
        weapons = loaded;
        daylight.setWeapons(weapons);
      }),
      muzzleFlash.load,
    ]);
    const errors = results.filter(result => result.status === 'rejected');
    if (errors.length) {
      loadingFailed = true;
      elements.message.textContent = errors.map(result => result.reason.message).join(' ');
      elements.start.textContent = 'Retry loading';
      elements.start.disabled = false;
    } else {
      baseReady = true;
      showMainMenu();
      void preloadSurvival();
    }
  }

  function showMainMenu() {
    elements.title.textContent = 'Rooftop Survival';
    elements.start.disabled = !baseReady || (!survival && !survivalError);
    elements.start.textContent = survivalError ? 'Retry Survival loading' : survival ? 'Start Survival' : 'Loading Survival…';
    elements.message.textContent = survivalError ?? (survival ? 'Listen for movement above the street.' : 'Loading the infected. Practice Range is ready.');
    elements.practice.hidden = false;
    elements.practice.disabled = !baseReady;
    elements.leave.hidden = true;
    elements.menu.hidden = editingLighting;
  }

  function preloadSurvival() {
    if (survivalLoad || survival) return survivalLoad;
    survivalError = undefined;
    survivalLoad = import('./survival.js').then(({ loadSurvival }) =>
      loadSurvival({ scene, city, audio, anisotropy: cityAnisotropy }))
      .then(loaded => { survival = loaded; })
      .catch(error => { survivalError = error.message; })
      .finally(() => {
        survivalLoad = undefined;
        if (!started) showMainMenu();
      });
    if (!started) showMainMenu();
    return survivalLoad;
  }

  function requestPlay(nextMode) {
    pendingMode = nextMode;
    audio.unlock();
    try {
      if (canvas.requestPointerLock) canvas.requestPointerLock()?.catch(lockError);
      else lockError();
    } catch {
      lockError();
    }
  }

  elements.start.addEventListener('click', () => {
    if (loadingFailed) void load();
    else if (!started && !survival) void preloadSurvival();
    else requestPlay(mode ?? 'survival');
  });
  elements.practice.addEventListener('click', () => requestPlay('practice'));
  elements.leave.addEventListener('click', () => {
    started = false;
    gameOver = false;
    mode = undefined;
    survival?.reset();
    city.targets.reset();
    city.targets.setVisible(true);
    for (const weapon of weapons) weapon.mount.visible = false;
    placePlayer(city.practiceCollision);
    renderer.shadowMap.needsUpdate = true;
    showMainMenu();
  });

  function trackFrameTime(elapsed) {
    if (elapsed <= 0 || scaleIndex === renderScales.length - 1) return;
    sampleTime += elapsed;
    sampleFrames++;
    if (sampleTime < 1000) return;
    const fps = sampleFrames * 1000 / sampleTime;
    sampleTime = sampleFrames = 0;
    slowWindows = fps < 59 ? slowWindows + 1 : 0;
    if (slowWindows < 2) return;
    slowWindows = 0;
    scaleIndex++;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1) * renderScales[scaleIndex]);
  }

  renderer.setAnimationLoop(now => {
    const elapsed = lastTime === undefined ? 0 : now - lastTime;
    lastTime = now;
    const active = playing() && started && !gameOver;
    if (active) {
      trackFrameTime(elapsed);
      update(Math.min(elapsed / 1000, 0.05));
    }
    // The ArrayCamera updates its own matrices, not those of its world subcamera.
    camera.updateMatrixWorld();
    viewCamera.position.copy(camera.position);
    viewCamera.quaternion.copy(camera.quaternion);
    muzzleFlash.update(now, viewCamera, active);
    daylight.updateEnvironment();
    daylight.renderAtmosphere();
    shadowCamera.position.copy(camera.position);
    shadowCamera.quaternion.copy(camera.quaternion);
    shadowCamera.projectionMatrix.copy(camera.projectionMatrix);
    shadowCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    if (active) renderer.shadowMap.needsUpdate = true;
    frameEffects?.begin();
    renderer.clear();
    // Skip environment sampling on the city materials. The weapon pass uses the sky probe.
    const environment = scene.environment;
    scene.environment = null;
    try {
      muzzleFlash.setViewPass(false);
      renderer.render(scene, shadowCamera);
    } finally {
      scene.environment = environment;
    }
    frameEffects?.focusWorld(aimAmount);
    renderer.clearDepth();
    weaponLights.visible = true;
    try {
      muzzleFlash.setViewPass(true);
      renderer.render(scene, viewCamera);
    } finally {
      weaponLights.visible = false;
    }
    frameEffects?.end();
  });

  void load();
}
