#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Writes the opaque 8-bit RGB images that didder dithers for the fixtures."""

import struct
import sys
import zlib
from pathlib import Path

WIDTH, HEIGHT = 96, 64


def chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def write(path: Path, pixel) -> None:
    rows = b"".join(
        b"\0" + bytes(v for x in range(WIDTH) for v in pixel(x, y)) for y in range(HEIGHT)
    )
    header = struct.pack(">IIBBBBB", WIDTH, HEIGHT, 8, 2, 0, 0, 0)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(rows, 9))
        + chunk(b"IEND", b"")
    )


def color(x: int, y: int) -> tuple[int, int, int]:
    """Smooth ramps in the upper half and hard-edged detail in the lower half."""
    if y < HEIGHT // 2:
        return x * 255 // (WIDTH - 1), y * 255 // (HEIGHT // 2 - 1), 255 - x * 2
    return (x * 37 + y * 11) % 256, (x * y) % 256, 255 if (x // 8 + y // 8) % 2 else 40


def gray(x: int, y: int) -> tuple[int, int, int]:
    value = (x * 255 // (WIDTH - 1) + y * 2) % 256
    return value, value, value


folder = Path(sys.argv[1])
write(folder / "color.png", color)
write(folder / "gray.png", gray)
