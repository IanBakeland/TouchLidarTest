# AGENTS.md: Touch Lidar Test

Instructions for any coding agent working in this repo. Read `README.md` (use) and `DESIGN.md` (how and why) first.

## What this is

A test bench for touch on a wall with one Slamtec RPLIDAR C1 mounted at the top of the wall. Python bridge reads the lidar, a web page detects and draws touches. Keep it simple: it's a test, not a product.

## Run

```sh
python3 bridge/server.py           # real lidar, http://localhost:8010
python3 bridge/server.py --fake    # no hardware
python3 bridge/lidar.py            # hardware check: port, info, health, scan rate
```

The lidar needs the **USB-A cable**; with USB-C to USB-C a Mac gives it no power and nothing shows up.

## Hard constraints

- **No dependencies.** Python standard library only (no pyserial, no numpy); the page is plain ES modules, no npm, no bundler, no CDN.
- **The bridge only reads.** All interpretation (background, touches, geometry) lives in `web/touch.js`.
- **`web/touch.js` stays pure.** No DOM, so `tests/touch.test.mjs` runs it in node.
- **Must keep working without the lidar.** No port, unplugged or no answer: the page says so in `#status`, the bridge retries every 2 s. `--fake` must keep working.
- Anything with `localStorage`: wrap in try/catch, must work without it.

## Files

```
bridge/lidar.py    serial + protocol: parse_node, Lidar.info/health/scans, find_port
bridge/server.py   http.server: static web/, /scan as Server-Sent Events; read_lidar / read_fake
web/touch.js       DEFAULTS, toWall, createDetector (learn, update), cluster
web/app.js         EventSource, keys, canvas drawing
web/index.html     markup only
web/style.css      all styles (colour tokens on :root)
tests/             test_lidar.py (python), touch.test.mjs (node)
```

## Conventions

- Short, readable code; comments explain *why*. Section headers in JS as `// ─── Name ───…`.
- Units: millimetres and degrees everywhere in code; centimetres only in labels.
- Wall coordinates: origin at the lidar, x to the right, y down.
- Tuning numbers for detection go in `DEFAULTS` in `web/touch.js`.

## Verify (before saying something works)

1. `python3 tests/test_lidar.py` and `node tests/touch.test.mjs` pass.
2. `--fake`: the page shows the ring following the hand; console clean.
3. With the lidar plugged in: status shows the port, ~10 Hz, ~400–500 points.
4. Unplug it: the page shows the error; plug it back: it recovers.

If something could not be tested (for example the lidar not mounted on a wall), say so.

## Git

Small commits, one concern each, message in the imperative ("Add fake lidar mode"). Never commit `.DS_Store` or local editor files.
