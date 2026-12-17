export const graphicsPresets = {
  balanced: {
    description: 'Detailed shadows, reflections, and full post-processing. Resolution scales under load.',
    pixelRatioCap: 1, scales: [0.8, 0.75, 0.67], shadowSize: 2048, shadowInterval: 0, aoDivisor: 2,
    hdr: true, samples: 4, bloom: 0.24,
  },
  performance: {
    description: 'Lower resolution and lighter bloom and blur. Keeps the same wide-angle optics.',
    pixelRatioCap: 1, scales: [0.65], shadowSize: 1024, shadowInterval: 1000 / 15, aoDivisor: 0,
    hdr: false, samples: 0, bloom: 0.20,
  },
};

const storageKey = 'rooftop-survival.graphics';

export function createGraphicsSettings({ dialog, button, preset, motion, description, hdrAvailable, apply }) {
  const systemMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {
    // Settings still work for this session when storage is unavailable.
  }
  const savedPreset = saved?.preset;
  preset.value = typeof savedPreset === 'string' && Object.hasOwn(graphicsPresets, savedPreset) ? savedPreset : 'balanced';
  let motionPreference = typeof saved?.reducedMotion === 'boolean' ? saved.reducedMotion : undefined;

  function refresh() {
    motion.checked = motionPreference ?? systemMotion.matches;
    const quality = graphicsPresets[preset.value];
    const fallback = quality.hdr && !hdrAvailable;
    description.textContent = quality.description + (fallback ? ' Using standard-range optics on this device.' : '');
    apply(preset.value, quality, motion.checked);
  }

  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ preset: preset.value, reducedMotion: motionPreference }));
    } catch {
      // Keep the current settings in memory.
    }
    refresh();
  }

  preset.addEventListener('change', persist);
  motion.addEventListener('change', () => {
    motionPreference = motion.checked;
    persist();
  });
  if (savedPreset === 'high') persist();
  else refresh();
  systemMotion.addEventListener('change', () => {
    if (motionPreference === undefined) refresh();
  });
  button.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('close', () => button.focus());
}
