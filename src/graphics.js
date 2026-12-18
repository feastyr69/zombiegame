export const graphicsPresets = {
  balanced: {
    description: 'Detailed shadows and reflections with adaptive resolution.',
    pixelRatioCap: 1, scales: [0.8, 0.75, 0.67], shadowSize: 2048, subwayShadowSize: 512, shadowInterval: 1000 / 30, aoDivisor: 3,
    hdr: true, samples: 4,
  },
  performance: {
    description: 'Lower resolution and simpler blur with the same wide-angle optics.',
    pixelRatioCap: 1, scales: [0.65], shadowSize: 1024, subwayShadowSize: 256, shadowInterval: 1000 / 15, aoDivisor: 0,
    hdr: false, samples: 0,
  },
};

const mobilePresets = {
  ...graphicsPresets,
  balanced: {
    ...graphicsPresets.performance,
    description: 'Higher adaptive resolution with mobile compatible effects.',
    scales: graphicsPresets.balanced.scales,
    subwayShadowSize: graphicsPresets.balanced.subwayShadowSize,
  },
};

const storageKey = 'rooftop-survival.graphics';

export function createGraphicsSettings({ dialog, button, preset, motion, description, hdrAvailable, defaultPreset = 'balanced', mobile = false, apply }) {
  const systemMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {
    // Settings still work for this session when storage is unavailable.
  }
  const savedPreset = saved?.preset;
  preset.value = typeof savedPreset === 'string' && Object.hasOwn(graphicsPresets, savedPreset) ? savedPreset : defaultPreset;
  let motionPreference = typeof saved?.reducedMotion === 'boolean' ? saved.reducedMotion : undefined;

  function refresh() {
    motion.checked = motionPreference ?? systemMotion.matches;
    const quality = (mobile ? mobilePresets : graphicsPresets)[preset.value];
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
