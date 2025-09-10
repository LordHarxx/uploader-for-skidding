let targetType             = 'user';
let targetGroupId          = null;
let csrfToken              = null;
let observer               = null; 
let isUploading            = false;
let multiUploadEnabled     = true;
let generatedUploadEnabled = true;
let chooserEnabled         = true;

const VARIATION_COUNT    = 10;
const MAX_FILE_SIZE      = 20 * 1024 * 1024;
const UPLOAD_CONCURRENCY = 5;
const RENDER_CONCURRENCY = 6;

let TARGET_SAMPLE_RATE = 48000;
let MAX_RENDER_SECONDS = 120;
let SELECTED_EFFECTS     = [];

chrome.storage.sync.get({
  targetSampleRate: 48000,
  maxRenderSeconds: 120,
  selectedEffects:  []
}, prefs => {
  TARGET_SAMPLE_RATE = prefs.targetSampleRate;
  MAX_RENDER_SECONDS = prefs.maxRenderSeconds;
  SELECTED_EFFECTS   = prefs.selectedEffects;
});
chrome.storage.onChanged.addListener(changes => {
  if (changes.targetSampleRate) {
    TARGET_SAMPLE_RATE = changes.targetSampleRate.newValue;
  }
  if (changes.maxRenderSeconds) {
    MAX_RENDER_SECONDS = changes.maxRenderSeconds.newValue;
  }
  if (changes.selectedEffects) {
    SELECTED_EFFECTS = changes.selectedEffects.newValue;
  }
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

const WORKER_POOL_SIZE = 6;
let workerPool = [];
let workerQueue = new Map();
let nextWorkerId = 0;
let workerURL = null;

function initializeWorkerPool() {
  if (workerURL) return;
  
  const workerSrc = `
    importScripts("${chrome.runtime.getURL('public/lame.min.js')}");
    
    // Cache do encoder para reutilização
    let cachedEncoder = null;
    let lastConfig = null;
    
    onmessage = function(e) {
      const { id, channels, sampleRate, bitRate } = e.data;
      
      // Reutilizar encoder se configuração for igual
      const currentConfig = \`\${channels.length}-\${sampleRate}-\${bitRate}\`;
      if (!cachedEncoder || lastConfig !== currentConfig) {
        cachedEncoder = new lamejs.Mp3Encoder(channels.length, sampleRate, bitRate);
        lastConfig = currentConfig;
      }
      
      const blockSize = 1152;
      const mp3Data = [];
      const channelLength = channels[0].length;

      // Processamento otimizado em chunks maiores quando possível
      for (let i = 0; i < channelLength; i += blockSize) {
        const end = Math.min(i + blockSize, channelLength);
        let mp3buf;
        
        if (channels.length === 1) {
          const buf = channels[0].subarray(i, end);
          mp3buf = cachedEncoder.encodeBuffer(buf);
        } else {
          const left = channels[0].subarray(i, end);
          const right = channels[1].subarray(i, end);
          mp3buf = cachedEncoder.encodeBuffer(left, right);
        }
        if (mp3buf.length) mp3Data.push(mp3buf);
      }
      
      const mp3buf = cachedEncoder.flush();
      if (mp3buf.length) mp3Data.push(mp3buf);

      // Otimização: calcular tamanho total primeiro
      const totalSize = mp3Data.reduce((sum, b) => sum + b.length, 0);
      const output = new Uint8Array(totalSize);
      let offset = 0;
      
      for (const buffer of mp3Data) {
        output.set(buffer, offset);
        offset += buffer.length;
      }

      postMessage({ id, mp3Buffer: output }, [output.buffer]);
    };
  `;
  
  const workerBlob = new Blob([workerSrc], { type: 'application/javascript' });
  workerURL = URL.createObjectURL(workerBlob);
  
  for (let i = 0; i < WORKER_POOL_SIZE; i++) {
    const worker = new Worker(workerURL);
    worker.onmessage = e => {
      const { id, mp3Buffer } = e.data;
      const cb = workerQueue.get(id);
      if (cb) {
        cb(mp3Buffer);
        workerQueue.delete(id);
      }
      workerPool.push(worker);
    };
    workerPool.push(worker);
  }
}

initializeWorkerPool();

function loadSettings() {
  const json = localStorage.getItem('customAudioUploadSettings');
  if (json) {
    try {
      const obj = JSON.parse(json);
      if (obj.type === 'user' || obj.type === 'group') targetType = obj.type;
      if (obj.groupId) targetGroupId = obj.groupId;
    } catch {}
  }
}

function saveSettings() {
  const obj = { type: targetType };
  if (targetType === 'group') obj.groupId = targetGroupId;
  localStorage.setItem('customAudioUploadSettings', JSON.stringify(obj));
}

loadSettings();

function generateRandomName() {
  const prefix = "Audio/";
  const rnd = Math.floor(Math.random() * 1e12).toString();
  let name = prefix + rnd;
  return name.length > 50 ? name.slice(0, 50) : name;
}

async function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function extractAssetId(data) {
  if (typeof data.assetId === "number") return data.assetId;
  if (typeof data.id      === "number") return data.id;
  if (typeof data.Id      === "number") return data.Id;
  if (data.audioAsset?.id)               return data.audioAsset.id;
  return null;
}

async function uploadAudioFile(file) {
  const name = generateRandomName();
  const base64 = await fileToBase64(file);
  const target = {
      type: targetType,
      groupId: targetType === 'group' ? targetGroupId : null
  };

  const response = await new Promise(resolve => {
    chrome.runtime.sendMessage({ 
      action: "uploadAudio",
      data: { name, fileAsBase64: base64, target }
    }, resolve);
  });
  
  if (!response || !response.success) {
    return null;
  }
  
  const assetId = extractAssetId(response.data);
  if (!assetId) {
    return null;
  }

  const shortName = name.split("/")[1];
  const url = `https://create.roblox.com/store/asset/${assetId}/${shortName}`;
  return { url, assetId };
}

function encodeInWorker(renderedBuffer, bitRate = 128) {
  return new Promise((resolve, reject) => {
    if (workerPool.length === 0) {
      setTimeout(() => resolve(encodeInWorker(renderedBuffer, bitRate)), 10);
      return;
    }
    
    const worker = workerPool.pop();
    const id = nextWorkerId++;

    const channels = [];
    const numChannels = renderedBuffer.numberOfChannels;
    const length = renderedBuffer.length;
    
    for (let c = 0; c < numChannels; c++) {
      const f32 = renderedBuffer.getChannelData(c);
      const i16 = new Int16Array(length);
      
      for (let i = 0; i < length; i++) {
        const sample = Math.max(-1, Math.min(1, f32[i]));
        i16[i] = sample < 0 ? (sample * 0x8000) | 0 : (sample * 0x7FFF) | 0;
      }
      channels.push(i16);
    }
    
    workerQueue.set(id, buffer => {
      const mp3Blob = new Blob([buffer], { type: 'audio/mp3' });
      resolve(mp3Blob);
    });
    
    worker.postMessage(
      { id, channels, sampleRate: TARGET_SAMPLE_RATE, bitRate },
      channels.map(ch => ch.buffer)
    );
  });
}

const impulseCache = new Map();
const distortionCurveCache = new Map();

async function createImpulseResponse(ctx, duration = 2, roomSize = 'medium') {
  const cacheKey = `${duration}-${roomSize}`;
  if (impulseCache.has(cacheKey)) {
    return impulseCache.get(cacheKey);
  }

  const sampleRate = ctx.sampleRate;
  const length = sampleRate * duration;
  const impulseBuffer = ctx.createBuffer(2, length, sampleRate);
  
  const roomParams = {
    small: { earlyDelay: 0.02, earlyGain: 0.3, lateDecay: 1.5, dampening: 0.7 },
    medium: { earlyDelay: 0.04, earlyGain: 0.25, lateDecay: 2.0, dampening: 0.5 },
    large: { earlyDelay: 0.08, earlyGain: 0.2, lateDecay: 3.0, dampening: 0.3 },
    hall: { earlyDelay: 0.12, earlyGain: 0.15, lateDecay: 4.0, dampening: 0.2 }
  };
  
  const params = roomParams[roomSize] || roomParams.medium;
  
  const impulseL = impulseBuffer.getChannelData(0);
  const impulseR = impulseBuffer.getChannelData(1);
  
  const earlyDelayLength = Math.floor(params.earlyDelay * sampleRate);
  
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const progress = i / length;
    
    let envelope;
    if (i < earlyDelayLength) {
      envelope = params.earlyGain * Math.exp(-time * 10);
    } else {
      envelope = Math.exp(-progress * params.lateDecay) * (1 - params.dampening * progress);
    }
    
    const dampingFactor = 1 - (progress * params.dampening * 0.5);
    impulseL[i] = (Math.random() * 2 - 1) * envelope * dampingFactor;
    impulseR[i] = (Math.random() * 2 - 1) * envelope * dampingFactor;
  }

  impulseCache.set(cacheKey, impulseBuffer);
  return impulseBuffer;
}

function makeDistortionCurve(amount = 2, type = 'soft') {
  const cacheKey = `${amount}-${type}`;
  if (distortionCurveCache.has(cacheKey)) {
    return distortionCurveCache.get(cacheKey);
  }
  
  const n = 4096;
  const curve = new Float32Array(n);
  
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    let y;
    
    switch (type) {
      case 'soft':
        y = Math.tanh(amount * x) / Math.tanh(amount);
        break;
      case 'warm':
        y = x / (1 + Math.abs(amount * x));
        break;
      case 'tube':
        if (Math.abs(x) < 0.3) {
          y = x;
        } else {
          y = Math.sign(x) * (0.3 + 0.7 * Math.tanh((Math.abs(x) - 0.3) * amount));
        }
        break;
      default:
        y = Math.max(-1, Math.min(1, x * amount));
    }
    
    curve[i] = y;
  }
  
  distortionCurveCache.set(cacheKey, curve);
  return curve;
}

function createDelay(ctx, time = 0.3, feedback = 0.3, mix = 0.2) {
  const delay = ctx.createDelay(1.0);
  const feedbackGain = ctx.createGain();
  const mixGain = ctx.createGain();
  const dryGain = ctx.createGain();
  const output = ctx.createGain();
  const input = ctx.createGain();
  
  delay.delayTime.value = time;
  feedbackGain.gain.value = Math.min(0.7, feedback);
  mixGain.gain.value = mix;
  dryGain.gain.value = 1 - mix;
  
  input.connect(dryGain);
  input.connect(delay);
  delay.connect(feedbackGain);
  feedbackGain.connect(delay);
  delay.connect(mixGain);
  
  dryGain.connect(output);
  mixGain.connect(output);
  
  return {
    input: input,
    output: output,
    connect: function(destination) {
      output.connect(destination);
      return destination;
    }
  };
}

function createChorus(ctx, rate = 0.5, depth = 0.003, mix = 0.3) {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const delay = ctx.createDelay(0.02);
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();
  
  lfo.frequency.value = rate;
  lfoGain.gain.value = depth;
  delay.delayTime.value = 0.007;
  dryGain.gain.value = 1 - mix;
  wetGain.gain.value = mix;
  
  input.connect(dryGain);
  input.connect(delay);
  delay.connect(wetGain);
  lfo.connect(lfoGain);
  lfoGain.connect(delay.delayTime);
  
  dryGain.connect(output);
  wetGain.connect(output);
  
  lfo.start();
  
  return {
    input: input,
    output: output,
    connect: function(destination) {
      output.connect(destination);
      return destination;
    }
  };
}

function createCompressor(ctx, threshold = -24, ratio = 6, attack = 0.003, release = 0.25) {
  const compressor = ctx.createDynamicsCompressor();
  
  compressor.threshold.value = threshold;
  compressor.ratio.value = ratio;
  compressor.attack.value = attack;
  compressor.release.value = release;
  compressor.knee.value = 5;
  
  return compressor;
}

const improvedEffectsPool = [
  {
    type: 'gain',
    create: ctx => {
      const g = ctx.createGain();
      g.gain.value = 0.85 + Math.random() * 0.3;
      return g;
    }
  },
  {
    type: 'lowpass',
    create: ctx => {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 2000 + Math.random() * 4000;
      f.Q.value = 0.5 + Math.random() * 1.5;
      return f;
    }
  },
  {
    type: 'highpass',
    create: ctx => {
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 80 + Math.random() * 200;
      f.Q.value = 0.5 + Math.random() * 1.0;
      return f;
    }
  },
  {
    type: 'bandpass',
    create: ctx => {
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 500 + Math.random() * 2000;
      f.Q.value = 1 + Math.random() * 3;
      return f;
    }
  },
  {
    type: 'playbackRate',
    apply: src => {
      src.playbackRate.value = 0.92 + Math.random() * 0.16;
    }
  },
  {
    type: 'reverb',
    create: async (ctx) => {
      const convolver = ctx.createConvolver();
      const roomTypes = ['small', 'medium', 'large'];
      const roomType = roomTypes[Math.floor(Math.random() * roomTypes.length)];
      const duration = roomType === 'small' ? 1.0 : roomType === 'medium' ? 1.5 : 2.0;
      
      convolver.buffer = await createImpulseResponse(ctx, duration, roomType);
      
      const dryGain = ctx.createGain();
      const wetGain = ctx.createGain();
      const output = ctx.createGain();
      const input = ctx.createGain();
      
      const reverbAmount = 0.15 + Math.random() * 0.2;
      dryGain.gain.value = 1 - reverbAmount;
      wetGain.gain.value = reverbAmount;
      
      input.connect(dryGain);
      input.connect(convolver);
      convolver.connect(wetGain);
      dryGain.connect(output);
      wetGain.connect(output);
      
      return {
        input: input,
        output: output,
        connect: function(destination) {
          output.connect(destination);
          return destination;
        }
      };
    }
  },
  {
    type: 'delay',
    create: ctx => {
      const time = 0.1 + Math.random() * 0.2;
      const feedback = 0.2 + Math.random() * 0.2;
      const mix = 0.1 + Math.random() * 0.15;
      return createDelay(ctx, time, feedback, mix);
    }
  },
  {
    type: 'distortion',
    create: ctx => {
      const shaper = ctx.createWaveShaper();
      const types = ['soft', 'warm'];
      const type = types[Math.floor(Math.random() * types.length)];
      const amount = type === 'soft' ? 1.5 + Math.random() * 1.5 : 2 + Math.random() * 2;
      
      shaper.curve = makeDistortionCurve(amount, type);
      shaper.oversample = '2x';
      
      return shaper;
    }
  },
  {
    type: 'chorus',
    create: ctx => {
      const rate = 0.3 + Math.random() * 1.0;
      const depth = 0.002 + Math.random() * 0.003;
      const mix = 0.2 + Math.random() * 0.2;
      return createChorus(ctx, rate, depth, mix);
    }
  },
  {
    type: 'compressor',
    create: ctx => {
      const threshold = -30 + Math.random() * 15;
      const ratio = 2 + Math.random() * 4;
      return createCompressor(ctx, threshold, ratio);
    }
  }
];

async function generateVariations(file) {
  const buffer = await file.arrayBuffer();
  
  const decodeCtx = new AudioContext();
  const decoded = await decodeCtx.decodeAudioData(buffer);
  
  const exclusionGroups = [
    ['distortion', 'compressor'],
    ['lowpass', 'highpass', 'bandpass'],
    ['reverb', 'delay', 'chorus']
  ];

  const effectConfigs = [];
  for (let i = 0; i < VARIATION_COUNT; i++) {
    let chosen = [];
    
    if (SELECTED_EFFECTS.length > 0) {
      chosen = improvedEffectsPool.filter(e => SELECTED_EFFECTS.includes(e.type));
    }

    let availableEffects = improvedEffectsPool.filter(e => !chosen.some(c => c.type === e.type));
    
    const initiallyChosenTypes = chosen.map(c => c.type);
    for (const chosenType of initiallyChosenTypes) {
      for (const group of exclusionGroups) {
        if (group.includes(chosenType)) {
          availableEffects = availableEffects.filter(avail => 
            !group.includes(avail.type) || avail.type === chosenType
          );
        }
      }
    }

    while (chosen.length < 2 && availableEffects.length > 0) {
      const randomIndex = Math.floor(Math.random() * availableEffects.length);
      const randomEffect = availableEffects[randomIndex];
      
      chosen.push(randomEffect);
      availableEffects.splice(randomIndex, 1);

      for (const group of exclusionGroups) {
        if (group.includes(randomEffect.type)) {
          availableEffects = availableEffects.filter(avail => 
            !group.includes(avail.type)
          );
        }
      }
    }
    
    effectConfigs.push(chosen);
  }

  decodeCtx.close();

  const taskFns = effectConfigs.map((chosen, i) => async () => {
    try {
      const maxLength = Math.min(decoded.length, TARGET_SAMPLE_RATE * MAX_RENDER_SECONDS);
      const off = new OfflineAudioContext(decoded.numberOfChannels, maxLength, TARGET_SAMPLE_RATE);
      const src = off.createBufferSource();
      src.buffer = decoded;

      const playbackRateEffect = chosen.find(e => e.type === 'playbackRate');
      if (playbackRateEffect) {
        playbackRateEffect.apply(src);
      }

      let currentNode = src;
      
      for (const effect of chosen) {
        if (effect.create) {
          const effectNode = await effect.create(off);
          
          if (effectNode.input && effectNode.output) {
            currentNode.connect(effectNode.input);
            currentNode = effectNode.output;
          } else {
            currentNode.connect(effectNode);
            currentNode = effectNode;
          }
        }
      }

      currentNode.connect(off.destination);
      src.start();

      const rendered = await off.startRendering();
      
      if (!rendered || rendered.length === 0) {
        throw new Error('Rendered buffer is empty');
      }
      
      let hasAudio = false;
      for (let c = 0; c < rendered.numberOfChannels; c++) {
        const channelData = rendered.getChannelData(c);
        for (let i = 0; i < channelData.length; i++) {
          if (Math.abs(channelData[i]) > 0.001) {
            hasAudio = true;
            break;
          }
        }
        if (hasAudio) break;
      }
      
      if (!hasAudio) {
        throw new Error('No audio data found in rendered buffer');
      }
      
      const normalizedBuffer = normalizeAudio(rendered, off);
      
      const mp3Blob = await encodeInWorker(normalizedBuffer, 128);
      const newName = file.name.replace(/(\.\w+)$/, `_var${i+1}.mp3`);
      
      return new File([mp3Blob], newName, { type: 'audio/mp3' });
      
    } catch (error) {
      
      try {
        const maxLength = Math.min(decoded.length, TARGET_SAMPLE_RATE * MAX_RENDER_SECONDS);
        const off = new OfflineAudioContext(decoded.numberOfChannels, maxLength, TARGET_SAMPLE_RATE);
        const src = off.createBufferSource();
        src.buffer = decoded;
        
        const gainNode = off.createGain();
        gainNode.gain.value = 0.9;
        
        src.connect(gainNode);
        gainNode.connect(off.destination);
        src.start();
        
        const rendered = await off.startRendering();
        const normalizedBuffer = normalizeAudio(rendered, off);
        const mp3Blob = await encodeInWorker(normalizedBuffer, 128);
        const newName = file.name.replace(/(\.\w+)$/, `_var${i+1}_safe.mp3`);
        return new File([mp3Blob], newName, { type: 'audio/mp3' });
      } catch (fallbackError) {
        const newName = file.name.replace(/(\.\w+)$/, `_var${i+1}_original.mp3`);
        return new File([file], newName, { type: 'audio/mp3' });
      }
    }
  });

  const results = new Array(VARIATION_COUNT);
  let index = 0;
  
  async function worker() {
    while (index < taskFns.length) {
      const i = index++;
      results[i] = await taskFns[i]();
    }
  }
  
  await Promise.all(Array.from({ length: RENDER_CONCURRENCY }, worker));
  return results;
}

function normalizeAudio(buffer, audioContext) {
  let maxAmplitude = 0;
  const numChannels = buffer.numberOfChannels;
  
  for (let c = 0; c < numChannels; c++) {
    const channelData = buffer.getChannelData(c);
    for (let i = 0; i < channelData.length; i++) {
      const abs = Math.abs(channelData[i]);
      if (abs > maxAmplitude) maxAmplitude = abs;
    }
  }
  
  if (maxAmplitude === 0 || maxAmplitude < 0.001) {
    return buffer;
  }

  const targetLevel = 0.95;
  const gain = Math.min(targetLevel / maxAmplitude, 4.0); 

  const normalizedBuffer = audioContext.createBuffer(
    numChannels,
    buffer.length,
    buffer.sampleRate
  );

  for (let c = 0; c < numChannels; c++) {
    const channelData = buffer.getChannelData(c);
    const newChannelData = normalizedBuffer.getChannelData(c);
    for (let i = 0; i < channelData.length; i++) {
      newChannelData[i] = Math.max(-1, Math.min(1, channelData[i] * gain));
    }
  }
  
  return normalizedBuffer;
}

async function uploadAll(variations) {
  const results = new Array(variations.length);
  let idx = 0;
  
  async function worker() {
    while (idx < variations.length) {
      const i = idx++;
      try {
        results[i] = await uploadAudioFile(variations[i]);
        await new Promise(r => setTimeout(r, 50));
      } catch (error) {
        results[i] = null;
      }
    }
  }
  
  await Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, worker));
  return results;
}

function showLoader(container) {
  container.innerHTML = '';
  const loader = document.createElement("div");
  loader.className = "loaderScreen";
  loader.draggable = false;
  loader.style.cssText = `
    display: flex;
    justify-content: center;
    align-items: center;
    user-select: none;
    height: 100%;
  `;
  const img = document.createElement("img");
  img.src = chrome.runtime.getURL('assets/icons/Related.gif');
  img.alt = "Processando…";
  img.draggable = false;
  img.style.cssText = `
    user-select: none;
    -webkit-user-drag: none;
    -webkit-user-select: none;
  `;
  loader.appendChild(img);
  container.appendChild(loader);
}

function hideLoaderAndReload() {
  if (observer) {
    observer.disconnect();
  }
  location.reload();
}

async function onProcessClick() {
  const input = document.createElement("input");
  input.type     = "file";
  input.accept   = ".mp3,.ogg,.wav,.flac";
  input.multiple = false;
  input.style.display = "none";

  input.addEventListener("change", async e => {
    const file = e.target.files[0];
    if (!file) return;
    
    isUploading = true;

    const container = findUploadContainer();
    if (container) showLoader(container);

    try {
      
      const variations = await generateVariations(file);
      const uploadResults = await uploadAll(variations);

      try {
        const variationsData = await Promise.all(
          variations.map(async (variationFile, index) => {
            const base64 = await fileToBase64(variationFile);
            const uploadResult = uploadResults[index];
            const assetId = uploadResult ? uploadResult.assetId : null;
            
            return {
              name: variationFile.name,
              size: variationFile.size,
              type: variationFile.type,
              data: `data:${variationFile.type};base64,${base64}`,
              assetId: assetId
            };
          })
        );

        const response = await new Promise(resolve => {
          chrome.runtime.sendMessage({
            action: "saveToHistory",
            data: {
              originalName: file.name,
              variations: variationsData
            }
          }, resolve);
        });

        if (response.success) {

        }
      } catch (err) {

      }
    } catch (error) {
      
    } finally {
      hideLoaderAndReload();
    }
  });

  document.body.appendChild(input);
  input.click();
  document.body.removeChild(input);
}

async function onUploadClick() {
    const input = document.createElement("input");
    input.type     = "file";
    input.accept   = ".mp3,.ogg,.wav,.flac";
    input.multiple = true;
    input.style.display = "none";

    input.addEventListener("change", async (e) => {
        const files = Array.from(e.target.files);
        isUploading = true;

        const container = findUploadContainer();
        if (container) showLoader(container);

        await Promise.all(files.map(f => uploadAudioFile(f)));
        hideLoaderAndReload();
    });

    document.body.appendChild(input);
    input.click();
    document.body.removeChild(input);
}

function findUploadContainer(isDecal) {
  const css = isDecal ? decalCssSelectors : cssSelectors;
  const xpath = isDecal ? decalXpathSelectors : xpathSelectors;

  for (const sel of css) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  for (const path of xpath) {
    const node = document.evaluate(
      path, document, null,
      XPathResult.FIRST_ORDERED_NODE_TYPE,
      null
    ).singleNodeValue;
    if (node) return node;
  }
  return null;
}

function initContent() {
  observer = new MutationObserver(createUploadButton);
  observer.observe(document.body, { childList: true, subtree: true });
  createUploadButton();
}

const cssSelectors = [
  "#applayout-scroll-container > div > main > section > div > div.web-blox-css-tss-yfqtw3-container > div.web-blox-css-tss-18hw7tw-operationSection > div",
  "#applayout-scroll-container > div > main > section > div > div.web-blox-css-tss-yfqtw3-container > div > div.MuiGrid-root.web-blox-css-tss-xwrshw-Grid-root-createAssetZone-createAssetZoneEmpty"
];
const xpathSelectors = [
  "/html/body/div/div/div/div[2]/div/main/section/div/div[3]/div/div[2]",
  "/html/body/div/div/div/div[2]/div/main/section/div/div[3]/div[1]/div"
];

function ensureStyle() {
  if (document.getElementById('custom-controls-style')) return;
  const st = document.createElement('style');
  st.id = 'custom-controls-style';
  st.textContent = `
    #custom-controls-container { display: flex; flex-direction: column; align-items: center; margin-bottom:12px; gap: 14px; order:-1; }
      #custom-chooser, #custom-multi, #custom-process { display: flex; align-items: center; margin-right:8px; }
      #custom-chooser select, #custom-chooser input, #custom-chooser button,
      #custom-multi button, #custom-process button {
        padding: 6px 12px;
        border: 1px solid #ccc;
        border-radius: 6px;
        margin-right: 4px;
        background-color: rgb(249, 249, 249);
        color: rgb(17, 18, 22);
        font-family: "Builder Sans", Helvetica, Arial, san-serif;
        font-weight: 800;
        height: 35px;
        cursor: pointer;
      }

      #custom-chooser select:hover{ background-color: rgb(187, 188, 197); border: 1px solid rgb(187, 188, 197); }
      #custom-chooser button:hover{ background-color: rgb(187, 188, 197); border: 1px solid rgb(187, 188, 197); }
      #custom-multi button:hover{ background-color: rgb(187, 188, 197); border: 1px solid rgb(187, 188, 197); }
      #custom-process button:hover{ background-color: rgb(187, 188, 197); border: 1px solid rgb(187, 188, 197); }
  `;
  document.head.appendChild(st);
}

function removeWrapper() {
  const existing = document.querySelector('#custom-controls-container');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }
}

function createUploadButton() {
  if (isUploading) return;
  if (!window.location.search.includes('activeTab=Audio')) return;

  let container = null;
  for (const sel of cssSelectors) {
    container = document.querySelector(sel);
    if (container) break;
  }
  if (!container) {
    for (const xp of xpathSelectors) {
      const node = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      if (node) { container = node; break; }
    }
  }
  if (!container) return;

  if (container.querySelector('#custom-controls-container')) return;

  ensureStyle();

  const gridZone = document.querySelector('[class*="Grid-root-createAssetZone"]');
  if (gridZone) gridZone.style.height = '360px';

  const wrapper = document.createElement('div');
  wrapper.id = 'custom-controls-container';

  if (chooserEnabled) {
    const chooser = document.createElement('div');
    chooser.id = 'custom-chooser';
    const select = document.createElement('select');
    select.add(new Option(chrome.i18n.getMessage('userid'),'userid'));
    select.add(new Option(chrome.i18n.getMessage('grupid'),'groupid'));
    select.value = targetType === 'group' ? 'groupid' : 'userid';
    chooser.appendChild(select);
    const input = document.createElement('input');
    input.type = 'number';
    input.placeholder = chrome.i18n.getMessage('grup_id');
    input.style.display = targetType === 'group' ? '' : 'none';
    if (targetGroupId) input.value = targetGroupId;
    chooser.appendChild(input);
    select.addEventListener('change', () => {
      input.style.display = select.value === 'groupid' ? '' : 'none';
    });
    const saveBtn = document.createElement('button');
    saveBtn.textContent = chrome.i18n.getMessage('save_button');
    saveBtn.addEventListener('click', () => {
      if (select.value === 'userid') {
        targetType = 'user';
        targetGroupId = null;
      } else {
        const v = input.value.trim();
        if (!v) return
        targetType = 'group';
        targetGroupId = v;
      }
      saveSettings();
    });
    chooser.appendChild(saveBtn);
    wrapper.appendChild(chooser);
  }

  if (multiUploadEnabled) {
    const multiDiv = document.createElement('div');
    multiDiv.id = 'custom-multi';
    const uploadBtn = document.createElement('button');
    uploadBtn.id = 'custom-upload-button';
    uploadBtn.textContent = chrome.i18n.getMessage('multi_upload_button');
    uploadBtn.addEventListener('click', onUploadClick);
    multiDiv.appendChild(uploadBtn);
    wrapper.appendChild(multiDiv);
  }

  if (generatedUploadEnabled) {
    const processDiv = document.createElement('div');
    processDiv.id = 'custom-process';
    const processBtn = document.createElement('button');
    processBtn.id = 'custom-process-button';
    processBtn.textContent = chrome.i18n.getMessage('generate_upload_button');
    processBtn.addEventListener('click', onProcessClick);
    processDiv.appendChild(processBtn);
    wrapper.appendChild(processDiv);
  }

  container.prepend(wrapper);
}

chrome.storage.sync.get(
  { multiUploadEnabled: true, generatedUploadEnabled: true, chooserEnabled: true },
  prefs => {
    multiUploadEnabled = prefs.multiUploadEnabled;
    generatedUploadEnabled = prefs.generatedUploadEnabled;
    chooserEnabled     = prefs.chooserEnabled;
    initContent();
  }
);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  let shouldRebuild = false;
  if (changes.multiUploadEnabled) {
    multiUploadEnabled = changes.multiUploadEnabled.newValue;
    shouldRebuild = true;
  }
  if (changes.generatedUploadEnabled){
    generatedUploadEnabled = changes.generatedUploadEnabled.newValue;
    shouldRebuild = true;
  }
  if (changes.chooserEnabled) {
    chooserEnabled = changes.chooserEnabled.newValue;
    shouldRebuild = true;
  }
  if (shouldRebuild) {
    removeWrapper();
    createUploadButton();
  }
});