#!/usr/bin/env python3
"""Generate PNG icons for the Hermes dashboard (no deps; zlib PNG writer)."""
import struct, zlib

BG = (0x10, 0x0f, 0x0e)
BARS = [(13, 31, 6, 20, (0x8a, 0x83, 0x77)), (23.5, 21, 6, 30, (0xe2, 0xa3, 0x5c)),
        (34, 27, 6, 24, (0x8a, 0x83, 0x77)), (44.5, 17, 6, 34, (0x5f, 0xc0, 0x8f))]

def render(size):
    s = 64.0 / size  # sample in 64-unit design space
    rows = []
    r = 15.0
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            u, v = (x + 0.5) * s, (y + 0.5) * s
            # rounded-rect coverage
            cx = min(max(u, r), 64 - r)
            cy = min(max(v, r), 64 - r)
            d = ((u - cx) ** 2 + (v - cy) ** 2) ** 0.5
            inside = d <= r
            col = BG if inside else (0, 0, 0, 0)
            a = 255 if inside else 0
            for bx, by, bw, bh, bc in BARS:
                br = 3.0
                if bx <= u <= bx + bw and by <= v <= by + bh:
                    # rounded bar ends
                    ccx = min(max(u, bx + br), bx + bw - br)
                    ccy = min(max(v, by + br), by + bh - br)
                    if ((u - ccx) ** 2 + (v - ccy) ** 2) ** 0.5 <= br:
                        col, a = bc, 255
            row += bytes(col) + bytes([a])
        rows.append(bytes(row))
    raw = b''.join(rows)
    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr)
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))

if __name__ == '__main__':
    import os
    here = os.path.dirname(os.path.abspath(__file__))
    for name, size in [('icon-192.png', 192), ('icon-512.png', 512), ('icon-180.png', 180)]:
        with open(os.path.join(here, name), 'wb') as f:
            f.write(render(size))
        print('wrote', name, size)
