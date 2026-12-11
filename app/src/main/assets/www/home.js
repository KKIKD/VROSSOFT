import { VRHomeBackground } from './vr-bg.js';

const IS_PICO4 = new URLSearchParams(location.search).get('pico') === '1';
const SETTINGS_KEY = IS_PICO4 ? 'vr_home_os_pico4_settings_v1' : 'vr_home_os_settings_v1';
const PINS_KEY = 'vr_home_os_pins_v1';

if (IS_PICO4) {
  document.body.classList.add('pico-mode');
}

const bgCanvas = document.getElementById('bgCanvas');
const boardLeft = document.getElementById('boardLeft');
const boardRight = document.getElementById('boardRight');
const settingsModal = document.getElementById('settingsModal');
const btnCloseSettings = document.getElementById('btnCloseSettings');
const rngIpd = document.getElementById('rngIpd');
const rngScale = document.getElementById('rngScale');
const valIpd = document.getElementById('valIpd');
const valScale = document.getElementById('valScale');
const btnSetDefaultHome = document.getElementById('btnSetDefaultHome');
const btnSystemSettings = document.getElementById('btnSystemSettings');
const toastEl = document.getElementById('toast');

const bg = new VRHomeBackground(bgCanvas);

let settings = {
  vrMode: !IS_PICO4,
  theme: 'cyber',
  ipdPx: 0,
  scale: IS_PICO4 ? 1.0 : 0.65
};

try {
  const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
  Object.assign(settings, saved);
} catch (_) {}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) {}
}

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
}

// ---------- App List & Pins ----------
let allApps = [];
let pinnedPackages = [];

try {
  pinnedPackages = JSON.parse(localStorage.getItem(PINS_KEY) || '[]');
} catch (_) {}

function loadApps() {
  if (window.HomeBridge && typeof window.HomeBridge.getInstalledApps === 'function') {
    try {
      allApps = JSON.parse(window.HomeBridge.getInstalledApps());
    } catch (_) {
      allApps = [];
    }
  } else {
    // Browser preview fallback
    allApps = [
      { name: 'VR Vision', packageName: 'com.vrvision.player', icon: '' },
      { name: 'VR Vision Lite', packageName: 'com.vrvision.player.lite', icon: '' },
      { name: 'YouTube', packageName: 'com.google.android.youtube', icon: '' },
      { name: 'Chrome', packageName: 'com.android.chrome', icon: '' },
      { name: 'Camera', packageName: 'com.android.camera', icon: '' },
      { name: 'Gallery', packageName: 'com.android.gallery3d', icon: '' },
      { name: 'Settings', packageName: 'com.android.settings', icon: '' },
      { name: 'Files', packageName: 'com.google.android.documentsui', icon: '' }
    ];
  }

  // Built-in VR portals (keep user inside 2-eye VR view)
  const builtins = [
    { name: '動画再生 (VR)', packageName: '__vr_player__', icon: '' },
    { name: 'DMM (VR)', packageName: '__vr_dmm__', icon: '' },
    { name: 'VRブラウザ', packageName: '__vr_browser__', icon: '' }
  ];
  allApps = [...builtins, ...allApps];

  // Auto-pin VR Player & DMM if no pins yet
  if (pinnedPackages.length === 0) {
    const auto = allApps.filter((a) =>
      a.packageName === '__vr_player__' ||
      a.packageName === '__vr_dmm__' ||
      a.packageName.includes('vrvision') ||
      a.packageName.includes('youtube')
    ).slice(0, 4).map((a) => a.packageName);
    pinnedPackages = auto;
    localStorage.setItem(PINS_KEY, JSON.stringify(pinnedPackages));
  } else {
    if (!pinnedPackages.includes('__vr_player__') && pinnedPackages.length < 4) {
      pinnedPackages.unshift('__vr_player__');
      localStorage.setItem(PINS_KEY, JSON.stringify(pinnedPackages));
    }
    if (!pinnedPackages.includes('__vr_dmm__') && pinnedPackages.length < 4) {
      pinnedPackages.push('__vr_dmm__');
      localStorage.setItem(PINS_KEY, JSON.stringify(pinnedPackages));
    }
  }
}

loadApps();

// ---------- Navigation State ----------
const PAGE_SIZE = 8; // 4x2 grid per page (plus 4 pinned dock = 12 tiles visible comfortably in VR)
let currentPage = 0;
let focusSection = 'grid'; // 'dock' | 'grid'
let focusIdx = 0;

function getDockApps() {
  return pinnedPackages
    .map((pkg) => allApps.find((a) => a.packageName === pkg))
    .filter(Boolean)
    .slice(0, 4);
}

function getPageApps() {
  const start = currentPage * PAGE_SIZE;
  return allApps.slice(start, start + PAGE_SIZE);
}

function totalPages() {
  return Math.max(1, Math.ceil(allApps.length / PAGE_SIZE));
}

function getDeviceStatus() {
  if (window.HomeBridge && typeof window.HomeBridge.getDeviceStatus === 'function') {
    try { return JSON.parse(window.HomeBridge.getDeviceStatus()); } catch (_) {}
  }
  const d = new Date();
  return {
    battery: 100,
    charging: false,
    time: `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
  };
}

function makeTileHtml(app, isFocused, isPinned) {
  const iconHtml = app.icon
    ? `<img src="${app.icon}" alt="" />`
    : `<div style="width:32px;height:32px;border-radius:8px;background:#1e293b;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:14px;color:#38bdf8;">${app.name.slice(0, 1)}</div>`;
  return `
    <div class="app-tile ${isFocused ? 'focused' : ''}" data-pkg="${app.packageName}">
      ${isPinned ? '<span class="pin-dot">📌</span>' : ''}
      ${iconHtml}
      <div class="app-name">${escapeHtml(app.name)}</div>
    </div>
  `;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

function renderBoards() {
  const st = getDeviceStatus();
  const dock = getDockApps();
  const pageApps = getPageApps();
  const pages = totalPages();
  const batText = st.battery >= 0 ? `${st.charging ? '⚡' : '🔋'}${st.battery}%` : '';

  const html = `
    <div class="status-bar">
      <div class="status-left">
        <span class="os-badge">${IS_PICO4 ? 'PICO 4 VR OS' : 'VR OS'}</span>
        <span>${st.time}</span>
        <span>${batText}</span>
      </div>
      <div class="status-right">
        <button class="mini-btn" data-act="vr">${settings.vrMode ? '🥽 2眼' : '📱 1眼'}</button>
        <button class="mini-btn" data-act="recenter">🎯 正面</button>
        <button class="mini-btn" data-act="settings">⚙️</button>
      </div>
    </div>

    ${dock.length > 0 ? `
      <div class="section-label"><span>📌 クイック起動</span><span>Xボタンでピン留め</span></div>
      <div class="dock-row">
        ${dock.map((a, i) => makeTileHtml(a, focusSection === 'dock' && focusIdx === i, true)).join('')}
      </div>
    ` : ''}

    <div class="section-label">
      <span>📱 アプリ一覧 (${allApps.length})</span>
      <span>ページ ${currentPage + 1} / ${pages}</span>
    </div>
    <div class="app-grid">
      ${pageApps.map((a, i) => makeTileHtml(a, focusSection === 'grid' && focusIdx === i, pinnedPackages.includes(a.packageName))).join('')}
    </div>

    <div class="hint-bar">
      🎮 十字:選択 | A/OK:起動 | L1/R1:ページ | X:ピン | B:正面 | Y:2眼切替
    </div>
  `;

  boardLeft.innerHTML = html;
  boardRight.innerHTML = html;

  [boardLeft, boardRight].forEach((board) => {
    board.querySelectorAll('.app-tile').forEach((tile) => {
      tile.addEventListener('click', () => launchPackage(tile.dataset.pkg));
    });
    board.querySelectorAll('.mini-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'vr') toggleVrMode();
        else if (act === 'recenter') recenter();
        else if (act === 'settings') openSettings();
      });
    });
  });
}

function launchPackage(pkg) {
  if (!pkg) return;
  if (pkg === '__vr_player__') {
    if (window.HomeBridge && typeof window.HomeBridge.openVrPlayer === 'function') {
      window.HomeBridge.openVrPlayer(true);
    }
    return;
  }
  if (pkg === '__vr_dmm__' || pkg === '__vr_browser__') {
    const url = pkg === '__vr_dmm__' ? 'https://www.dmm.co.jp/' : 'https://www.google.com/';
    if (window.HomeBridge && typeof window.HomeBridge.openVrBrowser === 'function') {
      window.HomeBridge.openVrBrowser(url);
    } else {
      window.open(url, '_blank');
    }
    return;
  }
  if (window.HomeBridge && typeof window.HomeBridge.launchApp === 'function') {
    window.HomeBridge.launchApp(pkg);
  } else {
    showToast(`起動テスト: ${pkg}`);
  }
}

function getFocusedApp() {
  const list = focusSection === 'dock' ? getDockApps() : getPageApps();
  return list[focusIdx] || null;
}

function moveFocus(dir) {
  const dock = getDockApps();
  const pageApps = getPageApps();

  if (dir === 'LEFT') {
    if (focusIdx > 0) focusIdx--;
    else if (focusSection === 'grid' && currentPage > 0) {
      currentPage--;
      focusIdx = PAGE_SIZE - 1;
    }
  } else if (dir === 'RIGHT') {
    const list = focusSection === 'dock' ? dock : pageApps;
    if (focusIdx < list.length - 1) focusIdx++;
    else if (focusSection === 'grid' && currentPage < totalPages() - 1) {
      currentPage++;
      focusIdx = 0;
    }
  } else if (dir === 'UP') {
    if (focusSection === 'grid') {
      if (focusIdx >= 4) {
        focusIdx -= 4;
      } else if (dock.length > 0) {
        focusSection = 'dock';
        focusIdx = Math.min(focusIdx, dock.length - 1);
      }
    }
  } else if (dir === 'DOWN') {
    if (focusSection === 'dock' && pageApps.length > 0) {
      focusSection = 'grid';
      focusIdx = Math.min(focusIdx, pageApps.length - 1);
    } else if (focusSection === 'grid' && focusIdx + 4 < pageApps.length) {
      focusIdx += 4;
    }
  }
  renderBoards();
}

function togglePinFocused() {
  const app = getFocusedApp();
  if (!app) return;
  const idx = pinnedPackages.indexOf(app.packageName);
  if (idx >= 0) {
    pinnedPackages.splice(idx, 1);
    showToast(`ピン解除: ${app.name}`);
  } else {
    if (pinnedPackages.length >= 4) pinnedPackages.shift();
    pinnedPackages.push(app.packageName);
    showToast(`クイック起動に追加: ${app.name}`);
  }
  localStorage.setItem(PINS_KEY, JSON.stringify(pinnedPackages));
  const dockLen = getDockApps().length;
  if (focusSection === 'dock') {
    if (dockLen === 0) {
      focusSection = 'grid';
      focusIdx = 0;
    } else {
      focusIdx = Math.min(focusIdx, dockLen - 1);
    }
  }
  renderBoards();
}

function toggleVrMode() {
  settings.vrMode = !settings.vrMode;
  saveSettings();
  applySettings();
  renderBoards();
}

// ---------- Remote & Gamepad Handling ----------
let lastRemoteAction = '';
let lastRemoteTime = 0;
window.onRemoteKey = (action) => {
  const now = performance.now();
  if (action === lastRemoteAction && now - lastRemoteTime < 140) {
    return;
  }
  lastRemoteAction = action;
  lastRemoteTime = now;

  if (!settingsModal.classList.contains('hidden')) {
    if (action === 'BACK' || action === 'SETTINGS') settingsModal.classList.add('hidden');
    return;
  }
  if (action === 'SETTINGS') {
    openSettings();
  } else if (action === 'LEFT' || action === 'RIGHT' || action === 'UP' || action === 'DOWN') {
    moveFocus(action);
  } else if (action === 'OK') {
    const app = getFocusedApp();
    if (app) launchPackage(app.packageName);
  } else if (action === 'PAGE_PREV') {
    if (currentPage > 0) {
      currentPage--;
      focusSection = 'grid';
      focusIdx = 0;
      renderBoards();
    }
  } else if (action === 'PAGE_NEXT') {
    if (currentPage < totalPages() - 1) {
      currentPage++;
      focusSection = 'grid';
      focusIdx = 0;
      renderBoards();
    }
  } else if (action === 'RECENTER') {
    recenter();
  } else if (action === 'TOGGLE_VR') {
    toggleVrMode();
  } else if (action === 'TOGGLE_PIN') {
    togglePinFocused();
  }
};

window.addEventListener('keydown', (e) => {
  const map = {
    ArrowLeft: 'LEFT',
    ArrowRight: 'RIGHT',
    ArrowUp: 'UP',
    ArrowDown: 'DOWN',
    Enter: 'OK',
    Space: 'OK',
    PageUp: 'PAGE_PREV',
    PageDown: 'PAGE_NEXT',
    KeyR: 'RECENTER',
    KeyV: 'TOGGLE_VR',
    KeyP: 'TOGGLE_PIN'
  };
  const act = map[e.code];
  if (act) {
    e.preventDefault();
    window.onRemoteKey(act);
  }
});

const prevPad = new Map();
let lastStickMove = 0;
function pollGamepad(now) {
  if (!navigator.getGamepads) return;
  const pads = navigator.getGamepads();
  for (const pad of pads) {
    if (!pad) continue;
    const ax = pad.axes[0] || 0;
    const ay = pad.axes[1] || 0;
    if (now - lastStickMove > 220) {
      if (ax < -0.55) { window.onRemoteKey('LEFT'); lastStickMove = now; }
      else if (ax > 0.55) { window.onRemoteKey('RIGHT'); lastStickMove = now; }
      else if (ay < -0.55) { window.onRemoteKey('UP'); lastStickMove = now; }
      else if (ay > 0.55) { window.onRemoteKey('DOWN'); lastStickMove = now; }
    }

    const prev = prevPad.get(pad.index) || [];
    pad.buttons.forEach((b, i) => {
      if (b.pressed && !prev[i]) {
        if (i === 0) window.onRemoteKey('OK');
        else if (i === 1 || i === 9) window.onRemoteKey('RECENTER');
        else if (i === 2) window.onRemoteKey('TOGGLE_PIN');
        else if (i === 3) window.onRemoteKey('TOGGLE_VR');
        else if (i === 4) window.onRemoteKey('PAGE_PREV');
        else if (i === 5) window.onRemoteKey('PAGE_NEXT');
        else if (i === 12) window.onRemoteKey('UP');
        else if (i === 13) window.onRemoteKey('DOWN');
        else if (i === 14) window.onRemoteKey('LEFT');
        else if (i === 15) window.onRemoteKey('RIGHT');
      }
      prev[i] = b.pressed;
    });
    prevPad.set(pad.index, prev);
  }
}

// ---------- Gyroscope & Parallax ----------
let hasGyroInit = false;
let rawGyro = { yaw: 0, pitch: 0 };
let yawOffset = 0;
let pitchOffset = 0;
let smoothOri = { yaw: 0, pitch: 0 };

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

if (!IS_PICO4) {
  window.addEventListener('deviceorientation', (e) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const d2r = Math.PI / 180;
    const a = e.alpha * d2r, b = e.beta * d2r, g = e.gamma * d2r;
    const ca = Math.cos(a), sa = Math.sin(a);
    const cb = Math.cos(b), sb = Math.sin(b);
    const cg = Math.cos(g), sg = Math.sin(g);
    const m13 = ca * sg + sa * sb * cg;
    const m23 = sa * sg - ca * sb * cg;
    const m33 = cb * cg;
    rawGyro.yaw = -Math.atan2(-m13, -m23);
    rawGyro.pitch = Math.asin(Math.max(-1, Math.min(1, -m33)));

    if (!hasGyroInit) {
      hasGyroInit = true;
      yawOffset = -rawGyro.yaw;
      pitchOffset = -rawGyro.pitch;
    }
  }, true);
}

function recenter() {
  if (IS_PICO4) {
    smoothOri.yaw = 0;
    smoothOri.pitch = 0;
  } else {
    yawOffset = -rawGyro.yaw;
    pitchOffset = -rawGyro.pitch;
  }
  showToast('正面をリセットしました');
}

// ---------- Settings UI ----------
function applySettings() {
  document.body.classList.toggle('vr-active', settings.vrMode);
  bg.vrMode = settings.vrMode;
  bg.theme = settings.theme;
  rngIpd.value = settings.ipdPx;
  valIpd.textContent = settings.ipdPx + 'px';
  rngScale.value = settings.scale;
  valScale.textContent = settings.scale.toFixed(2) + 'x';
  document.querySelectorAll('#themeGroup button').forEach((b) => {
    b.style.borderColor = b.dataset.theme === settings.theme ? '#38bdf8' : '';
  });
}

function openSettings() {
  settingsModal.classList.remove('hidden');
}

btnCloseSettings.addEventListener('click', () => settingsModal.classList.add('hidden'));
rngIpd.addEventListener('input', () => {
  settings.ipdPx = parseInt(rngIpd.value, 10);
  saveSettings();
  applySettings();
});
rngScale.addEventListener('input', () => {
  settings.scale = parseFloat(rngScale.value);
  saveSettings();
  applySettings();
});
document.querySelectorAll('#themeGroup button').forEach((btn) => {
  btn.addEventListener('click', () => {
    settings.theme = btn.dataset.theme;
    saveSettings();
    applySettings();
  });
});

btnSetDefaultHome.addEventListener('click', () => {
  if (window.HomeBridge) window.HomeBridge.openHomeSettings();
});
btnSystemSettings.addEventListener('click', () => {
  if (window.HomeBridge) window.HomeBridge.openSystemSettings();
});

// ---------- Main Loop ----------
applySettings();
renderBoards();
setInterval(renderBoards, 15000); // Update clock & battery every 15s

function loop(now) {
  if (!IS_PICO4 && hasGyroInit) {
    const ty = normalizeAngle(rawGyro.yaw + yawOffset);
    const tp = Math.max(-0.8, Math.min(0.8, rawGyro.pitch + pitchOffset));
    smoothOri.yaw = normalizeAngle(smoothOri.yaw + normalizeAngle(ty - smoothOri.yaw) * 0.25);
    smoothOri.pitch += (tp - smoothOri.pitch) * 0.25;
  } else {
    smoothOri.yaw = 0;
    smoothOri.pitch = 0;
  }

  bg.orientation.yaw = smoothOri.yaw;
  bg.orientation.pitch = smoothOri.pitch;
  bg.render(now * 0.001);

  const px = IS_PICO4 ? 0 : Math.max(-36, Math.min(36, -smoothOri.yaw * 45));
  const py = IS_PICO4 ? 0 : Math.max(-28, Math.min(28, smoothOri.pitch * 45));
  const ipd = settings.vrMode ? settings.ipdPx : 0;
  boardLeft.style.transform = `translate(${(px - ipd).toFixed(1)}px, ${py.toFixed(1)}px) scale(${settings.scale})`;
  boardRight.style.transform = `translate(${(px + ipd).toFixed(1)}px, ${py.toFixed(1)}px) scale(${settings.scale})`;

  pollGamepad(now);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
