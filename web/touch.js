// ─── Touch detection ─────────────────────────────────────────────────────────
// The lidar hangs at the top of the wall, its scan plane a finger's width in front of it.
// 1. Learn the empty scene: per 1° the nearest distance seen (floor, side walls, frame).
// 2. Every revolution, a point clearly nearer than that is something new in the plane: a hand.
// 3. Group those points by distance; each group is one touch, at its centre.
// Pure functions, no DOM, so tests/touch.test.mjs can run it in node.

export const DEFAULTS = {
  margin: 60,      // mm a point must be nearer than the learnt scene to count
  join: 60,        // mm between points of the same touch
  minPoints: 2,    // fewer points is noise
  learnRevs: 20,   // revolutions to learn the empty scene (~2 s at 10 Hz)
};

// lidar polar -> wall coordinates in mm: x right, y down from the lidar.
// rotate: where the lidar's 0° points (0 = straight down) · mirror: lidar mounted face to the wall
// Uses sin for x and cos for y because 0° points straight down (+y) instead of right (+x).
export function toWall(angle, dist, rotate = 0, mirror = false) {
  const t = ((mirror ? -angle : angle) + rotate) * Math.PI / 180;
  return { x: dist * Math.sin(t), y: dist * Math.cos(t) };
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
    // angles, dists: one revolution · view: { rotate, mirror } · returns { points, touches }
    update(angles, dists, view = {}) {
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
      return { points, touches: cluster(points.filter(p => p.fg), o) };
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
