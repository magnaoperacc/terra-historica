#!/usr/bin/env python3
"""Compile the Terra Historica atlas, year 0 to 2026, from Cliopatria.

Inputs
  --cliopatria  cliopatria_polities_only.geojson from release v0.1.3 (CC BY 4.0)
  --land        the app's own land, decoded by pack_atlas.mjs (Natural Earth)
  data/atlas/*  this project's corrections, names, classifications, chronology

Every border comes from one openly licensed dataset. No other historical
boundary data is read. Changes made to the source, as its license asks us to
state: aggregate empires become metadata, overlaps are resolved so that the
smaller territory wins, possessions drawn inside a home country are separated,
land held by treaty that the source leaves blank is added, thin gaps between
neighbours are closed, every shoreline and every border that follows today's is
replaced by Natural Earth's, a few dated corrections are applied, and 2024 is held through 2026.
"""
import argparse, gc, hashlib, itertools, json, multiprocessing, pickle, re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
import shapely
from shapely import STRtree, box, make_valid, set_precision, union_all
from shapely.geometry import shape
from shapely.ops import substring

START, END, SOURCE_END = 0, 2026, 2024
WORKERS = 8
# Degrees. Shapes run OFFSHORE past Natural Earth's coast, which the app draws
# over them. A leftover along a shore up to THIN wide is a drawing error, and an
# island never mapped goes to a polity within REACH.
GRID, OFFSHORE, THIN, REACH, TILE = 1e-6, 0.06, 0.34, 0.35, 5
# A border that follows today's to within SNAP is drawn as Natural Earth draws
# it, decided one STRETCH at a time.
SNAP, STRETCH = 0.2, 0.4
# The least share of a hole that must be lake for it to be the source's drawing
# of that lake, not unclaimed land around one.
LAKE = 0.2
ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/atlas'


def polys(g):
    if g.geom_type == 'Polygon':
        return [g]
    return [p for c in getattr(g, 'geoms', []) for p in polys(c)]


def plain(g):
    """The same coordinates with no precision model attached; GEOS fails when
    shapes with different ones meet."""
    return shapely.from_wkb(shapely.to_wkb(g))


def snapped(g):
    return plain(set_precision(g, GRID))


def union(gs):
    gs = [plain(g) for g in gs]
    try:
        return union_all(gs)
    except shapely.errors.GEOSException:
        return plain(union_all([p for g in gs for p in polys(make_valid(snapped(g)))], grid_size=GRID))


def areal(g):
    g = make_valid(plain(g))
    return g if g.geom_type in ('Polygon', 'MultiPolygon') else union(polys(g))


def lines(g):
    if g.geom_type in ('LineString', 'LinearRing'):
        return [g]
    return [p for c in getattr(g, 'geoms', []) for p in lines(c)]


def tiled(g):
    """Cut detailed polygons into 5-degree tiles, so overlays stay local."""
    out = []
    for p in polys(g):
        if shapely.get_num_coordinates(p) < 200:
            out.append(p)
            continue
        x0, y0, x1, y1 = p.bounds
        for x in range(int(x0 // 5) * 5, int(x1) + 1, 5):
            for y in range(int(y0 // 5) * 5, int(y1) + 1, 5):
                out += polys(make_valid(shapely.clip_by_rect(p, x, y, x + 5, y + 5)))
    return out


def km2_of(g):
    """Area on a sphere, through a cylindrical equal-area projection."""
    return shapely.transform(g, lambda c: np.column_stack([np.radians(c[:, 0]), np.sin(np.radians(c[:, 1]))])).area * 6371.0088 ** 2


def minus(a, b):
    """a without b, snapped to the grid if exact arithmetic gives out."""
    try:
        return areal(plain(a).difference(plain(b)))
    except shapely.errors.GEOSException:
        return areal(shapely.difference(areal(snapped(a)), areal(snapped(b)), grid_size=GRID))


def overlap(a, b):
    try:
        return areal(plain(a).intersection(plain(b)))
    except shapely.errors.GEOSException:
        return areal(shapely.intersection(areal(snapped(a)), areal(snapped(b)), grid_size=GRID))


def opened(g, r=0.08):
    """Only the parts of a leftover that are wider than a drawing error."""
    core = g.buffer(-r)
    return areal(core.buffer(r * 1.8).intersection(g)) if not core.is_empty else core


def slug(name):
    base = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')[:40]
    return f"{base}-{hashlib.sha256(name.encode()).hexdigest()[:6]}"


def spread(work, items, chunk=8):
    """work over items on every core. Forked, so that work can be a closure over
    shapes already in memory; only the results are copied back."""
    global _work
    _work = work
    with multiprocessing.get_context('fork').Pool(WORKERS) as pool:
        return pool.map(_run, items, chunk)


def _run(item):
    return _work(item)


_work = None


def noded(ring, points, tree):
    """A ring's coordinates with a vertex wherever one of the points lies on it."""
    xy = shapely.get_coordinates(ring)
    segments = shapely.linestrings(np.stack([xy[:-1], xy[1:]], axis=1))
    on, which = tree.query(segments, predicate='dwithin', distance=1e-7)
    extra = {}
    for i, j in zip(on, which):
        p = points[j]
        if min(np.abs(xy[i] - p).max(), np.abs(xy[i + 1] - p).max()) > 1e-7:
            extra.setdefault(i, []).append(p)
    if not extra:
        return xy.tolist()
    out = []
    for i, start in enumerate(xy):
        out.append(start.tolist())
        out += [p.tolist() for p in sorted(extra.get(i, ()), key=lambda p: ((p - start) ** 2).sum())]
    return out


def divided(p, shapes, close):
    """A gap between neighbours: each takes what lies nearest to it."""
    points, whose = [], []
    for n in close:
        rim = shapes[n].boundary.intersection(p.buffer(0.01))
        for l in lines(rim):
            for d in np.arange(0, l.length + 1e-9, 0.02):
                points.append(l.interpolate(d)); whose.append(n)
    if len(points) < 4:
        return [(close[0], p)]
    t = STRtree(points)
    out = []
    for cell in shapely.get_parts(shapely.voronoi_polygons(shapely.MultiPoint(points), extend_to=p)):
        hit = t.query(cell, predicate='intersects')
        if len(hit):
            out.append((whose[hit[0]], overlap(p, cell)))
    return out


def lake_groups(lakes):
    """Lakes with the window to look at each in. Large neighbours, such as the
    Great Lakes, go together, since the source can cut them out as one hole."""
    large = [l for l in lakes if l.area > 0.3]
    groups = [[l for l in large if l.intersects(blob)] for blob in polys(union_all([l.buffer(0.2, 2) for l in large]))]
    return [(union_all(g), box(*union_all(g).buffer(1).bounds)) for g in groups + [[l] for l in lakes if l.area <= 0.3]]


def lake_gaps(lake, window, ground, shapes):
    """What each shape gains where the source leaves a lake out.

    It cuts large lakes out of the land by its own drawing, up to half a degree
    off Natural Earth's shore. The whole hole is filled, water too: the app
    draws the lake over it, and no edge is left to show as a border. Blank land
    that merely has a lake in it, or that runs on past the window, stays blank.
    """
    gap = minus(ground, union(shapes))
    gains = {}
    x0, y0, x1, y1 = window.bounds
    for p in polys(gap):
        a, b, c, d = p.bounds
        if a <= x0 or b <= y0 or c >= x1 or d >= y1 or not p.intersects(lake) or overlap(p, lake).area < LAKE * p.area:
            continue
        close = [n for n, g in enumerate(shapes) if p.distance(g) < 0.005]
        if close:
            for n, part in divided(p, shapes, close) if len(close) > 1 else [(close[0], p)]:
                gains.setdefault(n, []).extend(polys(part))
    return gains


class Today:
    """Today's land borders from Natural Earth, in short stretches."""

    def __init__(self, countries, land):
        """countries is one outline for each of today's countries."""
        tree = STRtree(countries)
        shared = []
        for i, a in enumerate(countries):
            for j in tree.query(a, predicate='intersects'):
                if j > i:
                    both = lines(a.boundary.intersection(countries[j].boundary))
                    if both:
                        shared += [(i, int(j), l) for l in lines(shapely.line_merge(union_all(both)))]
        self.stretches = []
        pieces = tiled(land)
        ground = STRtree(pieces)
        for i, j, line in shared:
            line = line.simplify(0.005)
            count = int(np.ceil(line.length / STRETCH))
            for n in range(count):
                part = substring(line, line.length * n / count, line.length * (n + 1) / count)
                reach = part.buffer(2 * SNAP, 4)
                window = box(*reach.bounds)
                band = part.buffer(SNAP, 4)
                # Who holds each side is read just outside the band, square to
                # the stretch: round ends would reach back across the old line.
                ring = minus(part.buffer(2 * SNAP, 4, cap_style='flat'), part.buffer(SNAP, 4, cap_style='flat'))
                near = [areal(shapely.clip_by_rect(countries[k], *window.bounds)) for k in (i, j)]
                dry = union([shapely.clip_by_rect(pieces[k], *window.bounds) for k in ground.query(window, predicate='intersects')])
                # Each side's part of the band, carried out over the water off its coast.
                x, y = (overlap(band, union([c, minus(c.buffer(OFFSHORE, 2), dry)])) for c in near)
                self.stretches.append((reach, x, minus(y, x), overlap(ring, near[0]), overlap(ring, near[1])))
        self.tree = STRtree([t[0] for t in self.stretches])

    def redraw(self, own, clips):
        """The same clips with today's line wherever the two holding the land on
        either side of it are the ones today's border parts."""
        drawn = list(clips)
        for t in sorted(self.tree.query(own, predicate='intersects')):
            _, *cells, x_side, y_side = self.stretches[t]
            holders = []
            for side in (x_side, y_side):
                if side.area < 1e-3:
                    break
                held = [overlap(c, side).area if c.intersects(side) else 0 for c in clips]
                best = int(np.argmax(held))
                if held[best] < 0.9 * side.area:
                    break
                holders.append(best)
            if len(holders) < 2 or holders[0] == holders[1]:
                continue
            for mine, other, cell in ((*holders, cells[0]), (*holders[::-1], cells[1])):
                taken = overlap(drawn[other], cell)
                if not taken.is_empty:
                    drawn[other] = minus(drawn[other], taken)
                    drawn[mine] = union([drawn[mine], taken])
        return drawn


class Shore:
    """Natural Earth's shoreline as the only one.

    Cliopatria's coast is its own drawing, a few kilometres off Natural Earth's
    in either direction. Every shape is cut to one line just offshore, the same
    for all of them, and land left between a shape and that line joins it.
    """

    def __init__(self, land, lakes, covered, today):
        self.today = today
        self.sea = areal(union_all([p.buffer(OFFSHORE, 2).simplify(OFFSHORE / 2) for p in polys(land)]).intersection(box(-180, -60, 180, 84)))
        self.pieces = tiled(self.sea)
        self.tree = STRtree(self.pieces)
        coast = STRtree(lines(self.sea.boundary))
        lake_tree = STRtree(lakes)
        self.ever = STRtree(covered)
        self.tiles = {}
        for x in range(-180, 180, TILE):
            for y in range(-60, 85, TILE):
                # Wide enough to judge a stretch of border that only just reaches in.
                wide = box(x - 1, y - 1, x + TILE + 1, y + TILE + 1)
                near = [coast.geometries[i] for i in coast.query(wide, predicate='intersects')]
                wet = [lakes[i] for i in lake_tree.query(wide, predicate='intersects')]
                here = [self.pieces[i] for i in self.tree.query(wide, predicate='intersects')]
                if here:
                    edge = union_all([shapely.clip_by_rect(g, *wide.bounds) for g in near] + [shapely.clip_by_rect(g, *wide.bounds) for g in wet])
                    shapely.prepare(edge)
                    self.tiles[x, y] = (wide, areal(union_all([p.intersection(wide) for p in here])), edge, box(x, y, x + TILE, y + TILE))

    def cut(self, g):
        return snapped(areal(union([overlap(g, self.pieces[i]) for i in self.tree.query(g, predicate='intersects')])))

    def leftovers(self, tile, ids, clips):
        """For one tile and the shapes in it, the land each should gain and give
        up: thin gaps left along shores and between neighbours, then the borders
        that today's line replaces."""
        wide, ground, edge, own = self.tiles[tile]
        gap = minus(ground, union(clips))
        r = THIN / 2
        broad = gap.buffer(-r, join_style='mitre')
        thin = minus(gap, broad.buffer(r * 1.02, join_style='mitre')) if not broad.is_empty else gap
        gains = {}
        for p in polys(thin):
            if p.area < 1e-7:
                continue
            away = [p.distance(c) for c in clips]
            close = [n for n, d in enumerate(away) if d < 0.005]
            if not close:
                # An island on its own: only if no year of the source maps it.
                if not p.intersects(edge) or min(away) > REACH or len(self.ever.query(p.buffer(-0.005), predicate='intersects')):
                    continue
                close = [away.index(min(away))]
            if len(close) == 1:
                gains.setdefault(close[0], []).append(p)
                continue
            for n, part in divided(p, clips, close):
                gains.setdefault(n, []).extend(polys(part))
        filled = [union([c, *(q.buffer(2e-5, join_style='mitre') for q in gains[n])]) if n in gains else c for n, c in enumerate(clips)]
        drawn = self.today.redraw(own, filled)
        # What fills a gap is kept apart from what changes hands at a border:
        # only the first may overlap, or neighbours stop sharing their edge.
        changes = {}
        for n, (clip, before, after) in enumerate(zip(clips, filled, drawn)):
            fills = [q for g in gains.get(n, ()) for q in polys(overlap(g, own))]
            more, less = [], []
            if after is not before:
                more, less = ([q for q in polys(overlap(minus(x, y), own)) if q.area > 1e-7] for x, y in ((after, before), (before, after)))
            if fills or more or less:
                changes[ids[n]] = (fills, more, less)
        return changes

    def clips(self, g):
        """A shape's part in each tile it reaches."""
        mine = {}
        x0, y0, x1, y1 = g.bounds
        for tile, (wide, *_) in self.tiles.items():
            a, b, c, d = wide.bounds
            if a < x1 and x0 < c and b < y1 and y0 < d:
                part = areal(shapely.clip_by_rect(g, a, b, c, d))
                if not part.is_empty:
                    mine[tile] = part
        return mine


def fill_lakes(resolved, by_year, lakes, former, shore):
    """Give each lake the source cuts out to the shapes around it, year by year."""
    groups = lake_groups(lakes) + [(f, box(*f.buffer(1).bounds)) for f in former]
    keys = list(resolved)
    tree = STRtree([resolved[k]['g'] for k in keys])
    near = {}
    for i, (_, window) in enumerate(groups):
        for n in tree.query(window, predicate='intersects'):
            near.setdefault(keys[n], []).append(i)
    # A lake is worked out once for each set of shapes that meets there.
    jobs, frames = {}, {}
    for year, frame in by_year.items():
        there = {}
        for k in frame:
            for i in near.get(k, ()):
                there.setdefault(i, []).append(k)
        frames[year] = [(i, tuple(ks)) for i, ks in there.items()]
        jobs.update(dict.fromkeys(frames[year]))
    grounds = [areal(union([overlap(shore.pieces[n], w) for n in shore.tree.query(w, predicate='intersects')])) for _, w in groups]
    # A former lake is filled within its outline, wherever the gap runs on to.
    for i, f in enumerate(former, len(groups) - len(former)):
        grounds[i] = overlap(grounds[i], f)

    def work(job):
        i, ks = job
        lake, window = groups[i]
        found = lake_gaps(lake, window, grounds[i], [areal(shapely.clip_by_rect(resolved[k]['g'], *window.bounds)) for k in ks])
        return {ks[n]: ps for n, ps in found.items()}

    gains = dict(zip(jobs, spread(work, list(jobs), 32)))
    recipes = {}
    for year, frame in by_year.items():
        mine = {}
        for job in frames[year]:
            for k in gains[job]:
                mine.setdefault(k, []).append(job)
        by_year[year] = [('lakes', k, tuple(sorted(mine[k], key=repr))) if k in mine else k for k in frame]
        recipes.update(dict.fromkeys(r for r in by_year[year] if r[0] == 'lakes'))

    def fill(recipe):
        _, k, along = recipe
        # The hair's breadth closes seams between a shape and its gains.
        return snapped(areal(union([resolved[k]['g'], *(p.buffer(2e-5, join_style='mitre') for job in along for p in gains[job][k])])))

    # The area stays the source's own figure.
    for recipe, g in zip(recipes, spread(fill, list(recipes))):
        resolved[recipe] = {**resolved[recipe[1]], 'g': g}
    used = {k for frame in by_year.values() for k in frame}
    for k in [k for k in resolved if k not in used]:
        del resolved[k]
    print(len(jobs), 'lakes looked at,', len(recipes), 'shapes filled', flush=True)


def seaward(g, land):
    """A present-day outline with the water off its coast, so that whoever else
    is drawn there does not show as a rim around it."""
    ring = g.buffer(2 * OFFSHORE, 2)
    return union([g, minus(ring, land.intersection(box(*ring.bounds)))])


def split_possessions(rows, rules):
    """Separate what a home country owned overseas from the country itself."""
    inside = lambda c, b: b[0] <= c.x <= b[2] and b[1] <= c.y <= b[3]
    out = []
    for r in rows:
        # A rule may cover only part of a row's years, so cut the row there first.
        mine = [s for s in rules if re.search(s['rows'], r['name'])]
        cuts = sorted({r['from'], r['to'] + 1} | {y for s in mine for y in (s.get('from', r['from']), s.get('to', r['to']) + 1) if r['from'] < y <= r['to']})
        for a, b in zip(cuts, cuts[1:]):
            groups = {}
            active = [s for s in mine if s.get('from', a) <= a and b - 1 <= s.get('to', b)]
            for p in polys(r['g']) if active else []:
                c, name = p.centroid, r['name']
                for s in active:
                    name = next((n for bx, n in s.get('carve', []) if inside(c, bx)), None) or \
                        (s['into'] if 'home' in s and not any(inside(c, bx) for bx in s['home']) else name)
                    if name != r['name']:
                        break
                groups.setdefault(name, []).append(p)
            if len(groups) < 2 and r['name'] in (groups or {r['name']: 0}):
                out.append({**r, 'from': a, 'to': b - 1})
                continue
            whole = km2_of(r['g'])
            for n, (name, ps) in enumerate(groups.items()):
                g = areal(union_all(ps))
                home = name == r['name']
                out.append({'i': r['i'] + n / 100, 'name': name, 'from': a, 'to': b - 1, 'area': r['area'] * km2_of(g) / whole,
                            'wiki': r['wiki'] if home else '', 'member': r['member'] if home else '', 'g': g})
    return out


def legal_extents(territories, features):
    """The claims as geometry, and the U.S. land not yet admitted in each year."""
    area = {}
    for f in features:
        area.setdefault(f['properties']['code'], []).append(areal(shape(f['geometry'])))
    area = {code: union_all(gs) for code, gs in area.items()}
    line = {n: make_valid(shape({'type': 'Polygon', 'coordinates': [v['ring']]})) for n, v in territories['lines'].items()}
    claims = []
    for c in territories['claims']:
        pieces = []
        for a in c['areas']:
            gs = [area[code] for code in a.get('codes') or territories['sets'][a['set']]]
            if a.get('mainland'):
                gs = [max(polys(g), key=lambda p: p.area) for g in gs]
            g = union_all(gs)
            if 'inside' in a:
                g = g.intersection(line[a['inside']])
            if 'outside' in a:
                g = g.difference(line[a['outside']])
            if 'box' in a:
                g = g.intersection(box(*a['box']))
            pieces.append(g)
        g = union_all(pieces).buffer(0.001).simplify(0.01)
        claims.append({**c, 'g': snapped(areal(g))})
    admitted = territories['states']['admitted']
    everything = union_all([g for code, g in area.items() if code.startswith('US-')])
    steps = []
    for year in sorted({1783, *admitted.values()}):
        waiting = [area[code] for code, y in admitted.items() if y > year]
        settled = union_all([g for code, g in area.items() if code.startswith('US-') and admitted.get(code, 0) <= year])
        # Reach a little out to sea, where the source's shore is not ours.
        steps.append((year, union_all(waiting).buffer(0.25, 2).difference(settled.buffer(0.002)) if waiting else None, everything.buffer(0.4, 2)))
    return claims, steps


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cliopatria', required=True)
    ap.add_argument('--land', required=True)
    ap.add_argument('--microstates', required=True)
    ap.add_argument('--areas', required=True)
    ap.add_argument('--lakes', required=True)
    ap.add_argument('--stage', help='keep the resolved years here, and start from them next time')
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    raw = Path(args.cliopatria).read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    pinned = json.loads((DATA / 'sources.json').read_text())['cliopatria']['geojson_sha256']
    if digest != pinned:
        raise SystemExit(f'Unexpected Cliopatria file {digest}')
    corrections = json.loads((DATA / 'corrections.json').read_text())
    rules = json.loads((DATA / 'polity-rules.json').read_text())
    territories = json.loads((DATA / 'territories.json').read_text())
    chronology = json.loads((DATA / 'chronology.json').read_text())
    land = areal(union_all([areal(shape(f['geometry'])) for f in json.loads(Path(args.land).read_text())['features']]))

    rows = []
    for i, f in enumerate(json.loads(raw)['features']):
        p = f['properties']
        if p['ToYear'] < START or p['Components']:
            continue
        rows.append({'i': i, 'name': p['Name'], 'from': p['FromYear'], 'to': p['ToYear'], 'area': p['Area'],
                     'wiki': p['Wikipedia'], 'member': p['MemberOf'], 'g': snapped(areal(shape(f['geometry'])))})
    # States the source leaves out or files under another country. Smaller
    # outlines are cut out of larger ones below, so these take precedence.
    micro = json.loads(Path(args.microstates).read_text())
    outline_of = {f['properties']['code']: f for f in micro['features']}
    for name, code, since, *until in rules['outlines']:
        f = outline_of[code]
        rows.append({'i': len(rows) + 10 ** 6, 'name': name, 'from': since, 'to': until[0] if until else SOURCE_END, 'area': f['properties']['km2'],
                     'wiki': name.replace(' ', '_'), 'member': '', 'g': snapped(seaward(areal(shape(f['geometry'])), land))})
    rows = split_possessions(rows, territories['splits']['rules'])
    print(len(rows), 'rows', flush=True)
    areas = json.loads(Path(args.areas).read_text())['features']
    claims, state_steps = legal_extents(territories, areas)
    # Land the source draws only roughly as its owner's. The larger neighbour
    # gives way to it, as it does wherever two outlines overlap.
    for a in territories['additions']:
        g = union_all([areal(shape(f['geometry'])) for f in areas if f['properties']['code'] in a['codes']])
        g = seaward(areal(g.intersection(box(*a['box']))) if 'box' in a else g, land)
        for r in rows:
            # One polity can have several records in a year; join the one it borders.
            if r['name'] == a['into'] and r['to'] >= a['from'] and r['g'].intersects(g):
                r['area'] += km2_of(minus(overlap(g, land), r['g']))
                r['g'] = snapped(union([r['g'], g]))

    covered = union_all([r['g'] for r in rows])
    parts = tiled(covered)
    print(len(parts), 'covered tiles', flush=True)
    changes = sorted({START} | {r['from'] for r in rows if r['from'] > START} | {r['to'] + 1 for r in rows if r['to'] < SOURCE_END}
                     | {y for c in corrections['geometry'] for y in (c['from'], c['to'] + 1) if y <= END}
                     | {y for c in claims for y in (c['from'], c['to'] + 1) if y <= END} | {y for y, _, _ in state_steps})
    resolved, by_year = {}, {}
    leftover, derived, serial = {}, {}, itertools.count()

    def derive(recipe, make):
        """Shapes made from other shapes, once each, under a short key."""
        if recipe not in derived:
            key = ('made', next(serial))
            resolved[key] = make()
            derived.setdefault(recipe, key)
        return derived[recipe]

    def joined(keys, name):
        """Several pieces of one polity as a single territory."""
        def make():
            vs = [resolved[k] for k in keys]
            first = next((v for v in vs if v['wiki']), vs[0])
            return {'g': snapped(areal(union([vs[0]['g'], *(v['g'].buffer(2e-5, join_style='mitre') for v in vs[1:])]))), 'name': name, 'wiki': first['wiki'], 'member': first['member'], 'km2': sum(v['km2'] for v in vs)}
        return derive(('join', *keys), make)

    def merged(frame):
        named = {}
        for k in frame:
            named.setdefault(resolved[k]['name'], []).append(k)
        return [ks[0] if len(ks) == 1 else joined(tuple(ks), name) for name, ks in named.items()]

    def own_territories(year, frame):
        """Give legally held blank land to its owner, then set apart what was not yet a state."""
        frame = merged(frame)
        for c in claims:
            if not c['from'] <= year <= c['to']:
                continue
            t = STRtree([resolved[k]['g'] for k in frame])
            x0, y0, x1, y1 = c['g'].bounds
            # Keyed by what lies inside the claim, so a change elsewhere in a
            # large empire does not work it out again.
            near = sorted((shapely.to_wkb(shapely.clip_by_rect(resolved[frame[n]]['g'], x0 - 1, y0 - 1, x1 + 1, y1 + 1)) for n in t.query(c['g'], predicate='intersects')))
            gap = (c['id'], hashlib.sha256(b''.join(near)).hexdigest())
            if gap not in leftover:
                g = opened(minus(c['g'], union([areal(shapely.from_wkb(w)) for w in near])))
                leftover[gap] = None if g.is_empty or g.area < 0.02 else snapped(g)
            if leftover[gap] is None:
                continue
            name = next((n for n in c['into'] if any(resolved[k]['name'] == n for k in frame)), c['into'][0])
            frame.append(derive(('gap', *gap, name), lambda: {'g': leftover[gap], 'name': name, 'wiki': '', 'member': '', 'km2': km2_of(leftover[gap])}))
            frame = merged(frame)
        states = territories['states']
        home = next((k for k in frame if resolved[k]['name'] == states['of']), None)
        if home and year >= state_steps[0][0]:
            step, waiting, everywhere = [s for s in state_steps if s[0] <= year][-1]
            whole = resolved[home]

            def part(territory):
                g = whole['g']
                overseas = areal(union_all([p for p in polys(g) if not p.intersects(everywhere)]))
                land = overseas if waiting is None else areal(union_all([overseas, overlap(g, waiting)]))
                g = land if territory else minus(g, land)
                g = snapped(g)
                if g.is_empty or g.area < 1e-6:
                    return None
                return {'g': g, 'name': states['into'] if territory else whole['name'], 'wiki': '' if territory else whole['wiki'],
                        'member': '' if territory else whole['member'], 'km2': whole['km2'] * km2_of(g) / km2_of(whole['g'])}

            pieces = [derive(('state', step, t, home), lambda t=t: part(t)) for t in (False, True)]
            frame = [k for k in frame if k != home] + [k for k in pieces if resolved[k]]
        return merged(frame)
    stage = Path(args.stage) if args.stage else None
    if stage and stage.exists():
        resolved, by_year = pickle.loads(stage.read_bytes())
    else:
        for n, year in enumerate(changes):
            chosen = [k for k, r in enumerate(rows) if r['from'] <= year <= r['to']]
            priority = {}
            for c in corrections['geometry']:
                if c['from'] <= year <= c['to']:
                    chosen = [k for k in chosen if rows[k]['name'] not in c['names']]
                    extra = [k for k, r in enumerate(rows) if r['name'] in c['names'] and r['from'] <= c['source_year'] <= r['to']]
                    chosen += extra
                    priority.update({k: c.get('priority', 0) for k in extra})
            chosen = sorted(set(chosen), key=lambda k: (-priority.get(k, 0), rows[k]['g'].area, rows[k]['i']))
            geoms = [rows[k]['g'] for k in chosen]
            t = STRtree(geoms)
            frame = []
            for pos, k in enumerate(chosen):
                over = tuple(sorted(chosen[q] for q in t.query(geoms[pos], predicate='intersects') if q < pos))
                key = (k, over)
                if key not in resolved:
                    g = rows[k]['g']
                    if over:
                        g = snapped(areal(g.difference(union_all([rows[o]['g'] for o in over]))))
                    r = rows[k]
                    resolved[key] = None if g.is_empty or g.area < 1e-6 else \
                        {'g': g, 'name': r['name'], 'wiki': r['wiki'], 'member': r['member'], 'km2': r['area'] * km2_of(g) / km2_of(r['g'])}
                if resolved[key]:
                    frame.append(key)
            by_year[year] = frame
            if n % 80 == 0:
                print(year, len(frame), len(resolved), flush=True)

        # GEOS releases the interpreter lock, so threads share the overlays.
        with ThreadPoolExecutor(WORKERS) as pool:
            by_year = dict(zip(by_year, pool.map(lambda item: own_territories(*item), list(by_year.items()))))
        print(len(leftover), 'leftovers,', len(derived), 'made', flush=True)
        used = {key for frame in by_year.values() for key in frame}
        resolved = {key: resolved[key] for key in used}
        if stage:
            stage.write_bytes(pickle.dumps((resolved, by_year)))

    lakes = [areal(shape(f['geometry'])) for f in json.loads(Path(args.lakes).read_text())['features']]
    countries = [areal(shape(f['geometry'])) for f in json.loads(Path(args.land).read_text())['features']]
    today = Today(countries, land)
    print(len(today.stretches), "stretches of today's borders", flush=True)
    shore = Shore(land, lakes, parts, today)
    former = [shape({'type': 'Polygon', 'coordinates': [v['ring']]}) for n, v in territories['former_lakes'].items() if n != 'about']
    fill_lakes(resolved, by_year, lakes, former, shore)
    keys = sorted(resolved, key=repr)
    number = {k: n for n, k in enumerate(keys)}
    whole = {n: g for n, g in enumerate(spread(lambda k: shore.cut(resolved[k]['g']), keys)) if not g.is_empty}
    print(len(whole), 'shapes cut to the shore', flush=True)
    clips = dict(zip(whole, spread(lambda n: shore.clips(whole[n]), list(whole))))
    # A stretch of shore is worked out once for each set of shapes that meets there.
    stretches, met = {}, {}
    for year, frame in by_year.items():
        there = {}
        for k in frame:
            for tile in clips.get(number[k], ()):
                there.setdefault(tile, []).append(number[k])
        for tile, ids in there.items():
            stretch = (tile, tuple(sorted(ids)))
            stretches[stretch] = None
            for n in ids:
                met.setdefault((year, n), []).append(stretch)
    order = sorted(stretches)
    print(len(order), 'stretches of shore', flush=True)
    stretches = dict(zip(order, spread(lambda s: shore.leftovers(s[0], s[1], [clips[n][s[0]] for n in s[1]]), order, 32)))

    # One shape per distinct outline.
    recipes = {}
    for year, frame in by_year.items():
        by_year[year] = [(k, tuple(sorted(s for s in met.get((year, number[k]), ()) if number[k] in stretches[s]))) for k in frame if number[k] in whole]
        recipes.update(dict.fromkeys(by_year[year]))

    def finish(recipe):
        k, along = recipe
        g = whole[number[k]]
        fills, more, less = ([p for s in along for p in stretches[s][number[k]][i]] for i in range(3))
        if not (fills or more or less):
            return g
        # The hair's breadth closes seams between a shape and its gains.
        if fills:
            g = union([g, *(p.buffer(2e-4, join_style='mitre') for p in fills)])
        if less:
            g = minus(g, union(less))
        return snapped(areal(union([g, *more]) if more else g))

    finished = spread(finish, list(recipes))
    shapes, shape_ids, outline_of_recipe = [], {}, {}
    for recipe, g in zip(recipes, finished):
        wkb = shapely.to_wkb(shapely.normalize(g))
        if wkb not in shape_ids:
            shape_ids[wkb] = len(shapes)
            shapes.append(g)
        outline_of_recipe[recipe] = shape_ids[wkb]
    print(len(shapes), 'distinct outlines', flush=True)

    slices, slice_shape, entities, years = [], [], {}, {}
    open_runs = {}

    def dependency(name, year):
        for n, a, b, ruler in rules['dependencies_dated']:
            if n == name and a <= year <= b:
                return ruler
        return next((ruler for pattern, ruler in rules['dependencies'] if re.search(pattern, name)), '')

    def form(name, year):
        for n, a, b, key, label in rules['forms_dated']:
            if n == name and a <= year <= b:
                return key, label
        for key, label, pattern in rules['forms']:
            if re.search(pattern, name):
                return key, label
        d = rules['modern_default']
        return (d['form'], d['label']) if year >= d['from'] else ('other', 'Form not classified')

    def bloc(member):
        for m in member.split(';'):
            m = m.strip().strip('()')
            if m and not m.startswith(('Personal union', 'Allegiance')):
                return m
        return ''

    def describe(name, year, member, fixed=None):
        shown = next((d for a, b, d in rules['names'].get(name, []) if a <= year <= b), name)
        ruler = dependency(name, year)
        key, label = fixed or form(name, year)
        if ruler:
            key, label = 'colony', 'Colony or dependent territory'
        group = bloc(member)
        group = next((d for a, b, d in rules['groups'].get(group, []) if a <= year <= b), group)
        return [shown, key, label, ruler, None if group in (name, shown) else group or None]

    def add(eid, base, year, wiki, info, outline, km2):
        e = entities.setdefault(eid, {'base_name': base, 'min_yr': year, 'max_yr': year, 'wiki': wiki, 'eras': []})
        e['wiki'] = e['wiki'] or wiki
        e['max_yr'] = year
        if e['eras'] and e['eras'][-1][2:] == info and e['eras'][-1][1] == year - 1:
            e['eras'][-1][1] = year
        else:
            e['eras'].append([year, year, *info])
        run = open_runs.get((eid, outline))
        if run is None or slices[run]['eyr'] != year - 1:
            run = open_runs[(eid, outline)] = len(slices)
            slices.append({'id': run, 'eid': eid, 'area': km2, 'syr': year, 'eyr': year})
            slice_shape.append(outline)
        slices[run]['eyr'] = year
        return run

    micro_shape = {}
    for name, code, since, key, label in rules['microstates']:
        g = areal(shape(next(f for f in micro['features'] if f['properties']['code'] == code)['geometry']))
        micro_shape[name] = len(shapes)
        shapes.append(g.buffer(OFFSHORE, 2) if key != 'church' and name != 'Liechtenstein' else g)
    current, previous = None, []
    for year in range(START, END + 1):
        if year in by_year:
            current = by_year[year]
        ids = []
        seen = {}
        for key in current:
            v = resolved[key[0]]
            ids.append(add(slug(v['name']), v['name'], year, v['wiki'] or rules['wiki'].get(v['name'], ''), describe(v['name'], year, v['member']), outline_of_recipe[key], round(v['km2'])))
        for name, code, since, key, label in rules['microstates']:
            if year >= since:
                g = shapes[micro_shape[name]]
                km2 = next(f for f in micro['features'] if f['properties']['code'] == code)['properties']['km2']
                ids.append(add(slug(name), name, year, name.replace(' ', '_'), describe(name, year, '', (key, label)), micro_shape[name], km2))
        # Largest first: enclaves are painted, and picked, on top.
        ids.sort(key=lambda s: -slices[s]['area'])
        years[year] = {'slices': ids, 'churn': len(set(ids) - set(previous)) if previous else 0,
                       'era': next(t for a, b, t in chronology['eras'] if a <= year <= b),
                       'events': chronology['events'].get(str(year), [])}
        # Large polities entering or leaving, from the border data itself.
        now, before = {slices[s]['eid']: s for s in ids}, {slices[s]['eid']: s for s in previous}
        if previous:
            for tag, here, there in (('New on the map', now, before), ('Leaves the map', before, now)):
                changed = sorted((slices[s]['area'], e, s) for e, s in here.items() if e not in there)[::-1]
                for km2, eid, _ in [c for c in changed if c[0] >= 150000][:3]:
                    at = year if here is now else year - 1
                    shown = next(e[2] for e in entities[eid]['eras'] if e[0] <= at <= e[1])
                    years[year]['events'] = years[year]['events'] + [{'title': shown, 'tag': tag, 'desc': f'About {round(km2, -3):,} km² in the source data.'}]
        previous = ids

    def label_point(outline):
        biggest = max(polys(shapes[outline]), key=lambda p: p.area)
        c = shapely.maximum_inscribed_circle(biggest, tolerance=max(0.02, biggest.length / 400))
        return outline, [round(v, 3) for v in c.coords[0]]

    with ThreadPoolExecutor(WORKERS) as pool:
        points_of = dict(pool.map(label_point, sorted(set(slice_shape))))
    for s, outline in zip(slices, slice_shape):
        s['pt'] = points_of[outline]
        s['shape'] = outline
    # A border is an edge on dry land, or one crossing open water of a large
    # lake. An edge beside a shore is the source's drawing of that shore.
    beside = union_all([minus(l.buffer(0.03, 2), l.buffer(-0.12, 2)) for l in lakes if l.area > 1])
    # Reservoirs and small lakes are under that size. The cut at 180° is no border.
    pieces = tiled(minus(land.intersection(box(-179.99, -90, 179.99, 90)), beside))
    land_tree = STRtree(pieces)
    land_tree.query(shapes[0])

    def packed(item):
        n, g = item
        edge = union_all(lines(g.boundary))
        near = [pieces[i] for i in land_tree.query(edge, predicate='intersects')]
        inland = lines(edge.intersection(union_all(near))) if near else []
        border = lines(shapely.line_merge(union_all(inland))) if inland else []
        # A border stops part way along an edge where that edge meets the sea.
        # Outline and border must share that point for the packer to match them.
        ends = np.array([c for l in border for c in (l.coords[0], l.coords[-1])])
        tree = STRtree(shapely.points(ends)) if len(ends) else None
        rings = [[noded(r, ends, tree) if tree else list(r.coords) for r in (p.exterior, *p.interiors)] for p in polys(g)]
        return {'shape': n, 'geometry': {'type': 'MultiPolygon', 'coordinates': rings}, 'border': [list(l.coords) for l in border]}

    meta = {'start_year': START, 'end_year': END, 'source_end': SOURCE_END, 'source_sha256': digest,
            'owners': {ruler: [slug(n) for n in names if slug(n) in entities] for ruler, names in rules['owners'].items()},
            'slices': slices, 'entities': entities, 'years': years}
    # One record to a line: as a single value it is longer than Node can read.
    # The shapes are written as they are made, and what made them is let go
    # first: holding both takes more memory than the build may have.
    for held in (resolved, by_year, met, stretches, recipes, clips, whole, finished, shore.tiles):
        held.clear()
    gc.freeze()
    global _work
    _work = lambda item: json.dumps(packed(item), separators=(',', ':'))
    with open(args.out, 'w') as out, multiprocessing.get_context('fork').Pool(WORKERS) as pool:
        out.write(json.dumps(meta, separators=(',', ':'), ensure_ascii=False) + '\n')
        for line in pool.imap(_run, list(enumerate(shapes)), 32):
            out.write(line + '\n')
    print(len(slices), 'slices', len(entities), 'entities', flush=True)


if __name__ == '__main__':
    main()
