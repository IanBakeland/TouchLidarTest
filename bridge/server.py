"""Serves web/ and streams every lidar revolution to the page as Server-Sent Events (/scan).

  python3 bridge/server.py            real lidar (auto-detects /dev/cu.usbserial-*)
  python3 bridge/server.py --fake     simulated wall + moving hand that also pauses on 4 corners, no hardware

Only reads the sensor; all touch detection happens in the page (web/touch.js), so it can be tuned live.
"""
import argparse
import json
import math
import os
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from lidar import Lidar, find_port

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web')
# Shared state between the single background reader thread and all connected browser clients.
# Clients wait on `changed` until `seq` increases; `payload` is pre-encoded SSE bytes so
# JSON serialization happens once per scan rather than once per connected tab.
latest = {'seq': 0, 'payload': None}
changed = threading.Condition()


def publish(msg):
    # Pre-encode the SSE event once and wake up all waiting client threads.
    payload = f'data: {json.dumps(msg, separators=(",", ":"))}\n\n'.encode()
    with changed:
        latest['seq'] += 1
        latest['payload'] = payload
        changed.notify_all()


def read_lidar(port):
    """Keep reading; on any error (unplugged, no answer) report it and retry, so replugging just works."""
    while True:
        p = port or find_port()
        if not p:
            publish({'error': 'no lidar found: plug it in with the USB-A cable'})
            time.sleep(2)
            continue
        try:
            with Lidar(p) as lid:
                info = lid.info()
                for rev in lid.scans():
                    # Send angles and distances as two compact parallel arrays to keep the 10 Hz JSON small.
                    publish({'a': [round(a, 2) for a, _ in rev], 'd': [round(d) for _, d in rev],
                             'port': p, 'fw': info['firmware']})
        except OSError as e:
            publish({'error': f'{p}: {e}'})
            time.sleep(2)


def _fake_room_rays():
    """Precompute the 400 fixed ray directions and empty-room wall distances once so read_fake() skips 800 trig calls per scan."""
    rays = []
    for i in range(400):
        ang = i * 0.9
        th = math.radians(ang)
        s, c = math.sin(th), math.cos(th)
        # Ray-cast from the lidar (0, 0) to each wall; threshold 0.01 avoids dividing by zero on parallel rays.
        r = min([v for v in (2200 / c if c > 0.01 else 0,         # floor
                             1500 / s if s > 0.01 else 0,         # right side wall
                             -1500 / s if s < -0.01 else 0,       # left side wall
                             2400 / -c if c < -0.01 else 0)       # ceiling
                 if v > 0] or [12000])
        rays.append((i, ang, s, c, r))
    return rays


# Where the fake hand pauses, clockwise from top left, so projection calibration can be tried without hardware.
FAKE_CORNERS = [(-400, 900), (400, 900), (400, 1300), (-400, 1300)]


def fake_hand(t):
    """Fake hand centre in wall mm at t seconds after start, or None when lifted off the wall.

    A 28 s loop: 4 s empty (time for the page to learn the wall, also after a reload or Learn),
    16 s drawing a figure eight (x -700..700, y 700..1500), then each corner held 1.4 s with
    0.6 s lifted in between. The figure eight reaches past the image those corners calibrate,
    so a calibrated zone visibly cuts it off.
    """
    phase = t % 28
    if phase < 4:
        return None
    phase -= 4
    if phase < 16:
        return 700 * math.sin(t * 0.7), 1100 + 400 * math.sin(t * 1.4)   # never still long enough to calibrate on
    corner, rest = divmod(phase - 16, 2)
    return FAKE_CORNERS[int(corner)] if rest < 1.4 else None


def read_fake():
    """A 3 m wide wall, floor 2.2 m below the lidar, and the hand from fake_hand() on it."""
    rays = _fake_room_rays()
    angles = [ang for _, ang, _, _, _ in rays]
    t0 = time.monotonic()
    while True:
        t = time.monotonic()
        hand = fake_hand(t - t0)
        fx, fy = hand or (0, 0)
        tick = int(t * 10)
        d = []
        for i, _, s, c, wall_r in rays:
            r = wall_r
            if hand:                                              # a hand, as an 80 mm disc (radius 40 mm) in the scan plane
                t_hit = fx * s + fy * c                           # dot product: distance along this ray to the hand's centre
                # Check if the ray passes within 40 mm of the hand's centre and hits it before the wall.
                if 0 < t_hit < r and (fx - t_hit * s) ** 2 + (fy - t_hit * c) ** 2 < 40 ** 2:
                    r = t_hit - 30                                # front edge of the hand is slightly closer than its centre
            d.append(round(r + (hash((i, tick)) % 9 - 4)))        # deterministic +/-4 mm sensor jitter
        publish({'a': angles, 'd': d, 'port': 'fake', 'fw': '-'})
        time.sleep(0.1)


class BridgeServer(ThreadingHTTPServer):
    # daemon_threads lets Ctrl+C exit immediately even with open /scan streams;
    # allow_reuse_address prevents "Address already in use" errors on quick restarts.
    daemon_threads = True
    allow_reuse_address = True


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):                                 # quiet: one line per request is noise at 10 Hz
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')             # always the latest page while developing
        super().end_headers()

    def do_GET(self):
        # Serve static files from web/ normally; only /scan is handled as a live SSE stream.
        if self.path.split('?', 1)[0] != '/scan':
            return super().do_GET()
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        seen = 0
        try:
            while True:
                # Wait for a new scan; on 5 s timeout send an SSE comment (`: keepalive`) instead of
                # re-sending old data or `null`, keeping the connection open without faking a scan event.
                with changed:
                    updated = changed.wait_for(lambda: latest['seq'] != seen, timeout=5)
                    seen, payload = latest['seq'], latest['payload']
                self.wfile.write(payload if updated and payload else b': keepalive\n\n')
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass                                                  # page closed


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8010, help='http port (default 8010)')
    ap.add_argument('--device', help='serial port, e.g. /dev/cu.usbserial-110 (default: auto)')
    ap.add_argument('--fake', action='store_true', help='simulated lidar, no hardware')
    args = ap.parse_args()
    # Daemon thread stops automatically when the main HTTP server exits (e.g. Ctrl+C).
    threading.Thread(target=read_fake if args.fake else partial(read_lidar, args.device), daemon=True).start()
    print(f'http://localhost:{args.port}' + ('  (fake lidar)' if args.fake else ''))
    try:
        BridgeServer(('', args.port), partial(Handler, directory=WEB)).serve_forever()
    except KeyboardInterrupt:
        pass
