"""python3 tests/test_lidar.py — decoding of the lidar's 5-byte scan nodes."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'bridge'))
from lidar import parse_node


def node(start, quality, angle, dist):
    q6, q2 = round(angle * 64), round(dist * 4)
    return bytes([quality << 2 | (not start) << 1 | start, (q6 & 0x7F) << 1 | 1, q6 >> 7, q2 & 0xFF, q2 >> 8])


assert parse_node(node(True, 47, 123.5, 1234.25)) == (True, 47, 123.5, 1234.25)
assert parse_node(node(False, 10, 359.0, 12000)) == (False, 10, 359.0, 12000)
assert parse_node(node(False, 0, 0.0, 0.0)) == (False, 0, 0.0, 0.0)
bad = bytearray(node(False, 10, 10, 10)); bad[1] &= 0xFE
assert parse_node(bytes(bad)) is None, 'check bit missing'
assert parse_node(bytes([0b11, 1, 0, 0, 0])) is None, 'S and !S both set'
print('lidar: ok')
