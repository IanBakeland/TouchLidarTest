# AGENTS.md — Touch Lidar Test

Central instructions for AI coding agents working in this repository. Read `README.md` (overview and usage) and `DESIGN.md` (design system and engineering rationale) before making changes.

## Project overview

A lightweight interactive test bench that turns a wall into a touch surface using one **Slamtec RPLIDAR C1** mounted at the top centre of the wall. A Python bridge streams raw 2D lidar scans to a browser page that learns the empty wall, detects hands entering the scan plane, and renders touches in real time. An optional 4-corner calibration maps touches onto a projected image and ignores touches outside it. Keep it simple, fast, and maintainable: it is a focused hardware test bench, not a heavy web app.

## Technology stack

- **Backend bridge:** Python 3 standard library only (`os`, `select`, `termios`, `http.server`, `threading`, `json`, `math`, `argparse`). No `pyserial`, no `numpy`, no `pip` packages.
- **Frontend:** Plain HTML5, CSS3 (custom properties, native dark theme), and native ES modules (`type="module"`). No npm, no bundler, no framework, no CDN.
- **Transport:** Server-Sent Events (`text/event-stream`) on `/scan` consumed via `EventSource`.
- **Tests:** Python (`python3 tests/test_lidar.py`) and Node.js (`node tests/touch.test.mjs`, built-in `node:assert/strict`).

## Architecture

```
RPLIDAR C1 (USB serial, 460800 baud)
  → bridge/lidar.py     serial protocol & 5-byte node parser
  → bridge/server.py    static HTTP server + /scan SSE broadcaster (+ --fake mode)
  → web/app.js          orchestrates storage, EventSource, detector, renderer, controls
      ├── web/touch.js     pure touch detection (background learning + clustering + projection calibration)
      ├── web/render.js    2D HiDPI canvas renderer (wall view, projection view, calibration targets)
      └── web/controls.js  HUD toolbar, keyboard shortcuts, roving-tabindex fallback
```

## Folder structure

```
bridge/
  lidar.py        serial port setup (termios), parse_node, Lidar context manager, find_port
  server.py       BridgeServer (ThreadingHTTPServer), static web/, /scan SSE, read_lidar / read_fake / fake_hand
web/
  index.html      semantic markup only (canvas, status, center overlay, HUD toolbar)
  style.css       all styles, colour tokens on :root, responsive & accessibility rules
  app.js          entry point: localStorage validation, EventSource, on-demand rAF scheduler
  touch.js        pure detection math: DEFAULTS, TARGETS, toWall, toRaw, createDetector, cluster,
                  homography, project, calibrate, createCalibrator (NO DOM)
  render.js       2D canvas renderer: createRenderer (HiDPI resize, wall/projection view, calibration targets)
  controls.js     HUD toolbar click/key bindings, aria state sync, roving-tabindex fallback
tests/
  test_lidar.py   5-byte protocol decoding and check-bit unit tests
  touch.test.mjs  polar-to-wall math, background learning, hand detection, clustering tests
docs/
  mounting.svg    wall mounting diagram
```

## Hard constraints (do not violate)

1. **Zero external dependencies.** Python stdlib only; browser code stays plain ES modules with no build step or CDN.
2. **The bridge only reads.** Never move background learning, coordinate transforms, or touch clustering into Python. All interpretation stays in `web/touch.js`.
3. **`web/touch.js` stays 100% pure.** No DOM, `window`, or browser globals, so `tests/touch.test.mjs` can always run directly in Node.
4. **Must work without hardware.** Missing port, unplugged cable, or stalled sensor must display a clear error in `#status` and retry every 2 seconds. `--fake` must always stay functional.
5. **Safe `localStorage`.** Wrap all reads/writes in `try/catch` and validate loaded values; the page must work when storage is disabled or corrupted. Stored calibration corners are validated by `calibrate()`, which returns `null` for anything unusable.
6. **Hardware power note.** The RPLIDAR C1 requires the **USB-A to USB-C cable**; USB-C to USB-C provides no power on macOS.
7. **Calibration lives in the raw lidar frame.** Corners are stored before rotate/mirror (`toRaw`), so view settings never invalidate a calibration. Do not store calibration in rotated wall coordinates.

## Coding & naming conventions

- Short, readable code; comments explain *why*, not obvious syntax.
- JS section headers use `// ─── Name ───…`.
- Naming: `camelCase` in JS, `snake_case` in Python, `kebab-case` for CSS tokens/IDs and `data-act` action names.
- Units: **millimetres** and **degrees** everywhere in code; convert to **centimetres** (`/ 10`) only in display labels.
- Coordinate system: origin `(0, 0)` at the lidar, `+x` to the right, `+y` downward along the wall.
- Detection tuning constants live in `DEFAULTS` in `web/touch.js`.
- DOM references in `web/app.js` use `$`-prefixed names (`$status`, `$center`).

## Module & component guidelines

- **`web/touch.js`**: Pure functions only. Background bins (`Float32Array(360)`) are indexed by raw lidar angle (`0..359`), so software `rotate`, `mirror`, and `zoom` do not invalidate the learned background. `update(angles, dists, view, zone)` adds `raw` and `screen` to each touch; with a `zone` it drops touches outside the image. The calibrator needs a release between corners so one long press cannot fill two.
- **Projection calibration flow** (`web/app.js`): the zone is never applied while calibrating (an old zone would hide the new corners), and trail points are not recorded while calibrating (the renderer only expires trails it draws).
- **`web/render.js`**: Cache theme tokens (including fonts) once at init — never call `getComputedStyle()` inside `draw()`. Wall and projection view share one drawing path; only the `px` coordinate function differs (it returns `null` for points with no place on the image). Return `true` only while animated trails remain so `app.js` can idle between 10 Hz scans.
- **`web/controls.js`**: Use native `<button type="button">`, `role="toolbar"`, `focusgroup="toolbar wrap"`, `aria-pressed` for toggles, and `aria-expanded` for show/hide. Keep the roving-tabindex fallback conditional on `!('focusGroup' in HTMLElement.prototype)`.
- **`bridge/lidar.py`**: Always use `time.monotonic()` for timeouts, handle EOF immediately on disconnect, and guarantee file descriptor cleanup on error or close.
- **`bridge/server.py`**: `fake_hand()` must keep its empty-wall phase (learning after a reload) and its still corner holds (calibration without hardware). Pre-encode SSE payloads once in `publish()`, send `: keepalive\n\n` comments on timeout (never `data: null`), and keep `daemon_threads = True` so `Ctrl+C` exits cleanly.

## Run and test

```sh
python3 bridge/server.py           # real lidar -> http://localhost:8010
python3 bridge/server.py --fake    # simulated wall + hand, no hardware
python3 bridge/lidar.py            # hardware check: port, info, health, scan rate

python3 tests/test_lidar.py        # Python protocol tests
node tests/touch.test.mjs          # JS touch detection tests
python3 -m py_compile bridge/lidar.py bridge/server.py
node --check web/touch.js web/render.js web/controls.js web/app.js
```

## Rules for adding new functionality

- Put new detection logic or tuning parameters in `web/touch.js` and add a matching assertion in `tests/touch.test.mjs`.
- Put new visual elements in `web/render.js` and keep colours in `:root` in `web/style.css`.
- Put new interactive controls in `web/index.html` + `web/controls.js`, always providing both a clickable button and a keyboard shortcut where appropriate.
- Do not introduce new folders, abstractions, or dependencies unless the scope genuinely requires them.

## Verification checklist (before claiming something works)

1. `python3 tests/test_lidar.py` and `node tests/touch.test.mjs` pass.
2. Syntax checks (`py_compile` and `node --check`) pass with zero warnings/errors.
3. `--fake` mode: page renders the wall grid, learned background, moving touch ring, trail, and working HUD controls with a clean console. Pressing `C` during the figure eight completes a calibration on the fake corner holds and switches to projection view.
4. With physical lidar plugged in: status shows port, ~10 Hz, ~400–500 points; unplugging shows an error and replugging recovers automatically.

Always state explicitly if hardware or browser verification could not be performed in the current environment.

## Git workflow

- Small, focused commits — one logical change per commit.
- Use conventional commit messages (e.g., `fix(bridge): ...`, `refactor(web): ...`, `docs: ...`).
- Never commit `.DS_Store`, `__pycache__/`, or local secrets/editor state.
- Never amend, force-push, or discard existing user changes without permission.
