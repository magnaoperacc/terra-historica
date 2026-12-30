#!/usr/bin/env python3
"""Draw the shapes in data/atlas/waters.json: old shorelines, from contours of
present-day elevation (Terrain Tiles on AWS) and Natural Earth outlines.

  python3 scripts/atlas/build_waters.py --land work/land.json --tiles work/tiles --out work/waters.json

Needs shapely, numpy, pillow and contourpy. Tiles are downloaded once."""
import argparse
import io
import json
import math
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import contourpy
import numpy as np
from PIL import Image
from shapely.geometry import LineString, Point, Polygon, box, mapping, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{}/{}/{}.png'
DRY = 9999


def tile(folder, z, x, y):
    path = folder / f'{z}_{x}_{y}.png'
    if not path.exists():
        with urllib.request.urlopen(TILES.format(z, x, y), timeout=60) as response:
            path.write_bytes(response.read())
    r, g, b = np.moveaxis(np.asarray(Image.open(io.BytesIO(path.read_bytes())).convert('RGB')).astype(float), 2, 0)
    return r * 256 + g + b / 256 - 32768


def elevation(folder, bounds, z):
    """Longitudes, latitudes and heights in meters for every pixel in a box."""
    n = 2 ** z * 256
    px = lambda lng: int((lng + 180) / 360 * n)
    py = lambda lat: int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    x0, x1, y0, y1 = px(bounds[0]), px(bounds[2]), py(bounds[3]), py(bounds[1])
    xs, ys = range(x0 // 256, x1 // 256 + 1), range(y0 // 256, y1 // 256 + 1)
    with ThreadPoolExecutor(12) as pool:
        rows = [list(pool.map(lambda x, y=y: tile(folder, z, x, y), xs)) for y in ys]
    height = np.block(rows)[y0 - ys[0] * 256:y1 - ys[0] * 256, x0 - xs[0] * 256:x1 - xs[0] * 256]
    lng = (np.arange(x0, x1) + .5) / n * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * (np.arange(y0, y1) + .5) / n))))
    return lng, lat, height


def pieces(g):
    return [p for p in getattr(g, 'geoms', [g]) if p.geom_type == 'Polygon' and not p.is_empty]


def smooth(g, r, solid=False):
    """Close gaps and shave spurs narrower than r, and drop specks and islets."""
    g = g.buffer(r).buffer(-2 * r).buffer(r)
    tiny = 12 * r * r
    keep = [Polygon(p.exterior, [h for h in p.interiors if not solid and Polygon(h).area > tiny]) for p in pieces(g) if p.area > tiny]
    return unary_union(keep).simplify(r / 4)


def flood(folder, s):
    lng, lat, height = elevation(folder, s['box'], s['zoom'])
    height = height.copy()
    height[0] = height[-1] = height[:, 0] = height[:, -1] = DRY
    points, offsets = contourpy.contour_generator(lng, lat, height, fill_type='OuterOffset').filled(-1e5, s['level'])
    wet = [Polygon(p[o[0]:o[1]], [p[a:b] for a, b in zip(o[1:], o[2:])]).buffer(0) for p, o in zip(points, offsets)]
    if 'near' in s:
        # Neighbouring polders lie at one level; each takes what is nearest its own center.
        return smooth(unary_union([p.intersection(s['cell']) for p in wet]), s['smooth'], s.get('solid'))
    return smooth(unary_union([p for p in wet if any(p.contains(Point(q)) for q in s['seeds'])]), s['smooth'], s.get('solid'))


def zuiderzee(folder):
    """The IJsselmeer and what was drained from it, as separate parts."""
    read = lambda name: json.loads((ROOT / 'data/source' / name).read_text())['features']
    lake = next(shape(f['geometry']) for f in read('ne_10m_lakes.geojson') if f['properties']['name_en'] == 'IJsselmeer')
    province = next(shape(f['geometry']) for f in read('ne_10m_admin_1_states_provinces.geojson') if f['properties']['iso_3166_2'] == 'NL-FL')
    north = Polygon([(5.4, 52.61), (5.75, 52.6), (5.95, 52.56), (6.2, 53), (5.4, 53)])
    south = Polygon([(5.36, 52.48), (5.66, 52.34), (5.6, 52.1), (4.9, 52.1), (4.9, 52.48)])  # the Knardijk
    meer = {'box': [4.93, 52.74, 5.16, 52.95], 'zoom': 11, 'level': -2.5, 'seeds': [(5.0, 52.85), (4.98, 52.9), (5.05, 52.8)], 'smooth': .006}
    return {
        'ijsselmeer': lake, 'noordoostpolder': province & north, 'south': province & south,
        'east': province - north - south, 'wieringermeer': flood(folder, meer),
        'dike': LineString([(5.09, 52.96), (5.2, 53.02), (5.37, 53.08)]).buffer(.03)
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--land', required=True)
    ap.add_argument('--tiles', required=True)
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    folder = Path(args.tiles)
    folder.mkdir(parents=True, exist_ok=True)
    shapes = json.loads((ROOT / 'data/atlas/waters.json').read_text())['shapes']
    countries = [shape(f['geometry']).buffer(0) for f in json.loads(Path(args.land).read_text())['features']]
    parts = zuiderzee(folder)
    centers = [s['near'] for s in shapes if 'near' in s]
    whole = None
    out = []
    for s in shapes:
        if 'near' in s:
            cell = Point(s['near']).buffer(s['reach'])
            for other in centers:
                if other != s['near']:
                    # The half of the map on this side of the midline.
                    dx, dy = other[0] - s['near'][0], other[1] - s['near'][1]
                    mx, my = (other[0] + s['near'][0]) / 2, (other[1] + s['near'][1]) / 2
                    cell -= Polygon([(mx - dy * 9, my + dx * 9), (mx + dy * 9, my - dx * 9), (mx + dy * 9 + dx * 9, my - dx * 9 + dy * 9), (mx - dy * 9 + dx * 9, my + dx * 9 + dy * 9)])
            s['cell'] = cell
        if 'ring' in s:
            whole = whole or unary_union(list(parts.values())).buffer(.01).buffer(-.01)
            r = .02
            g = Polygon(s['ring']).buffer(r).buffer(-2 * r).buffer(r).intersection(whole)
        elif 'parts' in s:
            g = unary_union([parts[p] for p in s['parts']]).buffer(.012).buffer(-.012).simplify(.0015)
        else:
            g = flood(folder, s)
        near = unary_union([c.intersection(box(*g.buffer(.2).bounds)) for c in countries if c.intersects(box(*g.bounds))])
        area = sum(p.area * math.cos(math.radians(p.centroid.y)) for p in pieces(g)) * 111.195 ** 2
        shore = None
        if s.get('coast'):
            # Only what stands on present-day land is new water, and only its
            # landward edge is a shore.
            shore = g.boundary.intersection(near.buffer(-.008))
            if s.get('overflow'):
                g = unary_union([p for p in pieces(g.intersection(near.buffer(.02))) if p.intersection(near).area > .002])
                shore = shore.intersection(g.buffer(1e-6))
        out.append({'id': s['id'], 'area': round(area), 'geometry': mapping(g), 'shore': shore and mapping(unary_union(shore))})
        print(f"{s['id']:18} {area:9.0f} km2", flush=True)
    Path(args.out).write_text(json.dumps(out))


main()
