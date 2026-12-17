export const prefersTouch = matchMedia('(pointer: coarse)').matches ||
  (navigator.maxTouchPoints > 0 && !matchMedia('(any-pointer: fine)').matches);

export function createTouchControls(root, { look, fire, jump, reload, swap, pause }) {
  const state = { x: 0, y: 0, fire: false, aim: false, crouch: false, sprint: false };
  const moveZone = root.querySelector('.touch-move');
  const stick = root.querySelector('.touch-stick');
  const knob = stick.firstElementChild;
  const held = new Map();
  const heldActions = { fire, jump, reload, swap, pause };
  let movement = null;
  let camera = null;
  let fireDrag = null;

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
      if (action === 'crouch' || action === 'sprint' || action === 'aim') {
        state[action] = !state[action];
        button.setAttribute('aria-pressed', state[action]);
      } else if (action === 'fire') {
        if (state[action]) return;
        held.set(event.pointerId, button);
        button.setAttribute('aria-pressed', 'true');
        state[action] = true;
        fireDrag = { id: event.pointerId, x: event.clientX, y: event.clientY };
        fire();
      } else {
        heldActions[action]();
        return;
      }
    } else if (moveZone.contains(event.target)) {
      if (movement) return;
      const rect = moveZone.getBoundingClientRect();
      const radius = stick.offsetWidth / 2;
      const left = Math.max(radius, Math.min(rect.width - radius, event.clientX - rect.left));
      const top = Math.max(radius, Math.min(rect.height - radius, event.clientY - rect.top));
      movement = { id: event.pointerId, x: event.clientX, y: event.clientY };
      stick.style.left = left + 'px';
      stick.style.top = top + 'px';
      stick.dataset.active = '';
    } else if (event.target.classList.contains('touch-look') && !camera) {
      camera = { id: event.pointerId, x: event.clientX, y: event.clientY };
    } else return;
    root.setPointerCapture(event.pointerId);
  });

  root.addEventListener('pointermove', event => {
    if (event.pointerId === movement?.id) moveStick(event.clientX - movement.x, event.clientY - movement.y);
    const drag = event.pointerId === fireDrag?.id ? fireDrag :
      event.pointerId === camera?.id ? camera : null;
    if (!drag) return;
    if (!fireDrag || drag === fireDrag) look(event.clientX - drag.x, event.clientY - drag.y);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });

  function release({ pointerId }) {
    if (pointerId === movement?.id) {
      movement = null;
      delete stick.dataset.active;
      stick.style.removeProperty('left');
      stick.style.removeProperty('top');
      moveStick(0, 0);
    }
    if (pointerId === camera?.id) camera = null;
    if (pointerId === fireDrag?.id) fireDrag = null;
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
      movement = camera = fireDrag = null;
      held.clear();
      Object.assign(state, { x: 0, y: 0, fire: false, aim: false, crouch: false, sprint: false });
      knob.style.transform = '';
      delete stick.dataset.active;
      stick.style.removeProperty('left');
      stick.style.removeProperty('top');
      for (const button of root.querySelectorAll('[aria-pressed]')) button.setAttribute('aria-pressed', 'false');
    },
  };
}
