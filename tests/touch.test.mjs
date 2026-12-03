// node tests/touch.test.mjs — the detector on a synthetic scene: empty wall, then a hand on it
import assert from 'node:assert/strict';
import { createDetector, toWall, toRaw, cluster, homography, project, calibrate, createCalibrator, TARGETS } from '../web/touch.js';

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

// toRaw undoes rotate + mirror, so calibration stored in the raw frame survives view changes
const raw = toWall(37, 1500), turned = toRaw(toWall(37, 1500, 25, true), 25, true);
assert.ok(Math.abs(raw.x - turned.x) < 1e-9 && Math.abs(raw.y - turned.y) < 1e-9, 'toRaw inverts toWall rotate/mirror');

// ─── Projection calibration ───
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
// a skewed (keystoned) quad: the top of the image is wider than the bottom
const quad = [{ x: -500, y: 900 }, { x: 500, y: 900 }, { x: 400, y: 1400 }, { x: -400, y: 1400 }];
const h = homography(quad, TARGETS);
quad.forEach((q, i) => {
  const s = project(h, q);
  assert.ok(near(s.x, TARGETS[i].x) && near(s.y, TARGETS[i].y), 'each corner lands on its target');
});
assert.ok(near(project(h, { x: 0, y: 1150 }).x, 0.5), 'centre line stays centred');
assert.equal(project([0, 0, 0, 0, 0, 0, 0, 1, -1], { x: 0, y: 0 }), null, 'behind the horizon (w <= 0) maps to nothing');

assert.ok(calibrate(quad), 'a convex quad calibrates');
assert.ok(calibrate([...quad].reverse()), 'either winding works (lidar mirrored or not)');
assert.equal(calibrate([quad[0], quad[2], quad[1], quad[3]]), null, 'crossed order (bow tie) is rejected');
assert.equal(calibrate([quad[0], quad[0], quad[2], quad[3]]), null, 'the same spot twice is rejected');
assert.equal(calibrate([quad[0], quad[1], quad[2]]), null, 'three corners is not enough');
for (const junk of [null, 'x', {}, [1, 2, 3, 4], [...quad.slice(0, 3), { x: NaN, y: 0 }]]) assert.equal(calibrate(junk), null);

// calibrator: hold each corner still, lift, next corner
const touchAt = p => [{ raw: p }];
const cal = createCalibrator({ holdRevs: 3 });
for (const [i, q] of quad.entries()) {
  assert.equal(cal.step, i);
  let out;
  for (let r = 0; r < 3; r++) out = cal.update(touchAt({ x: q.x + r, y: q.y }));   // a few mm of jitter is fine
  if (i < 3) {
    assert.equal(out, null);
    cal.update(touchAt(q));                                                         // still pressed: ignored
    assert.equal(cal.step, i + 1, 'a long press fills only one corner');
    cal.update([]);                                                                 // lift off
  } else {
    assert.ok(out.zone && out.corners.length === 4, 'four held corners give a zone');
  }
}
// a moving hand never captures a corner, and two hands do not count
const moving = createCalibrator({ holdRevs: 3 });
for (let r = 0; r < 10; r++) moving.update(touchAt({ x: r * 50, y: 1000 }));
moving.update([{ raw: quad[0] }, { raw: quad[1] }]);
assert.equal(moving.step, 0, 'only a single, still touch is captured');
// unusable corners end in an error instead of a zone
const bad = createCalibrator({ holdRevs: 1 });
let res;
for (const q of [quad[0], quad[2], quad[1], quad[3]]) { res = bad.update(touchAt(q)); bad.update([]); }
assert.ok(res.error);

// detector with a zone: the hand at ~(120, 1190) mm is inside this image, but not inside one shifted 1 m right
const zoneDet = createDetector({ learnRevs: 1 });
zoneDet.update(angles, empty);
const rect = (dx) => calibrate([{ x: -400 + dx, y: 900 }, { x: 400 + dx, y: 900 }, { x: 400 + dx, y: 1300 }, { x: -400 + dx, y: 1300 }]);
const inZone = zoneDet.update(angles, hand, {}, rect(0)).touches;
assert.equal(inZone.length, 1);
assert.ok(inZone[0].screen.x > 0.5 && inZone[0].screen.x < 0.7 && inZone[0].screen.y > 0.6 && inZone[0].screen.y < 0.8, JSON.stringify(inZone[0].screen));
assert.equal(zoneDet.update(angles, hand, {}, rect(1000)).touches.length, 0, 'touches outside the image are dropped');
assert.equal(zoneDet.update(angles, hand, { rotate: 10, mirror: true }, rect(0)).touches.length, 1, 'zone ignores view rotate/mirror');

console.log('touch: ok');
