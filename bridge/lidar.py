"""RPLIDAR C1 over USB serial, Python stdlib only (no pyserial).

Protocol (Slamtec, standard scan): send A5 20, the lidar answers with a 7-byte
descriptor and then streams 5-byte measurement nodes:

  byte 0  quality << 2 | !S << 1 | S     S = first node of a new revolution
  byte 1  angle_q6 bits 0..6 << 1 | 1    bit 0 is a check bit, always 1
  byte 2  angle_q6 bits 7..14            angle in degrees = angle_q6 / 64
  byte 3-4  distance_q2 (little endian)  distance in mm = distance_q2 / 4
"""
import os, select, termios, time

BAUD = 460800
STOP, RESET, SCAN, INFO, HEALTH = 0x25, 0x40, 0x20, 0x50, 0x52


def parse_node(b):
    """One 5-byte node -> (new_revolution, quality, angle_deg, dist_mm), or None if it fails its checks."""
    # Byte 0 has start flag S (bit 0) and its inverse !S (bit 1); they must always be opposites.
    # Byte 1 bit 0 is a fixed check bit that must be 1. If either fails, the 5 bytes are misaligned.
    s, ns = b[0] & 1, (b[0] >> 1) & 1
    if s == ns or not b[1] & 1:
        return None
    # Unpack fixed-point values: quality (6 bits), angle in 1/64 deg (15 bits), distance in 1/4 mm (16-bit little-endian).
    return bool(s), b[0] >> 2, ((b[1] >> 1) | (b[2] << 7)) / 64.0, (b[3] | (b[4] << 8)) / 4.0


class Lidar:
    def __init__(self, port):
        # Open serial port non-blocking without making it the controlling terminal, then configure raw 8N1 mode via termios.
        self.fd = os.open(port, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        a = termios.tcgetattr(self.fd)
        a[0] = a[1] = a[3] = 0                                  # raw: no input/output/local processing
        a[2] = termios.CS8 | termios.CREAD | termios.CLOCAL     # 8-bit chars, enable receiver, ignore modem control lines
        a[4] = a[5] = BAUD                                      # macOS accepts the plain number
        a[6][termios.VMIN] = 0                                  # return immediately on read; _read() handles timeouts via select
        a[6][termios.VTIME] = 0
        termios.tcsetattr(self.fd, termios.TCSANOW, a)
        self.buf = b''

    def _send(self, cmd):
        # Every RPLIDAR command starts with the 0xA5 sync byte followed by the 1-byte command code.
        os.write(self.fd, bytes([0xA5, cmd]))

    def _read(self, n, timeout=1.0):
        # Accumulate incoming bytes into self.buf until we have n bytes or the deadline passes.
        end = time.time() + timeout
        while len(self.buf) < n and time.time() < end:
            if select.select([self.fd], [], [], 0.05)[0]:
                self.buf += os.read(self.fd, 4096)
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _request(self, cmd, n):
        # Stop any ongoing scan and discard stale bytes so the next response starts cleanly.
        self._send(STOP)
        time.sleep(0.05)
        termios.tcflush(self.fd, termios.TCIOFLUSH)
        self.buf = b''
        self._send(cmd)
        # Every response begins with a 7-byte descriptor starting with A5 5A, followed by n payload bytes.
        r = self._read(7 + n)
        if r[:2] != b'\xa5\x5a':
            raise IOError(f'no answer from the lidar (got {r.hex() or "nothing"}); check the USB-A cable and port')
        return r[7:]

    def info(self):
        d = self._request(INFO, 20)
        return {'model': d[0], 'firmware': f'{d[2]}.{d[1]:02d}', 'hardware': d[3], 'serial': d[4:20].hex().upper()}

    def health(self):
        d = self._request(HEALTH, 3)
        return {0: 'good', 1: 'warning', 2: 'error'}.get(d[0], d[0])

    def scans(self):
        """Yield one full revolution at a time as a list of (angle_deg, dist_mm); 0 mm (no return) is dropped."""
        self._request(SCAN, 0)                                  # descriptor only, nodes follow
        rev = []
        while True:
            node = self._read(5, timeout=3.0)          # the motor needs ~1-2 s to spin up
            if len(node) < 5:
                raise IOError('the lidar stopped sending')
            p = parse_node(node)
            if p is None:                                       # out of sync: drop 1 byte and retry to find node boundary
                self.buf = node[1:] + self.buf
                continue
            new, q, ang, dist = p
            if new and rev:                                     # start of next 360 deg turn -> emit the completed revolution
                yield rev
                rev = []
            if dist > 0:                                        # 0 mm means no laser reflection (too far or absorbed)
                rev.append((ang, dist))

    def close(self):
        try:
            self._send(STOP)
        finally:
            os.close(self.fd)


def find_port():
    # Match common USB-serial adapter names on macOS (cu.*) and Linux (ttyUSB*).
    ports = sorted(p for p in os.listdir('/dev') if p.startswith(('cu.usbserial', 'cu.SLAB_USBtoUART', 'ttyUSB')))
    return '/dev/' + ports[0] if ports else None


if __name__ == '__main__':                                      # quick hardware check: python3 bridge/lidar.py
    port = find_port()
    if not port:
        raise SystemExit('no lidar port found (/dev/cu.usbserial-*); use the USB-A cable')
    lid = Lidar(port)
    try:
        print(port, lid.info(), 'health:', lid.health())
        t = time.time()
        for i, rev in zip(range(20), lid.scans()):
            pass
        print(f'20 revolutions in {time.time() - t:.1f} s, last one: {len(rev)} points, '
              f'{min(d for _, d in rev):.0f}-{max(d for _, d in rev):.0f} mm')
    finally:
        lid.close()
