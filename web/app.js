import { createDetector } from './touch.js';

// ─── View settings (kept per browser; works without storage) ──────────────────
const view = { rotate: 0, mirror: false, width: 3000, hideControls: false };   // width: mm of wall across the screen
// Wrapped in try/catch so the page still works when localStorage is blocked or corrupted.
try { Object.assign(view, JSON.parse(localStorage.getItem('touchLidarView'))); } catch {}
const save = () => { try { localStorage.setItem('touchLidarView', JSON.stringify(view)); } catch {} };

const det = createDetector();
const cv = document.getElementById('view'), g = cv.getContext('2d');
const $status = document.getElementById('status'), $center = document.getElementById('center');
const $toolbar = document.getElementById('toolbar'), $toggleUi = document.getElementById('toggle-ui');
const $rotVal = document.getElementById('rot-val');
const $mirrorBtn = $toolbar.querySelector('[data-act="mirror"]');
const $learnBtn = $toolbar.querySelector('[data-act="learn"]');
// Read theme colours from CSS variables in style.css so canvas drawing matches the page.
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const INK = css('--ink'), DIM = css('--dim'), TOUCH = css('--touch') || '#e0523a';

let frame = null, trail = [], revs = [], source = '';

// ─── Actions & UI sync ───────────────────────────────────────────────────────
function syncUI() {
  $rotVal.textContent = `${view.rotate}°`;
  $mirrorBtn.setAttribute('aria-pressed', String(view.mirror));
  $toolbar.hidden = view.hideControls;
  $toggleUi.setAttribute('aria-expanded', String(!view.hideControls));
  $toggleUi.querySelector('span').textContent = view.hideControls ? 'Controls' : 'Hide';
}

function act(name, shift = false) {
  if (name === 'learn') { det.learn(); return; }
  if (name === 'toggle-ui') { view.hideControls = !view.hideControls; syncUI(); save(); return; }
  // + 360 before % 360 keeps the angle positive when rotating counter-clockwise past 0°.
  if (name === 'rot-left') view.rotate = (view.rotate - (shift ? 10 : 1) + 360) % 360;
  else if (name === 'rot-right') view.rotate = (view.rotate + (shift ? 10 : 1)) % 360;
  else if (name === 'mirror') view.mirror = !view.mirror;
  else if (name === 'zoom-in') view.width = Math.max(500, view.width / 1.25);
  else if (name === 'zoom-out') view.width = Math.min(12000, view.width * 1.25);
  else return;
  det.learn();   // the scene moved on screen: relearn it
  syncUI();
  save();
}

$toolbar.addEventListener('click', e => {
  const btn = e.target.closest('button[data-act]');
  if (btn) act(btn.dataset.act, e.shiftKey);
});
$toggleUi.addEventListener('click', () => act('toggle-ui'));

// Roving-tabindex fallback for browsers that do not yet support native focusgroup.
if (!('focusGroup' in HTMLElement.prototype)) {
  const items = [...$toolbar.querySelectorAll('button')];
  items.forEach((b, i) => (b.tabIndex = i ? -1 : 0));
  $toolbar.addEventListener('focusin', ({ target }) => {
    if (items.includes(target)) items.forEach(b => (b.tabIndex = b === target ? 0 : -1));
  });
  $toolbar.addEventListener('keydown', e => {
    const idx = items.indexOf(document.activeElement);
    if (idx < 0) return;
    const rtl = getComputedStyle($toolbar).direction === 'rtl';
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + (rtl ? -1 : 1) + items.length) % items.length;
    else if (e.key === 'ArrowLeft') next = (idx + (rtl ? 1 : -1) + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next >= 0) { e.preventDefault(); items[next].focus(); }
  });
}

syncUI();

// ─── Lidar stream ────────────────────────────────────────────────────────────
// EventSource opens a persistent Server-Sent Events stream to bridge/server.py and auto-reconnects on drop.
const es = new EventSource('/scan');
es.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.error) { $status.textContent = m.error; $status.className = 'error'; $center.textContent = ''; frame = null; return; }
  const now = performance.now();
  // Sliding 1-second window of scan timestamps; revs.length gives the live scan rate in Hz.
  revs = revs.filter(t => now - t < 1000).concat(now);
  source = `${m.port} · fw ${m.fw}`;
  frame = det.update(m.a, m.d, view);
  for (const t of frame.touches) trail.push({ x: t.x, y: t.y, t: now });
};
es.onerror = () => { frame = null; $center.textContent = ''; $status.textContent = 'no connection to the bridge: is bridge/server.py running?'; $status.className = 'error'; };

// ─── Keys ────────────────────────────────────────────────────────────────────
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  // Let ArrowLeft/ArrowRight move between toolbar buttons when focus is inside the toolbar.
  if ((k === 'arrowleft' || k === 'arrowright') && e.target.closest('#toolbar')) return;
  if (k === 'b') act('learn');
  else if (k === 'h') act('toggle-ui');
  else if (k === 'arrowleft') act('rot-left', e.shiftKey);
  else if (k === 'arrowright') act('rot-right', e.shiftKey);
  else if (k === 'm') act('mirror');
  else if (k === '+' || k === '=') act('zoom-in');
  else if (k === '-') act('zoom-out');
});

// ─── Drawing ─────────────────────────────────────────────────────────────────
function resize() {
  // Scale the canvas backing store by devicePixelRatio for crisp lines on Retina/HiDPI displays,
  // while setTransform lets all draw() calls work in regular CSS pixels.
  const dpr = devicePixelRatio || 1;
  cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize);
resize();

function draw() {
  requestAnimationFrame(draw);
  // Lidar origin on screen: horizontally centred, 56 px down from the top (below the status bar).
  const W = innerWidth, H = innerHeight, ox = W / 2, oy = 56;
  // Uniform pixels-per-mm scale that fits a 4:3 wall area inside the viewport.
  const s = Math.min((W - 32) / view.width, (H - oy - 40) / (view.width * 0.75));
  const px = p => [ox + p.x * s, oy + p.y * s];   // convert wall coordinates (mm) -> canvas (px)
  g.clearRect(0, 0, W, H);

  // a 50 cm (500 mm) grid on the wall, with a small square marking the lidar at the top centre
  g.strokeStyle = 'rgba(236,230,211,0.06)'; g.lineWidth = 1;
  const step = 500 * s;
  for (let x = ox % step; x < W; x += step) { g.beginPath(); g.moveTo(x, oy); g.lineTo(x, H); g.stroke(); }
  for (let y = oy; y < H; y += step) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  g.fillStyle = INK; g.fillRect(ox - 6, oy - 6, 12, 12);

  $learnBtn.dataset.learning = String(det.learning);

  if (!frame) return;
  const now = performance.now();
  $status.className = '';
  $status.textContent = `${source} · ${revs.length} Hz · ${frame.points.length} points · ${frame.touches.length} touch${frame.touches.length === 1 ? '' : 'es'} · rotate ${view.rotate}°${view.mirror ? ' · mirrored' : ''}`;
  $center.textContent = det.learning ? 'learning the empty wall · keep hands away' : '';

  // Draw raw scan points: learned background in dim grey (2x2 px), foreground/new points in bright ivory (3x3 px).
  for (const p of frame.points) {
    const [x, y] = px(p);
    g.fillStyle = p.fg ? INK : DIM;
    g.fillRect(x - (p.fg ? 1.5 : 1), y - (p.fg ? 1.5 : 1), p.fg ? 3 : 2, p.fg ? 3 : 2);
  }

  // Keep the last 1.2 s of touch positions and fade their opacity linearly to 0.
  trail = trail.filter(t => now - t.t < 1200);
  for (const t of trail) {
    const [x, y] = px(t);
    g.globalAlpha = 0.5 * (1 - (now - t.t) / 1200);
    g.fillStyle = TOUCH; g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 1;

  // Draw a red ring around each detected touch and label its wall position in cm (mm / 10).
  g.font = '12px ' + css('--font'); g.textAlign = 'left'; g.textBaseline = 'middle';
  for (const t of frame.touches) {
    const [x, y] = px(t);
    g.strokeStyle = TOUCH; g.lineWidth = 2;
    g.beginPath(); g.arc(x, y, 22, 0, Math.PI * 2); g.stroke();
    g.fillStyle = INK;
    g.fillText(`x ${(t.x / 10).toFixed(0)} cm · y ${(t.y / 10).toFixed(0)} cm`, x + 30, y);
  }
}
draw();
