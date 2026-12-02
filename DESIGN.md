# Design

## Goal

Find out whether one RPLIDAR C1 at the top of a wall is good enough to turn that wall into a touch surface: where is the hand, how fast, how steady. The demo is a test bench, not an installation: it shows the raw scan and the touches it finds, so you can judge the sensor.

## Setup

```
            lidar (base on the wall, top to the room, triangle down)
              ▼
   ┌──────────■──────────┐   wall, seen from the front
   │       ╱  │  ╲       │
   │     ╱    │    ╲     │   the scan plane: a fan of rays parallel to the wall,
   │   ╱      ✋     ╲   │   a few cm in front of it
   │ ╱        │        ╲ │
   └──────────┴──────────┘   floor
```

A 2D lidar measures distance around one plane, 360°. Mounted like this, that plane covers the wall like a sheet of glass a few centimetres in front of it. A hand on the wall breaks the plane. The lidar gives angle and distance, so you know where.

The C1: 10 revolutions per second, ~5000 points per second, 0.05–12 m. That is about 500 points per revolution, 0.72° apart: 25 mm between rays at 2 m, 40 mm at 3 m.

## Pipeline

1. **Read** (`bridge/lidar.py`): standard scan (`A5 20`) at 460800 baud, 5-byte nodes, one list of `(angle, mm)` per revolution. Python's `termios` does the serial port, so nothing needs installing.
2. **Stream** (`bridge/server.py`): every revolution goes to the page as one Server-Sent Event. The bridge only reads; it doesn't interpret.
3. **Detect** (`web/touch.js`):
   - *Learn the empty wall.* For 20 revolutions, keep the nearest distance per 1° bin: the floor, side walls, the frame.
   - *What's new.* A point at least `margin` (60 mm) nearer than that bin, and below the lidar, is something in the plane.
   - *Group.* New points within `join` (60 mm) of each other are one touch; fewer than `minPoints` (2) is noise. The touch is at their centre.
4. **Draw** (`web/app.js`): the wall from the front, the lidar at the top centre, a 50 cm grid. The learnt scene is grey, new points are ivory, touches are a red ring with x/y in cm and a short fading trail.

## Decisions

- **Detection in the page, not in Python.** It can be tuned live (rotate, mirror, relearn) and tested with node. The bridge stays a dumb pipe.
- **Learnt background instead of a measured wall size.** No calibration step: whatever is there when the page starts is the scene. The cost is one rule: no hands on the wall while it learns (B to redo).
- **Nearest per bin, not the average.** Noise can only make the scene look nearer, which makes a false touch less likely.
- **Stdlib only.** Python `termios` + `http.server`, a plain ES-module page. Nothing to install on the exhibition PC.
- **`--fake`.** A simulated wall and hand, so the page can be worked on without the lidar on a wall.

## Look

Black page, ivory points, one red for touches. Small labels, no decoration. It should read like an instrument.

## Known limits

- **Fingers are thin.** At 2 m a finger falls between rays and gives 0–1 points; a flat hand gives 3–8. With `minPoints: 2` a hand counts, a finger often doesn't.
- **Occlusion.** Two hands on one ray from the lidar: the lower one is hidden behind the upper one.
- **The plane is a few cm off the wall.** A hand hovering close counts as a touch.
- **Moving the lidar** invalidates the learnt scene: press B.

## Next

- Map the touch from mm to screen pixels of whatever is shown on the wall (a 4-corner calibration).
- Hand the touches on as OSC or WebSocket to TouchDesigner or the Three.js demo.
