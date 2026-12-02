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

| Key | Action |
|---|---|
| B | learn the empty wall again (keep hands away) |
| ← → | rotate the scan (Shift: 10°), when the triangle doesn't point exactly down |
| M | mirror left/right, when the lidar is mounted the other way round |
| + − | zoom |

The page remembers rotate, mirror and zoom in this browser.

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
