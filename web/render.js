// ─── Canvas renderer ─────────────────────────────────────────────────────────
// Draws the wall from the front: a 50 cm grid, the lidar at top centre, raw scan
// points (background grey, foreground ivory), fading touch trails, and red touch rings.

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

  function draw(frame, trail, view, now) {
    // Lidar origin on screen: horizontally centred, 56 px down from the top (below the status bar).
    const W = innerWidth, H = innerHeight, ox = W / 2, oy = 56;
    // Uniform pixels-per-mm scale that fits a 4:3 wall area inside the viewport.
    const s = Math.min((W - 32) / view.width, (H - oy - 40) / (view.width * 0.75));
    const px = p => [ox + p.x * s, oy + p.y * s];   // wall coordinates (mm) -> canvas (px)
    g.clearRect(0, 0, W, H);

    // 50 cm (500 mm) wall grid anchored to the lidar centre (ox % step keeps a vertical line through x = 0).
    g.strokeStyle = 'rgba(236,230,211,0.06)';
    g.lineWidth = 1;
    const step = 500 * s;
    for (let x = ox % step; x < W; x += step) { g.beginPath(); g.moveTo(x, oy); g.lineTo(x, H); g.stroke(); }
    for (let y = oy; y < H; y += step) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    g.fillStyle = theme.ink;
    g.fillRect(ox - 6, oy - 6, 12, 12);

    if (!frame) return false;

    // Raw scan points: learned background in dim grey (2x2 px), foreground/new points in ivory (3x3 px).
    for (const p of frame.points) {
      const [x, y] = px(p);
      g.fillStyle = p.fg ? theme.ink : theme.dim;
      g.fillRect(x - (p.fg ? 1.5 : 1), y - (p.fg ? 1.5 : 1), p.fg ? 3 : 2, p.fg ? 3 : 2);
    }

    // Expire trail points older than TRAIL_MS in-place and fade remaining ones linearly to 0.
    while (trail.length && now - trail[0].t >= TRAIL_MS) trail.shift();
    for (const t of trail) {
      const [x, y] = px(t);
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
      const [x, y] = px(t);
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
