export function createSubwayImpulse(context) {
  const length = Math.ceil(context.sampleRate * 1.9);
  const onset = Math.round(context.sampleRate * 0.022);
  const impulse = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
    const samples = impulse.getChannelData(channel);
    let seed = channel === 0 ? 34997 : 17891;
    let smoothed = 0;
    for (let i = onset; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 0x80000000 - 1;
      smoothed += 0.42 * (noise - smoothed);
      const age = (i - onset) / (length - onset);
      const attack = Math.min(1, (i - onset) / (0.014 * context.sampleRate));
      samples[i] = smoothed * attack * (1 - age) ** 3.0;
    }
  }
  return impulse;
}

export function attachSubwayAcoustics(context, input, output, impulse) {
  const highpass = context.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 150;
  highpass.Q.value = 0.55;
  const lowpass = context.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 3800;
  lowpass.Q.value = 0.55;
  input.connect(highpass).connect(lowpass);

  const nodes = [highpass, lowpass];
  for (const [seconds, level] of [[0.085, 0.22], [0.165, 0.145], [0.285, 0.075]]) {
    const echo = context.createDelay(seconds);
    echo.delayTime.value = seconds;
    const gain = context.createGain();
    gain.gain.value = level;
    lowpass.connect(echo).connect(gain).connect(output);
    nodes.push(echo, gain);
  }

  const reverb = context.createConvolver();
  reverb.buffer = impulse;
  const wet = context.createGain();
  wet.gain.value = 0.42;
  lowpass.connect(reverb).connect(wet).connect(output);
  nodes.push(reverb, wet);

  return () => {
    input.disconnect(highpass);
    for (const node of nodes) node.disconnect();
  };
}
