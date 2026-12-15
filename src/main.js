import * as THREE from 'three';
import { createAimBlur } from './aim-blur.js';
import { bounds, createRange } from './range.js';
import { createWeaponAudio } from './weapon-audio.js';
import { loadWeapons } from './weapons.js';
import './style.css';

const worldFov = { ready: 62, sprint: 64, aim: 38 };
const weaponFov = { ready: 57, aim: 50 };
const sprintBlend = 0.12;

const elements = Object.fromEntries(
  ['viewport', 'menu', 'title', 'message', 'start', 'hud', 'weapon', 'magazine', 'reserve',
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
  const range = createRange(scene);
  const camera = new THREE.PerspectiveCamera(worldFov.ready, 1, 0.04, 85);
  camera.rotation.order = 'YXZ';
  camera.position.set(0, 1.65, 2.5);

  const view = new THREE.Scene();
  const viewCamera = new THREE.PerspectiveCamera(weaponFov.ready, 1, 0.01, 12);
  const keyLight = new THREE.DirectionalLight(0xfff1e3, 2.45);
  keyLight.position.set(-2, 4, 2);
  const fillLight = new THREE.DirectionalLight(0xdce9ff, 0.95);
  fillLight.position.set(3, 1, 2);
  view.add(viewCamera, new THREE.HemisphereLight(0xe8efff, 0x90847a, 2.4), keyLight, fillLight);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.autoClear = false;
  const aimBlur = createAimBlur(renderer);
  const canvas = renderer.domElement;
  elements.viewport.append(canvas);
  const resize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    for (const lens of [camera, viewCamera]) {
      lens.aspect = window.innerWidth / window.innerHeight;
      lens.updateProjectionMatrix();
    }
    aimBlur?.resize(window.innerWidth, window.innerHeight);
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
  let weapons;
  let activeIndex = 0;
  let started = false;
  let loadingFailed = false;
  let phase = 'idle';
  let firing = false;
  let aiming = false;
  let sprinting = false;
  let jumpRequested = false;
  let height = 0;
  let verticalSpeed = 0;
  let eyeHeight = 1.65;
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
    elements.hits.textContent = `${range.score} / 3`;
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
    if (range.fire(camera)) hitTime = 0.16;
    weapon.play('Shoot', { duration: weapon.config.interval, blend, done: idle });
    updateHUD();
  }

  function reset() {
    if (phase !== 'idle') return;
    range.reset();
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
    const duck = crouched();
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const strafe = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const wantsSprint = forward > 0 && !duck && !aiming && available() &&
      (keys.has('ShiftLeft') || keys.has('ShiftRight'));
    const ads = aiming && (phase === 'idle' || phase === 'shoot');
    const speed = duck ? 1.9 : wantsSprint ? 6 : ads ? 2.4 : 3.8;
    direction.set(strafe, 0, -forward).normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, camera.rotation.y);
    const oldX = camera.position.x;
    const oldZ = camera.position.z;
    camera.position.addScaledVector(direction, speed * dt);
    camera.position.x = THREE.MathUtils.clamp(camera.position.x, bounds.left + 0.32, bounds.right - 0.32);
    camera.position.z = THREE.MathUtils.clamp(camera.position.z, bounds.back + 0.32, bounds.front - 0.32);
    const distance = Math.hypot(camera.position.x - oldX, camera.position.z - oldZ);

    if (jumpRequested && height === 0 && !duck) verticalSpeed = 4.1;
    jumpRequested = false;
    if (height > 0 || verticalSpeed > 0) {
      verticalSpeed -= 12 * dt;
      height = Math.max(0, height + verticalSpeed * dt);
      if (!height) verticalSpeed = 0;
    }
    const blend = 1 - Math.exp(-14 * dt);
    eyeHeight = THREE.MathUtils.lerp(eyeHeight, duck ? 1.1 : 1.65, blend);
    camera.position.y = eyeHeight + height;
    const takingSteps = distance > 0.00001 && height === 0;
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
    if (started) current().place(0);
    elements.hud.hidden = true;
    elements.menu.hidden = false;
    if (started) {
      elements.title.textContent = 'Paused';
      elements.message.textContent = 'Resume to return to the range.';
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
    elements.message.textContent = 'Loading rifle and pistol…';
    try {
      weapons = await loadWeapons(viewCamera);
      elements.message.textContent = 'Hit the three targets and try both weapons.';
      elements.start.textContent = 'Start range';
    } catch (error) {
      loadingFailed = true;
      elements.message.textContent = error.message;
      elements.start.textContent = 'Retry loading';
    }
    elements.start.disabled = false;
  }

  elements.start.addEventListener('click', () => {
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

  renderer.setAnimationLoop(now => {
    const dt = lastTime === undefined ? 0 : Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    if (playing() && started) update(dt);
    if (!(aimAmount > 0 && aimBlur?.render(scene, camera, aimAmount))) {
      renderer.clear();
      renderer.render(scene, camera);
    }
    renderer.clearDepth();
    renderer.render(view, viewCamera);
  });

  void load();
}
