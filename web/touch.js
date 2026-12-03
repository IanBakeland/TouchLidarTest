// ─── Touch detection ─────────────────────────────────────────────────────────
// The lidar hangs at the top of the wall, its scan plane a finger's width in front of it.
// 1. Learn the empty scene: per 1° the nearest distance seen (floor, side walls, frame).
// 2. Every revolution, a point clearly nearer than that is something new in the plane: a hand.
// 3. Group those points by distance; each group is one touch, at its centre.
// 4. Optional: map touches onto a projected image calibrated by touching its 4 corners (homography),
//    and drop every touch outside that image.
// Pure functions, no DOM, so tests/touch.test.mjs can run it in node.

export const DEFAULTS = {
  margin: 60,         // mm a point must be nearer than the learnt scene to count
  join: 60,           // mm between points of the same touch
  minPoints: 2,       // fewer points is noise
  learnRevs: 20,      // revolutions to learn the empty scene (~2 s at 10 Hz)
  holdRevs: 8,        // calibration: revolutions a corner must be held still (~0.8 s)
  holdMm: 40,         // calibration: how far a held touch may wander before the hold restarts
  minCornerGap: 150,  // calibration: mm the corners must at least be apart (rejects mis-taps)
};

// Calibration targets as fractions of the screen (0..1), in the order they are touched.
// Inset 10% from the edges: the very corner is hard to hit and a touch's centre always lies inside the hand.
export const TARGETS = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];

// lidar polar -> wall coordinates in mm: x right, y down from the lidar.
// rotate: where the lidar's 0° points (0 = straight down) · mirror: lidar mounted face to the wall
// Uses sin for x and cos for y because 0° points straight down (+y) instead of right (+x).
export function toWall(angle, dist, rotate = 0, mirror = false) {
  const t = ((mirror ? -angle : angle) + rotate) * Math.PI / 180;
  return { x: dist * Math.sin(t), y: dist * Math.cos(t) };
}

// Inverse of the rotate/mirror in toWall: wall coordinates back to the lidar's own (unrotated) frame.
// Calibration is stored in this raw frame, so changing rotate or mirror later does not break it.
export function toRaw({ x, y }, rotate = 0, mirror = false) {
  const r = rotate * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const rx = x * c - y * s;                                           // rotate back by -rotate
  return { x: mirror ? -rx : rx, y: y * c + x * s };
}

// Stateful detector that learns the empty wall and classifies each new revolution into background vs. touches.
// Background bins are indexed by raw lidar angle (not rotated wall coordinates) so software rotate/mirror/zoom
// can be adjusted live without invalidating the learned background.
export function createDetector(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  // Fixed 360-slot buffer (1° per bin); starts at Infinity so Math.min records the closest obstacle seen.
  const base = new Float32Array(360);
  let left = 0;                                                     // revolutions remaining in the learning phase
  const learn = () => { base.fill(Infinity); left = o.learnRevs; };
  learn();

  return {
    learn,
    get learning() { return left > 0; },
    // angles, dists: one revolution · view: { rotate, mirror } · zone: homography from calibrate(), or null
    // returns { points, touches }; each touch also has `raw` (lidar frame) and `screen` (0..1 on the image, with a zone)
    update(angles, dists, view = {}, zone = null) {
      const points = [];
      for (let i = 0; i < angles.length; i++) {
        // Wrap any angle (including 360° or negative values) safely into 0..359.
        const bin = ((Math.floor(angles[i]) % 360) + 360) % 360, d = dists[i];
        // While learning, record the closest distance per degree (conservative: noise makes the wall look nearer, avoiding false touches).
        if (left > 0) base[bin] = Math.min(base[bin], d);
        const p = toWall(angles[i], d, view.rotate, view.mirror);
        // Foreground (fg) = learning done, point is closer than learned background by at least `margin`, and below the lidar (y > 0).
        p.fg = left === 0 && d < base[bin] - o.margin && p.y > 0;   // only below the lidar: the wall
        points.push(p);
      }
      if (left > 0) left--;
      const touches = [];
      for (const t of cluster(points.filter(p => p.fg), o)) {
        t.raw = toRaw(t, view.rotate, view.mirror);
        t.screen = zone && project(zone, t.raw);
        // With a zone, only touches on the projected image count: people beside it or leaning on the wall are ignored.
        if (!zone || (t.screen && t.screen.x >= 0 && t.screen.x <= 1 && t.screen.y >= 0 && t.screen.y <= 1)) touches.push(t);
      }
      return { points, touches };
    },
  };
}

// O(n²) single-link clustering: groups foreground points that are within `join` mm of each other.
// Fine for the few dozen points a hand gives; swap for a spatial grid if it ever gets crowded.
export function cluster(pts, { join, minPoints } = DEFAULTS) {
  const groups = [];
  for (const p of pts) {
    // Find every existing group that already has a point within `join` mm (squared distance avoids Math.sqrt).
    const near = groups.filter(g => g.some(q => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < join * join));
    const g = near.length ? near[0] : [];
    if (!near.length) groups.push(g);
    // If `p` is close to multiple groups, merge them all into the first one since `p` bridges them.
    for (const other of near.slice(1)) { g.push(...other); groups.splice(groups.indexOf(other), 1); }
    g.push(p);
  }
  // Drop tiny noise clusters and compute each touch's centre (average x, y) and point count `n`.
  return groups.filter(g => g.length >= minPoints).map(g => ({
    x: g.reduce((s, p) => s + p.x, 0) / g.length,
    y: g.reduce((s, p) => s + p.y, 0) / g.length,
    n: g.length,
  }));
}

// ─── Projection calibration ──────────────────────────────────────────────────
// A projector lights up a (slightly skewed) quadrilateral on the wall. A homography is the 3×3 matrix that maps
// any 4 points of one plane onto any 4 points of another, so 4 touched corners are enough to turn a lidar
// position in mm into a position on the image, keystone and all.

// Solves the 8 unknowns of the homography src[i] -> dst[i] (the 9th is fixed at 1) with Gauss-Jordan elimination.
// Returns 9 numbers (row-major) or null when the points do not pin down a mapping.
export function homography(src, dst) {
  const A = [];                                                       // 8 equations, each row: 8 coefficients | result
  src.forEach(({ x, y }, i) => {
    const { x: u, y: v } = dst[i];
    // From u = (h0·x + h1·y + h2) / (h6·x + h7·y + 1), multiplied out; same for v.
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let c = 0; c < 8; c++) {
    let piv = c;                                                      // partial pivoting: largest value keeps rounding small
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) < 1e-12) return null;
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  const h = A.map((row, i) => row[8] / row[i]);
  h.push(1);
  // Scale by -1 if needed so w > 0 on the calibrated area: project() then rejects points behind the horizon (w <= 0).
  return h[6] * src[0].x + h[7] * src[0].y + 1 > 0 ? h : h.map(v => -v);
}

// Applies a homography to a point. Returns null past the mapping's horizon, where points would come back mirrored.
export function project(h, { x, y }) {
  const w = h[6] * x + h[7] * y + h[8];
  if (w <= 0) return null;
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
}

// The 4 measured corners (raw lidar mm, in TARGETS order) -> zone homography, or null if they are unusable.
// Also the validator for corners loaded from localStorage, so it accepts any input.
export function calibrate(corners, { minCornerGap } = DEFAULTS) {
  if (!Array.isArray(corners) || corners.length !== 4) return null;
  if (!corners.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))) return null;
  // Convex and not too thin: at every corner the cross product of its two edges is large and has the same sign.
  // Catches corners touched in the wrong order (a crossed "bow tie"), twice the same spot, or three in a line.
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], c = corners[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < minCornerGap ** 2 || (sign && Math.sign(cross) !== sign)) return null;
    sign = Math.sign(cross);
  }
  return homography(corners, TARGETS);
}

// Walks through the 4 targets: a corner is captured when exactly one touch is held still for holdRevs
// revolutions; the hand must then leave the wall before the next corner, so one long press cannot fill two.
// update() returns null while busy, then { corners, zone } or { error }.
export function createCalibrator(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const corners = [];
  let hold = [], released = true;

  return {
    get step() { return corners.length; },                           // index of the target to touch now
    get progress() { return hold.length / o.holdRevs; },             // 0..1 of the current hold
    update(touches) {
      if (!released) { released = touches.length === 0; return null; }
      const t = touches.length === 1 ? touches[0].raw : null;
      if (!t || (hold.length && Math.hypot(t.x - hold[0].x, t.y - hold[0].y) > o.holdMm)) hold = [];
      if (t) hold.push(t);
      if (hold.length < o.holdRevs) return null;
      // Averaging the hold smooths out the few mm of jitter between revolutions.
      corners.push({ x: hold.reduce((s, p) => s + p.x, 0) / hold.length, y: hold.reduce((s, p) => s + p.y, 0) / hold.length });
      hold = [];
      released = false;
      if (corners.length < TARGETS.length) return null;
      const zone = calibrate(corners, o);
      return zone ? { corners, zone } : { error: 'corners not usable: touch them in order, clockwise from top left' };
    },
  };
}
