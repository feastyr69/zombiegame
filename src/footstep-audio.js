function makeStep(context, running, variation) {
  const sampleRate = context.sampleRate;
  const duration = (running ? 0.14 : 0.17) + variation * 0.008;
  const buffer = context.createBuffer(1, Math.round(duration * sampleRate), sampleRate);
  const samples = buffer.getChannelData(0);
  const heelFilter = 1 - Math.exp(-2 * Math.PI * (160 + variation * 25) / sampleRate);
  const gritFilter = 1 - Math.exp(-2 * Math.PI * (850 + variation * 150) / sampleRate);
  const dcFilter = 1 - Math.exp(-2 * Math.PI * 48 / sampleRate);
  const toeDelay = (running ? 0.032 : 0.054) + variation * 0.004;
  let heel = 0;
  let grit = 0;
  let dc = 0;

  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    const noise = Math.random() * 2 - 1;
    heel += (noise - heel) * heelFilter;
    grit += (noise - grit) * gritFilter;
    dc += (heel - dc) * dcFilter;
    const rise = Math.min(1, t / 0.008);
    const heelPulse = rise * Math.exp(-t / (running ? 0.034 : 0.024));
    const toeTime = Math.max(0, t - toeDelay);
    const toePulse = Math.min(1, toeTime / 0.011) * Math.exp(-toeTime / 0.020);
    const tail = Math.min(1, (duration - t) / 0.024);
    samples[i] = tail * ((heel - dc) * heelPulse * (running ? 0.86 : 0.66)
      + (grit - heel) * (heelPulse * 0.12 + toePulse * 0.16));
  }
  return buffer;
}

const bank = running => Array.from({ length: 4 }, (_, variation) => ({
  synthesize: context => makeStep(context, running, variation),
}));
const walk = bank(false);
const run = bank(true);

export function queueFootsteps(audio) {
  for (const cue of [...walk, ...run]) audio.queue(cue);
}

export function createFootsteps(audio) {
  let previous;
  return function playFootstep(gait, options, position) {
    const pool = gait === 'run' ? run : walk;
    const choices = pool.filter(cue => cue !== previous);
    const cue = choices[Math.floor(Math.random() * choices.length)];
    previous = cue;
    if (position) audio.playAt(cue, position, options);
    else audio.playLocal(cue, options);
  };
}
