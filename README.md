# Touch Lidar Test

A lightweight test bench that turns a wall into an interactive touch surface using one **Slamtec RPLIDAR C1** mounted at the top of the wall. Put a hand on the wall and the browser page shows where you touched, in centimetres, with a live raw scan view and a fading trail.

With a projector, you can calibrate the projected image by touching its four corners. After that, only touches on the image count, and each touch is drawn right under your finger.

No `pip`, no `npm`, no build step: Python 3 (standard library only) reads the lidar over USB, and a plain HTML/CSS/JS web page detects and draws touches.

![How the lidar hangs on the wall](docs/mounting.svg)

---

## 1. Project overview

- **What it is:** An interactive hardware prototype and diagnostic viewer for 2D lidar wall touch detection.
- **What problem it solves:** Testing whether a single affordable 2D lidar mounted at the top of a wall is fast, steady, and accurate enough to track hand touches across a large surface — without cameras, IR frames, or complex calibration.
- **Purpose:** Gives immediate visual feedback on raw sensor points, learned wall geometry, detected touch clusters, frame rate (Hz), and alignment controls so hardware placement and detection tuning can be evaluated live.
- **Projection test:** The wall can be 7 × 3 m while the projected image is much smaller. A 4-corner calibration limits touch to the projected area and maps each touch onto the image, so the same page works as a first interactive projection prototype.

---

## 2. Technology stack

| Layer | Technology | Why it is used |
|---|---|---|
| **Hardware** | Slamtec RPLIDAR C1 (Waveshare kit, CP2102N USB–UART) | 360° 2D laser scanner (~10 Hz, ~500 pts/rev, 0.05–12 m range). |
| **Bridge** | Python 3 standard library (`termios`, `select`, `http.server`, `threading`) | Browsers cannot reliably open `/dev/cu.usbserial-*` directly; Python's stdlib handles raw serial I/O and HTTP streaming with zero external packages. |
| **Streaming** | Server-Sent Events (`text/event-stream` + browser `EventSource`) | Lightweight one-way push from Python to the browser with built-in automatic reconnect. |
| **Frontend** | Plain HTML5, CSS3, native ES modules, 2D Canvas | Zero build tooling, instant startup, crisp HiDPI rendering, and easy live tweaking. |
| **Testing** | Python 3 + Node.js (`node:assert/strict`) | Runs protocol and touch-detection tests directly with no test-runner dependencies. |

---

## 3. Architecture overview

### How the code works (in plain words)

The whole project is four small steps working in a chain:

1. **Read the laser (`bridge/lidar.py`)**
   The lidar spins around 10 times per second and measures distance in every direction. Each measurement simply says: *"at this angle, the laser hit something X millimetres away."* This file reads those numbers over the USB cable and bundles one full spin into a list.

2. **Pass the numbers to the browser (`bridge/server.py`)**
   A normal web page cannot read a USB cable directly. This small Python server serves the web page and pushes each new spin of measurements to the browser as soon as it arrives. (With `--fake`, it generates a simulated wall and moving hand instead.)

3. **Find where the hand is (`web/touch.js`)**
   Turns raw distances into touches in three simple steps:
   - **Learn the empty wall:** For the first ~2 seconds, remember how far away the empty floor and side walls are in every 1° direction.
   - **Spot what's new:** If a laser dot appears at least 60 mm closer than the remembered wall (and below the lidar), something new is in the scan plane — like a hand.
   - **Group nearby dots:** A hand blocks several adjacent laser dots. Dots within 60 mm of each other are grouped into one touch, and their centre becomes the touch's `(x, y)` position. Single stray dots are ignored as noise.
   - **Map onto the projection (optional):** After a 4-corner calibration, each touch is converted from wall millimetres to a position on the projected image (0–1 across and down). Touches that land outside the image are dropped.

4. **Draw and control it (`web/app.js`, `web/render.js`, `web/controls.js`)**
   Draws the wall from the front with a 50 cm grid: dim grey dots for the empty room, bright ivory dots for anything new, and a red ring with a fading trail and centimetre label for each touch. In **projection view**, the same dots, trails and rings are drawn across the whole screen through the calibration, so a projector showing the page puts each ring under the finger. Also handles the collapsible on-screen toolbar and keyboard shortcuts.

### Data flow

```
RPLIDAR C1 (USB serial, 460800 baud)
  → bridge/lidar.py     reads 5-byte packets, groups them into 360° revolutions
  → bridge/server.py    serves web/ and broadcasts each revolution on /scan (SSE)
  → web/app.js          connects EventSource, manages settings & render loop
      ├── web/touch.js     learns background, filters foreground, clusters touches, projection calibration
      ├── web/render.js    draws grid, points, fading trail, and touch rings on canvas
      └── web/controls.js  handles HUD toolbar buttons, keyboard shortcuts, and ARIA state
```

### How the Python bridge works under the hood

- **`bridge/lidar.py`:** `find_port()` locates `/dev/cu.usbserial-*` (macOS) or `/dev/ttyUSB*` (Linux). `Lidar` configures raw 8N1 serial at **460800 baud** via `termios`, sends Slamtec's standard scan command (`A5 20`), verifies the 7-byte `A5 5A` header, and parses incoming 5-byte nodes in `parse_node()`. If bytes slip out of sync, `scans()` slides forward 1 byte until valid check bits align again. Disconnects (EOF) are detected immediately without CPU spin.
- **`bridge/server.py`:** Runs `read_lidar()` (or `read_fake()` with `--fake`) on a background daemon thread. Every new revolution is pre-encoded once as an SSE payload (`data: {"a":[...],"d":[...]}\n\n`) in `publish()` and broadcast via `threading.Condition` to all connected browser tabs. If the lidar is unplugged, it publishes an error message and retries every 2 seconds so replugging recovers automatically.

---

## 4. Project structure

```
TouchLidarTest/
├── bridge/
│   ├── lidar.py          RPLIDAR C1 USB serial protocol (Python stdlib termios)
│   └── server.py         HTTP static server + /scan SSE stream + --fake simulator
├── web/
│   ├── index.html        Semantic page markup (canvas, status bar, HUD toolbar)
│   ├── style.css         Dark instrument theme (:root colour tokens, responsive & a11y rules)
│   ├── app.js            App entry point: localStorage state, EventSource, on-demand draw loop
│   ├── touch.js          Pure touch detection + calibration math (no DOM; runs in browser and Node)
│   ├── render.js         HiDPI 2D canvas renderer (wall view, projection view, calibration targets)
│   └── controls.js       HUD toolbar events, keyboard shortcuts, roving-tabindex fallback
├── tests/
│   ├── test_lidar.py     Unit tests for 5-byte lidar packet decoding
│   └── touch.test.mjs    Unit tests for geometry, background learning, clustering, and calibration
├── docs/
│   └── mounting.svg      Wall mounting diagram
├── AGENTS.md             Instructions and constraints for AI coding agents
├── DESIGN.md             Design system, visual tokens, and engineering decisions
└── README.md             This file
```

---

## 5. Installation

### Prerequisites

- **Python 3.9+** (pre-installed on macOS/Linux)
- **A modern web browser** (Chrome, Safari, Firefox, or Edge)
- **Node.js 18+** (optional — only needed to run `tests/touch.test.mjs`)
- **macOS driver:** The Silicon Labs CP210x driver is built into macOS; the lidar appears as `/dev/cu.usbserial-*`.

### Dependencies & setup

There are **no dependencies to install** and **no environment variables** to configure. Clone the repository and run it directly.

### Hardware mounting

1. Connect the RPLIDAR C1 using the **USB-A to USB-C cable** that comes with it (through a USB-A port or adapter). **Important:** A USB-C to USB-C cable gives the board no power on a Mac (no LED, no `/dev` device).
2. Mount the lidar at the top centre of the wall, **base flat against the wall, top facing the room**, with the triangle on top pointing straight down to the floor.
3. Verify the hardware connection:
   ```sh
   python3 bridge/lidar.py
   ```
   This prints the serial port, model, firmware, health, and times 20 revolutions (~10 Hz).

---

## 6. Running the project

### With a real lidar

```sh
python3 bridge/server.py
```

### Without hardware (`--fake` mode)

```sh
python3 bridge/server.py --fake
```

Open **http://localhost:8010** in your browser. Keep the wall clear for ~2 seconds on startup while the page learns the empty room.

Optional CLI flags:
- `--port 8011` — use a different HTTP port (default: `8010`)
- `--device /dev/cu.usbserial-110` — specify the serial port manually instead of auto-detecting

### Controls

Use the collapsible toolbar at the bottom of the screen, or keyboard shortcuts:

| Key | Button | Action |
|---|---|---|
| `B` | **Learn** | Re-learn the empty wall (keep hands away for ~2 s) |
| `C` | **Calibrate** | Start the 4-corner projection calibration (press again or `Esc` to cancel) |
| `P` | **Projection** | Switch between wall view and projection view (starts calibration if there is none yet) |
| `←` `→` | **↺ / ↻** | Rotate the scan by 1° (hold `Shift` for 10°) |
| `M` | **Mirror** | Mirror left/right when mounted the other way round |
| `+` `−` | **+ / −** | Zoom in or out (500 mm – 12 000 mm wall width) |
| `H` | **Hide / Controls** | Hide or show the on-screen toolbar |

Rotate, mirror, zoom, toolbar visibility, and the projection calibration are saved per browser in `localStorage`.

### Calibrating a projection

1. Make the browser full screen on the projector (so the page *is* the projected image) and let it learn the empty wall.
2. Press `C`. Four crosshair targets appear, 10% in from each corner of the image. The current target is red.
3. Put a flat hand on the red target and hold still until its ring fills (~0.8 s), then take your hand off the wall. Repeat for all four targets, clockwise from top left.
4. The page switches to **projection view**: only touches on the image count, and each red ring appears under your hand. Press `P` to go back to the wall view at any time.

If the four points do not form a usable shape (wrong order, the same spot twice), the page says so and starts again at target 1. Recalibrate whenever the projector or the lidar moves. Rotate and mirror can still be changed afterwards without breaking the calibration.

**Trying it with `--fake`:** the fake hand holds still on four corners (top left, top right, bottom right, bottom left) at the end of every loop. Press `C` while it draws its figure eight and it calibrates itself. Afterwards, part of the figure eight falls outside the image and disappears.

---

## 7. Build and deployment

There is **no build step**. The project runs directly from source on any macOS or Linux machine (including an exhibition PC):

1. Copy or `git clone` the repository onto the target machine.
2. Start the bridge with `python3 bridge/server.py` (or `--port <n>`).
3. Open `http://localhost:8010` in a full-screen browser window and press `H` to hide the controls for exhibition viewing.

---

## 8. Technical decisions

- **Why Python for the bridge?** Web browsers cannot reliably open USB serial ports across macOS/Safari/Firefox without extra permissions or non-standard APIs. Python 3's standard library already provides `termios` (serial config) and `http.server` (HTTP + SSE), avoiding `pip` and `npm` completely.
- **Why Server-Sent Events (SSE) instead of WebSockets?** Data flows one way (lidar → browser). SSE works over plain HTTP in ~15 lines of stdlib Python with built-in browser auto-reconnect, whereas WebSockets would require either a third-party library or a custom framing implementation.
- **Why touch detection in JavaScript instead of Python?** Keeps the Python bridge a simple pipe, allows instant live adjustments (rotate, mirror, zoom) in the browser without re-learning the background, and lets `web/touch.js` be unit-tested in Node with zero DOM.
- **Why nearest-per-bin background learning instead of averaging?** Sensor noise can only pull the learned background slightly closer to the lidar, which prevents false-positive touches at the wall boundary.
- **Why `--fake` exists:** Mounting a lidar on a wall every time you tweak UI or detection code is slow. `read_fake()` precomputes a 3 m × 2.2 m simulated room and streams an 80 mm "hand" (±4 mm jitter) over the exact same `/scan` JSON stream at 10 Hz, so the frontend runs identically without hardware. `fake_hand()` runs a 28 s loop: 4 s empty wall (so the page can learn it, also after a reload), a 16 s figure eight, then four still corner holds for calibration.
- **Why a 4-corner homography for the projection?** A projector almost never hits the wall as a perfect rectangle: it is slightly tilted or keystoned. A homography (a 3 × 3 perspective matrix) maps any four points onto any other four, so four touched corners correct position, scale, rotation and keystone in one step. A simple rectangle in millimetres was the alternative: less code, but it has to be measured by hand and cannot follow a skewed image. The matrix is solved in ~25 lines of plain JavaScript (Gauss-Jordan elimination), so no maths library is needed.
- **Why calibrate by touch instead of typing numbers?** The lidar measures the corners itself, including its own small offsets (a touch's centre sits slightly inside the hand). Those errors are then part of the calibration instead of showing up as a shifted touch.
- **Why calibration is stored in the raw lidar frame:** The corners are saved before rotate/mirror is applied, so these view settings can still change without the projection drifting.
- **Known physical limits:** A touch exactly on the edge of the image may be dropped (its centre lies just outside); calibration assumes the projector and lidar stay put. Thin fingers at >2 m can fall between 0.72° rays (flat hands are reliable with `minPoints: 2`); two hands aligned on the same ray from the lidar cause occlusion; hovering a few cm off the wall counts as a touch; moving the physical lidar requires pressing `B` to re-learn.

---

## 9. Testing

Run the unit test suites:

```sh
python3 tests/test_lidar.py
node tests/touch.test.mjs
```

Syntax-check all modules:

```sh
python3 -m py_compile bridge/lidar.py bridge/server.py
node --check web/touch.js web/render.js web/controls.js web/app.js
```

**What is tested:**
- `tests/test_lidar.py`: 5-byte packet bit-unpacking (start flag, quality, angle, distance), `0 mm` readings, and rejection of corrupted check bits / invalid `S` & `!S` flags.
- `tests/touch.test.mjs`: polar-to-wall coordinate conversion, mirroring, background learning over multiple revolutions, hand detection, angle-wrapping edge cases (`-0.5°`, `360°`), and single-link clustering (including bridging groups and noise rejection). Calibration: the homography maps a keystoned quad exactly onto the targets, bad corner sets are rejected (crossed order, duplicates, too few, junk from storage), the calibrator needs one still touch per corner and a release in between, and the detector drops touches outside the zone regardless of rotate/mirror.

**Limitations:** Automated tests do not cover physical USB serial I/O on live RPLIDAR hardware (verified manually via `python3 bridge/lidar.py` and unplug/replug checks) or visual canvas rendering. The calibration flow was checked end-to-end by streaming `--fake` scans through the detector and calibrator in Node; it has not yet been tested with a real projector.

---

## 10. Development notes

- **On-demand rendering:** `web/app.js` only runs `requestAnimationFrame` when a new scan arrives, the window resizes, a view control changes, or touch trail dots are actively fading out (60 fps during fade, 10 fps on idle scans, 0 fps when disconnected).
- **Projection view:** `render.js` swaps its coordinate function: wall mm → raw lidar frame (`toRaw`) → image (`project`) → screen pixels. Everything else (dots, trails, rings) is drawn by the same code as the wall view.
- **Live view transforms:** Because `web/touch.js` indexes background bins by raw lidar angle, rotating, mirroring, or zooming in the UI does not trigger an unnecessary 2-second re-learn.
- **Potential future improvements (not yet implemented):**
  - Forwarding detected touches via OSC or WebSocket to TouchDesigner or Three.js installations.

---

## 11. Additional documentation

- [AGENTS.md](AGENTS.md) — Architecture rules, coding conventions, hard constraints, and AI agent guidelines.
- [DESIGN.md](DESIGN.md) — Visual design system, colour tokens, interaction patterns, accessibility, and engineering trade-offs.
