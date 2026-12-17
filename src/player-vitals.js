import { MathUtils } from 'three';

export const inhaleEnd = 0.42;
const settle = (value, target, rate, dt) => MathUtils.lerp(value, target, 1 - Math.exp(-rate * dt));

function pulse(age, duration) {
  if (age < 0 || age >= duration) return 0;
  return Math.sin(Math.PI * age / duration) ** 2;
}

export class PlayerVitals {
  constructor() {
    this.reset();
  }

  reset() {
    this.bpm = 72;
    this.breathsPerMinute = 14;
    this.pressure = 0;
    this.parasiteSurge = 0;
    this.pain = 0;
    this.crouch = 0;
    this.heartPhase = 0.35;
    this.breathPhase = 0.92;
    this.beatAge = Infinity;
    this.beat = false;
    this.breath = null;
    this.aimPitch = this.aimYaw = 0;
  }

  get stress() {
    return (this.bpm - 72) / 88;
  }

  update(dt, { effort, stamina, crouched, damage, parasiteHit, parasiteThreat }) {
    if (dt <= 0) return;
    this.parasiteSurge = parasiteHit ? 1 : this.parasiteSurge * Math.pow(0.5, dt / 4);
    this.pain = Math.max(Math.min(1, damage / 30), this.pain * Math.exp(-dt / 2.4));
    const pressureTarget = Math.max(0.72 * parasiteThreat, this.parasiteSurge);
    this.pressure = settle(this.pressure, pressureTarget, pressureTarget > this.pressure ? 3.5 : 1.1, dt);

    const fatigue = 1 - stamina;
    const pulseLoad = Math.min(1, 0.56 * effort + 0.32 * fatigue + 0.36 * this.pain + 0.57 * this.pressure);
    const breathLoad = Math.min(1, 0.66 * effort + 0.48 * fatigue + 0.16 * this.pain + 0.30 * this.pressure);
    const pulseTarget = MathUtils.lerp(72, 160, pulseLoad);
    const breathTarget = MathUtils.lerp(14, 30, breathLoad);
    this.bpm = settle(this.bpm, pulseTarget, pulseTarget > this.bpm ? 1.8 : 0.34, dt);
    this.breathsPerMinute = settle(this.breathsPerMinute, breathTarget, breathTarget > this.breathsPerMinute ? 2 : 0.45, dt);
    this.crouch = settle(this.crouch, Number(crouched), 9, dt);

    this.heartPhase += this.bpm * dt / 60;
    this.beat = this.heartPhase >= 1;
    this.heartPhase %= 1;
    this.beatAge = this.beat ? 0 : this.beatAge + dt;
    const previousBreath = this.breathPhase;
    this.breathPhase += this.breathsPerMinute * dt / 60;
    this.breath = this.breathPhase >= 1 ? 'inhale'
      : previousBreath < inhaleEnd && this.breathPhase >= inhaleEnd ? 'exhale' : null;
    this.breathPhase %= 1;

    const rising = this.breathPhase < inhaleEnd;
    const breathProgress = rising ? this.breathPhase / inhaleEnd : (this.breathPhase - inhaleEnd) / (1 - inhaleEnd);
    const breathSway = Math.cos(Math.PI * breathProgress) * (rising ? -1 : 1);
    const breathDegrees = MathUtils.lerp(0.045, 0.37, this.stress) * MathUtils.lerp(1, 0.55, this.crouch);
    const heartbeat = pulse(this.beatAge, 0.095) + 0.42 * pulse(this.beatAge - 0.13, 0.085);
    const heartbeatDegrees = this.stress * this.stress * (0.12 + 0.06 * this.pressure) * heartbeat;
    this.aimPitch = MathUtils.degToRad(breathSway * breathDegrees + heartbeatDegrees);
    this.aimYaw = MathUtils.degToRad(0.45 * breathDegrees * Math.sin(2 * Math.PI * this.breathPhase) + 0.3 * heartbeatDegrees);
  }
}
