document.addEventListener('DOMContentLoaded', () => {
  const multiCb      = document.getElementById('toggle-multi-upload');
  const generCb      = document.getElementById('toggle-generated-upload');
  const chooserCb    = document.getElementById('toggle-chooser');
  const imageCb      = document.getElementById('toggle-image-preview');
  const statusCb     = document.getElementById('toggle-status');
  const audioCb      = document.getElementById('toggle-audio-preview');
  const previewColCb = document.getElementById('toggle-preview-col');
  const rateSel      = document.getElementById('select-sample-rate');
  const secSel       = document.getElementById('select-max-seconds');
  const effectCbs    = Array.from(document.querySelectorAll('.effect-cb'));
  const selectedCount = document.getElementById('selected-count');

  chrome.storage.sync.get({
    multiUploadEnabled:   true,
    generatedUploadEnabled:true,
    chooserEnabled:       true,
    imageEnabled:         true,
    statusEnabled:        true,
    audioEnabled:         true,
    previewColEnabled:    true,
    targetSampleRate:     48000,
    maxRenderSeconds:     120,
    selectedEffects:      []       
  }, prefs => {
    multiCb.checked      = prefs.multiUploadEnabled;
    generCb.checked      = prefs.generatedUploadEnabled;
    chooserCb.checked    = prefs.chooserEnabled;
    imageCb.checked      = prefs.imageEnabled;
    statusCb.checked     = prefs.statusEnabled;
    audioCb.checked      = prefs.audioEnabled;
    previewColCb.checked = prefs.previewColEnabled;
    rateSel.value        = prefs.targetSampleRate;
    secSel.value         = prefs.maxRenderSeconds;

    effectCbs.forEach(cb => {
      cb.checked = prefs.selectedEffects.includes(cb.value);
    });

    updateDependencies(prefs);
    updateEffectsCounter();
  });

  function updateEffectsCounter() {
    const checkedEffects = effectCbs.filter(cb => cb.checked);
    selectedCount.textContent = checkedEffects.length;
    
    const counter = document.getElementById('effects-counter');
    if (checkedEffects.length === 3) {
      counter.style.color = '#ff6b35';
    } else if (checkedEffects.length > 0) {
      counter.style.color = '#4caf50';
    } else {
      counter.style.color = '#666';
    }
  }

  function updateDependencies(prefs) {
    statusCb.disabled = !prefs.imageEnabled;
    if (!prefs.imageEnabled && statusCb.checked) {
      statusCb.checked = false;
      chrome.storage.sync.set({ statusEnabled: false });
    }

    previewColCb.disabled = !prefs.audioEnabled;
    if (!prefs.audioEnabled && previewColCb.checked) {
      previewColCb.checked = false;
      chrome.storage.sync.set({ previewColEnabled: false });
    }
  }

  function bind(cb, key, onChange) {
    cb.addEventListener('change', () => {
      const val = cb.checked;
      chrome.storage.sync.set({ [key]: val }, () => {
        if (onChange) onChange(val);
      });
    });
  }

  bind(multiCb,   'multiUploadEnabled');
  bind(generCb,   'generatedUploadEnabled');
  bind(chooserCb, 'chooserEnabled');

  bind(imageCb, 'imageEnabled', isOn => {
    statusCb.disabled = !isOn;
    if (!isOn && statusCb.checked) {
      statusCb.checked = false;
      chrome.storage.sync.set({ statusEnabled: false });
    }
  });
  
  bind(statusCb, 'statusEnabled');

  bind(audioCb, 'audioEnabled', isOn => {
    previewColCb.disabled = !isOn;
    if (!isOn && previewColCb.checked) {
      previewColCb.checked = false;
      chrome.storage.sync.set({ previewColEnabled: false });
    }
  });
  
  bind(previewColCb, 'previewColEnabled');

  rateSel.addEventListener('change', () => {
    const val = parseInt(rateSel.value, 10);
    chrome.storage.sync.set({ targetSampleRate: val });
  });

  secSel.addEventListener('change', () => {
    const val = parseInt(secSel.value, 10);
    chrome.storage.sync.set({ maxRenderSeconds: val });
  });

  effectCbs.forEach(cb => {
    cb.addEventListener('change', () => {
      const checkedEffects = effectCbs.filter(c => c.checked);

      if (checkedEffects.length > 3) {
        cb.checked = false;

        const counter = document.getElementById('effects-counter');
        const originalText = counter.innerHTML;
        const counterMessage = chrome.i18n.getMessage('max_effect');
        counter.innerHTML = `<span style="color: #f44336;">${counterMessage}</span>`;
        counter.style.fontWeight = 'bold';
        
        setTimeout(() => {
          counter.innerHTML = originalText;
          counter.style.fontWeight = 'normal';
        }, 2000);
        
        return;
      }

      const selected = checkedEffects.map(c => c.value);
      chrome.storage.sync.set({ selectedEffects: selected });
      updateEffectsCounter();
    });
  });

  const historyBtn = document.getElementById('open-history-btn');
  historyBtn.addEventListener('click', () => {
    chrome.tabs.create({
      url: chrome.runtime.getURL('history.html')
    });
  });
});

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    const msg = chrome.i18n.getMessage(key);
    if (msg) {
      if (el.tagName.toLowerCase() === 'title') {
        document.title = msg;
      } else {
        el.textContent = msg;
      }
    }
  });
});