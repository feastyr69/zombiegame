import * as THREE from 'three';
import { cityViewDistance, loadCity } from './city.js';
import { createDaylight } from './daylight.js';
import { createMuzzleFlash } from './muzzle-flash.js';
import { createPlayer } from './player.js';
import { createWeaponAudio } from './weapon-audio.js';
import { createWeaponLoader } from './weapons.js';
import './style.css';

const worldFov = { ready: 62, sprint: 64, aim: 38 };
const weaponFov = { ready: 57, aim: 50 };
const sprintBlend = 0.12;
const renderScales = [1, 0.85, 0.7];
const viewLayer = 1;

const elements = Object.fromEntries(
  ['viewport', 'menu', 'title', 'message', 'start', 'lighting', 'hud', 'weapon', 'magazine', 'reserve',
    'action', 'hits', 'reticle'].map(id => [id, document.getElementById(id)]),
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
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(worldFov.ready, 1, 0.04, cityViewDistance);
  camera.rotation.order = 'YXZ';

  const viewCamera = new THREE.PerspectiveCamera(weaponFov.ready, 1, 0.01, 12);
  viewCamera.layers.set(viewLayer);
  // The parent camera includes both caster layers, while the world camera only draws the city.
  const shadowCamera = new THREE.ArrayCamera([camera]);
  shadowCamera.layers.enable(viewLayer);
  scene.add(viewCamera);
  const loadWeapons = createWeaponLoader(viewCamera);
  const muzzleFlash = createMuzzleFlash(scene, viewLayer);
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
  const cityAnisotropy = THREE.MathUtils.clamp(renderer.capabilities.getMaxAnisotropy(), 1, 8);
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
  const sway = new THREE.Quaternion();
  let city;
  let player;
  let weapons;
  let activeIndex = 0;
  let started = false;
  let loadingFailed = false;
  let phase = 'idle';
  let firing = false;
  let aiming = false;
  let sprinting = false;
  let jumpRequested = false;
  let aimAmount = 0;
  let baseFov = worldFov.ready;
  let stride = 0;
  let hitTime = 0;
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

  function updateHUD() {
    const weapon = current();
    elements.weapon.textContent = weapon.config.name;
    elements.magazine.textContent = weapon.ammo;
    elements.reserve.textContent = ` / ${weapon.reserve}`;
    elements.hits.textContent = `${city.targets.score} / ${city.targets.targetCount}`;
    elements.action.textContent = phase === 'reload' ? 'Reloading…' :
      weapon.ammo === 0 ? (weapon.reserve ? 'R  Reload' : 'T  Refill ammo') : '';
    elements.reticle.classList.toggle('hit', hitTime > 0);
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
    if (city.targets.fire(camera)) hitTime = 0.16;
    weapon.play('Shoot', { duration: weapon.config.interval, blend, done: idle });
    muzzleFlash.fire(weapon);
    updateHUD();
  }

  function reset() {
    if (phase !== 'idle') return;
    city.targets.reset();
    for (const weapon of weapons) weapon.resetAmmo();
    hitTime = 0;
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
    const wantsSprint = forward > 0 && !duck && !aiming && available() &&
      (keys.has('ShiftLeft') || keys.has('ShiftRight'));
    const ads = aiming && (phase === 'idle' || phase === 'shoot');
    const speed = duck ? 1.9 : wantsSprint ? 6 : ads ? 2.4 : 3.8;
    direction.set(strafe, 0, -forward).normalize()
      .applyAxisAngle(THREE.Object3D.DEFAULT_UP, camera.rotation.y).multiplyScalar(speed);
    const distance = player.move(direction, dt, jumpRequested && !duck);
    jumpRequested = false;
    player.getEyePosition(camera.position);
    const blend = 1 - Math.exp(-14 * dt);
    const takingSteps = direction.lengthSq() > 0 && distance > 0.00001 && player.grounded;
    sprinting = wantsSprint && (dt > 0 ? takingSteps : sprinting);
    if (takingSteps) stride = (stride + distance * (sprinting ? 2.25 : 2.05)) % (Math.PI * 2);
    baseFov = THREE.MathUtils.lerp(baseFov, sprinting ? worldFov.sprint : worldFov.ready, blend);
    const nextAim = THREE.MathUtils.lerp(aimAmount, Number(ads), blend);
    applyAim(nextAim < 0.001 ? 0 : nextAim > 0.999 ? 1 : nextAim);

    updateSprint();
    const weapon = current();
    const sprintPose = sprinting ? weapon.sprint : null;
    const ready = sprintPose ?? weapon.hip;
    position.copy(ready.position);
    if (takingSteps && !ads && phase === 'idle') {
      position.x += Math.sin(stride) * (sprintPose ? 0.012 : 0.006);
      position.y += Math.cos(stride * 2) * (sprintPose ? 0.009 : 0.005);
    }
    const roll = sprintPose ? 0.025 * Math.sin(stride) : 0;
    sway.set(0, 0, Math.sin(roll / 2), Math.cos(roll / 2)).premultiply(ready.orientation);
    weapon.readyPosition.lerp(position, blend);
    weapon.readyOrientation.slerp(sway, blend);
    weapon.place(aimAmount);
    weapon.update(dt);
    if (firing && current().config.automatic) fire();
    if (hitTime > 0) {
      hitTime -= dt;
      if (hitTime <= 0) elements.reticle.classList.remove('hit');
    }
  }

  function clearInput() {
    sampleTime = sampleFrames = slowWindows = 0;
    keys.clear();
    firing = false;
    aiming = false;
    sprinting = false;
    jumpRequested = false;
    lastTime = undefined;
  }

  function showPause() {
    clearInput();
    audio.setPlaying(false);
    baseFov = worldFov.ready;
    applyAim(0);
    if (started) {
      current().place(0);
      renderer.shadowMap.needsUpdate = true;
    }
    elements.hud.hidden = true;
    elements.menu.hidden = editingLighting;
    if (started) {
      elements.title.textContent = 'Paused';
      elements.message.textContent = 'Resume to return to the city.';
      elements.start.textContent = 'Resume range';
    }
  }

  document.addEventListener('pointerlockchange', () => {
    if (!playing()) {
      showPause();
      return;
    }
    elements.menu.hidden = true;
    elements.hud.hidden = false;
    audio.setPlaying(true);
    if (!started) {
      started = true;
      take();
    }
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
    const sensitivity = aiming ? 0.00135 : 0.0021;
    camera.rotation.y -= event.movementX * sensitivity;
    camera.rotation.x = THREE.MathUtils.clamp(
      camera.rotation.x - event.movementY * sensitivity, -1.48, 1.48,
    );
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
    elements.message.textContent = 'Loading the city, rifle, and pistol…';
    const results = await Promise.allSettled([
      city ?? loadCity(scene, cityAnisotropy).then(loaded => {
        city = loaded;
        daylight.setCity(city);
        elements.lighting.disabled = false;
        player = createPlayer(city);
        player.getEyePosition(camera.position);
        camera.lookAt(city.targets.firstCenter);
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
    } else {
      elements.message.textContent = 'Find the three targets and try both weapons.';
      elements.start.textContent = 'Start range';
    }
    elements.start.disabled = false;
  }

  elements.start.addEventListener('click', () => {
    if (elements.start.disabled) return;
    if (loadingFailed) {
      void load();
      return;
    }
    audio.unlock();
    try {
      if (canvas.requestPointerLock) canvas.requestPointerLock()?.catch(lockError);
      else lockError();
    } catch {
      lockError();
    }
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
    const active = playing() && started;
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
    renderer.clear();
    // Skip environment sampling on the city materials. The weapon pass uses the sky probe.
    const environment = scene.environment;
    scene.environment = null;
    try {
      renderer.render(scene, shadowCamera);
    } finally {
      scene.environment = environment;
    }
    renderer.clearDepth();
    renderer.render(scene, viewCamera);
  });

  void load();
}
