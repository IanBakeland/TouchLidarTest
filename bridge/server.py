"""Serves web/ and streams every lidar revolution to the page as Server-Sent Events (/scan).

  python3 bridge/server.py            real lidar (auto-detects /dev/cu.usbserial-*)
  python3 bridge/server.py --fake     simulated wall + one moving hand, no hardware needed

Only reads the sensor; all touch detection happens in the page (web/touch.js), so it can be tuned live.
"""
import argparse, json, math, os, threading, time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from lidar import Lidar, find_port

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web')
# Shared state between the single background reader thread and all connected browser clients.
# Clients wait on `changed` until `seq` increases, so every open tab receives each scan immediately.
latest = {'seq': 0, 'msg': None}          # newest revolution (or error), shared with every client
changed = threading.Condition()


def publish(msg):
    # Store the newest payload and wake up all waiting SSE client threads.
    with changed:
        latest['seq'] += 1
        latest['msg'] = msg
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
            lid = Lidar(p)
            try:
                info = lid.info()
                for rev in lid.scans():
                    # Send angles and distances as two compact parallel arrays to keep the 10 Hz JSON small.
                    publish({'a': [round(a, 2) for a, _ in rev], 'd': [round(d) for _, d in rev],
                             'port': p, 'fw': info['firmware']})
            finally:
                lid.close()
        except OSError as e:
            publish({'error': f'{p}: {e}'})
            time.sleep(2)


def read_fake():
    """A 3 m wide wall, floor 2.2 m below the lidar, and a hand drawing a slow figure eight on it."""
    t0 = time.time()
    while True:
        t = time.time()
        # Lissajous figure-eight path in wall coordinates (mm): x in [-700, 700], y in [700, 1500].
        fx, fy = 700 * math.sin(t * 0.7), 1100 + 400 * math.sin(t * 1.4)
        touching = t - t0 > 4 and math.sin(t * 0.35) > -0.3  # not while the page learns the empty wall; lifts off now and then
        a, d = [], []
        for i in range(400):
            ang = i * 0.9
            th = math.radians(ang)
            s, c = math.sin(th), math.cos(th)
            # Ray-cast from the lidar (0, 0) to the rectangular room boundary; pick the closest surface hit.
            r = min([v for v in (2200 / c if c > 0.01 else 0,     # floor
                                 1500 / s if s > 0.01 else 0,     # right side wall
                                 -1500 / s if s < -0.01 else 0,   # left side wall
                                 2400 / -c if c < -0.01 else 0)   # ceiling
                     if v > 0] or [12000])
            if touching:                                          # a hand, as an 80 mm disc (radius 40 mm) in the scan plane
                t_hit = fx * s + fy * c                           # dot product: distance along this ray to the hand's centre
                # Check if the ray passes within 40 mm of the hand's centre and hits it before the wall.
                if 0 < t_hit < r and (fx - t_hit * s) ** 2 + (fy - t_hit * c) ** 2 < 40 ** 2:
                    r = t_hit - 30                                # front edge of the hand is slightly closer than its centre
            a.append(ang)
            d.append(round(r + (hash((i, int(t * 10))) % 9 - 4)))  # deterministic +/-4 mm sensor jitter
        publish({'a': a, 'd': d, 'port': 'fake', 'fw': '-'})
        time.sleep(0.1)


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):                             # quiet: one line per request is noise at 10 Hz
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')         # always the latest page while developing
        super().end_headers()

    def do_GET(self):
        # Serve static files from web/ normally; only /scan is handled as a live SSE stream.
        if self.path != '/scan':
            return super().do_GET()
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        seen = 0
        try:
            while True:
                # Sleep until a newer scan arrives (or 5 s timeout to re-send/keep the connection alive).
                with changed:
                    changed.wait_for(lambda: latest['seq'] != seen, timeout=5)
                    seen, msg = latest['seq'], latest['msg']
                # SSE wire format: each event is "data: <json>\n\n".
                self.wfile.write(f'data: {json.dumps(msg, separators=(",", ":"))}\n\n'.encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass                                              # page closed


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8010, help='http port (default 8010)')
    ap.add_argument('--device', help='serial port, e.g. /dev/cu.usbserial-110 (default: auto)')
    ap.add_argument('--fake', action='store_true', help='simulated lidar, no hardware')
    args = ap.parse_args()
    # Daemon thread stops automatically when the main HTTP server exits (e.g. Ctrl+C).
    threading.Thread(target=read_fake if args.fake else partial(read_lidar, args.device), daemon=True).start()
    print(f'http://localhost:{args.port}' + ('  (fake lidar)' if args.fake else ''))
    # ThreadingHTTPServer spawns a thread per request so long-lived /scan streams don't block other requests.
    ThreadingHTTPServer(('', args.port), partial(Handler, directory=WEB)).serve_forever()
