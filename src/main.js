import * as THREE from 'three';
import { cityViewDistance, loadCity } from './city.js';
import { createDaylight } from './daylight.js';
import { createFrameEffects } from './frame-effects.js';
import { createGraphicsSettings } from './graphics.js';
import { createMuzzleFlash } from './muzzle-flash.js';
import { createPlayer } from './player.js';
import { PlayerFeel, sprintSpeed } from './player-feel.js';
import { PlayerVitals } from './player-vitals.js';
import { createVitalsAudio } from './vitals-audio.js';
import { createWeaponAudio } from './weapon-audio.js';
import { createFootsteps, queueFootsteps } from './footstep-audio.js';
import { createWeaponLoader } from './weapons.js';
import { createSubwayWeaponLighting } from './subway-weapon-lighting.js';
import { createTouchControls, prefersTouch } from './touch-controls.js';
import { createControlSettings } from './control-settings.js';
import './style.css';

const worldFov = { ready: 62, sprint: 66, aim: 38 };
const weaponFov = { ready: 57, aim: 50 };
const sprintBlend = 0.12;
const viewLayer = 1;

const elements = Object.fromEntries(
  ['viewport', 'loader', 'loader-message', 'loader-progress', 'loader-retry', 'survival-progress', 'map-choice', 'map-select', 'menu', 'title', 'message', 'start', 'hud', 'weapon', 'magazine', 'reserve',
    'action', 'hits', 'reticle', 'stamina', 'stamina-status', 'stamina-panel', 'practice', 'leave',
    'hud-status', 'range-status', 'range-controls', 'wave-status', 'target-score', 'health-panel', 'ammo-panel',
    'health-value', 'health', 'damage', 'graphics', 'graphics-dialog', 'graphics-preset',
    'graphics-description', 'reduced-motion'].map(id => [id, document.getElementById(id)]),
);

function createRenderer() {
  try {
    return new THREE.WebGLRenderer({ antialias: false, alpha: false });
  } catch {
    elements['loader-message'].textContent = 'This game needs a browser with WebGL 2 enabled.';
    document.querySelector('.loader-mark').hidden = true;
    elements['loader-progress'].hidden = true;
    elements.graphics.disabled = true;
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
  scene.add(viewCamera);
  const weaponKey = new THREE.DirectionalLight(0xfff2de, 0.72);
  weaponKey.layers.set(viewLayer);
  weaponKey.target.position.set(0, -0.2, -0.52);
  weaponKey.shadow.mapSize.setScalar(512);
  weaponKey.shadow.autoUpdate = false;
  weaponKey.shadow.bias = -0.00012;
  weaponKey.shadow.normalBias = 0.002;
  Object.assign(weaponKey.shadow.camera, {
    left: -0.8, right: 0.8, bottom: -0.8, top: 0.8, near: 0.05, far: 4,
  });
  weaponKey.shadow.camera.updateProjectionMatrix();
  const viewToLocal = new THREE.Quaternion();
  viewCamera.add(weaponKey, weaponKey.target);
  weaponKey.visible = false;
  const subwayWeaponLighting = createSubwayWeaponLighting(viewCamera, weaponKey);
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const loadWeapons = createWeaponLoader(viewCamera, Math.min(anisotropy, 16));
  const muzzleFlash = createMuzzleFlash(scene, viewLayer);
  const frameEffects = createFrameEffects(renderer);
  const daylight = createDaylight(renderer, scene, camera, viewLayer, () => {});

  renderer.setClearColor(0x151515);
  renderer.autoClear = false;
  const cityAnisotropy = THREE.MathUtils.clamp(anisotropy, 1, 8);
  const canvas = renderer.domElement;
  elements.viewport.append(canvas);
  let scaleIndex = 0;
  let sampleTime = 0;
  let sampleFrames = 0;
  let slowWindows = 0;
  let quality;
  let reducedMotion = false;
  let nextSunShadowUpdate = 0;
  let pixelRatio = 0;
  let renderWidth = 0;
  let renderHeight = 0;
  const updatePixelRatio = () => {
    const nextRatio = Math.min(window.devicePixelRatio || 1, quality.pixelRatioCap) * quality.scales[scaleIndex];
    if (nextRatio === pixelRatio) return;
    pixelRatio = nextRatio;
    renderer.setPixelRatio(pixelRatio);
  };
  const resize = () => {
    scaleIndex = 0;
    sampleTime = sampleFrames = slowWindows = 0;
    updatePixelRatio();
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    if (width !== renderWidth || height !== renderHeight) {
      renderWidth = width;
      renderHeight = height;
      renderer.setSize(width, height);
    }
    for (const lens of [camera, viewCamera]) {
      lens.aspect = width / height;
      lens.updateProjectionMatrix();
    }
  };
  window.addEventListener('resize', resize);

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
  const maps = {
    city: { label: 'Rooftop City', hint: 'Listen for movement above the street.' },
    subway: { label: 'Subway Station', hint: 'Watch the stairs. The infected are coming up from below.' },
  };
  let city;
  let activeMap;
  let survivalAssets;
  let player;
  let weapons;
  let survival;
  let baseReady = false;
  let mode;
  let pendingMode;
  let pendingMap;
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
  let hudWave = 0;
  let waveCue = 0;
  let ammoCue = 0;
  let healthCue = 0;
  let lastTime;

  const current = () => weapons[activeIndex];
  const touchRoot = document.getElementById('touch-controls');
  const controlSettings = createControlSettings(touchRoot);
  const rotatePrompt = document.getElementById('rotate-device');
  const resetButton = document.getElementById('touch-reset');
  const portrait = matchMedia('(orientation: portrait)');
  let touchMode = prefersTouch;
  let touchActive = false;
  const touch = createTouchControls(touchRoot, {
    look: (x, y) => turn(x, y, true),
    fire, reload,
    jump: () => { jumpRequested = true; },
    swap: () => equip(1 - activeIndex),
    pause: showPause,
  });

  function setTouchMode(enabled) {
    touchMode = enabled;
    document.body.classList.toggle('touch-ui', enabled);
    document.getElementById('touch-help').hidden = !enabled;
  }
  setTouchMode(touchMode);
  resetButton.addEventListener('click', () => reset(true));

  const playing = () => !document.hidden && (touchMode
    ? touchActive && !portrait.matches
    : document.pointerLockElement === canvas);
  const crouched = () => touch.state.crouch || keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight');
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
    feel.applyCamera(camera, eye, lookYaw, lookPitch, aimAmount, mode === 'survival' ? vitals : undefined, reducedMotion);
  }

  function updateStaminaHUD() {
    const value = Math.round(feel.stamina * 100);
    if (elements.stamina.value !== value) elements.stamina.value = value;
    elements['stamina-status'].hidden = !feel.exhausted;
    elements['stamina-panel'].hidden = mode === 'survival' && !feel.exhausted && feel.stamina >= 0.25;
  }

  function updateHUD(showAmmo = false) {
    const weapon = current();
    elements.weapon.textContent = weapon.config.name;
    elements.magazine.textContent = weapon.ammo;
    elements.reserve.textContent = ` / ${weapon.reserve}`;
    if (mode === 'practice') elements.hits.textContent = `${city.targets.score} / ${city.targets.targetCount}`;
    elements.action.textContent = phase === 'reload' ? 'Reloading…' :
      weapon.ammo === 0 ? (weapon.reserve ? 'R  Reload' : mode === 'survival' ? 'Out of ammo' : 'T  Refill ammo') : '';
    if (mode === 'survival' && showAmmo) {
      ammoCue = 2;
      elements['ammo-panel'].hidden = false;
    }
  }

  function updateSurvivalHUD(dt = 0) {
    waveCue = Math.max(0, waveCue - dt);
    ammoCue = Math.max(0, ammoCue - dt);
    healthCue = Math.max(0, healthCue - dt);

    const wave = Math.max(1, survival.wave);
    if (wave !== hudWave) {
      hudWave = wave;
      waveCue = 2;
    }
    const resting = survival.rest > 0;
    elements['hud-status'].hidden = !resting && waveCue === 0;
    if (!elements['hud-status'].hidden) {
      const status = resting ? `Resupply · Next wave in ${Math.ceil(survival.rest)}s` : `Wave ${wave}`;
      if (elements['wave-status'].textContent !== status) elements['wave-status'].textContent = status;
    }

    if (dt > 0 && survival.damage > 0) healthCue = 2;
    const health = String(survival.health);
    if (elements['health-value'].textContent !== health) {
      elements['health-value'].textContent = health;
      elements.health.value = survival.health;
    }
    elements['health-panel'].hidden = survival.health > 35 && healthCue === 0;
    elements['ammo-panel'].hidden = ammoCue === 0 && phase !== 'reload' && current().ammo > 0;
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
    updateHUD(true);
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
        if (mode === 'survival') ammoCue = 2;
        idle();
      },
    });
    audio.play(weapon.config.name, 'reload', duration);
    updateHUD(true);
  }

  function fire() {
    const weapon = current();
    if (!available() || sprinting || !weapon.ammo) return;
    const blend = leavingSprint();
    phase = 'shoot';
    weapon.ammo--;
    audio.play(weapon.config.name, 'fire');
    if (mode === 'survival') survival.fire(camera, weapon.config.automatic ? 34 : 25);
    else city.targets.fire(camera);
    feel.fire(weapon.config.recoil, mode === 'survival' ? vitals.stress : 0, aimAmount);
    weapon.play('Shoot', { duration: weapon.config.interval, blend, done: idle });
    muzzleFlash.fire(weapon);
    updateHUD(true);
  }

  function reset(fromMenu = false) {
    if (mode !== 'practice' || (!fromMenu && phase !== 'idle')) return;
    if (fromMenu) {
      startSession('practice');
      return;
    }
    city.targets.reset();
    for (const weapon of weapons) weapon.resetAmmo();
    feel.refillStamina();
    updateStaminaHUD();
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
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS')) - touch.state.y;
    const strafe = Number(keys.has('KeyD')) - Number(keys.has('KeyA')) + touch.state.x;
    const shiftHeld = touch.state.sprint || keys.has('ShiftLeft') || keys.has('ShiftRight');
    const jump = jumpRequested && !duck;
    const aimHeld = aiming || touch.state.aim;
    const wantsSprint = shiftHeld && forward > 0 && !duck && !aimHeld && available() &&
      !feel.exhausted && player.grounded && !jump;
    const ads = aimHeld && (phase === 'idle' || phase === 'shoot');
    const speed = duck ? 1.9 : wantsSprint ? sprintSpeed : ads ? 2.4 : 3.8;
    direction.set(strafe, 0, -forward).clampLength(0, 1)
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
      if (touchMode && controlSettings.vibration && survival.damage > 0) navigator.vibrate?.(45);
      damageFlash = Math.max(Math.min(0.92, survival.damage / 24), damageFlash - dt * 1.65);
      updateSurvivalHUD(dt);
      if (survival.health <= 0) {
        gameOver = true;
        showPause();
        if (document.pointerLockElement === canvas) document.exitPointerLock();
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
    if ((firing || touch.state.fire) && current().config.automatic) fire();
  }

  function clearInput() {
    sampleTime = sampleFrames = slowWindows = 0;
    keys.clear();
    touch.clear();
    firing = false;
    aiming = false;
    sprinting = false;
    jumpRequested = false;
    footstepDistance = 0;
    velocity.set(0, 0, 0);
    feel.clearMotion();
    frameEffects.resetMotion();
    waveCue = ammoCue = healthCue = 0;
    damageFlash = 0;
    lastTime = undefined;
  }

  function showPause() {
    touchActive = false;
    rotatePrompt.hidden = true;
    touchRoot.hidden = true;
    resetButton.hidden = !(touchMode && mode === 'practice' && started);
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
    elements.menu.hidden = false;
    elements['map-choice'].hidden = true;
    if (gameOver) {
      elements.title.textContent = 'Overrun';
      elements.message.textContent = `Reached wave ${survival.wave} · ${survival.kills} infected cleared`;
      elements.start.textContent = 'Restart Survival';
    } else if (started) {
      elements.title.textContent = 'Paused';
      elements.message.textContent = mode === 'survival' ? maps[activeMap].label : 'Practice Range';
      elements.start.textContent = mode === 'survival' ? 'Resume Survival' : 'Resume Range';
    }
    if (started) elements.start.disabled = false;
    elements.leave.hidden = !started;
    elements.practice.hidden = started;
  }

  function placePlayer(map, collision, spawn = map.spawn, lookAt = map.lookAt ?? city.targets.firstCenter) {
    player = createPlayer({ collision, bounds: map.bounds, spawn, fallLimit: map.fallLimit });
    player.getEyePosition(camera.position);
    camera.lookAt(lookAt);
    lookYaw = camera.rotation.y;
    lookPitch = camera.rotation.x;
  }

  function applyWeaponShadowQuality() {
    const shadow = weaponKey.shadow;
    const enabled = quality.hdr || activeMap === 'subway';
    const size = Math.min(quality.hdr ? 512 : 256, renderer.capabilities.maxTextureSize);
    if ((!enabled || shadow.mapSize.x !== size) && shadow.map) {
      shadow.map.dispose();
      shadow.map = null;
    }
    shadow.mapSize.setScalar(size);
    weaponKey.castShadow = enabled;
  }

  function activateMap(id) {
    if (activeMap === id) return;
    if (activeMap) {
      survival?.reset();
      maps[activeMap].world.root.visible = false;
    }
    activeMap = id;
    const { world, game } = maps[id];
    survival = game;
    audio.setSubway(id === 'subway');
    muzzleFlash.setSubway(id === 'subway');
    world.root.visible = true;
    daylight.setCity(world);
    subwayWeaponLighting.setMap(world);
    applyWeaponShadowQuality();
  }

  function startSession(nextMode) {
    clearInput();
    vitals.reset();
    mode = nextMode;
    frameEffects.resetExposure();
    renderer.shadowMap.needsUpdate = true;
    started = true;
    gameOver = false;
    activeIndex = 0;
    hudWave = 0;
    feel.refillStamina();
    updateStaminaHUD();
    const inSurvival = mode === 'survival';
    activateMap(inSurvival ? pendingMap : 'city');
    survival = maps[activeMap].game;
    survival?.reset();
    city.targets.reset();
    city.targets.setVisible(!inSurvival);
    const world = maps[activeMap].world;
    const collision = inSurvival ? world.collision : city.practiceCollision;
    placePlayer(world, world.playerCollision ?? collision, inSurvival ? world.survivalSpawn : world.spawn);
    muzzleFlash.setCollision(collision);
    for (const weapon of weapons) {
      weapon.resetAmmo();
      weapon.mount.visible = false;
      weapon.readyPosition.copy(weapon.hip.position);
      weapon.readyOrientation.copy(weapon.hip.orientation);
      weapon.place(0);
    }
    elements.hud.dataset.mode = mode;
    elements['wave-status'].hidden = !inSurvival;
    for (const id of ['range-status', 'target-score', 'range-controls']) elements[id].hidden = inSurvival;
    if (inSurvival) {
      updateSurvivalHUD();
    } else {
      elements['health-panel'].hidden = true;
      elements['hud-status'].hidden = false;
      elements['ammo-panel'].hidden = false;
      elements.damage.style.removeProperty('--damage');
    }
    take();
  }

  function refreshTouchSession() {
    const rotate = touchActive && portrait.matches;
    rotatePrompt.hidden = !rotate;
    touchRoot.hidden = !touchActive || rotate;
    elements.hud.hidden = rotate;
    audio.setPlaying(!rotate);
    if (rotate) clearInput();
    else lastTime = undefined;
  }

  function enterPlay() {
    if (!started || gameOver) startSession(pendingMode);
    else if (mode === 'survival') updateSurvivalHUD();
    elements.menu.hidden = true;
    elements.hud.hidden = false;
    resetButton.hidden = true;
    if (touchMode) refreshTouchSession();
    else audio.setPlaying(true);
  }

  portrait.addEventListener('change', () => {
    if (touchActive) {
      clearInput();
      refreshTouchSession();
    }
  });

  document.addEventListener('fullscreenchange', () => {
    if (touchActive && !document.fullscreenElement) showPause();
  });

  document.addEventListener('pointerlockchange', () => {
    if (touchMode) return;
    if (playing()) enterPlay();
    else if (started) showPause();
  });

  function pauseOnFocusLoss() {
    if (touchActive || document.pointerLockElement === canvas) showPause();
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }

  window.addEventListener('blur', pauseOnFocusLoss);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseOnFocusLoss();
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
  function turn(x, y, isTouch = false) {
    const lookSpeed = isTouch ? 0.0042 * controlSettings.look / 100 : 0.0021;
    const adsSpeed = isTouch ? 0.0027 * controlSettings.ads / 100 : 0.00135;
    const sensitivity = THREE.MathUtils.lerp(lookSpeed, adsSpeed, aimAmount);
    lookYaw -= x * sensitivity;
    lookPitch = THREE.MathUtils.clamp(lookPitch - y * sensitivity, -1.48, 1.48);
    applyCameraPose();
  }
  document.addEventListener('mousemove', event => {
    if (!touchMode && playing()) turn(event.movementX, event.movementY);
  });
  canvas.addEventListener('mousedown', event => {
    if (touchMode || !playing()) return;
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
    elements.menu.hidden = true;
    elements.loader.hidden = false;
    elements['loader-message'].textContent = 'Preparing the city…';
    elements['loader-progress'].value = 0;
    elements['loader-progress'].hidden = false;
    elements['loader-retry'].hidden = true;
    elements.start.disabled = true;
    elements.practice.disabled = true;
    let completed = 0;
    const step = promise => Promise.resolve(promise).finally(() => { elements['loader-progress'].value = (++completed / 3) * 100; });
    const results = await Promise.allSettled([
      step(city ?? loadCity(scene, cityAnisotropy).then(loaded => {
        city = loaded;
        maps.city.world = city;
        activateMap('city');
        city.targets.setVisible(false);
        muzzleFlash.setCollision(city.practiceCollision);
        placePlayer(city, city.practiceCollision);
      })),
      step(weapons ?? loadWeapons().then(loaded => {
        weapons = loaded;
        daylight.setWeapons(weapons);
      })),
      step(muzzleFlash.load),
    ]);
    const errors = results.filter(result => result.status === 'rejected');
    if (errors.length) {
      loadingFailed = true;
      elements['loader-progress'].hidden = true;
      elements['loader-message'].textContent = errors.map(result => result.reason.message).join(' ');
      elements['loader-retry'].hidden = false;
    } else {
      baseReady = true;
      elements['loader-progress'].value = 100;
      elements.loader.hidden = true;
      showMainMenu();
      void preloadSurvival(elements['map-select'].value);
    }
  }

  elements['loader-retry'].addEventListener('click', () => void load());

  function showMainMenu() {
    const selected = maps[elements['map-select'].value];
    elements.title.textContent = 'Zombie Survival';
    elements['map-choice'].hidden = false;
    elements.start.disabled = !baseReady || Boolean(selected.loading);
    elements.start.textContent = selected.error ? 'Retry loading' : selected.loading ? 'Loading Survival…' : 'Start Survival';
    elements.message.textContent = selected.error ?? (selected.loading ? `Preparing ${selected.label}…` : selected.hint);
    elements['survival-progress'].hidden = !selected.loading;
    elements['survival-progress'].value = selected.progress ?? 0;
    elements.practice.hidden = false;
    elements.practice.disabled = !baseReady;
    elements.leave.hidden = true;
    resetButton.hidden = true;
    elements.menu.hidden = false;
  }

  function preloadSurvival(id) {
    const selected = maps[id];
    if (selected.loading || selected.game) return selected.loading;
    selected.error = undefined;
    if (id === 'subway') void daylight.preloadSubwayEnvironment();
    selected.loading = import('./survival.js').then(({ loadSurvivalAssets, createMapSurvival }) => {
      survivalAssets ??= loadSurvivalAssets({
        audio, anisotropy: cityAnisotropy, prepareActor: daylight.prepareActor,
        onProgress(loaded, total) {
          for (const map of Object.values(maps)) map.progress = loaded / total * 100;
          if (!started) elements['survival-progress'].value = loaded / total * 100;
        },
      }).catch(error => {
        survivalAssets = undefined;
        throw error;
      });
      const world = selected.world ?? import('./subway.js').then(({ loadSubway }) =>
        loadSubway(scene, cityAnisotropy)).then(loaded => {
        loaded.root.visible = false;
        selected.world = loaded;
        return loaded;
      });
      return Promise.allSettled([world, survivalAssets]).then(([map, assets]) => {
        if (map.status === 'rejected') throw map.reason;
        if (assets.status === 'rejected') throw assets.reason;
        selected.game = createMapSurvival(map.value, assets.value, audio);
      });
    }).catch(error => {
      selected.error = error.message;
    }).finally(() => {
      selected.loading = undefined;
      if (!started) showMainMenu();
    });
    if (!started) showMainMenu();
    return selected.loading;
  }

  elements['map-select'].addEventListener('change', () => {
    showMainMenu();
    void preloadSurvival(elements['map-select'].value);
  });

  async function enterFullscreen() {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.();
      if (touchActive) await screen.orientation?.lock?.('landscape');
    } catch {
      // The rotate prompt handles devices that cannot lock orientation.
    }
  }

  for (const button of [elements.start, elements.practice]) {
    button.addEventListener('pointerdown', event => {
      if (event.pointerType === 'touch' || event.pointerType === 'mouse') setTouchMode(event.pointerType === 'touch');
    });
  }

  function requestPlay(nextMode) {
    pendingMode = nextMode;
    pendingMap = started ? activeMap : elements['map-select'].value;
    audio.unlock();
    if (touchMode) {
      touchActive = true;
      void enterFullscreen();
      enterPlay();
      return;
    }
    try {
      if (canvas.requestPointerLock) canvas.requestPointerLock()?.catch(lockError);
      else lockError();
    } catch {
      lockError();
    }
  }

  elements.start.addEventListener('click', () => {
    if (loadingFailed) void load();
    else if (!started && !maps[elements['map-select'].value].game) void preloadSurvival(elements['map-select'].value);
    else requestPlay(mode ?? 'survival');
  });
  elements.practice.addEventListener('click', () => requestPlay('practice'));
  elements.leave.addEventListener('click', () => {
    started = false;
    gameOver = false;
    mode = undefined;
    frameEffects.resetExposure();
    survival?.reset();
    activateMap('city');
    city.targets.reset();
    city.targets.setVisible(false);
    muzzleFlash.setCollision(city.practiceCollision);
    for (const weapon of weapons) weapon.mount.visible = false;
    placePlayer(city, city.practiceCollision);
    renderer.shadowMap.needsUpdate = true;
    showMainMenu();
  });

  function trackFrameTime(elapsed) {
    if (elapsed <= 0 || scaleIndex === quality.scales.length - 1) return;
    sampleTime += elapsed;
    sampleFrames++;
    if (sampleTime < 1000) return;
    const fps = sampleFrames * 1000 / sampleTime;
    sampleTime = sampleFrames = 0;
    slowWindows = fps < 59 ? slowWindows + 1 : 0;
    if (slowWindows < 2) return;
    slowWindows = 0;
    scaleIndex++;
    updatePixelRatio();
  }

  createGraphicsSettings({
    dialog: elements['graphics-dialog'],
    button: elements.graphics,
    preset: elements['graphics-preset'],
    motion: elements['reduced-motion'],
    description: elements['graphics-description'],
    hdrAvailable: frameEffects.hdrAvailable,
    mobile: prefersTouch,
    defaultPreset: prefersTouch ? 'performance' : 'balanced',
    apply(_name, preset, motion) {
      const renderingChanged = quality !== preset;
      reducedMotion = motion;
      if (!renderingChanged) return;
      quality = preset;
      daylight.setQuality(preset);
      frameEffects.setQuality(preset);
      muzzleFlash.setShadowEnabled(preset.hdr);
      applyWeaponShadowQuality();
      nextSunShadowUpdate = 0;
      renderer.shadowMap.needsUpdate = true;
      resize();
    },
  });

  const frame = {};
  renderer.setAnimationLoop(now => {
    const elapsed = lastTime === undefined ? 0 : now - lastTime;
    lastTime = now;
    const active = playing() && started && !gameOver;
    const dt = Math.min(elapsed / 1000, 0.05);
    if (active) {
      trackFrameTime(elapsed);
      update(dt);
    }
    camera.updateMatrixWorld();
    viewCamera.position.copy(camera.position);
    viewCamera.quaternion.copy(camera.quaternion);
    muzzleFlash.update(now, viewCamera, active);
    daylight.prepareSubwayLighting();
    daylight.renderAtmosphere();
    if (renderer.shadowMap.needsUpdate || (active && now >= nextSunShadowUpdate)) {
      daylight.markWorldShadow();
      renderer.shadowMap.needsUpdate = true;
      nextSunShadowUpdate = now + quality.shadowInterval;
    }
    if (muzzleFlash.needsWorldShadow) renderer.shadowMap.needsUpdate = true;
    frame.aim = aimAmount;
    frame.reducedMotion = reducedMotion;
    frame.survival = mode !== 'practice';
    frame.subway = activeMap === 'subway' && mode === 'survival';
    frame.active = active && !gameOver;
    frame.dt = elapsed / 1000;
    frame.sprint = feel.runBlend;
    frame.camera = camera;
    frameEffects.begin();
    renderer.clear();
    muzzleFlash.setViewPass(false);
    renderer.render(scene, camera);
    frameEffects.finishWorld(dt);

    if (started) {
      const blurWeapon = frameEffects.beginWeapon(aimAmount);
      if (maps[activeMap].world.indoor) {
        subwayWeaponLighting.update();
      } else {
        viewToLocal.copy(viewCamera.quaternion).invert();
        weaponKey.position.copy(daylight.sunDirection).applyQuaternion(viewToLocal)
          .multiplyScalar(2.2).add(weaponKey.target.position);
        weaponKey.color.setHex(0xfff2de);
        weaponKey.intensity = 0.72;
        weaponKey.visible = true;
      }
      // Update the small weapon shadow map without rendering the city depth again.
      weaponKey.shadow.needsUpdate = weaponKey.visible && weaponKey.castShadow;
      renderer.shadowMap.needsUpdate = weaponKey.shadow.needsUpdate;
      try {
        muzzleFlash.setViewPass(true);
        renderer.render(scene, viewCamera);
      } finally {
        weaponKey.visible = false;
      }
      if (blurWeapon) frameEffects.endWeapon();
    }
    frameEffects.end(frame);
  });

  void load();
}
