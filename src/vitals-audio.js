import slowHeartUrl from '../sounds/heartbeat_slow.mp3?url';
import fastHeartUrl from '../sounds/heartbeat_fast.mp3?url';
import slowBreathUrl from '../sounds/human_breathing_slow.mp3?url';
import fastBreathUrl from '../sounds/human_breathing_fast.mp3?url';
import { inhaleEnd } from './player-vitals.js';

const heartEQ = { highpass: 38, lowpass: 250 };
const breathEQ = { highpass: 150, lowpass: 3800 };

// Each heartbeat window contains one double thump. Gain trims match the
// recordings by RMS after EQ so changing samples doesn't jump in level.
const slowHeart = { cue: { url: slowHeartUrl }, start: 0.974, end: 1.67, gain: 1 };
const fastHeart = { cue: { url: fastHeartUrl }, start: 0.139, end: 0.619, gain: 0.86 };
const slowBreath = {
  cue: { url: slowBreathUrl },
  inhale: { start: 0.13, end: 1.94, gain: 1 },
  exhale: { start: 2.12, end: 3.77, gain: 0.70 },
};
const fastBreath = {
  cue: { url: fastBreathUrl },
  inhale: { start: 1.24, end: 1.89, gain: 0.86 },
  exhale: { start: 1.93, end: 2.55, gain: 2.51 },
};

export function createVitalsAudio(audio) {
  for (const recording of [slowHeart, fastHeart, slowBreath, fastBreath]) audio.queue(recording.cue);
  let heart = slowHeart;
  let breath = slowBreath;

  return function playVitals(vitals) {
    if (vitals.beat) {
      heart = vitals.bpm >= (heart === fastHeart ? 100 : 109) ? fastHeart : slowHeart;
      audio.playLocal(heart.cue, {
        start: heart.start,
        end: heart.end,
        rate: Math.max(1, (heart.end - heart.start) * vitals.bpm / (60 * 0.90)),
        volume: (0.108 + 0.48 * vitals.stress) * heart.gain,
        eq: heartEQ,
        stopOnPause: true,
      });
    }
    if (vitals.breath) {
      if (vitals.breath === 'inhale') {
        breath = vitals.breathsPerMinute >= (breath === fastBreath ? 19 : 22) ? fastBreath : slowBreath;
      }
      const segment = breath[vitals.breath];
      const phase = vitals.breath === 'inhale' ? inhaleEnd : 1 - inhaleEnd;
      const exertion = (vitals.breathsPerMinute - 14) / 16;
      audio.playLocal(breath.cue, {
        start: segment.start,
        end: segment.end,
        rate: Math.max(1, (segment.end - segment.start) * vitals.breathsPerMinute / (60 * phase * 0.90)),
        volume: (0.40 + 0.75 * exertion) * segment.gain,
        eq: breathEQ,
        stopOnPause: true,
      });
    }
  };
}
