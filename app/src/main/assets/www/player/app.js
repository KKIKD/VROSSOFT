import { VREngine, VRVideoExporter } from './vr-engine.js';

const IS_LITE = new URLSearchParams(location.search).get('lite') === '1';
const IS_PICO4 = new URLSearchParams(location.search).get('pico') === '1';
const STORAGE_KEY = IS_PICO4 ? 'vr_vision_pico4_settings_v1' : (IS_LITE ? 'vr_vision_lite_settings_v1' : 'vr_vision_settings_v1');
const RESUME_KEY = 'vr_vision_resume_v1';

const DEFAULT_SETTINGS = {
  vrMode: !IS_PICO4,
  projection: 'theater',
  sourceFormat: '2d',
  screenSize: 1.0,
  screenDistance: 2.4,
  curvature: 0.45,
  depth3d: IS_LITE ? 0.0 : 0.45,
  distortion: 0.22,
  ipdOffset: 0.0,
  fov: 78,
  fisheyeFov: 180,
  convergence: 0.0,
  verticalOffset: 0.0,
  brightness: 1.0,
  contrast: 1.0,
  saturation: 1.0,
  bgTheme: IS_LITE ? 'black' : 'grid'
};

// DOM Elements
const videoEl = document.getElementById('videoEl');
const canvas = document.getElementById('vrCanvas');
const hud = document.getElementById('hud');
const fileNameEl = document.getElementById('fileName');
const sourceOverlay = document.getElementById('sourceOverlay');
const settingsDrawer = document.getElementById('settingsDrawer');
const toastEl = document.getElementById('toast');

const fileInput = document.getElementById('fileInput');
const urlInput = document.getElementById('urlInput');
const btnLoadUrl = document.getElementById('btnLoadUrl');
const btnDemoVideo = document.getElementById('btnDemoVideo');
const btnCloseOverlay = document.getElementById('btnCloseOverlay');
const btnOpenModal = document.getElementById('btnOpenModal');
const btnReturnHome = document.getElementById('btnReturnHome');
if (btnReturnHome) {
  btnReturnHome.addEventListener('click', () => {
    if (window.AndroidBridge && typeof window.AndroidBridge.returnToHome === 'function') {
      videoEl.pause();
      window.AndroidBridge.returnToHome();
    } else {
      history.back();
    }
  });
}

if (new URLSearchParams(location.search).get('autopick') === '1') {
  setTimeout(() => {
    if (window.AndroidBridge && typeof window.AndroidBridge.pickVideoNative === 'function') {
      window.AndroidBridge.pickVideoNative();
    }
  }, 250);
}

const btnVrMode = document.getElementById('btnVrMode');
const btnGaze = document.getElementById('btnGaze');
const btnGyro = document.getElementById('btnGyro');
const btnRecenter = document.getElementById('btnRecenter');
const btnFullscreen = document.getElementById('btnFullscreen');
const btnSettings = document.getElementById('btnSettings');
const btnCloseSettings = document.getElementById('btnCloseSettings');

const seekBar = document.getElementById('seekBar');
const timeCurrent = document.getElementById('timeCurrent');
const timeTotal = document.getElementById('timeTotal');
const btnRewind = document.getElementById('btnRewind');
const btnPlayPause = document.getElementById('btnPlayPause');
const btnCenterPlayLeft = document.getElementById('btnCenterPlayLeft');
const btnCenterPlayRight = document.getElementById('btnCenterPlayRight');
const btnForward = document.getElementById('btnForward');
const btnSpeed = document.getElementById('btnSpeed');
const btnAB = document.getElementById('btnAB');
const btnLoop = document.getElementById('btnLoop');
const btnMute = document.getElementById('btnMute');

// Settings controls
const projButtons = document.querySelectorAll('#projGroup button');
const srcButtons = document.querySelectorAll('#srcGroup button');
const bgThemeButtons = document.querySelectorAll('#bgThemeGroup button');
const rngDepth3d = document.getElementById('rngDepth3d');
const rngScreenSize = document.getElementById('rngScreenSize');
const rngCurvature = document.getElementById('rngCurvature');
const rngScreenDist = document.getElementById('rngScreenDist');
const rngDistortion = document.getElementById('rngDistortion');
const rngIpd = document.getElementById('rngIpd');
const rngFov = document.getElementById('rngFov');
const rngFisheyeFov = document.getElementById('rngFisheyeFov');
const rngConvergence = document.getElementById('rngConvergence');
const rngVertical = document.getElementById('rngVertical');
const rngBrightness = document.getElementById('rngBrightness');
const rngContrast = document.getElementById('rngContrast');
const rngSaturation = document.getElementById('rngSaturation');
const subInput = document.getElementById('subInput');
const subStatus = document.getElementById('subStatus');
const btnResetSettings = document.getElementById('btnResetSettings');

const valDepth3d = document.getElementById('valDepth3d');
const valScreenSize = document.getElementById('valScreenSize');
const valCurvature = document.getElementById('valCurvature');
const valScreenDist = document.getElementById('valScreenDist');
const valDistortion = document.getElementById('valDistortion');
const valIpd = document.getElementById('valIpd');
const valFov = document.getElementById('valFov');
const valFisheyeFov = document.getElementById('valFisheyeFov');
const valConvergence = document.getElementById('valConvergence');
const valVertical = document.getElementById('valVertical');
const valBrightness = document.getElementById('valBrightness');
const valContrast = document.getElementById('valContrast');
const valSaturation = document.getElementById('valSaturation');

const vrSubtitles = document.getElementById('vrSubtitles');
const subTexts = document.querySelectorAll('#vrSubtitles .sub-text');
const vrGazeLayer = document.getElementById('vrGazeLayer');
const gazePanelLeft = document.querySelector('.gaze-panel-left');
const gazePanelRight = document.querySelector('.gaze-panel-right');
const reticleRings = document.querySelectorAll('.reticle-ring');

// Initialize Engine
const engine = new VREngine(canvas, { lite: IS_LITE });
loadSettings();
if (IS_PICO4) {
  document.title = 'VR Vision (PICO 4)';
}

// State
let gyroEnabled = !IS_PICO4;
if (!gyroEnabled && btnGyro) {
  btnGyro.classList.remove('active');
}
let hasGyroData = false;
let rawGyro = { yaw: 0, pitch: 0, roll: 0 };
let yawOffset = 0;
let manualOffset = { yaw: 0, pitch: 0 };
let hudVisible = true;
let hudTimer = null;
let wakeLock = null;
let currentObjectUrl = null;
let demoStreamStop = null;
let isSeeking = false;
const speeds = [0.5, 1.0, 1.25, 1.5, 2.0];
let speedIdx = 1;

// ---------- Toast ----------
let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
}

// ---------- Settings Persistence & UI Sync ----------
function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved) {
      Object.assign(engine.settings, DEFAULT_SETTINGS, saved);
    }
  } catch (_) {}
  syncSettingsUI();
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(engine.settings));
  } catch (_) {}
}

function syncSettingsUI() {
  const s = engine.settings;
  document.body.classList.toggle('vr-active', s.vrMode);
  btnVrMode.classList.toggle('active', s.vrMode);
  btnVrMode.textContent = s.vrMode ? '🥽 2眼VR' : '📱 1眼';

  projButtons.forEach((b) => b.classList.toggle('active', b.dataset.proj === s.projection));
  srcButtons.forEach((b) => b.classList.toggle('active', b.dataset.src === s.sourceFormat));
  bgThemeButtons.forEach((b) => b.classList.toggle('active', b.dataset.bg === s.bgTheme));

  rngDepth3d.value = s.depth3d;
  valDepth3d.textContent = Math.round(s.depth3d * 100) + '%';

  rngScreenSize.value = s.screenSize;
  valScreenSize.textContent = s.screenSize.toFixed(2) + 'x';

  rngCurvature.value = s.curvature;
  valCurvature.textContent = Math.round(s.curvature * 100) + '%';

  rngScreenDist.value = s.screenDistance;
  valScreenDist.textContent = s.screenDistance.toFixed(1) + 'm';

  rngDistortion.value = s.distortion;
  valDistortion.textContent = s.distortion.toFixed(2);

  rngIpd.value = s.ipdOffset;
  valIpd.textContent = (s.ipdOffset >= 0 ? '+' : '') + s.ipdOffset.toFixed(2);

  rngFov.value = s.fov;
  valFov.textContent = s.fov + '°';

  rngFisheyeFov.value = s.fisheyeFov;
  valFisheyeFov.textContent = s.fisheyeFov + '°';

  rngConvergence.value = s.convergence;
  valConvergence.textContent = s.convergence.toFixed(3);

  rngVertical.value = s.verticalOffset;
  valVertical.textContent = s.verticalOffset.toFixed(3);

  rngBrightness.value = s.brightness;
  valBrightness.textContent = Math.round(s.brightness * 100) + '%';

  rngContrast.value = s.contrast;
  valContrast.textContent = Math.round(s.contrast * 100) + '%';

  rngSaturation.value = s.saturation;
  valSaturation.textContent = Math.round(s.saturation * 100) + '%';
}

// ---------- Video Loading ----------
function cleanupMedia() {
  if (demoStreamStop) {
    demoStreamStop();
    demoStreamStop = null;
  }
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }
  videoEl.srcObject = null;
  videoEl.removeAttribute('src');
}

function startVideoPlayback(label) {
  fileNameEl.textContent = label;
  sourceOverlay.classList.add('hidden');
  btnCloseOverlay.style.display = 'inline-flex';
  videoEl.play().then(() => {
    updatePlayPauseBtn();
    requestWakeLock();
    scheduleHudAutoHide();
  }).catch(() => {
    updatePlayPauseBtn();
    showToast('再生ボタンを押して開始してください');
  });
}

const filePickerLabel = document.getElementById('filePickerLabel');
if (filePickerLabel) {
  filePickerLabel.addEventListener('click', (e) => {
    if (window.AndroidBridge && typeof window.AndroidBridge.pickVideoNative === 'function') {
      e.preventDefault();
      window.AndroidBridge.pickVideoNative();
    }
  });
}

window.onNativeVideoPicked = (streamUrl, name) => {
  if (/\.(zip|rar|7z|lzh)$/i.test(name)) {
    showToast('ZIP等の圧縮ファイルは先に解凍してから動画を選んでください');
    return;
  }
  cleanupMedia();
  videoEl.src = streamUrl;
  videoEl.load();
  startVideoPlayback(name);
};

fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  if (/\.(zip|rar|7z|lzh)$/i.test(file.name)) {
    showToast('ZIP等の圧縮ファイルは先に解凍してから動画を選んでください');
    return;
  }
  cleanupMedia();
  currentObjectUrl = URL.createObjectURL(file);
  videoEl.src = currentObjectUrl;
  videoEl.load();
  startVideoPlayback(file.name);
});

videoEl.addEventListener('error', () => {
  showToast('この動画形式・コーデックは再生できない可能性があります (MP4/MKV推奨)');
});

videoEl.addEventListener('loadedmetadata', () => {
  const name = (fileNameEl.textContent || '').toLowerCase();
  const vw = videoEl.videoWidth || 0;
  const vh = videoEl.videoHeight || 1;
  const aspect = vw / vh;

  let changed = false;
  if (/tb|top.?bottom|\bou\b/.test(name)) {
    engine.settings.sourceFormat = 'tb';
    changed = true;
  } else if (/sbs|side.?by.?side|vr180|180|_lr\b/.test(name) || (vw >= 2560 && aspect >= 1.95)) {
    engine.settings.sourceFormat = 'sbs';
    changed = true;
  }

  if (/vr180|180/.test(name)) {
    engine.settings.projection = 'dome180';
    changed = true;
  } else if (/360|vr360/.test(name)) {
    engine.settings.projection = 'sphere360';
    changed = true;
  }

  if (changed) {
    saveSettings();
    syncSettingsUI();
    showToast(`VR形式を自動設定: ${engine.settings.sourceFormat.toUpperCase()} / ${engine.settings.projection}`);
  }

  // Reset A-B repeat on new video
  abStart = null;
  abEnd = null;
  btnAB.classList.remove('active');
  btnAB.textContent = '🔁 AB';

  // Resume playback from saved position
  if (isFinite(videoEl.duration) && videoEl.duration > 15 && !isExporting) {
    try {
      const map = JSON.parse(localStorage.getItem(RESUME_KEY) || '{}');
      const key = `${fileNameEl.textContent}_${Math.round(videoEl.duration)}`;
      const savedPos = map[key];
      if (savedPos && savedPos > 5 && savedPos < videoEl.duration - 5) {
        videoEl.currentTime = savedPos;
        showToast(`前回の続きから再生: ${formatTime(savedPos)}`);
      }
    } catch (_) {}
  }
});

btnLoadUrl.addEventListener('click', () => {
  const url = urlInput.value.trim();
  if (!url) return;
  cleanupMedia();
  videoEl.src = url;
  videoEl.load();
  startVideoPlayback(url.split('/').pop() || 'オンライン動画');
});

btnDemoVideo.addEventListener('click', () => {
  cleanupMedia();
  const demoCanvas = document.createElement('canvas');
  demoCanvas.width = 1280;
  demoCanvas.height = 720;
  const ctx = demoCanvas.getContext('2d');
  let rafId = 0;
  let t = 0;

  const drawDemo = () => {
    t += 0.02;
    // Sky / space gradient background
    const grad = ctx.createLinearGradient(0, 0, 0, 720);
    grad.addColorStop(0, '#071329');
    grad.addColorStop(0.55, '#132a52');
    grad.addColorStop(1, '#09111f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1280, 720);

    // Horizon perspective grid
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 2;
    for (let i = -8; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo(640 + i * 35, 420);
      ctx.lineTo(640 + i * 190, 720);
      ctx.stroke();
    }
    for (let j = 0; j < 8; j++) {
      const p = ((j / 8) + (t * 0.25) % (1 / 8));
      const y = 420 + p * p * 300;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(1280, y);
      ctx.stroke();
    }

    // Floating glowing spheres (great for testing pseudo-3D depth)
    for (let k = 0; k < 5; k++) {
      const x = 640 + Math.sin(t * 0.9 + k * 1.3) * 420;
      const y = 260 + Math.cos(t * 1.2 + k * 1.7) * 110;
      const r = 34 + Math.sin(t + k) * 12;
      const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.35, k % 2 === 0 ? '#38bdf8' : '#a855f7');
      g.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center title
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('VR VISION DEMO', 640, 220);
    ctx.fillStyle = '#bae6fd';
    ctx.font = '24px sans-serif';
    ctx.fillText('スマホを動かしてVR空間を見渡せます', 640, 270);

    rafId = requestAnimationFrame(drawDemo);
  };
  drawDemo();

  const stream = demoCanvas.captureStream(30);
  videoEl.srcObject = stream;
  demoStreamStop = () => {
    cancelAnimationFrame(rafId);
    stream.getTracks().forEach((tr) => tr.stop());
  };
  startVideoPlayback('テスト用VRデモ映像');
});

btnOpenModal.addEventListener('click', () => {
  sourceOverlay.classList.remove('hidden');
});

btnCloseOverlay.addEventListener('click', () => {
  sourceOverlay.classList.add('hidden');
});

// ---------- Player Controls ----------
function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function updatePlayPauseBtn() {
  const paused = videoEl.paused;
  btnPlayPause.textContent = paused ? '▶ 再生' : '⏸ 一時停止';
  const icon = paused ? '▶' : '⏸';
  if (btnCenterPlayLeft) btnCenterPlayLeft.textContent = icon;
  if (btnCenterPlayRight) btnCenterPlayRight.textContent = icon;
}

function togglePlayPause() {
  if (videoEl.paused) {
    videoEl.play().catch(() => {});
    scheduleHudAutoHide();
  } else {
    videoEl.pause();
  }
  updatePlayPauseBtn();
}

btnPlayPause.addEventListener('click', togglePlayPause);
if (btnCenterPlayLeft) btnCenterPlayLeft.addEventListener('click', togglePlayPause);
if (btnCenterPlayRight) btnCenterPlayRight.addEventListener('click', togglePlayPause);

btnRewind.addEventListener('click', () => {
  if (isFinite(videoEl.duration)) {
    videoEl.currentTime = Math.max(0, videoEl.currentTime - 10);
  }
});

btnForward.addEventListener('click', () => {
  if (isFinite(videoEl.duration)) {
    videoEl.currentTime = Math.min(videoEl.duration, videoEl.currentTime + 10);
  }
});

btnSpeed.addEventListener('click', () => {
  speedIdx = (speedIdx + 1) % speeds.length;
  const sp = speeds[speedIdx];
  videoEl.playbackRate = sp;
  btnSpeed.textContent = sp + 'x';
});

btnLoop.addEventListener('click', () => {
  videoEl.loop = !videoEl.loop;
  btnLoop.classList.toggle('active', videoEl.loop);
  showToast(videoEl.loop ? 'ループ再生 ON' : 'ループ再生 OFF');
});

btnMute.addEventListener('click', () => {
  videoEl.muted = !videoEl.muted;
  btnMute.textContent = videoEl.muted ? '🔇' : '🔊';
});

seekBar.addEventListener('input', () => {
  isSeeking = true;
  if (isFinite(videoEl.duration) && videoEl.duration > 0) {
    timeCurrent.textContent = formatTime((seekBar.value / 1000) * videoEl.duration);
  }
});

seekBar.addEventListener('change', () => {
  if (isFinite(videoEl.duration) && videoEl.duration > 0) {
    videoEl.currentTime = (seekBar.value / 1000) * videoEl.duration;
  }
  isSeeking = false;
});

let lastResumeSave = 0;
videoEl.addEventListener('timeupdate', () => {
  if (!isSeeking && isFinite(videoEl.duration) && videoEl.duration > 0) {
    seekBar.value = Math.round((videoEl.currentTime / videoEl.duration) * 1000);
    timeCurrent.textContent = formatTime(videoEl.currentTime);
    timeTotal.textContent = formatTime(videoEl.duration);

    // A-B Repeat
    if (abStart !== null && abEnd !== null && videoEl.currentTime >= abEnd) {
      videoEl.currentTime = abStart;
    }

    // Save resume position every 2s
    const now = Date.now();
    if (now - lastResumeSave > 2000 && videoEl.duration > 15 && !isExporting) {
      lastResumeSave = now;
      try {
        const map = JSON.parse(localStorage.getItem(RESUME_KEY) || '{}');
        const key = `${fileNameEl.textContent}_${Math.round(videoEl.duration)}`;
        map[key] = Math.floor(videoEl.currentTime);
        localStorage.setItem(RESUME_KEY, JSON.stringify(map));
      } catch (_) {}
    }
  }
  updateSubtitleDisplay(videoEl.currentTime);
});

videoEl.addEventListener('play', updatePlayPauseBtn);
videoEl.addEventListener('pause', updatePlayPauseBtn);

// ---------- VR Mode, Fullscreen, WakeLock ----------
btnVrMode.addEventListener('click', () => {
  engine.settings.vrMode = !engine.settings.vrMode;
  saveSettings();
  syncSettingsUI();
  showToast(engine.settings.vrMode ? '2眼VRモード (ゴーグル用)' : '1眼通常モード');
});

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (_) {}
}

btnFullscreen.addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      }
      requestWakeLock();
      showToast('全画面・横向きモード');
    } else {
      await document.exitFullscreen();
    }
  } catch (_) {
    showToast('全画面に切り替えられませんでした');
  }
});

// ---------- Settings Drawer ----------
btnSettings.addEventListener('click', () => {
  settingsDrawer.classList.add('open');
  clearTimeout(hudTimer);
});

btnCloseSettings.addEventListener('click', () => {
  settingsDrawer.classList.remove('open');
});

projButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    engine.settings.projection = btn.dataset.proj;
    saveSettings();
    syncSettingsUI();
  });
});

srcButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    engine.settings.sourceFormat = btn.dataset.src;
    saveSettings();
    syncSettingsUI();
  });
});

function bindSlider(el, key) {
  el.addEventListener('input', () => {
    engine.settings[key] = parseFloat(el.value);
    saveSettings();
    syncSettingsUI();
  });
}

  bgThemeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      engine.settings.bgTheme = btn.dataset.bg;
      saveSettings();
      syncSettingsUI();
    });
  });

  bindSlider(rngDepth3d, 'depth3d');
  bindSlider(rngScreenSize, 'screenSize');
  bindSlider(rngCurvature, 'curvature');
  bindSlider(rngScreenDist, 'screenDistance');
  bindSlider(rngDistortion, 'distortion');
  bindSlider(rngIpd, 'ipdOffset');
  bindSlider(rngFov, 'fov');
  bindSlider(rngFisheyeFov, 'fisheyeFov');
  bindSlider(rngConvergence, 'convergence');
  bindSlider(rngVertical, 'verticalOffset');
  bindSlider(rngBrightness, 'brightness');
  bindSlider(rngContrast, 'contrast');
  bindSlider(rngSaturation, 'saturation');

btnResetSettings.addEventListener('click', () => {
  Object.assign(engine.settings, DEFAULT_SETTINGS);
  saveSettings();
  syncSettingsUI();
  showToast('設定をリセットしました');
});

// ---------- Gyroscope (Android DeviceOrientation) & Touch Drag ----------
function handleDeviceOrientation(e) {
  if (e.alpha === null || e.beta === null || e.gamma === null) return;
  hasGyroData = true;

  const deg2rad = Math.PI / 180;
  const alpha = e.alpha * deg2rad;
  const beta = e.beta * deg2rad;
  const gamma = e.gamma * deg2rad;

  // Convert device Euler (Z-X'-Y'') to world-to-device rotation, then compensate screen orientation
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  const cb = Math.cos(beta), sb = Math.sin(beta);
  const cg = Math.cos(gamma), sg = Math.sin(gamma);

  // Device forward vector (-Z in device coords) in world ENU coords
  // And screen orientation angle (0, 90, -90/270, 180)
  const orientAngle = ((screen.orientation ? screen.orientation.angle : window.orientation) || 0) * deg2rad;

  // Standard WebVR/Three.js DeviceOrientation quaternion/Euler extraction
  // R_z(alpha) * R_x(beta) * R_y(gamma)
  const m13 = ca * sg + sa * sb * cg;
  const m23 = sa * sg - ca * sb * cg;
  const m33 = cb * cg;

  // Adjust for landscape-primary (90 deg) vs portrait (0 deg)
  let lookX, lookY, lookZ;
  // Camera -Z axis in device space rotated by screen angle
  const sinO = Math.sin(-orientAngle);
  const cosO = Math.cos(-orientAngle);

  // Device -Z is (0, 0, -1), device up is (sinO, cosO, 0)
  lookX = -m13;
  lookY = -m23;
  lookZ = -m33;

  // Yaw in horizontal plane, Pitch from Z-up
  const yaw = Math.atan2(lookX, lookY);
  const pitch = Math.asin(Math.max(-1, Math.min(1, lookZ)));

  // Subtle roll compensation
  const m11 = ca * cg - sa * sb * sg;
  const m12 = -sa * cb;
  const upZ = -(cb * sg) * sinO + (sb) * cosO;
  const roll = Math.atan2(sinO * m11 + cosO * m12, upZ) * 0.0; // Keep horizon level for comfort

  rawGyro.yaw = -yaw;
  rawGyro.pitch = pitch;
  rawGyro.roll = roll;
}

window.addEventListener('deviceorientation', handleDeviceOrientation, true);

btnGyro.addEventListener('click', async () => {
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try {
      const res = await DeviceOrientationEvent.requestPermission();
      if (res !== 'granted') {
        showToast('ジャイロセンサーの許可が必要です');
        return;
      }
    } catch (_) {}
  }
  gyroEnabled = !gyroEnabled;
  btnGyro.classList.toggle('active', gyroEnabled);
  showToast(gyroEnabled ? 'ジャイロ追従 ON' : 'ジャイロ追従 OFF (タッチ操作)');
});

function recenterView() {
  if (gyroEnabled && hasGyroData) {
    yawOffset = -rawGyro.yaw;
    manualOffset.yaw = 0;
    manualOffset.pitch = 0;
  } else {
    manualOffset.yaw = 0;
    manualOffset.pitch = 0;
  }
  showToast('正面をリセットしました');
}

btnRecenter.addEventListener('click', recenterView);

// Touch / Pointer drag for manual look-around
let dragging = false;
let dragMoved = false;
let lastPtr = { x: 0, y: 0 };

canvas.addEventListener('pointerdown', (e) => {
  dragging = true;
  dragMoved = false;
  lastPtr = { x: e.clientX, y: e.clientY };
});

window.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastPtr.x;
  const dy = e.clientY - lastPtr.y;
  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true;
  lastPtr = { x: e.clientX, y: e.clientY };

  manualOffset.yaw += dx * 0.004;
  manualOffset.pitch = Math.max(-1.3, Math.min(1.3, manualOffset.pitch + dy * 0.004));
});

window.addEventListener('pointerup', () => {
  if (dragging && !dragMoved) {
    toggleHud();
  }
  dragging = false;
});

function toggleHud() {
  hudVisible = !hudVisible;
  hud.classList.toggle('hidden', !hudVisible);
  if (hudVisible) scheduleHudAutoHide();
}

function scheduleHudAutoHide() {
  clearTimeout(hudTimer);
  if (!videoEl.paused && !settingsDrawer.classList.contains('open')) {
    hudTimer = setTimeout(() => {
      hudVisible = false;
      hud.classList.add('hidden');
    }, 4500);
  }
}

// ---------- Main Render Loop ----------
let lastRenderTime = 0;
function renderLoop(now = 0) {
  if (IS_LITE && now - lastRenderTime < 32) {
    requestAnimationFrame(renderLoop);
    return;
  }
  lastRenderTime = now;

  if (gyroEnabled && hasGyroData) {
    const targetYaw = rawGyro.yaw + yawOffset + manualOffset.yaw;
    const targetPitch = Math.max(-1.4, Math.min(1.4, rawGyro.pitch + manualOffset.pitch));
    // Smooth interpolation
    engine.orientation.yaw += (targetYaw - engine.orientation.yaw) * 0.35;
    engine.orientation.pitch += (targetPitch - engine.orientation.pitch) * 0.35;
    engine.orientation.roll = rawGyro.roll;
  } else {
    engine.orientation.yaw += (manualOffset.yaw - engine.orientation.yaw) * 0.25;
    engine.orientation.pitch += (manualOffset.pitch - engine.orientation.pitch) * 0.25;
    engine.orientation.roll = 0;
  }

  engine.updateVideoFrame(videoEl);
  engine.render();
  pollGamepad();
  updateGazeControl();
  requestAnimationFrame(renderLoop);
}

requestAnimationFrame(renderLoop);

// ---------- Service Worker (PWA) ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ---------- VR Video Export (for Quest / PICO / External VR Players) ----------
const exportModal = document.getElementById('exportModal');
const btnOpenExport = document.getElementById('btnOpenExport');
const btnOpenExportFromStart = document.getElementById('btnOpenExportFromStart');
const btnCloseExport = document.getElementById('btnCloseExport');
const exportModeButtons = document.querySelectorAll('#exportModeGroup button');
const exportResButtons = document.querySelectorAll('#exportResGroup button');
const exportProgressBox = document.getElementById('exportProgressBox');
const exportStatusText = document.getElementById('exportStatusText');
const exportPercentText = document.getElementById('exportPercentText');
const exportProgressBar = document.getElementById('exportProgressBar');
const exportResultBox = document.getElementById('exportResultBox');
const exportDownloadLink = document.getElementById('exportDownloadLink');
const exportFileInfo = document.getElementById('exportFileInfo');
const btnStartExport = document.getElementById('btnStartExport');
const btnStopExport = document.getElementById('btnStopExport');

let exportMode = 'sbs_3d';
let exportRes = '1920x1080';
let isExporting = false;
let activeRecorder = null;
let exportRaf = 0;
let exportDownloadUrl = null;

function openExportModal() {
  if (!videoEl.src && !videoEl.srcObject) {
    showToast('先に動画ファイル（またはデモ映像）を選んでください');
    return;
  }
  exportModal.classList.remove('hidden');
}

btnOpenExport.addEventListener('click', openExportModal);
btnOpenExportFromStart.addEventListener('click', openExportModal);

btnCloseExport.addEventListener('click', () => {
  if (isExporting) {
    stopExport();
  }
  exportModal.classList.add('hidden');
});

exportModeButtons.forEach((b) => {
  b.addEventListener('click', () => {
    if (isExporting) return;
    exportMode = b.dataset.emode;
    exportModeButtons.forEach((x) => x.classList.toggle('active', x === b));
  });
});

exportResButtons.forEach((b) => {
  b.addEventListener('click', () => {
    if (isExporting) return;
    exportRes = b.dataset.res;
    exportResButtons.forEach((x) => x.classList.toggle('active', x === b));
  });
});

function pickSupportedMime() {
  const candidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  for (const m of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) {
      return m;
    }
  }
  return '';
}

function stopExport() {
  if (!isExporting) return;
  isExporting = false;
  cancelAnimationFrame(exportRaf);
  videoEl.pause();
  updatePlayPauseBtn();
  if (activeRecorder && activeRecorder.state !== 'inactive') {
    activeRecorder.stop();
  }
}

btnStopExport.addEventListener('click', stopExport);

btnStartExport.addEventListener('click', async () => {
  if (isExporting) return;
  if (typeof MediaRecorder === 'undefined') {
    showToast('このブラウザは動画の書き出しに対応していません');
    return;
  }

  const [w, h] = exportRes.split('x').map(Number);
  const exporter = new VRVideoExporter(w, h);
  const mimeType = pickSupportedMime();
  const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';

  if (exportDownloadUrl) {
    URL.revokeObjectURL(exportDownloadUrl);
    exportDownloadUrl = null;
  }

  exportResultBox.classList.add('hidden');
  exportProgressBox.classList.remove('hidden');
  exportProgressBar.style.width = '0%';
  exportPercentText.textContent = '0%';
  exportStatusText.textContent = 'VR動画を作成中...';

  btnStartExport.style.display = 'none';
  btnStopExport.style.display = 'inline-flex';

  const prevLoop = videoEl.loop;
  videoEl.loop = false;
  if (isFinite(videoEl.duration) && videoEl.duration > 0) {
    videoEl.currentTime = 0;
  }

  const canvasStream = exporter.canvas.captureStream(30);
  const tracks = [...canvasStream.getVideoTracks()];

  // Attach audio track if available
  try {
    const vStream = videoEl.captureStream ? videoEl.captureStream() : (videoEl.mozCaptureStream ? videoEl.mozCaptureStream() : null);
    if (vStream) {
      vStream.getAudioTracks().forEach((t) => tracks.push(t));
    }
  } catch (_) {}

  const combinedStream = new MediaStream(tracks);
  const chunks = [];
  const recorderOpts = mimeType ? { mimeType, videoBitsPerSecond: 6_000_000 } : { videoBitsPerSecond: 6_000_000 };
  activeRecorder = new MediaRecorder(combinedStream, recorderOpts);

  activeRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  activeRecorder.onstop = async () => {
    videoEl.loop = prevLoop;
    btnStartExport.style.display = 'inline-flex';
    btnStopExport.style.display = 'none';
    exportStatusText.textContent = '作成完了（再生を停止しました）';
    exportProgressBar.style.width = '100%';
    exportPercentText.textContent = '100%';

    const outMime = mimeType || 'video/webm';
    const blob = new Blob(chunks, { type: outMime });
    exportDownloadUrl = URL.createObjectURL(blob);

    const baseName = (fileNameEl.textContent || 'video').replace(/\.[^/.]+$/, '');
    const suffix = exportMode === 'vr180_sbs' ? 'VR180_SBS' : (exportMode === 'theater_sbs' ? 'Theater_SBS' : '3D_SBS');
    const outName = `${baseName}_${suffix}.${ext}`;

    exportDownloadLink.href = exportDownloadUrl;
    exportDownloadLink.download = outName;
    const sizeMb = (blob.size / (1024 * 1024)).toFixed(2);
    exportFileInfo.textContent = `${outName} (${sizeMb} MB) — Quest/PICO等に転送して再生できます`;
    exportResultBox.classList.remove('hidden');

    if (window.AndroidBridge) {
      await saveBlobViaAndroidBridge(blob, outName, outMime);
    } else {
      exportDownloadLink.click();
    }
    showToast('VR動画の書き出しが完了しました');
  };

  const onEnded = () => {
    videoEl.removeEventListener('ended', onEnded);
    stopExport();
  };
  videoEl.addEventListener('ended', onEnded);

  isExporting = true;
  activeRecorder.start(500);
  await videoEl.play().catch(() => {});

  const exportLoop = () => {
    if (!isExporting) return;
    exporter.renderFrame(videoEl, exportMode, engine.settings.depth3d);
    if (isFinite(videoEl.duration) && videoEl.duration > 0) {
      const pct = Math.min(99, Math.round((videoEl.currentTime / videoEl.duration) * 100));
      exportProgressBar.style.width = pct + '%';
      exportPercentText.textContent = pct + '%';
    } else {
      exportStatusText.textContent = 'デモ映像を録画中...（停止ボタンで保存）';
    }
    exportRaf = requestAnimationFrame(exportLoop);
  };
  exportLoop();
});

async function saveBlobViaAndroidBridge(blob, fileName, mimeType) {
  if (!window.AndroidBridge || !window.AndroidBridge.startFile(fileName, mimeType)) {
    return;
  }
  const chunkSize = 262144; // 256 KB
  let offset = 0;
  while (offset < blob.size) {
    const slice = blob.slice(offset, offset + chunkSize);
    const buf = await slice.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    window.AndroidBridge.appendChunk(btoa(binary));
    offset += chunkSize;
  }
  window.AndroidBridge.finishFile();
}

// ---------- A-B Repeat ----------
let abStart = null;
let abEnd = null;

function toggleABRepeat() {
  if (!isFinite(videoEl.duration) || videoEl.duration <= 0) return;
  if (abStart === null) {
    abStart = videoEl.currentTime;
    btnAB.classList.add('active');
    btnAB.textContent = `A: ${formatTime(abStart)}`;
    showToast(`A点を設定: ${formatTime(abStart)}`);
  } else if (abEnd === null) {
    if (videoEl.currentTime > abStart + 0.5) {
      abEnd = videoEl.currentTime;
      btnAB.textContent = `${formatTime(abStart)}~${formatTime(abEnd)}`;
      showToast(`A-Bリピート開始: ${formatTime(abStart)} ~ ${formatTime(abEnd)}`);
    } else {
      showToast('A点より後の位置でB点を押してください');
    }
  } else {
    abStart = null;
    abEnd = null;
    btnAB.classList.remove('active');
    btnAB.textContent = '🔁 AB';
    showToast('A-Bリピート解除');
  }
}

btnAB.addEventListener('click', toggleABRepeat);

// ---------- External Subtitles (.srt / .vtt) ----------
let subtitleCues = [];

function parseTimestamp(str) {
  const clean = str.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function parseSubtitles(text) {
  const blocks = text.replace(/\r/g, '').split(/\n\n+/);
  const cues = [];
  for (const b of blocks) {
    const lines = b.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;
    const [sStr, eStr] = lines[timeIdx].split('-->');
    const start = parseTimestamp(sStr);
    const end = parseTimestamp(eStr.split(' ')[0]);
    const body = lines.slice(timeIdx + 1).join('\n').replace(/<[^>]+>/g, '');
    if (body) cues.push({ start, end, text: body });
  }
  return cues;
}

function updateSubtitleDisplay(t) {
  if (!subtitleCues.length) {
    vrSubtitles.classList.add('hidden');
    return;
  }
  const cue = subtitleCues.find((c) => t >= c.start && t <= c.end);
  if (cue) {
    subTexts.forEach((el) => { el.textContent = cue.text; });
    vrSubtitles.classList.remove('hidden');
  } else {
    vrSubtitles.classList.add('hidden');
  }
}

subInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  subtitleCues = parseSubtitles(text);
  subStatus.textContent = `${subtitleCues.length}件`;
  showToast(`字幕を読み込みました (${subtitleCues.length}件)`);
});

// ---------- Gaze Control (Hands-Free VR) ----------
let gazeEnabled = false;
let gazeHoverId = null;
let gazeHoverStart = 0;
let gazeTriggered = false;

const GAZE_ACTIONS = [
  { id: 'rw', label: '⏪ -10s', fn: () => btnRewind.click() },
  { id: 'play', label: '⏯ 再生/停止', fn: () => btnPlayPause.click() },
  { id: 'fw', label: '⏩ +10s', fn: () => btnForward.click() },
  { id: 'rec', label: '🎯 正面', fn: () => recenterView() },
  { id: 'ab', label: '🔁 AB', fn: () => toggleABRepeat() }
];

function buildGazePanels() {
  [gazePanelLeft, gazePanelRight].forEach((panel) => {
    panel.innerHTML = '';
    GAZE_ACTIONS.forEach((act) => {
      const d = document.createElement('div');
      d.className = 'gaze-btn';
      d.dataset.gid = act.id;
      d.textContent = act.label;
      panel.appendChild(d);
    });
  });
}
buildGazePanels();

btnGaze.addEventListener('click', () => {
  gazeEnabled = !gazeEnabled;
  btnGaze.classList.toggle('active', gazeEnabled);
  vrGazeLayer.classList.toggle('hidden', !gazeEnabled);
  showToast(gazeEnabled ? '視線操作 ON (下を向いて操作)' : '視線操作 OFF');
});

function updateGazeControl() {
  if (!gazeEnabled) return;

  // Map head orientation to virtual panel offset (panel sits around pitch = -0.35 rad)
  const dx = -engine.orientation.yaw * 340;
  const dy = (engine.orientation.pitch + 0.35) * 340;
  const tx = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
  gazePanelLeft.style.transform = tx;
  gazePanelRight.style.transform = tx;

  // Check if center reticle is inside one of the buttons on gazePanelLeft
  const eyeCenterX = engine.settings.vrMode ? window.innerWidth * 0.25 : window.innerWidth * 0.5;
  const eyeCenterY = window.innerHeight * 0.5;
  let hitId = null;

  gazePanelLeft.querySelectorAll('.gaze-btn').forEach((btn) => {
    const r = btn.getBoundingClientRect();
    if (eyeCenterX >= r.left && eyeCenterX <= r.right && eyeCenterY >= r.top && eyeCenterY <= r.bottom) {
      hitId = btn.dataset.gid;
    }
  });

  document.querySelectorAll('.gaze-btn').forEach((btn) => {
    btn.classList.toggle('hovered', btn.dataset.gid === hitId);
  });

  if (hitId) {
    if (hitId !== gazeHoverId) {
      gazeHoverId = hitId;
      gazeHoverStart = performance.now();
      gazeTriggered = false;
    } else if (!gazeTriggered) {
      const progress = Math.min(1, (performance.now() - gazeHoverStart) / 1100);
      reticleRings.forEach((ring) => {
        ring.style.borderColor = '#38bdf8';
        ring.style.transform = `scale(${1 + progress * 0.6})`;
      });
      if (progress >= 1) {
        gazeTriggered = true;
        const action = GAZE_ACTIONS.find((a) => a.id === hitId);
        if (action) action.fn();
      }
    }
  } else {
    gazeHoverId = null;
    gazeTriggered = false;
    reticleRings.forEach((ring) => {
      ring.style.borderColor = 'transparent';
      ring.style.transform = 'scale(1)';
    });
  }
}

// ---------- Bluetooth Controller / Gamepad & Keyboard ----------
const prevPadButtons = new Map();

function pollGamepad() {
  if (!navigator.getGamepads) return;
  const pads = navigator.getGamepads();
  for (const pad of pads) {
    if (!pad) continue;
    // Analog stick look-around
    const ax = pad.axes[0] || 0;
    const ay = pad.axes[1] || 0;
    if (Math.abs(ax) > 0.18) manualOffset.yaw -= ax * 0.025;
    if (Math.abs(ay) > 0.18) manualOffset.pitch = Math.max(-1.3, Math.min(1.3, manualOffset.pitch - ay * 0.025));

    const prev = prevPadButtons.get(pad.index) || [];
    pad.buttons.forEach((btn, idx) => {
      const pressed = btn.pressed;
      if (pressed && !prev[idx]) {
        if (idx === 0) btnPlayPause.click();          // A / Cross
        else if (idx === 1 || idx === 9) recenterView(); // B / Start
        else if (idx === 14 || idx === 4) btnRewind.click(); // Left / L1
        else if (idx === 15 || idx === 5) btnForward.click(); // Right / R1
        else if (idx === 2) toggleABRepeat();         // X / Square
        else if (idx === 3) btnVrMode.click();        // Y / Triangle
      }
      prev[idx] = pressed;
    });
    prevPadButtons.set(pad.index, prev);
  }
}

let lastPlayerRemoteAct = '';
let lastPlayerRemoteTime = 0;
window.onPlayerRemoteKey = (action) => {
  const now = performance.now();
  if (action === lastPlayerRemoteAct && now - lastPlayerRemoteTime < 120) return;
  lastPlayerRemoteAct = action;
  lastPlayerRemoteTime = now;

  if (action === 'PLAY_PAUSE') btnPlayPause.click();
  else if (action === 'RW') btnRewind.click();
  else if (action === 'FW') btnForward.click();
  else if (action === 'TOGGLE_HUD') toggleHud();
  else if (action === 'AB') toggleABRepeat();
  else if (action === 'TOGGLE_VR') btnVrMode.click();
  else if (action === 'RECENTER') recenterView();
};

window.addEventListener('keydown', (e) => {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'MediaPlayPause') {
    e.preventDefault();
    btnPlayPause.click();
  } else if (e.code === 'ArrowLeft') {
    btnRewind.click();
  } else if (e.code === 'ArrowRight') {
    btnForward.click();
  } else if (e.key === 'r' || e.key === 'R') {
    recenterView();
  }
});
