import { createDetector } from './touch.js';
import { createRenderer } from './render.js';
import { bindControls } from './controls.js';

// ─── View settings (kept per browser; works without storage) ──────────────────
const STORAGE_KEY = 'touchLidarView';
const view = { rotate: 0, mirror: false, width: 3000, hideControls: false };   // width: mm of wall across the screen

function loadView() {
  // Wrapped in try/catch and type/range-validated so blocked storage or corrupted values (e.g. width: 0 or NaN)
  // cannot break canvas scaling or crash startup.
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved || typeof saved !== 'object') return;
    if (typeof saved.rotate === 'number' && Number.isFinite(saved.rotate)) view.rotate = ((Math.round(saved.rotate) % 360) + 360) % 360;
    if (typeof saved.mirror === 'boolean') view.mirror = saved.mirror;
    if (typeof saved.width === 'number' && Number.isFinite(saved.width)) view.width = Math.min(12000, Math.max(500, saved.width));
    if (typeof saved.hideControls === 'boolean') view.hideControls = saved.hideControls;
  } catch {}
}

function saveView() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(view)); } catch {}
}

loadView();

// ─── Setup ────────────────────────────────────────────────────────────────────
const det = createDetector();
const $status = document.getElementById('status');
const $center = document.getElementById('center');
// Read theme tokens once at startup so canvas rendering never queries getComputedStyle() per frame.
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const renderer = createRenderer(document.getElementById('view'), {
  ink: css('--ink'),
  dim: css('--dim'),
  touch: css('--touch') || '#e0523a',
  font: css('--font'),
});

let frame = null, source = '', rafId = 0;
const trail = [], revs = [];

// ─── On-demand render scheduling ─────────────────────────────────────────────
// Coalesces rapid events (scan + resize + control click) into at most one repaint per display refresh,
// and stops animating between 10 Hz scans once all touch trail dots have finished fading out.
function scheduleDraw() {
  if (rafId) return;
  rafId = requestAnimationFrame(now => {
    rafId = 0;
    if (renderer.draw(frame, trail, view, now)) scheduleDraw();
  });
}

function updateStatus() {
  if (!frame) return;
  $status.className = '';
  $status.textContent = `${source} · ${revs.length} Hz · ${frame.points.length} points · ${frame.touches.length} touch${frame.touches.length === 1 ? '' : 'es'} · rotate ${view.rotate}°${view.mirror ? ' · mirrored' : ''}`;
  $center.textContent = det.learning ? 'learning the empty wall · keep hands away' : '';
}

// ─── Controls ────────────────────────────────────────────────────────────────
const ui = bindControls({
  toolbar: document.getElementById('toolbar'),
  toggleUi: document.getElementById('toggle-ui'),
  rotVal: document.getElementById('rot-val'),
  onAction(name, shift) {
    if (name === 'learn') {
      det.learn();
      ui.sync(view, det.learning);
      updateStatus();
      return;
    }
    if (name === 'toggle-ui') {
      view.hideControls = !view.hideControls;
    } else if (name === 'rot-left') {
      // + 360 before % 360 keeps the angle positive when rotating counter-clockwise past 0°.
      view.rotate = (view.rotate - (shift ? 10 : 1) + 360) % 360;
    } else if (name === 'rot-right') {
      view.rotate = (view.rotate + (shift ? 10 : 1)) % 360;
    } else if (name === 'mirror') {
      view.mirror = !view.mirror;
    } else if (name === 'zoom-in') {
      view.width = Math.max(500, view.width / 1.25);
    } else if (name === 'zoom-out') {
      view.width = Math.min(12000, view.width * 1.25);
    } else {
      return;
    }
    // Software rotate/mirror/zoom do not move the physical lidar, so no re-learn is needed.
    ui.sync(view, det.learning);
    saveView();
    updateStatus();
    scheduleDraw();
  },
});

ui.sync(view, det.learning);
addEventListener('resize', () => { renderer.resize(); scheduleDraw(); });
scheduleDraw();

// ─── Lidar stream ────────────────────────────────────────────────────────────
// EventSource opens a persistent Server-Sent Events stream to bridge/server.py and auto-reconnects on drop.
const es = new EventSource('/scan');
es.onmessage = e => {
  const m = JSON.parse(e.data);
  if (!m) return;
  if (m.error) {
    $status.textContent = m.error;
    $status.className = 'error';
    $center.textContent = '';
    frame = null;
    scheduleDraw();
    return;
  }
  const now = performance.now();
  // Sliding 1-second window of scan timestamps; revs.length gives the live scan rate in Hz.
  revs.push(now);
  while (revs.length && now - revs[0] >= 1000) revs.shift();
  source = `${m.port} · fw ${m.fw}`;
  frame = det.update(m.a, m.d, view);
  for (const t of frame.touches) trail.push({ x: t.x, y: t.y, t: now });
  ui.sync(view, det.learning);
  updateStatus();
  scheduleDraw();
};
es.onerror = () => {
  frame = null;
  $center.textContent = '';
  $status.textContent = 'no connection to the bridge: is bridge/server.py running?';
  $status.className = 'error';
  scheduleDraw();
};
