// ─── Canvas renderer ─────────────────────────────────────────────────────────
// Two views of the same data:
// - wall view: the wall from the front at a fixed mm scale, with a 50 cm grid and the lidar at top centre;
// - projection view: everything mapped through the calibrated zone onto the full screen, so when the
//   projector shows this page, each touch ring lands under the finger on the wall.
// Both draw raw scan points (background grey, foreground ivory), fading touch trails and red touch rings.
// While calibrating, only the four corner targets are drawn.
import { TARGETS, project, toRaw } from './touch.js';

const TRAIL_MS = 1200;

// Theme values (colours + font) are passed in once at init so draw() never calls getComputedStyle() per frame.
export function createRenderer(canvas, theme) {
  const g = canvas.getContext('2d');
  const labelFont = `12px ${theme.font}`;

  function resize() {
    // Scale the backing store by devicePixelRatio for crisp lines on Retina/HiDPI displays,
    // while setTransform lets all draw() coordinates stay in regular CSS pixels.
    const dpr = devicePixelRatio || 1;
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  resize();

  // Corner targets for calibration: done = ivory dot, current = red with a ring that fills while held, rest = dim.
  function drawTargets(calib, W, H) {
    TARGETS.forEach((t, i) => {
      const x = t.x * W, y = t.y * H, active = i === calib.step;
      g.strokeStyle = g.fillStyle = active ? theme.touch : i < calib.step ? theme.ink : theme.dim;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x - 36, y); g.lineTo(x + 36, y);
      g.moveTo(x, y - 36); g.lineTo(x, y + 36);
      g.stroke();
      g.beginPath();
      g.arc(x, y, 20, 0, Math.PI * 2);
      g.stroke();
      if (i < calib.step) { g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill(); }
      if (active && calib.progress > 0) {
        g.lineWidth = 5;
        g.beginPath();
        g.arc(x, y, 28, -Math.PI / 2, -Math.PI / 2 + calib.progress * Math.PI * 2);
        g.stroke();
      }
    });
  }

  // zone: homography when the projection view is on, else null · calib: the active calibrator, else null
  function draw(frame, trail, view, now, zone, calib) {
    // Lidar origin on screen: horizontally centred, 56 px down from the top (below the status bar).
    const W = innerWidth, H = innerHeight, ox = W / 2, oy = 56;
    g.clearRect(0, 0, W, H);
    if (calib) { drawTargets(calib, W, H); return false; }

    // Uniform pixels-per-mm scale that fits a 4:3 wall area inside the viewport.
    const s = Math.min((W - 32) / view.width, (H - oy - 40) / (view.width * 0.75));
    // Wall coordinates (mm) -> canvas (px), or null when a point has no place on the projected image.
    const px = zone
      ? p => { const q = project(zone, toRaw(p, view.rotate, view.mirror)); return q && [q.x * W, q.y * H]; }
      : p => [ox + p.x * s, oy + p.y * s];

    if (!zone) {
      // 50 cm (500 mm) wall grid anchored to the lidar centre (ox % step keeps a vertical line through x = 0).
      g.strokeStyle = 'rgba(236,230,211,0.06)';
      g.lineWidth = 1;
      const step = 500 * s;
      for (let x = ox % step; x < W; x += step) { g.beginPath(); g.moveTo(x, oy); g.lineTo(x, H); g.stroke(); }
      for (let y = oy; y < H; y += step) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      g.fillStyle = theme.ink;
      g.fillRect(ox - 6, oy - 6, 12, 12);
    }

    if (!frame) return false;

    // Raw scan points: learned background in dim grey (2x2 px), foreground/new points in ivory (3x3 px).
    for (const p of frame.points) {
      const q = px(p);
      if (!q) continue;
      const [x, y] = q;
      g.fillStyle = p.fg ? theme.ink : theme.dim;
      g.fillRect(x - (p.fg ? 1.5 : 1), y - (p.fg ? 1.5 : 1), p.fg ? 3 : 2, p.fg ? 3 : 2);
    }

    // Expire trail points older than TRAIL_MS in-place and fade remaining ones linearly to 0.
    while (trail.length && now - trail[0].t >= TRAIL_MS) trail.shift();
    for (const t of trail) {
      const q = px(t);
      if (!q) continue;
      const [x, y] = q;
      g.globalAlpha = 0.5 * (1 - (now - t.t) / TRAIL_MS);
      g.fillStyle = theme.touch;
      g.beginPath();
      g.arc(x, y, 4, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;

    // Red ring around each detected touch with its wall position in cm (mm / 10).
    g.font = labelFont;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    for (const t of frame.touches) {
      const q = px(t);
      if (!q) continue;
      const [x, y] = q;
      g.strokeStyle = theme.touch;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, 22, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = theme.ink;
      g.fillText(`x ${(t.x / 10).toFixed(0)} cm · y ${(t.y / 10).toFixed(0)} cm`, x + 30, y);
    }

    // Return true while trail dots are still fading so the caller keeps animating at 60 fps.
    return trail.length > 0;
  }

  return { resize, draw };
}
