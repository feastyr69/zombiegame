import { attachSubwayAcoustics, createSubwayImpulse } from './subway-audio.js';
import rifleFireUrl from '../sounds/assault_rifle_fire.wav?url';
import rifleReloadUrl from '../sounds/assault_rifle_reload.wav?url';
import pistolFireUrl from '../sounds/game_pistol_fire.wav?url';
import pistolReloadUrl from '../sounds/game_pistol_reload.wav?url';

const shotPlaybackRates = [0.94, 0.96, 0.98, 1, 1.02, 1.04, 1.06];

const recordings = {
  Rifle: {
    fire: { url: rifleFireUrl, start: 0.979, volume: 0.68 },
    reload: {
      url: rifleReloadUrl,
      volume: 0.46,
      // Place the extraction, seating, and final click at their animation beats.
      segments: [
        { start: 0.20, end: 0.42, progress: 0.075 },
        { start: 1.30, end: 1.49, progress: 0.498 },
        { start: 1.55, end: 1.83, progress: 0.744 },
      ],
    },
  },
  Pistol: {
    fire: { url: pistolFireUrl, start: 1.411, volume: 0.60 },
    reload: { url: pistolReloadUrl, start: 0.24, end: 2.60, volume: 0.45 },
  },
};

export function createWeaponAudio() {
  const ready = new Map();
  const downloads = new Map();
  const previousShotPitch = new Map();
  const spatialSources = new Set();
  const pauseSources = new Set();
  let context;
  let mix;
  let compressor;
  let indoors = false;
  let subwayImpulse;
  let detachRoom;
  let playing = false;

  for (const weapon of Object.values(recordings)) {
    for (const cue of Object.values(weapon)) queue(cue);
  }

  function decode(cue, download) {
    return download.then(async bytes => {
      if (cue.synthesize) ready.set(cue, cue.synthesize(context));
      else if (bytes) ready.set(cue, await context.decodeAudioData(bytes));
    }).catch(() => {});
  }

  function queue(cue) {
    if (downloads.has(cue) || ready.has(cue)) return;
    const download = cue.synthesize ? Promise.resolve() : fetch(cue.url).then(response => response.ok ? response.arrayBuffer() : null)
      .catch(() => null);
    if (context) void decode(cue, download);
    else downloads.set(cue, download);
    return download;
  }

  function unlock() {
    if (context || !window.AudioContext) return;
    try {
      context = new window.AudioContext();
      mix = context.createGain();
      compressor = context.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.ratio.value = 8;
      const output = context.createGain();
      output.gain.value = 0.8;
      mix.connect(compressor).connect(output).connect(context.destination);
      if (indoors) connectSubwayRoom();
    } catch {
      void context?.close().catch(() => {});
      context = undefined;
      return;
    }

    // The first resume must come from the user's Start click.
    void context.resume().catch(() => {});
    for (const [cue, download] of downloads) void decode(cue, download);
    downloads.clear();
  }

  function connectSubwayRoom() {
    subwayImpulse ??= createSubwayImpulse(context);
    detachRoom = attachSubwayAcoustics(context, mix, compressor, subwayImpulse);
  }

  function setSubway(active) {
    if (indoors === active) return;
    indoors = active;
    if (!context) return;
    if (active) {
      connectSubwayRoom();
    } else {
      detachRoom?.();
      detachRoom = undefined;
    }
  }

  function setPlaying(active) {
    if (playing === active) return;
    playing = active;
    if (!context) return;
    if (!active) {
      for (const source of pauseSources) source.stop();
      pauseSources.clear();
    }
    const change = active ? context.resume() : context.suspend();
    void change.catch(() => {});
  }

  function shotPlaybackRate(weapon) {
    const previous = previousShotPitch.get(weapon);
    const choices = shotPlaybackRates.length - Number(previous !== undefined);
    let index = Math.floor(Math.random() * choices);
    if (previous !== undefined && index >= previous) index++;
    previousShotPitch.set(weapon, index);
    return shotPlaybackRates[index];
  }

  function play(weapon, event, animationDuration) {
    if (!playing || context?.state !== 'running') return;
    const cue = recordings[weapon][event];
    const buffer = ready.get(cue);
    if (!buffer) return;
    const now = context.currentTime;
    if (cue.segments) {
      for (const { start, end, progress } of cue.segments) {
        playSegment(buffer, start, Math.min(end, buffer.duration) - start, now + progress * animationDuration, 1, cue.volume);
      }
      return;
    }
    const cueLength = Math.min(cue.end ?? buffer.duration, buffer.duration) - cue.start;
    if (cueLength <= 0) return;

    const shot = event === 'fire';
    const rate = shot ? shotPlaybackRate(weapon) : cueLength / animationDuration;
    const level = cue.volume * (shot ? 0.94 + Math.random() * 0.12 : 1);
    playSegment(buffer, cue.start, cueLength, now, rate, level);
  }

  function playSegment(buffer, offset, length, when, rate, level, { eq, stopOnPause = false } = {}) {
    if (length <= 0) return;
    const source = context.createBufferSource();
    const envelope = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const duration = length / rate;
    const end = when + duration;
    envelope.gain.setValueAtTime(0, when);
    envelope.gain.linearRampToValueAtTime(level, when + Math.min(0.002, duration / 2));
    envelope.gain.setValueAtTime(level, end - Math.min(0.024, duration / 2));
    envelope.gain.linearRampToValueAtTime(0, end);
    let signal = source;
    const filters = [];
    for (const [type, frequency] of Object.entries(eq ?? {})) {
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = -3;
      signal.connect(filter);
      signal = filter;
      filters.push(filter);
    }
    signal.connect(envelope).connect(mix);
    source.onended = () => {
      if (stopOnPause) pauseSources.delete(source);
      source.disconnect();
      for (const filter of filters) filter.disconnect();
      envelope.disconnect();
    };
    source.start(when, offset, length);
    if (stopOnPause) pauseSources.add(source);
  }

  function listen(position, forward, up) {
    if (!context) return;
    const listener = context.listener;
    if (!listener.positionX || !listener.forwardX || !listener.upX) {
      listener.setPosition(position.x, position.y, position.z);
      listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
      return;
    }
    for (const [prefix, vector] of [['position', position], ['forward', forward], ['up', up]]) {
      listener[prefix + 'X'].value = vector.x;
      listener[prefix + 'Y'].value = vector.y;
      listener[prefix + 'Z'].value = vector.z;
    }
  }

  function playLocal(cue, { start = 0, end = Infinity, rate = 1, volume = 1, ...effects } = {}) {
    const buffer = ready.get(cue);
    if (buffer && playing && context?.state === 'running') {
      playSegment(buffer, start, Math.min(end, buffer.duration) - start, context.currentTime, rate, volume, effects);
    }
  }

  function playAt(cue, position, { muffled = false, rate = 1, volume = 1, impact = false, attack = 0.004 } = {}) {
    const buffer = ready.get(cue);
    if (!buffer || !playing || context?.state !== 'running' || spatialSources.size >= (impact ? 24 : 18)) return 0;
    const offset = cue.start ?? 0;
    const length = Math.min(cue.end ?? buffer.duration, buffer.duration) - offset;
    if (length <= 0) return 0;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const panner = context.createPanner();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    filter.frequency.value = muffled ? 1050 : 17000;
    const now = context.currentTime;
    const duration = length / rate;
    const end = now + duration;
    const onset = now + Math.min(attack, duration * 0.5);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(volume, onset);
    gain.gain.setValueAtTime(volume, Math.max(onset, end - 0.025));
    gain.gain.linearRampToValueAtTime(0, end);
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 3.5;
    panner.rolloffFactor = 0.85;
    if (panner.positionX) {
      panner.positionX.value = position.x;
      panner.positionY.value = position.y;
      panner.positionZ.value = position.z;
    } else {
      panner.setPosition(position.x, position.y, position.z);
    }
    source.connect(filter).connect(gain).connect(panner).connect(mix);
    spatialSources.add(source);
    source.onended = () => {
      spatialSources.delete(source);
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
    source.start(now, offset, length);
    return duration;
  }

  function clearSpatial() {
    for (const source of spatialSources) source.stop();
    spatialSources.clear();
  }

  return { unlock, setSubway, setPlaying, play, queue, listen, playAt, playLocal, clearSpatial };
}
