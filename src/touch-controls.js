export const prefersTouch = matchMedia('(pointer: coarse)').matches ||
  (navigator.maxTouchPoints > 0 && !matchMedia('(any-pointer: fine)').matches);

export function createTouchControls(root, { look, fire, jump, reload, swap, pause }) {
  const state = { x: 0, y: 0, fire: false, aim: false, crouch: false, sprint: false };
  const stick = root.querySelector('.touch-stick');
  const knob = stick.firstElementChild;
  const held = new Map();
  const heldActions = { fire, jump, reload, swap, pause };
  let movement = null;
  let camera = null;

  function moveStick(x, y) {
    const radius = stick.clientWidth * 0.4;
    const scale = Math.max(radius, Math.hypot(x, y));
    state.x = x / scale;
    state.y = y / scale;
    knob.style.transform = `translate(${state.x * radius}px, ${state.y * radius}px)`;
  }

  root.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    const button = event.target.closest('button');
    const action = button?.dataset.action;
    if (action) {
      if (action === 'crouch' || action === 'sprint') {
        state[action] = !state[action];
        button.setAttribute('aria-pressed', state[action]);
      } else if (action === 'fire' || action === 'aim') {
        if (state[action]) return;
        held.set(event.pointerId, button);
        button.setAttribute('aria-pressed', 'true');
        state[action] = true;
        if (action === 'fire') fire();
      } else {
        heldActions[action]();
        return;
      }
    } else if (stick.contains(event.target)) {
      if (movement) return;
      const rect = stick.getBoundingClientRect();
      movement = { id: event.pointerId, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      stick.dataset.active = '';
      moveStick(event.clientX - movement.x, event.clientY - movement.y);
    } else if (event.target.classList.contains('touch-look') && !camera) {
      camera = { id: event.pointerId, x: event.clientX, y: event.clientY };
    } else return;
    root.setPointerCapture(event.pointerId);
  });

  root.addEventListener('pointermove', event => {
    if (event.pointerId === movement?.id) moveStick(event.clientX - movement.x, event.clientY - movement.y);
    if (event.pointerId !== camera?.id) return;
    look(event.clientX - camera.x, event.clientY - camera.y);
    camera.x = event.clientX;
    camera.y = event.clientY;
  });

  function release({ pointerId }) {
    if (pointerId === movement?.id) {
      movement = null;
      delete stick.dataset.active;
      moveStick(0, 0);
    }
    if (pointerId === camera?.id) camera = null;
    const button = held.get(pointerId);
    if (button) {
      state[button.dataset.action] = false;
      button.setAttribute('aria-pressed', 'false');
      held.delete(pointerId);
    }
  }

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(type, release);
  root.addEventListener('contextmenu', event => event.preventDefault());

  return {
    state,
    clear() {
      movement = camera = null;
      held.clear();
      Object.assign(state, { x: 0, y: 0, fire: false, aim: false, crouch: false, sprint: false });
      knob.style.transform = '';
      delete stick.dataset.active;
      for (const button of root.querySelectorAll('[aria-pressed]')) button.setAttribute('aria-pressed', 'false');
    },
  };
}
