import { MathUtils } from 'three';

export const sprintSpeed = 6;
const staminaDistance = sprintSpeed * 7;
const recoveryDelay = 1;
const recoveryDuration = 5;
const restartStamina = 0.25;
const minimumStepSpeed = 0.025;

const damping = (rate, dt) => 1 - Math.exp(-rate * dt);

class RecoilSpring {
  constructor(rate) {
    this.rate = rate;
    this.clear();
  }

  clear() {
    this.value = 0;
    this.impulse = 0;
  }

  update(dt) {
    const decay = Math.exp(-this.rate * dt);
    this.value = (this.value + this.impulse * dt) * decay;
    this.impulse *= decay;
  }
}

export class PlayerFeel {
  constructor() {
    this.pitch = new RecoilSpring(16);
    this.yaw = new RecoilSpring(20);
    this.kick = new RecoilSpring(23);
    this.aimClimb = 0;
    this.refillStamina();
    this.clearMotion();
  }

  refillStamina() {
    this.stamina = 1;
    this.exhausted = false;
    this.recoveryTime = 0;
  }

  clearMotion() {
    this.stride = 0;
    this.gait = 0;
    this.runBlend = 0;
    this.airTime = 0;
    this.landingTime = Infinity;
    this.landing = 0;
    this.shotSide = 1;
    this.pitch.clear();
    this.yaw.clear();
    this.kick.clear();
    this.aimClimb = 0;
  }

  fire({ pitch, yaw, kick }, stress = 0, aim = 0) {
    const kickScale = (1 + 0.30 * stress) * (1 + 0.65 * aim);
    this.pitch.impulse += MathUtils.degToRad(pitch) * kickScale;
    if (aim > 0) this.aimClimb = Math.min(MathUtils.degToRad(22), this.aimClimb + MathUtils.degToRad(2.2) * aim);
    this.yaw.impulse += MathUtils.degToRad(yaw * this.shotSide) * (1 + 0.40 * stress) * (1 + 0.25 * aim);
    this.kick.impulse += kick * kickScale;
    this.shotSide *= -1;
  }

  update(dt, { distance, grounded, sprint, shiftHeld, crouched }) {
    if (dt <= 0) return false;
    const speed = grounded ? distance / dt : 0;
    const takingSteps = speed > minimumStepSpeed;
    const running = sprint && takingSteps;
    if (running) {
      this.stamina = Math.max(0, this.stamina - Math.min(distance, sprintSpeed * dt) / staminaDistance);
      this.recoveryTime = recoveryDelay;
      this.exhausted = this.stamina <= 0.000001;
      if (this.exhausted) this.stamina = 0;
    } else {
      this.stamina = Math.min(1, this.stamina + Math.max(0, dt - this.recoveryTime) / recoveryDuration);
      this.recoveryTime = Math.max(0, this.recoveryTime - dt);
      if (this.exhausted && this.stamina >= restartStamina && !shiftHeld) this.exhausted = false;
    }

    if (takingSteps) {
      const strideRate = running ? 1.65 : 1.95;
      this.stride = (this.stride + distance * strideRate) % (2 * Math.PI);
    }
    const gait = takingSteps ? MathUtils.clamp(speed / 2.4, 0, 1) * (crouched ? 0.5 : 1) : 0;
    this.gait = MathUtils.lerp(this.gait, gait, damping(grounded ? 13 : 22, dt));
    this.runBlend = MathUtils.lerp(this.runBlend, Number(running), damping(10, dt));

    this.landingTime += dt;
    if (grounded) {
      if (this.airTime > 0.15) this.landingTime = dt;
      this.airTime = 0;
    } else {
      this.airTime += dt;
    }
    const landingProgress = this.landingTime / 0.055;
    this.landing = landingProgress < 10 ? -0.052 * landingProgress * Math.exp(1 - landingProgress) : 0;

    this.pitch.update(dt);
    this.yaw.update(dt);
    this.kick.update(dt);
    this.aimClimb *= Math.exp(-0.65 * dt);
    return running && !this.exhausted;
  }

  applyCamera(camera, eye, yaw, pitch, aim, vitals, reducedMotion = false) {
    const stride = Math.sin(this.stride);
    const step = Math.cos(this.stride * 2);
    const amplitude = this.gait * MathUtils.lerp(1, 0.3, aim) * (reducedMotion ? 0.28 : 1);
    const sway = stride * amplitude * MathUtils.lerp(0.012, 0.036, this.runBlend);
    const roll = stride * amplitude * MathUtils.lerp(0.008, 0.035, this.runBlend);
    const bob = step * amplitude * MathUtils.lerp(0.013, 0.033, this.runBlend);
    const climb = Math.min(this.pitch.value, MathUtils.degToRad(5)) + this.aimClimb;
    const landing = this.landing * (reducedMotion ? 0.32 : 1);
    camera.position.set(eye.x + Math.cos(yaw) * sway, eye.y + bob + landing, eye.z - Math.sin(yaw) * sway);
    camera.rotation.set(
      pitch + climb + bob * 0.18 + landing * 0.24 + (vitals?.aimPitch ?? 0),
      yaw + this.yaw.value + (vitals?.aimYaw ?? 0),
      roll,
    );
  }

  applyWeapon(position, sprintPose) {
    const stride = Math.sin(this.stride) * this.gait;
    const step = Math.cos(this.stride * 2) * this.gait;
    const run = this.runBlend * (sprintPose ? 1 : 0.45);
    position.x += stride * MathUtils.lerp(0.009, 0.027, run);
    position.y += step * MathUtils.lerp(0.007, 0.024, run) + this.landing * 0.45;
    return stride * MathUtils.lerp(0.012, 0.045, run);
  }
}
