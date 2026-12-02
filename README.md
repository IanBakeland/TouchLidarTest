# Touch Lidar Test

A small test of touch on a wall with one 2D lidar. A Slamtec RPLIDAR C1 hangs at the top of the wall and scans a thin plane just in front of it. Put a hand on the wall and the page shows where, in centimetres.

No pip, no npm, no build step: Python 3 (standard library) reads the lidar, and a plain web page draws it.

![how it hangs](docs/mounting.svg)

## Hardware

- Slamtec RPLIDAR C1 (Waveshare kit) with its little USB–UART board (Silicon Labs CP2102N)
- **Use the USB-A to USB-C cable** that comes with it, through a USB-A port or adapter. A USB-C to USB-C cable gives the board no power on a Mac: no light, no device.
- macOS has the CP210x driver built in. The lidar shows up as `/dev/cu.usbserial-*`.

Check it:

```sh
python3 bridge/lidar.py
```

That prints the port, model, firmware and health, then times 20 revolutions (about 10 per second).

## Mounting

1. Fix the lidar at the top centre of the wall, **base flat against the wall, top facing the room**. Its scan plane then runs a few centimetres in front of the wall, parallel to it.
2. Turn it so the triangle on top points down, to the floor.
3. Keep the area in front of the wall empty while the page starts: it learns the empty wall for about 2 s.

## Run

```sh
python3 bridge/server.py          # real lidar
python3 bridge/server.py --fake   # no hardware: a simulated hand on a simulated wall
```

Open http://localhost:8010 (`--port` to change it). If the lidar is unplugged, the page says so, and it carries on once you plug it back in.

## Controls

You can use the on-screen toolbar at the bottom of the page, or the keyboard shortcuts:

| Key | Action |
|---|---|
| B | learn the empty wall again (keep hands away) |
| ← → | rotate the scan (Shift: 10°), when the triangle doesn't point exactly down |
| M | mirror left/right, when the lidar is mounted the other way round |
| + − | zoom |
| H | hide or show the on-screen controls |

The page remembers rotate, mirror, zoom and control visibility in this browser.

## How the code works (in plain words)

The whole project is just four small steps working in a chain:

1. **Read the laser (`bridge/lidar.py`)**
   The lidar spins around 10 times per second and measures distance in every direction. Each measurement just says: *"at this angle, the laser hit something X millimetres away."* This file reads those numbers over the USB cable and collects one full spin at a time.

2. **Pass the numbers to the browser (`bridge/server.py`)**
   A normal web page cannot read a USB cable directly. So this small Python server opens the web page for you and keeps sending each new spin of measurements to the browser as soon as it comes in. (When you run `--fake`, it sends a pretend wall and moving hand instead.)

3. **Find where the hand is (`web/touch.js`)**
   This file turns raw distances into touches in three simple steps:
   - **Learn the empty wall:** For the first ~2 seconds, it remembers how far away the empty floor and side walls are in every direction.
   - **Spot what's new:** After learning, if a laser dot suddenly hits something noticeably closer than the remembered wall, something new is blocking the laser — like a hand.
   - **Group nearby dots:** A hand blocks several dots right next to each other. Dots that are close together get grouped into one touch, and their middle point is the touch's position on the wall. One lone dot by itself is ignored as noise.

4. **Draw it on screen (`web/app.js`, `web/index.html`, `web/style.css`)**
   Draws the wall from the front with a 50 cm grid: dim grey dots for the empty room, bright ivory dots for anything new, and a red circle with a fading trail and centimetres label for each touch. It also wires up the on-screen buttons and keyboard shortcuts (rotate, mirror, zoom, relearn, hide controls).

## Why Python & how the bridge works

```
RPLIDAR C1 (USB serial, 460800 baud)
  → bridge/lidar.py   reads 5-byte packets, groups them into 360° revolutions
  → bridge/server.py  serves web/ and streams each revolution on /scan (SSE)
  → web/app.js        receives the stream, runs web/touch.js, draws the canvas
```

### Why Python?

- **Browsers cannot directly open `/dev/cu.usbserial-*` reliably** across macOS/Safari/Firefox without extra permissions or browser-specific APIs.
- **Zero dependencies:** Python 3's standard library already includes `termios` (serial port configuration) and `http.server` (web server + streaming), so nothing needs to be installed with `pip` or `npm`.
- **Thin bridge only:** Python does no touch detection or geometry. It just forwards raw `(angle, distance)` scans to the browser, where `web/touch.js` does all the detection so you can rotate, mirror and relearn live.

### `bridge/lidar.py` — talking to the lidar

1. `find_port()` looks in `/dev` for the lidar's USB–UART adapter (`cu.usbserial*` / `cu.SLAB_USBtoUART*` on macOS, `ttyUSB*` on Linux).
2. `Lidar` opens the serial port in raw binary mode at **460800 baud** using `termios` (the same job `pyserial` normally does).
3. To start scanning, it sends Slamtec's standard scan command (`A5 20`). The lidar responds with a 7-byte header (`A5 5A …`) and then streams **5-byte measurement nodes** continuously.
4. `parse_node()` validates each node's check bits and unpacks the angle (degrees) and distance (mm). If the byte stream is out of sync, `scans()` slides forward 1 byte until valid packets line up again.
5. Whenever the lidar's start-of-revolution bit flips, `scans()` yields the completed 360° list of `(angle, mm)` points (~400–500 points, ~10 times per second), dropping `0 mm` (no reflection) readings.

### `bridge/server.py` — streaming to the browser

1. A background thread runs `read_lidar()` (or `read_fake()` with `--fake`) in an infinite loop. If the lidar is missing or unplugged, it publishes an error message and retries every 2 seconds so replugging recovers automatically.
2. Each new revolution is stored in `latest` and broadcast via a `threading.Condition` (`publish()`), waking up all connected browser tabs at once.
3. The HTTP server serves the static files in `web/` and turns `/scan` into a **Server-Sent Events (SSE)** stream (`Content-Type: text/event-stream`). Each revolution is sent as one compact JSON line (`data: {"a":[...],"d":[...]}\n\n`), which `web/app.js` consumes with `new EventSource('/scan')`.

### Why `--fake` exists

Running `python3 bridge/server.py --fake` replaces `read_lidar()` with `read_fake()` so you can develop and test without having the lidar plugged in or mounted on a wall:

- **No hardware setup needed:** You can work on the web UI, controls, and touch detection from any desk without mounting the sensor or waving your hand in front of a wall.
- **Tests the exact same pipeline:** `read_fake()` streams the same `{"a": [...], "d": [...]}` JSON over `/scan` at 10 Hz as the real lidar, so `web/app.js` and `web/touch.js` behave identically.
- **Repeatable, realistic test scene:** It simulates a 3 m wide wall, a floor 2.2 m below, a few mm of sensor jitter, a 4-second empty start (so the page can learn the empty wall), and an 80 mm "hand" tracing a figure eight that occasionally lifts off — ideal for checking learning, clustering, trails, rotation, mirroring, and zoom.

## Files

```
bridge/lidar.py      RPLIDAR C1 protocol over USB serial (stdlib termios)
bridge/server.py     serves web/, streams every revolution as Server-Sent Events on /scan; --fake
web/index.html       page
web/app.js           stream, keys, drawing
web/touch.js         touch detection: learn the empty wall, find what's new, group it into touches
web/style.css        styles
tests/               python3 tests/test_lidar.py · node tests/touch.test.mjs
docs/mounting.svg    mounting sketch
DESIGN.md            how it works and why
AGENTS.md            instructions for coding agents
```

## Tests

```sh
python3 tests/test_lidar.py
node tests/touch.test.mjs
```
