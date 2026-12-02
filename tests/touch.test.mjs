// node tests/touch.test.mjs — the detector on a synthetic scene: empty wall, then a hand on it
import assert from 'node:assert/strict';
import { createDetector, toWall, cluster } from '../web/touch.js';

// straight down at 0°, to the right at 90°
let p = toWall(0, 1000);
assert.ok(Math.abs(p.x) < 1e-9 && Math.abs(p.y - 1000) < 1e-9);
p = toWall(90, 1000);
assert.ok(Math.abs(p.x - 1000) < 1e-9 && Math.abs(p.y) < 1e-9);
p = toWall(90, 1000, 0, true);
assert.ok(Math.abs(p.x + 1000) < 1e-9, 'mirror flips left and right');

// a scene: floor 2 m below (only the lower half hits anything)
const angles = Array.from({ length: 480 }, (_, i) => i * 0.75);
const floor = a => { const c = Math.cos(a * Math.PI / 180); return c > 0.2 ? 2000 / c : 6000; };
const empty = angles.map(floor);

const det = createDetector({ learnRevs: 3 });
for (let i = 0; i < 3; i++) assert.equal(det.update(angles, empty).touches.length, 0);
assert.equal(det.learning, false);
assert.equal(det.update(angles, empty).touches.length, 0, 'the empty wall has no touches');

// a hand 1.2 m down, slightly right: the rays at 4..7.5° stop at it
const hand = angles.map((a, i) => (a >= 4 && a <= 7.5 ? 1200 : empty[i]));
const { touches } = det.update(angles, hand);
assert.equal(touches.length, 1);
assert.ok(touches[0].y > 1150 && touches[0].y < 1220 && touches[0].x > 80 && touches[0].x < 160, JSON.stringify(touches[0]));

// mirroring after learning keeps the learned background valid and flips touch x
const mirrored = det.update(angles, hand, { mirror: true });
assert.equal(mirrored.touches.length, 1);
assert.ok(mirrored.touches[0].x < -80 && mirrored.touches[0].x > -160, 'mirroring flips detected touch x');

// edge angles (negative or >= 360°) wrap safely into 0..359 bins
const edgeDet = createDetector({ learnRevs: 1 });
edgeDet.update([-0.5, 360], [2000, 2000]);
assert.equal(edgeDet.update([-0.5, 360], [2000, 2000]).touches.length, 0);

// two hands far apart are two touches; one stray point is noise
assert.equal(cluster([]).length, 0);
assert.equal(cluster([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 900, y: 0 }, { x: 920, y: 5 }, { x: 3000, y: 0 }]).length, 2);
// a point that bridges two groups merges them
assert.equal(cluster([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 0 }]).length, 1);

console.log('touch: ok');
