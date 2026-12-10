#!/usr/bin/env python3
"""Make site/stations.bin, the dot map on the splash page, from the station list.

Usage: stations-map.py ../../data/stations.ndjson

Each station lands on a cell of a grid about a mile wide. The file holds one number per station: how many cells
it is after the one before, reading row by row, seven bits to a byte with the low ones first. splash.js has the
grid's size, which this prints.
"""
import json
import math
import sys
from pathlib import Path

WIDTH = 2800
MILES_PER_CELL = 2950 / WIDTH
EARTH_MILES = 3958.8
ALASKA_SCALE = 0.36


def albers(lat: float, lon: float, south: float, north: float, lat0: float, lon0: float) -> tuple[float, float]:
    """Equal-area position in cells, x to the east and y to the north of the middle."""
    n = (math.sin(math.radians(south)) + math.sin(math.radians(north))) / 2
    c = math.cos(math.radians(south)) ** 2 + 2 * n * math.sin(math.radians(south))

    def rho(at: float) -> float:
        return math.sqrt(c - 2 * n * math.sin(math.radians(at))) / n

    turn = n * math.radians(lon - lon0)
    cells = EARTH_MILES / MILES_PER_CELL
    return rho(lat) * math.sin(turn) * cells, (rho(lat0) - rho(lat) * math.cos(turn)) * cells


def place(lat: float, lon: float) -> tuple[int, int]:
    if lat > 50:
        x, y = albers(lat, lon - 360 if lon > 0 else lon, 55, 65, 50, -154)
        top = albers(64, -154, 55, 65, 50, -154)[1] * ALASKA_SCALE
        x, y = x * ALASKA_SCALE + 317, 1587 + top - y * ALASKA_SCALE
    elif lon < -150:
        x, y = albers(lat, lon, 8, 18, 20.5, -157.5)
        x, y = x + 765, 1680 - y
    else:
        x, y = albers(lat, lon, 29.5, 45.5, 37.5, -96)
        x, y = x + WIDTH / 2 + 34, 877 - y
    return round(y), min(WIDTH - 1, max(0, round(x)))


def main() -> None:
    with open(sys.argv[1], encoding="utf-8") as lines:
        cells = [place(s["lat"], s["lon"]) for s in map(json.loads, lines)]
    top = min(y for y, _ in cells) - 6
    height = max(y for y, _ in cells) - top + 8
    out = bytearray()
    before = 0
    for at in sorted((y - top) * WIDTH + x for y, x in cells):
        step, before = at - before, at
        while step > 127:
            out.append(step & 127 | 128)
            step >>= 7
        out.append(step)
    Path(__file__).with_name("site").joinpath("stations.bin").write_bytes(out)
    print(f"{len(cells)} stations on a grid of {WIDTH} by {height}")


if __name__ == "__main__":
    main()
