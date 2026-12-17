const key = 'rooftop-survival.controls';
const defaults = { look: 100, ads: 100, opacity: 60, size: 100, vibration: true };

export function createControlSettings(root) {
  const dialog = document.getElementById('controls-dialog');
  const open = document.getElementById('controls-open');
  const preview = dialog.querySelector('.control-preview');
  const fields = [...dialog.querySelectorAll('[data-control-setting]')];
  const settings = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    for (const field of fields) {
      const name = field.dataset.controlSetting;
      const value = saved?.[name];
      if (field.type === 'checkbox' ? typeof value === 'boolean' :
        Number.isFinite(value) && value >= Number(field.min) && value <= Number(field.max)) {
        settings[name] = value;
      }
    }
  } catch {
    // Use defaults when storage cannot be read.
  }

  function render() {
    for (const field of fields) {
      const value = settings[field.dataset.controlSetting];
      if (field.type === 'checkbox') field.checked = value;
      else {
        field.value = value;
        field.closest('label').querySelector('output').value = value + '%';
      }
    }
    for (const element of [root, preview]) {
      element.style.setProperty('--control-opacity', settings.opacity / 100);
      element.style.setProperty('--control-size', settings.size / 100);
    }
  }

  function save() {
    render();
    try {
      localStorage.setItem(key, JSON.stringify(settings));
    } catch {
      // Session settings remain usable.
    }
  }

  for (const field of fields) {
    field.addEventListener('input', () => {
      settings[field.dataset.controlSetting] = field.type === 'checkbox' ? field.checked : field.valueAsNumber;
      save();
    });
  }
  dialog.querySelector('[data-reset-controls]').addEventListener('click', () => {
    Object.assign(settings, defaults);
    save();
  });
  open.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('close', () => open.focus());
  render();
  return settings;
}
