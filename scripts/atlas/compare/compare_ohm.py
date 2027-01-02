#!/usr/bin/env python3
"""Ranks the atlas's borders by how far they lie from OpenHistoricalMap's.
It only measures. Nothing it reads goes into the atlas.

  --atlas  what export_atlas.mjs wrote
  --ohm    relations as Overpass writes them with `out geom`, one file or more
  --land   present-day land as GeoJSON, so that seas are not compared
  --lakes  Natural Earth's lakes, the largest of which are left out as well
  --out    folder for borders.csv, pilot.csv, holders.csv and summary.json, and for the outlines
           as read, which are used again until outlines.pickle is deleted

A border is the line two atlas polities share, for as long as neither side's
outline changes. OpenHistoricalMap's polities are first given to the atlas polity
that holds most of their land, since the atlas draws some empires' colonies as
one. Then, for each border and year, two things are measured: the land that the
two sources put on opposite sides of it, and the distance from the atlas's line
to OpenHistoricalMap's.
"""
import argparse, csv, functools, json, math, multiprocessing, os, pickle, re, time, unicodedata
from collections import defaultdict
from pathlib import Path
import numpy as np
import shapely
from shapely.geometry import shape
from scipy.spatial import cKDTree

EARTH = 6371.0088
HOLDS = 0.6       # share of an OHM polity's land an atlas polity must hold to be it
COVERED = 0.5     # share of an atlas polity OHM must account for to be compared,
NAMED = 0.25      # or this much, or this much of the OHM polity, if the names agree
STEADY = 0.1      # a border is one case while its disputed land changes by less
SAMPLE = 2.0      # km between the points distances are measured at
NEARBY = 5        # years either way in which a disagreement may be one of date
LASTS, PILOT = 3, 100  # pilot.csv: the least years a case lasts, and how many cases
SIMPLE = 0.002    # degrees OHM outlines are simplified by, about 200 m


def equal_area(g):
    return shapely.transform(g, lambda p: np.column_stack([np.radians(p[:, 0]), np.sin(np.radians(p[:, 1]))]) * EARTH)


def degrees(g):
    return shapely.transform(g, lambda p: np.column_stack([np.degrees(p[:, 0] / EARTH), np.degrees(np.arcsin(np.clip(p[:, 1] / EARTH, -1, 1)))]))


def km2(g):
    return 0.0 if g is None or g.is_empty else equal_area(shapely.segmentize(g, 1)).area


def sphere(p):
    lon, lat = np.radians(p[:, 0]), np.radians(p[:, 1])
    return np.column_stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)])


def sample(lines, step):
    """Points every `step` km along lines, in degrees."""
    out = []
    for c in lines:
        c = np.asarray(c, float)[:, :2]
        if len(c) < 2: continue
        d = np.linalg.norm(np.diff(sphere(c), axis=0), axis=1) * EARTH
        at = np.concatenate([[0], np.cumsum(d)])
        if at[-1] == 0: continue
        n = max(1, math.ceil(at[-1] / step))
        t = (np.arange(n) + 0.5) * at[-1] / n
        out.append(np.column_stack([np.interp(t, at, c[:, 0]), np.interp(t, at, c[:, 1])]))
    return np.concatenate(out) if out else np.zeros((0, 2))


def polygonal(g):
    g = shapely.make_valid(g)
    parts = [p for p in shapely.get_parts(shapely.get_parts(g)) if p.geom_type == 'Polygon' and p.area > 0]
    return shapely.union_all(parts) if parts else None


def year_span(tags):
    """First and last year a relation stands for on 1 July, or None if undated.
    A change during a year is the atlas's from about the middle of it."""
    def read(text, last):
        m = re.match(r'^(-?\d{1,4})(?:-(\d\d))?(?:-(\d\d))?$', (text or '').strip())
        if not m: return None
        y, month = int(m[1]), int(m[2] or 1)
        # A bare year is also the year the next outline starts in, so the last
        # year of this one is the one before.
        if last: return y if m[2] and month >= 7 else y - 1
        return y if month < 7 else y + 1
    start, end = tags.get('start_date'), tags.get('end_date')
    a, b = read(start, False), read(end, True)
    if a is None: return None
    if end and b is None: return None
    return a, 9999 if b is None else max(b, a) if start[:4] == end[:4] else b


def clip(g, land):
    """The part of g on land, as {tile: piece} on an equal-area plane, where an
    area is an area. Two outlines need comparing only in the tiles they share."""
    at = land['tree'].query(g, predicate='intersects')
    cut = shapely.intersection(g, land['tiles'][at]) if len(at) else []
    return {int(t): equal_area(q) for t, q in zip(at, map(polygonal, cut)) if q is not None}


def size(pieces):
    return float(sum(shapely.area(list(pieces.values())))) if pieces else 0.0


def shared(a, b):
    at = [t for t in a if t in b]
    return float(shapely.area(shapely.intersection([a[t] for t in at], [b[t] for t in at])).sum()) if at else 0.0


def misplaced(mine, theirs, kept):
    """Land of mine the other source gives to theirs, unless also to kept."""
    at = [t for t in mine if t in theirs]
    if not at: return []
    g = shapely.intersection([mine[t] for t in at], [theirs[t] for t in at])
    g = shapely.difference(g, [kept.get(t, shapely.Polygon()) for t in at])
    return [q for q in g if not q.is_empty]


def read_land(file, lakes=None):
    """Land in tiles, which are much quicker to cut with than continents. Halved
    again and again, so that each cut is of a smaller piece."""
    def halve(pieces, box, out):
        x0, y0, x1, y1 = box
        if not len(pieces): return
        if x1 - x0 <= 5 and y1 - y0 <= 5:
            g = polygonal(shapely.union_all(pieces))
            if g is not None: out.append(g)
            return
        x, y = (x0 + x1) / 2, (y0 + y1) / 2
        for half in (((x0, y0, x, y1), (x, y0, x1, y1)) if x1 - x0 > 5 else ((x0, y0, x1, y), (x0, y, x1, y1))):
            cut = shapely.clip_by_rect(pieces, *half)
            halve(cut[~shapely.is_empty(cut)], half, out)
    countries = [shapely.make_valid(shape(f['geometry'])) for f in json.loads(Path(file).read_text())['features']]
    out = []
    halve(shapely.get_parts(np.array(countries, object)), (-180, -90, 180, 90), out)
    out = np.array(out, object)
    if lakes:
        # Both sources share lakes out, in their own ways. No one lives there.
        big = [shapely.make_valid(shape(f['geometry'])) for f in json.loads(Path(lakes).read_text())['features'] if f['properties'].get('scalerank', 9) <= 2]
        water, tree = np.array(big, object), shapely.STRtree(big)
        for n, t in enumerate(out):
            at = tree.query(t, predicate='intersects')
            if len(at): out[n] = polygonal(shapely.difference(t, shapely.union_all(water[at])))
        out = np.array([t for t in out if t is not None], object)
    return {'tiles': out, 'tree': shapely.STRtree(out)}


def read_ohm(files, land, span):
    """Polities with their outline on land. Also what had to be left out."""
    found, dropped, seen = {}, defaultdict(int), set()
    for file in files:
        for e in json.loads(Path(file).read_text())['elements']:
            if e['type'] != 'relation' or e['id'] in seen: continue
            seen.add(e['id'])
            tags = e.get('tags', {})
            # Level 1 is whole empires, drawn over the states and colonies of level 2.
            if tags.get('admin_level', '2') != '2': dropped['not level 2'] += 1; continue
            years = year_span(tags)
            if years is None: dropped['no usable start date'] += 1; continue
            if years[1] < span[0] or years[0] > span[1]: dropped['outside the years'] += 1; continue
            lines = {'outer': [], 'inner': []}
            for m in e.get('members', []):
                if m['type'] == 'way' and m.get('geometry'):
                    c = [(p['lon'], p['lat']) for p in m['geometry'] if p]
                    if len(c) > 1: lines['inner' if m.get('role') == 'inner' else 'outer'].append(c)
            if not lines['outer']: dropped['no outline'] += 1; continue
            def area(ls):
                # Ways should meet end to end. Where some do not, or cross, the
                # quick way would leave land out without a word, so they are noded.
                net = [shapely.LineString(c) for c in ls]
                good, *bad = shapely.polygonize_full(net)
                if any(not b.is_empty for b in bad) or not shapely.is_valid(shapely.multipolygons(shapely.get_parts(good))): net = [shapely.union_all(net)]
                return shapely.build_area(shapely.geometrycollections(net))
            g = area(lines['outer'])
            if g is None or g.is_empty: dropped['outline does not close'] += 1; continue
            if lines['inner']:
                holes = area(lines['inner'])
                if holes is not None and not holes.is_empty: g = shapely.difference(shapely.make_valid(g), shapely.make_valid(holes))
            g = polygonal(shapely.simplify(g, SIMPLE))
            if g is None: dropped['outline does not close'] += 1; continue
            edge = sample([r.coords for p in shapely.get_parts(g) for r in [p.exterior, *p.interiors]], 1.0)
            g = clip(g, land)
            if not g: dropped['no land'] += 1; continue
            found[e['id']] = {'id': e['id'], 'tags': tags, 'from': years[0], 'to': years[1], 'geom': g, 'km2': size(g), 'edge': edge,
                              'name': tags.get('name:en') or tags.get('name') or str(e['id'])}
    return found, dict(dropped)


FORMS = set('the of and republic kingdom empire state states federal democratic socialist peoples islamic principality grand duchy emirate sultanate dominion colony protectorate dynasty first second third fourth fifth'.split())


@functools.cache
def plain(name):
    """A name without its form of state: Kingdom of Romania and Romania are one.
    Names that are only a form are kept whole."""
    words = re.sub(r"[^a-z0-9 ]", ' ', unicodedata.normalize('NFKD', name.lower().replace("'", '').replace('’', '')).encode('ascii', 'ignore').decode()).split()
    return ' '.join(w for w in words if w not in FORMS) or ' '.join(words)


class Comparison:
    def __init__(self, atlas, ohm, land):
        self.atlas, self.ohm, self.land = atlas, ohm, land
        self.shapes, self.overlaps, self.unions, self.measured, self.matches = {}, {}, {}, {}, {}
        self.points, self.near, self.odd = {}, {}, {}
        self.known = {plain(n) for rs in atlas['years'].values() for r in rs for n in (r['name'], *r['aliases'])}
        for o in ohm.values():
            t = o['tags']
            o['names'] = {plain(n) for n in (o['name'], t.get('name'), (t.get('wikipedia') or '').split(':')[-1]) if n}

    def shape(self, n):
        if n not in self.shapes:
            g = polygonal(shape({'type': 'MultiPolygon', 'coordinates': self.atlas['shapes'][str(n)]}))
            if g is None: g = shapely.Polygon()  # a microstate the atlas's rounding has closed up
            g = clip(g, self.land) if not g.is_empty else {}
            self.shapes[n] = g, size(g)
        return self.shapes[n]

    def overlap(self, n, rel):
        k = n, rel
        if k not in self.overlaps:
            self.overlaps[k] = shared(self.shape(n)[0], self.ohm[rel]['geom'])
        return self.overlaps[k]

    def union(self, rels):
        if rels not in self.unions:
            tiles = defaultdict(list)
            for r in sorted(rels):
                for t, g in self.ohm[r]['geom'].items(): tiles[t].append(g)
            self.unions[rels] = {t: shapely.union_all(g) if len(g) > 1 else g[0] for t, g in tiles.items()}
        return self.unions[rels]

    def active(self, year):
        return [r for r, o in self.ohm.items() if o['from'] <= year <= o['to']]

    def match(self, year):
        """atlas polity -> the OHM polities that are it, or part of it."""
        if year not in self.matches:
            regions, given = self.atlas['years'][str(year)], defaultdict(set)
            self.odd[year] = []
            for rel in self.active(year):
                whole = self.ohm[rel]['km2']
                if not whole: continue
                part = {r['key']: self.overlap(r['shape'], rel) for r in regions}
                # The one of the same name, if it holds enough of it. Otherwise a
                # large dispute would pass for a polity the atlas does not have.
                same = [r for r in regions if part[r['key']] >= NAMED * min(whole, self.shape(r['shape'])[1] or whole) and self.same_name(r, rel)]
                best = max(same or regions, key=lambda r: part[r['key']])
                if same or part[best['key']] >= HOLDS * whole: given[best['key']].add(rel)
                # A state the atlas has by this name in some year, but not here now.
                top = max(regions, key=lambda r: part[r['key']])
                if part[top['key']] >= HOLDS * whole and not self.same_name(top, rel) and self.ohm[rel]['names'] & self.known:
                    self.odd[year].append((year, rel, top['key'], top['name'], part[top['key']]))
            self.matches[year] = {k: frozenset(v) for k, v in given.items()}
        return self.matches[year]

    def same_name(self, side, rel):
        return not self.ohm[rel]['names'].isdisjoint(plain(n) for n in (side['name'], *side['aliases']))

    def covered(self, side, rels):
        whole = self.shape(side['shape'])[1]
        least = NAMED if any(self.same_name(side, r) for r in rels) else COVERED
        return whole > 0 and sum(self.overlap(side['shape'], r) for r in rels) >= least * whole

    def close(self, a, b, lines, ra, rb):
        """Those of each side that can bear on this border: near it, or in a tile
        where one side's land is the other's. A colony elsewhere cannot."""
        if lines not in self.near:
            self.near[lines] = set(np.unique(self.land['tree'].query(shapely.points(self.line(lines)), predicate='dwithin', distance=2.5)[1]).tolist())
        (ga, _), (gb, _) = self.shape(a), self.shape(b)
        at = set(self.near[lines])
        for g, rels in ((ga, rb), (gb, ra)):
            for r in rels:
                if self.overlap(a if g is ga else b, r) > 1: at |= g.keys() & self.ohm[r]['geom'].keys()
        keep = lambda rels: frozenset(r for r in rels if not at.isdisjoint(self.ohm[r]['geom']))
        return keep(ra) or ra, keep(rb) or rb

    def measure(self, a, b, lines, ra, rb):
        k = a, b, lines, ra, rb
        if k in self.measured: return self.measured[k]
        (ga, _), (gb, _) = self.shape(a), self.shape(b)
        ua, ub = self.union(ra), self.union(rb)
        # Land OHM gives to both is not a disagreement about this border.
        to_b, to_a = misplaced(ga, ub, ua), misplaced(gb, ua, ub)
        area = sum(g.area for g in to_a), sum(g.area for g in to_b)
        pts = self.line(lines)
        edge = cKDTree(sphere(np.concatenate([self.ohm[r]['edge'] for r in sorted(ra | rb)])))
        off = 2 * EARTH * np.arcsin(np.clip(edge.query(sphere(pts))[0] / 2, 0, 1))
        far = pts[int(off.argmax())]
        worst = max((p for g in (*to_a, *to_b) for p in shapely.get_parts(g)), key=lambda p: p.area, default=None)
        r = {'swapped_km2': sum(area), 'to_a_km2': area[0], 'to_b_km2': area[1], 'length_km': len(pts) * SAMPLE,
             'median_km': float(np.median(off)), 'p90_km': float(np.percentile(off, 90)), 'max_km': float(off.max()),
             'over_10km': float((off > 10).mean()), 'far': [round(float(v), 3) for v in far],
             'patch': [round(v, 3) for v in degrees(worst).bounds] if worst is not None else None,
             'patch_km2': worst.area if worst is not None else 0.0}
        self.measured[k] = r
        return r

    def line(self, lines):
        if lines not in self.points: self.points[lines] = sample([self.atlas['arcs'][str(n)] for n in lines], SAMPLE)
        return self.points[lines]

    def borders(self, year):
        sides = defaultdict(list)
        for r in self.atlas['years'][str(year)]:
            for n in self.atlas['inland'][str(r['shape'])]: sides[n].append(r)
        pairs, by = defaultdict(list), {}
        for n, two in sides.items():
            if len(two) == 2 and two[0]['key'] != two[1]['key']:
                a, b = sorted(two, key=lambda r: r['key'])
                pairs[a['key'], b['key']].append(n); by[a['key'], b['key']] = a, b
        return [(*by[k], tuple(sorted(v))) for k, v in pairs.items()]

    def run(self, years):
        rows = []
        for year in years:
            match = self.match(year)
            for a, b, lines in self.borders(year):
                row = {'year': year, 'a': a, 'b': b, 'lines': lines, 'ra': match.get(a['key'], frozenset()), 'rb': match.get(b['key'], frozenset())}
                row['km'] = len(self.line(lines)) * SAMPLE
                covered = [self.covered(s, rs) for s, rs in ((a, row['ra']), (b, row['rb']))]
                if all(covered):
                    row['status'] = 'compared'
                    row['m'] = self.measure(a['shape'], b['shape'], lines, *self.close(a['shape'], b['shape'], lines, row['ra'], row['rb']))
                else:
                    # One OHM polity lying over both: it does not draw this border.
                    both = [r for r in self.active(year) if all(self.overlap(s['shape'], r) > COVERED * self.shape(s['shape'])[1] for s in (a, b))]
                    row['status'] = 'not separated' if both else 'no match'
                rows.append(row)
        return rows, [o for year in years for o in self.odd[year]]

    def other_date(self, case):
        """The nearest year whose OHM outlines fit much better, if there is one."""
        now = case['m']['swapped_km2']
        for step in range(1, NEARBY + 1):
            for year in (case['from'] - step, case['to'] + step):
                if not self.atlas['from'] <= year <= self.atlas['to']: continue
                given = {'a': set(), 'b': set()}
                for rel in self.active(year):
                    whole = self.ohm[rel]['km2']
                    here = {s: self.overlap(case[s]['shape'], rel) for s in 'ab'}
                    k = max(here, key=here.get)
                    if whole and here[k] >= HOLDS * whole: given[k].add(rel)
                if not all(given[s] and self.covered(case[s], given[s]) for s in 'ab'): continue
                shapes = case['a']['shape'], case['b']['shape'], case['lines']
                m = self.measure(*shapes, *self.close(*shapes, frozenset(given['a']), frozenset(given['b'])))
                if m['swapped_km2'] < 0.25 * now: return year
        return None


def cases(rows):
    """Runs of years in which the border stays where it is in the atlas and, near
    enough, in OHM."""
    out, last = [], {}
    for r in rows:
        k = r['a']['key'], r['b']['key']
        prev = last.get(k)
        same = prev and prev['to'] == r['year'] - 1 and prev['lines'] == r['lines'] and prev['status'] == r['status']
        if same and 'm' in r:
            was, now = prev['m']['swapped_km2'], r['m']['swapped_km2']
            same = abs(was - now) <= max(STEADY * max(was, now), r['km'])
        if same:
            prev['to'] = r['year']; prev['ra'] |= r['ra']; prev['rb'] |= r['rb']
        else:
            last[k] = {**r, 'from': r['year'], 'to': r['year']}
            out.append(last[k])
    return out


def kind(c):
    """What sort of disagreement it is, roughly, for whoever looks into it."""
    m = c['m']
    smaller = min(c['a_km2'], c['b_km2'])
    if m['swapped_km2'] < 2 * max(m['length_km'], 50) and m['p90_km'] < 5: return 'agrees'
    if c.get('other_year'): return 'date'
    if m['swapped_km2'] > 0.25 * smaller or m['swapped_km2'] / max(m['length_km'], 1) > 50: return 'territory'
    return 'line'


# Pools can only be handed functions with a name of their own.
def call_read_one(file): return read_one(file)
def call_judge(x): return judge_one(x)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--atlas', required=True); p.add_argument('--ohm', nargs='+', required=True)
    p.add_argument('--land', required=True); p.add_argument('--out', required=True)
    p.add_argument('--lakes')
    args = p.parse_args()
    atlas = json.loads(Path(args.atlas).read_text())
    land = read_land(args.land, args.lakes)
    clock = time.time()
    tell = lambda what: print(f'{time.time() - clock:.0f}s', what, flush=True)
    span = atlas['from'], atlas['to']
    globals()['read_one'] = lambda file: read_ohm([file], land, span)
    kept = Path(args.out) / 'outlines.pickle'
    ohm, dropped = pickle.loads(kept.read_bytes()) if kept.exists() else ({}, defaultdict(int))
    # Three at a time: a file of outlines takes over a gigabyte to read.
    if not ohm: pool = multiprocessing.get_context('fork').Pool(min(3, len(args.ohm)))
    if not ohm:
        for some, left in pool.imap(call_read_one, args.ohm):
            ohm.update(some)
            for k, v in left.items(): dropped[k] += v
    dropped = dict(dropped)
    Path(args.out).mkdir(parents=True, exist_ok=True)
    if not kept.exists(): kept.write_bytes(pickle.dumps((ohm, dropped)))
    tell(f'{len(ohm)} OHM polities; left out {dropped}')
    c = Comparison(atlas, ohm, land)
    # Each process inherits c and keeps its own caches.
    def judge(x):
        x['a_km2'], x['b_km2'] = c.shape(x['a']['shape'])[1], c.shape(x['b']['shape'])[1]
        if x['status'] == 'compared':
            if x['m']['swapped_km2'] >= 100: x['other_year'] = c.other_date(x)
            x['kind'] = kind(x)
        else: x['kind'] = x['status']
        return x
    workers = min(8, os.cpu_count() or 1)
    every = list(range(atlas['from'], atlas['to'] + 1))
    with multiprocessing.get_context('fork').Pool(workers) as pool:
        # Short runs of years, so that the busy ones are spread out.
        parts = pool.map(c.run, [every[i:i + 6] for i in range(0, len(every), 6)], 1)
    rows, odd = [r for part in parts for r in part[0]], [o for part in parts for o in part[1]]
    tell('borders measured')
    found = cases(rows)
    # judge is made here, after the fork above, so it gets processes of its own.
    globals()['judge_one'] = judge
    with multiprocessing.get_context('fork').Pool(workers) as pool: found = pool.map(call_judge, found, 8)
    found.sort(key=lambda x: -(x['m']['swapped_km2'] if 'm' in x else -1))
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    with open(out / 'borders.csv', 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['rank', 'kind', 'polity_a', 'polity_b', 'from', 'to', 'border_km', 'disputed_km2', 'ohm_gives_a_km2', 'ohm_gives_b_km2', 'median_offset_km', 'p90_offset_km', 'max_offset_km', 'share_over_10km', 'farthest_lon', 'farthest_lat', 'largest_patch_km2', 'largest_patch_bbox', 'fits_better_in', 'id_a', 'id_b', 'ohm_a', 'ohm_b', 'ohm_names_a', 'ohm_names_b'])
        for n, x in enumerate(found, 1):
            m = x.get('m'); names = lambda rs: '; '.join(sorted({ohm[r]['name'] for r in rs})); ids = lambda rs: ' '.join(map(str, sorted(rs)))
            w.writerow([n if m else '', x['kind'], x['a']['name'], x['b']['name'], x['from'], x['to'], round(x['km'])] +
                       ([round(m['swapped_km2']), round(m['to_a_km2']), round(m['to_b_km2']), round(m['median_km'], 1), round(m['p90_km'], 1), round(m['max_km'], 1), round(m['over_10km'], 3), *m['far'], round(m['patch_km2']), ' '.join(map(str, m['patch'] or [])), x.get('other_year') or ''] if m else [''] * 13) +
                       [x['a']['key'], x['b']['key'], ids(x['ra']), ids(x['rb']), names(x['ra']), names(x['rb'])])
    # Who holds what: a state the atlas knows, in land it gives to someone else.
    spells, last = [], {}
    for year, rel, key, name, area in odd:
        k = ohm[rel]['name'], key
        if k in last and last[k]['to'] >= year - 1: last[k].update(to=year, km2=max(last[k]['km2'], area)); last[k]['rels'].add(rel)
        else: last[k] = {'name': k[0], 'held': name, 'from': year, 'to': year, 'km2': area, 'rels': {rel}}; spells.append(last[k])
    spells.sort(key=lambda x: -x['km2'] * (x['to'] - x['from'] + 1))
    with open(out / 'holders.csv', 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['ohm_polity', 'atlas_gives_it_to', 'from', 'to', 'km2', 'ohm_ids'])
        for x in spells: w.writerow([x['name'], x['held'], x['from'], x['to'], round(x['km2']), ' '.join(map(str, sorted(x['rels'])))])
    # For looking into by hand: what lasts, and each stretch of ground only once,
    # since the same line comes back under a state's later names.
    chosen = []
    for x in found:
        if x['kind'] not in ('line', 'territory') or x['to'] - x['from'] + 1 < LASTS or not x['m']['patch']: continue
        here = shapely.box(*x['m']['patch'])
        alike = next((c for c in chosen if here.intersection(c[1]).area > 0.5 * here.union(c[1]).area), None)
        if alike: alike[2].append(x)
        elif len(chosen) < PILOT: chosen.append((x, here, []))
    with open(out / 'pilot.csv', 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['pilot', 'kind', 'polity_a', 'polity_b', 'from', 'to', 'disputed_km2', 'median_offset_km', 'p90_offset_km', 'largest_patch_bbox', 'farthest_lon', 'farthest_lat', 'ohm_a', 'ohm_b', 'same_ground'])
        for n, (x, _, more) in enumerate(chosen, 1):
            m = x['m']
            w.writerow([n, x['kind'], x['a']['name'], x['b']['name'], x['from'], x['to'], round(m['swapped_km2']), round(m['median_km'], 1), round(m['p90_km'], 1), ' '.join(map(str, m['patch'])), *m['far'],
                        ' '.join(map(str, sorted(x['ra']))), ' '.join(map(str, sorted(x['rb']))), '; '.join(f"{o['a']['name']} / {o['b']['name']} {o['from']}-{o['to']}" for o in more)])
    compared = [x for x in found if 'm' in x]
    weight = sum(x['km'] * (x['to'] - x['from'] + 1) for x in compared)
    off = {f'median under {k} km': round(sum(x['km'] * (x['to'] - x['from'] + 1) for x in compared if x['m']['median_km'] < k) / weight, 3) for k in (1, 2, 5, 10, 25)}
    off['line over 10 km away'] = round(sum(x['m']['over_10km'] * x['km'] * (x['to'] - x['from'] + 1) for x in compared) / weight, 3)
    total, by = 0, defaultdict(lambda: [0, 0.0])
    for x in found:
        years = x['to'] - x['from'] + 1
        by[x['kind']][0] += 1; by[x['kind']][1] += x['km'] * years; total += x['km'] * years
    summary = {'ohm_polities': len(ohm), 'ohm_left_out': dropped, 'cases': len(found), 'share_of_compared_border_km_years': off, 'kinds': {k: {'cases': n, 'share_of_border_km_years': round(v / total, 4)} for k, (n, v) in by.items()}}
    (out / 'summary.json').write_text(json.dumps(summary, indent=1))
    print(json.dumps(summary, indent=1))
