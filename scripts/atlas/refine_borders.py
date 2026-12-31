#!/usr/bin/env python3
"""Redraw the borders of a built atlas, before pack_atlas.mjs packs it.
Writes the atlas's data and then its shapes as one unpacked TopoJSON topology.

  --atlas   what build_atlas.py wrote
  --modern  present-day border lines, decoded by pack_atlas.mjs (Natural Earth)

Everything here is done once to the line two territories share, in all years at
the same time, never to a territory. So neighbours cannot come apart, and a
border that did not move between two years stays one line.

  1. Points a few metres apart become one, and a line gets a point wherever
     another ends on it. What bordered in fact then shares its line exactly.
  2. A border that follows a present-day one is replaced by it: between
     countries, or between the states or provinces of one.
  3. The rest is smoothed. The source draws it with corners it does not mean.
"""
import argparse, heapq, json, multiprocessing, os
from pathlib import Path
import numpy as np
import shapely
from scipy.sparse import coo_matrix
from scipy.spatial import cKDTree

# Degrees. Points within WELD are one point, and points of a border within SAME:
# the source draws one border a little differently from record to record.
WELD, SAME = 4e-4, 0.015
# How far a border may lie from a present-day one and still be it, for a border
# between countries and one inside a country, and the least length to go by.
REACH, LEAST = (0.2, 0.15), (0.4, 0.7)
# A match ends where the two lines are this share of REACH apart, or closer, so
# that leaving the present-day line takes no step sideways.
LEAVE = 0.35
# Smoothing: the spacing of points, and the rounds of averaging. Together they
# round a corner over about a tenth of a degree.
STEP, ROUNDS = 0.04, 20
# Islets and slivers under about 10 km² are much of the file and none of the
# picture. A shape always keeps its largest part.
TINY, SHORT = 8e-4, 0.02
WORKERS = min(8, os.cpu_count() or 1)


def weld(points, near):
    """For each point the one that stands for it: itself, or an earlier one."""
    stands = np.arange(len(points))
    pairs = cKDTree(points).query_pairs(near, output_type='ndarray')
    pairs.sort(axis=1)
    taken = np.zeros(len(points), bool)
    for a, b in pairs[np.lexsort((pairs[:, 1], pairs[:, 0]))].tolist():
        if not taken[a] and not taken[b]:
            stands[b] = a
            taken[b] = True
    return stands


def on_edges(points, used, edges, reach, found):
    """The points lying within reach of each edge, in order along it, for edges
    with any."""
    tree = shapely.STRtree(shapely.points(points[used]))
    for part in range(0, len(edges), 200000):
        some = edges[part:part + 200000]
        lines = shapely.linestrings(points[some])
        which, near = tree.query(lines, predicate='dwithin', distance=reach)
        near = used[near]
        a, b = some[which, 0], some[which, 1]
        along = points[b] - points[a]
        t = ((points[near] - points[a]) * along).sum(axis=1) / (along ** 2).sum(axis=1)
        inner = (near != a) & (near != b) & (t > 0) & (t < 1)
        order = np.lexsort((t[inner], which[inner]))
        which, near = which[inner][order], near[inner][order]
        if len(which):
            starts = np.concatenate([[0], np.flatnonzero(np.diff(which)) + 1])
            for at, vs in zip(which[starts].tolist(), np.split(near, starts[1:])):
                found[int(some[at, 0]), int(some[at, 1])] = vs.tolist()


def pairs_of(ids):
    a, b = ids[:-1], ids[1:]
    return np.stack([np.minimum(a, b), np.maximum(a, b)], axis=1)


def key(e, span):
    return e[:, 0] * span + e[:, 1]


class Lines:
    """Polylines over one set of points, welded and noded."""

    def __init__(self, sequences, borders=()):
        """borders numbers the sequences that are borders, not whole outlines."""
        flat = np.concatenate(sequences)
        self.points, ids = np.unique(np.round(flat, 7), axis=0, return_inverse=True)
        cuts = np.cumsum([len(s) for s in sequences])[:-1]
        ids = weld(self.points, WELD)[ids.reshape(-1)]
        if len(borders):
            # A border's end on the shore stays where the shore is.
            runs = np.split(ids, cuts)
            dry = np.unique(np.concatenate([runs[b][1:-1] for b in borders]))
            stands = np.arange(len(self.points))
            stands[dry] = dry[weld(self.points[dry], SAME)]
            ids = stands[ids]
        self.runs = [self.tidy(r) for r in np.split(ids, cuts)]
        # Again and again: a line bent to pass through a point can come to lie
        # on another.
        for _ in range(4 if len(borders) else 2):
            edges = np.unique(np.concatenate([pairs_of(r) for r in self.runs if len(r) > 1]), axis=0)
            found = {}
            on_edges(self.points, np.unique(edges), edges, WELD, found)
            if len(borders):
                dry = np.unique(np.concatenate([pairs_of(self.runs[b]) for b in borders if len(self.runs[b]) > 1]), axis=0)
                on_edges(self.points, np.unique(dry), dry, SAME * 0.6, found)
            print(len(edges), 'edges,', len(found), 'with a point on them', flush=True)
            if len(found) < len(edges) / 1000:
                break
            self.runs = [self.noded(r, found) for r in self.runs]

    @staticmethod
    def tidy(run):
        return run[np.concatenate([[True], run[1:] != run[:-1]])] if len(run) else run

    @staticmethod
    def noded(run, found):
        out = []
        for a, b in zip(run[:-1].tolist(), run[1:].tolist()):
            out.append(a)
            on = found.get((a, b) if a < b else (b, a))
            if on:
                out += on if a < b else on[::-1]
        out += run[-1:].tolist()
        return Lines.tidy(np.array(out, dtype=np.int64))


def loops_of(walk):
    """A closed run of points as loops that pass each point once. What it only
    walks out and back along is left out."""
    out, path, at = [], [], {}
    for v in walk:
        if v in at:
            loop = path[at[v]:]
            if len(loop) > 2:
                out.append(loop + [v])
            for w in loop[1:]:
                del at[w]
            del path[at[v] + 1:]
        else:
            at[v] = len(path)
            path.append(v)
    return out


def chains_of(edges, inland, loops=None):
    """The inland edges joined end to end, up to where three meet or the sea begins."""
    count = int(edges.max()) + 1
    degree = np.bincount(edges.ravel(), minlength=count)
    wet = np.bincount(edges[~inland].ravel(), minlength=count) > 0
    node = (degree != 2) | wet
    beside = {}
    for a, b in edges[inland].tolist():
        beside.setdefault(a, []).append(b)
        beside.setdefault(b, []).append(a)
    chains, seen = [], set()

    def walk(a, b):
        chain = [a, b]
        while not node[b]:
            x, y = beside[b]
            a, b = b, (y if x == a else x)
            chain.append(b)
            if b == chain[0]:
                break
        return chain
    for a in beside:
        if node[a]:
            for b in beside[a]:
                if (a, b) not in seen:
                    chain = walk(a, b)
                    seen.add((chain[0], chain[1])); seen.add((chain[-1], chain[-2]))
                    seen.update(zip(chain, chain[1:])); seen.update(zip(chain[1:], chain))
                    chains.append(chain)
    # What is left are loops that meet nothing: an enclave with one neighbour.
    for a in beside:
        if not node[a] and (a, beside[a][0]) not in seen:
            node[a] = True
            chain = walk(a, beside[a][0])
            seen.update(zip(chain, chain[1:])); seen.update(zip(chain[1:], chain))
            third = len(chain) // 3
            if loops is None or not third:
                chains.append(chain)
            else:
                # In three parts, so that each has two ends.
                loops.append(len(chains))
                chains += [chain[:third + 1], chain[third:2 * third + 1], chain[2 * third:]]
    return chains


class Modern:
    """Present-day borders as a graph to find a way through."""

    def __init__(self, kinds):
        # A parallel is one long edge there. An old border may join it anywhere.
        sequences = [dense(np.array(l, float), 0.05)[0] for lines in kinds for l in lines]
        rank = [k for k, lines in enumerate(kinds) for _ in lines]
        lines = Lines(sequences)
        self.points = lines.points
        kind = {}
        for run, k in zip(lines.runs, rank):
            for a, b in pairs_of(run).tolist():
                kind[a, b] = min(k, kind.get((a, b), k))
        self.beside = {}
        for (a, b), k in kind.items():
            length = float(np.hypot(*(self.points[a] - self.points[b])))
            self.beside.setdefault(a, []).append((b, length, k))
            self.beside.setdefault(b, []).append((a, length, k))
        self.used = np.array(sorted(self.beside))
        self.kind = np.full(len(self.points), 9)
        for (a, b), k in kind.items():
            self.kind[a] = min(self.kind[a], k); self.kind[b] = min(self.kind[b], k)
        # Close points along every edge, each naming its nearer end.
        at, end, of = [], [], []
        for (a, b), k in kind.items():
            p, q = self.points[a], self.points[b]
            n = int(np.hypot(*(q - p)) / 0.01) + 1
            for t in np.linspace(0, 1, n + 1):
                at.append(p + (q - p) * t); end.append(a if t < 0.5 else b); of.append(k)
        at, end, of = np.array(at), np.array(end), np.array(of)
        self.trees = [(cKDTree(at[of == k]), end[of == k]) for k in range(len(kinds))]

    def near(self, points):
        """How far each point is from a present-day border as a share of REACH,
        and the end of the nearest edge. A country's border counts first."""
        best = np.full(len(points), np.inf)
        end = np.full(len(points), -1)
        for (tree, ends), reach in zip(self.trees, REACH):
            d, i = tree.query(points, distance_upper_bound=reach)
            better = d / reach < best
            best[better] = (d / reach)[better]
            end[better] = ends[i[better]]
        return best, end

    def way(self, start, goal, line, most):
        """The way along present-day borders from one point of theirs to another
        that keeps closest to a line, or None."""
        far = {}

        def off(v):
            if v not in far:
                far[v] = shapely.distance(line, shapely.points(self.points[v])) / REACH[min(self.kind[v], 1)]
            return far[v]
        best, came, heap = {start: 0.0}, {}, [(0.0, start)]
        while heap:
            cost, v = heapq.heappop(heap)
            if v == goal:
                out = [v]
                while v != start:
                    v = came[v]
                    out.append(v)
                return out[::-1]
            if cost > best[v] or cost > most:
                continue
            for w, length, _ in self.beside[v]:
                o = off(w)
                if o > 1.15:
                    continue
                c = cost + length * (1 + 3 * o * o)
                if c < best.get(w, np.inf):
                    best[w] = c
                    came[w] = v
                    heapq.heappush(heap, (c, w))
        return None


def area_of(p):
    x, y = p.T
    return float((x[:-1] * y[1:] - x[1:] * y[:-1]).sum()) / 2


def dense(p, step):
    """A line with points at most a step apart, and each one's place along it."""
    out = [p[:1]]
    for a, b in zip(p[:-1], p[1:]):
        n = max(1, int(np.ceil(np.hypot(*(b - a)) / step)))
        out.append(a + (b - a) * (np.arange(1, n + 1) / n)[:, None])
    q = np.concatenate(out)
    return q, np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))])


def matches(modern, p):
    """The stretches of a line that follow present-day borders, as (from, to,
    way, length, whether inside a country), places counted along dense(p, 0.02)."""
    q, along = dense(p, 0.02)
    off, end = modern.near(q)
    n = len(q)
    close = np.concatenate([[False], off < 1, [False]])
    turns = np.flatnonzero(close[1:] != close[:-1])
    todo, found = [(int(a), int(b) - 1) for a, b in zip(turns[::2], turns[1::2])], []
    while todo:
        a, b = todo.pop()
        # The ends of the line are where others meet it, and may be moved.
        while 0 < a < b and off[a] > LEAVE:
            a += 1
        while a < b < n - 1 and off[b] > LEAVE:
            b -= 1
        whole = a == 0 and b == n - 1
        length = float(along[b] - along[a])
        if b <= a or (length < LEAST[0] and not whole):
            continue
        s, t = int(end[a]), int(end[b])
        if s == t:
            # A short link between two meeting points that come to be one.
            if whole and length < 0.15:
                found.append((a, b, [s], length, bool(modern.kind[s] == 1)))
            continue
        line = shapely.linestrings(q[a:b + 1])
        shapely.prepare(line)
        way, worst = modern.way(s, t, line, 12 * length + 1), (a + b) // 2
        if way is not None:
            inside = bool((modern.kind[way] == 1).mean() > 0.3)
            drawn = shapely.linestrings(modern.points[way])
            # A river may be far longer than its sketch, but both must keep to
            # each other from end to end.
            gaps = shapely.distance(drawn, shapely.points(q[a:b + 1]))
            worst = a + int(gaps.argmax())
            # One that only crosses a present-day border does not follow it.
            straight = np.hypot(*(modern.points[t] - modern.points[s])) < 0.6 * np.hypot(*(q[b] - q[a]))
            if not (straight or gaps.max() > REACH[inside] * 1.2 or gaps.mean() > REACH[inside] * 0.6 or drawn.length > 3 * length + 0.1):
                if whole or length >= LEAST[inside]:
                    found.append((a, b, way, length, inside))
                continue
        # One bad place need not spoil the rest: try either side of it.
        if length > 2 * LEAST[0]:
            worst = min(max(worst, a + 5), b - 5)
            todo += [(a, worst - 1), (worst + 1, b)]
    return sorted(found, key=lambda m: m[0])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--atlas', required=True)
    ap.add_argument('--modern', required=True)
    ap.add_argument('--out', required=True)
    args = ap.parse_args()

    # A ring many shapes share is read once.
    sequences, number, shapes, exact = [], {}, [], []

    def keep(coordinates):
        a = np.array(coordinates, float)
        key = a.tobytes()
        if key not in number:
            number[key] = len(sequences)
            sequences.append(a)
        return number[key]
    with open(args.atlas) as source:
        meta = source.readline()
        for text in source:
            f = json.loads(text)
            if f.get('exact'):
                exact.append(f)
                continue
            shapes.append((f['shape'], [[keep(r) for r in rings] for rings in f['geometry']['coordinates']], [keep(l) for l in f['border']]))
    number.clear()
    print(len(shapes), 'shapes,', len(sequences), 'lines,', sum(map(len, sequences)), 'points', flush=True)
    borders = {l for _, _, ls in shapes for l in ls}
    lines = Lines(sequences, sorted(borders))
    sequences.clear()
    points, runs = lines.points, lines.runs

    rings = {r for _, ps, _ in shapes for p in ps for r in p}
    span = len(points)
    edges = np.unique(np.concatenate([pairs_of(runs[r]) for r in rings if len(runs[r]) > 1]), axis=0)
    marked = np.unique(np.concatenate([key(pairs_of(runs[l]), span) for l in borders if len(runs[l]) > 1]))
    inland = np.isin(key(edges, span), marked)
    loops = []
    chains = chains_of(edges, inland, loops)
    print(len(edges), 'edges,', int(inland.sum()), 'inland, in', len(chains), 'chains', flush=True)

    modern = Modern(json.loads(Path(args.modern).read_text()))
    print(len(modern.used), 'points of present-day border', flush=True)
    global _work
    # Most lines are nowhere near one. A long edge may be, between its ends.
    close = modern.near(points)[0] < 1
    likely = [n for n, chain in enumerate(chains) if close[chain].any() or np.hypot(*np.diff(points[chain], axis=0).T).max() > REACH[0]]
    _work = lambda n: matches(modern, points[chains[n]])
    found = [[] for _ in chains]
    with multiprocessing.get_context('fork').Pool(WORKERS) as pool:
        for n, ms in zip(likely, pool.map(_run, likely, 200)):
            found[n] = ms

    # A small state's whole border: matched all the way around, or not at all.
    whole = []
    for n in loops:
        parts, ms = chains[n:n + 3], found[n:n + 3]
        size = float(np.ptp(points[sum(parts, [])], axis=0).max())
        if size > 1:
            continue
        ways = [m[0][2] for m in ms if len(m) == 1]
        if len(ways) == 3 and all(w[-1] == x[0] and np.hypot(*(modern.points[w[0]] - points[part[0]])) < 0.3 * size
                                  for w, x, part in zip(ways, ways[1:] + ways[:1], parts)) and len(set(sum((w[1:] for w in ways), []))) == sum(len(w) - 1 for w in ways):
            whole.append(ways[0][0])
        else:
            found[n:n + 3] = [], [], []

    # Short lines between two meeting points are matched whole. Alone they prove
    # nothing: believe them as part of a longer stretch.
    parent = {}

    def root(v):
        while parent.setdefault(v, v) != v:
            parent[v] = parent[parent[v]]
            v = parent[v]
        return v
    for ms in found:
        for _, _, way, _, _ in ms:
            parent[root(way[0])] = root(way[-1])
    total, inner = {}, {}
    for ms in found:
        for _, _, way, length, inside in ms:
            r = root(way[0])
            total[r] = max(total.get(r, 0), 0) + length
            inner[r] = inner.get(r, 0) + length * inside
    whole = {root(v) for v in whole}

    def trusted(m):
        r = root(m[2][0])
        return r in whole or total[r] >= LEAST[int(inner[r] > 0.5 * total[r])]
    found = [[m for m in ms if trusted(m)] for ms in found]

    # A small shape among many borders can fold up when each side of it finds the
    # same present-day line. Take back what did that, and draw again.
    inner = {v for e in edges[inland].tolist() for v in e}
    small = {}
    for r in rings:
        p = points[runs[r]]
        if len(p) > 3 and np.ptp(p, axis=0).max() < 1.5 and not inner.isdisjoint(runs[r].tolist()):
            small[r] = abs(area_of(p))
    at_end = {}
    for n, chain in enumerate(chains):
        for v in {chain[0], chain[-1]}:
            at_end.setdefault(v, []).append(n)
    for attempt in range(5):
        # Where lines meet, all of them move with the one that was matched.
        moved = {}
        for chain, ms in zip(chains, found):
            last = len(dense(points[chain], 0.02)[0]) - 1
            for a, b, way, _, _ in ms:
                if a == 0:
                    moved.setdefault(chain[0], []).append(way[0])
                if b == last:
                    moved.setdefault(chain[-1], []).append(way[-1])
        moved = {v: min(ws, key=lambda w: (float(np.hypot(*(modern.points[w] - points[v]))), w)) for v, ws in moved.items()}
        print(sum(bool(ms) for ms in found), 'chains follow present-day borders;', len(moved), 'meeting points moved', flush=True)

        # Every point gets a new number, one for each place.
        places, numbers = [], {}

        def place(p):
            k = (round(float(p[0]), 6), round(float(p[1]), 6))
            if k not in numbers:
                numbers[k] = len(places)
                places.append(k)
            return numbers[k]
        settled = {v: place(modern.points[w]) for v, w in moved.items()}
        fixed = set(settled.values())
        new_id = {}

        def renew(v):
            if v not in new_id:
                new_id[v] = settled[v] if v in settled else place(points[v])
            return new_id[v]
        drawn = []
        for chain, ms in zip(chains, found):
            p = points[chain]
            q, along = dense(p, 0.02)
            # Carry the ends to where they moved, and the line near them with them.
            shift = np.zeros_like(q)
            for v, d in ((chain[0], along), (chain[-1], along[-1] - along)):
                if v in moved:
                    by = modern.points[moved[v]] - points[v]
                    over = min(max(5 * float(np.hypot(*by)), 0.05), float(along[-1]) or 1)
                    shift += by * np.clip(1 - d / over, 0, 1)[:, None]
            q = q + shift
            out, at = [renew(chain[0])], 1
            for a, b, way, _, _ in ms:
                out += [place(x) for x in thinned(q[at:a], along[at:a])] if a > at else []
                ids = [place(modern.points[w]) for w in way]
                fixed.update(ids)
                out += ids
                at = b + 1
            out += [place(x) for x in thinned(q[at:len(q) - 1], along[at:len(q) - 1])]
            out.append(renew(chain[-1]))
            drawn.append([v for v, w in zip(out, [None, *out]) if v != w])

        # Average every other point with its neighbours. Each has one place in all
        # years, so what meets still meets.
        ends = np.unique(np.concatenate([pairs_of(np.array(d)) for d in drawn if len(d) > 1]), axis=0)
        xy = np.array(places)
        count = len(xy)
        i, j = np.concatenate([ends, ends[:, ::-1]]).T
        joins = coo_matrix((np.ones(len(i)), (i, j)), shape=(count, count)).tocsr()
        count = np.asarray(joins.sum(axis=1)).ravel()
        free = count > 1
        free[list(fixed)] = False
        ashore = np.unique(edges[~inland])
        free[[new_id[v] for v in ashore.tolist() if v in new_id]] = False
        # A legal line, such as a parallel, is straight already and stays so.
        # Averaging alone would shrink an enclave to nothing, so each round gives
        # back what it took from the shape as a whole.
        for _ in range(ROUNDS):
            for by in (0.6, -0.63):
                mean = joins @ xy
                xy[free] += by * (mean[free] / count[free][:, None] - xy[free])
        print(int(free.sum()), 'points smoothed,', len(fixed), 'on present-day borders', flush=True)
        xy = np.round(xy, 6)

        # Put the rings back together from the new lines.
        piece, part_of = {}, {}
        for n, (chain, line) in enumerate(zip(chains, drawn)):
            piece[chain[0], chain[1]] = (len(chain) - 1, line)
            piece[chain[-1], chain[-2]] = (len(chain) - 1, line[::-1])
            part_of[chain[0], chain[1]] = part_of[chain[-1], chain[-2]] = n
        old = {}

        def of_old(v):
            """A point of the shore, or a meeting point."""
            if v in new_id:
                return new_id[v]
            if v not in old:
                old[v] = -1 - v
            return old[v]
        wet = set(key(edges[~inland], span).tolist())
        is_wet = lambda a, b: (a * span + b if a < b else b * span + a) in wet

        def rebuilt(ring):
            ids = runs[ring].tolist()
            n = len(ids) - 1
            if n < 3:
                return []
            begin = next((k for k in range(n) if is_wet(ids[k], ids[k + 1]) or (ids[k], ids[k + 1]) in piece), None)
            if begin is None:
                return []
            ids = ids[begin:n] + ids[:begin + 1]
            out, k = [], 0
            while k < n:
                a, b = ids[k], ids[k + 1]
                if (a, b) in piece:
                    step, line = piece[a, b]
                    out += line[:-1]
                    k += step
                else:
                    out.append(of_old(a))
                    k += 1
            return loops_of(out + out[:1])
        made = {r: rebuilt(r) for r in rings}
        # Shore points follow the new ones, in one list.
        base = len(xy)
        xy = np.concatenate([xy, np.round(points, 6)])
        made = {r: [np.array([v if v >= 0 else base - 1 - v for v in loop]) for loop in loops] for r, loops in made.items()}

        size = {(r, n): area_of(xy[loop]) for r, loops in made.items() for n, loop in enumerate(loops)}
        folded = [r for r, was in small.items() if not 0.5 * was < sum(abs(size[r, n]) for n in range(len(made[r]))) < 2 * was]
        folded = [r for r in folded if small[r] > TINY / 2]
        undo = set()
        for r in folded:
            ids = runs[r].tolist()
            undo.update(part_of[e] for e in zip(ids, ids[1:]) if e in part_of)
            if attempt:
                undo.update(n for v in ids for n in at_end.get(v, ()))
        undo = [n for n in undo if found[n]]
        print(len(folded), 'small shapes folded,', len(undo), 'matches taken back', flush=True)
        if not undo:
            break
        for n in undo:
            found[n] = []

    def turned(loop, out):
        """A loop to be read so that land is on its left."""
        return loop, (size[loop] > 0) == out
    kept = []
    for shape, polygons, _ in shapes:
        polygons_of = []
        for outer, *holes in polygons:
            loops = sorted(((outer, n) for n in range(len(made[outer]))), key=lambda l: -abs(size[l]))
            if not loops:
                continue
            # Where a ring touched itself it is now several: land, or holes in it.
            land = [l for l in loops if (size[l] > 0) == (size[loops[0]] > 0)]
            gaps = [l for l in loops if l not in land] + [(h, n) for h in holes for n in range(len(made[h]))]
            polygons_of.append([turned(land[0], True)] + [turned(l, False) for l in gaps if abs(size[l]) > TINY])
            polygons_of += [[turned(l, True)] for l in land[1:]]
        polygons_of.sort(key=lambda p: -abs(size[p[0][0]]))
        kept.append((shape, [p for n, p in enumerate(polygons_of) if not n or abs(size[p[0][0]]) > TINY]))
    print(sum(not ps for _, ps in kept), 'shapes closed up', flush=True)

    # Lines from one meeting point to the next, each written once.
    used = sorted({l for _, ps in kept for p in ps for l, _ in p})
    edges = np.unique(np.concatenate([pairs_of(made[r][n]) for r, n in used]), axis=0)
    span = len(xy)
    marked = np.unique(np.concatenate([key(pairs_of(np.array(d)), span) for d in drawn if len(d) > 1]))
    inland = np.isin(key(edges, span), marked)
    arcs, marks = [], []
    for of, mark in ((inland, '1'), (~inland, '0')):
        found = chains_of(edges, of)
        arcs += found
        marks += mark * len(found)
    # A scrap of border too short to see is not worth a mark.
    parent.clear()
    for arc, mark in zip(arcs, marks):
        if mark == '1':
            parent[root(arc[0])] = root(arc[-1])
    reach = {}
    for arc, mark in zip(arcs, marks):
        if mark == '1':
            p, r = xy[arc], root(arc[0])
            low, high = reach.get(r, (p[0], p[0]))
            reach[r] = np.minimum(low, p.min(axis=0)), np.maximum(high, p.max(axis=0))
    marks = ['1' if mark == '1' and np.ptp(reach[root(arc[0])], axis=0).max() > SHORT else '0' for arc, mark in zip(arcs, marks)]
    first = {}
    for n, arc in enumerate(arcs):
        first[arc[-1], arc[-2]] = (~n, len(arc) - 1)
        first[arc[0], arc[1]] = (n, len(arc) - 1)

    def as_arcs(loop):
        ids = made[loop[0]][loop[1]].tolist()
        n = len(ids) - 1
        begin = next(k for k in range(n) if (ids[k], ids[k + 1]) in first)
        ids = ids[begin:n] + ids[:begin + 1]
        out, k = [], 0
        while k < n:
            arc, step = first[ids[k], ids[k + 1]]
            out.append(arc)
            k += step
        return out
    by_arcs = {}
    for loop in used:
        by_arcs[loop, True] = as_arcs(loop)
        by_arcs[loop, False] = [~n for n in by_arcs[loop, True][::-1]]
    geometries = [{'type': 'MultiPolygon', 'id': shape, 'arcs': [[by_arcs[r] for r in p] for p in ps]} for shape, ps in kept]
    # Outlines of Natural Earth's own are left as they are, one line to a ring.
    lines = [xy[a].tolist() for a in arcs]
    for f in exact:
        mine = []
        for p in f['geometry']['coordinates']:
            mine.append(list(range(len(lines), len(lines) + len(p))))
            lines += p
            marks += '1' * len(p) if f['border'] else '0' * len(p)
        geometries.append({'type': 'MultiPolygon', 'id': f['shape'], 'arcs': [[[n] for n in p] for p in mine]})
    low, high = xy[edges].reshape(-1, 2).min(axis=0), xy[edges].reshape(-1, 2).max(axis=0)
    topology = {'type': 'Topology', 'bbox': [*low.tolist(), *high.tolist()], 'inland': ''.join(marks), 'arcs': lines,
                'objects': {'shapes': {'type': 'GeometryCollection', 'geometries': geometries}}}
    with open(args.out, 'w') as out:
        out.write(meta)
        out.write(json.dumps(topology, separators=(',', ':')) + '\n')
    print(len(lines), 'lines,', sum(map(len, lines)), 'points', flush=True)


def thinned(q, along):
    """Points at the spacing smoothing wants, from closer ones."""
    if not len(q):
        return q
    keep, last = [], -np.inf
    for n, d in enumerate(along):
        if d - last >= STEP * 0.75:
            keep.append(n)
            last = d
    return q[keep]


_work = None


def _run(item):
    return _work(item)


if __name__ == '__main__':
    main()
