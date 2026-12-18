import { MathUtils, Vector3 } from 'three';
import { Capsule } from 'three/addons/math/Capsule.js';

const radius = 0.28;
const standingHeight = 1.75;
const crouchingHeight = 1.20;
const eyeClearance = 0.1;
const gravity = 12;
const jumpSpeed = 4.1;
const groundSnap = 0.06;
const maxStep = 1 / 120;

export function createPlayer({ collision, bounds, spawn, fallLimit = spawn.y - 2 }) {
  const body = new Capsule(new Vector3(), new Vector3(), radius);
  const probe = new Capsule(new Vector3(), new Vector3(), radius);
  const offset = new Vector3();
  let verticalSpeed = 0;
  let grounded = true;

  function placeAtSpawn() {
    body.start.copy(spawn).y += radius;
    body.end.copy(spawn).y += standingHeight - radius;
    verticalSpeed = 0;
    grounded = true;
  }

  function moveInsideBounds(dx, dz) {
    const x = MathUtils.clamp(body.start.x + dx, bounds.left, bounds.right);
    const z = MathUtils.clamp(body.start.z + dz, bounds.back, bounds.front);
    body.translate(offset.set(x - body.start.x, 0, z - body.start.z));
  }

  function resolve(capsule) {
    let floor = false;
    let ceiling = false;
    for (let i = 0; i < 3; i++) {
      const hit = collision.capsuleIntersect(capsule);
      if (!hit || hit.depth < 0.00001) break;
      floor ||= hit.normal.y > 0.55;
      ceiling ||= hit.normal.y < -0.4;
      capsule.translate(offset.copy(hit.normal).multiplyScalar(hit.depth));
    }
    return { floor, ceiling };
  }

  placeAtSpawn();
  return {
    setCrouched(requested, dt) {
      const height = requested ? crouchingHeight : standingHeight;
      const endY = MathUtils.lerp(body.end.y, body.start.y + height - 2 * radius,
        1 - Math.exp(-14 * dt));
      if (endY > body.end.y) {
        probe.start.copy(body.end);
        probe.end.copy(body.end).y = endY;
        const hit = collision.capsuleIntersect(probe);
        if (hit && hit.depth > 0.0001) return true;
      }
      body.end.y = endY;
      return requested;
    },
    move(velocity, dt, jump) {
      if (dt <= 0) return 0;
      const oldX = body.start.x;
      const oldZ = body.start.z;
      if (jump && grounded) {
        verticalSpeed = jumpSpeed;
        grounded = false;
      }

      const steps = Math.ceil(dt / maxStep);
      const step = dt / steps;
      for (let i = 0; i < steps; i++) {
        moveInsideBounds(velocity.x * step, velocity.z * step);
        resolve(body);

        const wasGrounded = grounded;
        verticalSpeed -= gravity * step;
        body.translate(offset.set(0, verticalSpeed * step, 0));
        const hit = resolve(body);
        grounded = verticalSpeed <= 0 && hit.floor;
        if (!grounded && wasGrounded && verticalSpeed <= 0) {
          probe.copy(body);
          probe.translate(offset.set(0, -groundSnap, 0));
          if (resolve(probe).floor) {
            body.copy(probe);
            grounded = true;
          }
        }
        if (grounded || (verticalSpeed > 0 && hit.ceiling)) verticalSpeed = 0;
        moveInsideBounds(0, 0);
      }

      if (body.start.y < fallLimit) {
        placeAtSpawn();
        return 0;
      }
      return Math.hypot(body.start.x - oldX, body.start.z - oldZ);
    },
    get grounded() {
      return grounded;
    },
    getFeetPosition(out) {
      out.copy(body.start).y -= radius;
    },
    getEyePosition(out) {
      out.copy(body.end).y += radius - eyeClearance;
    },
  };
}
