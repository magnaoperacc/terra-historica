#!/usr/bin/env python3
"""Downloads OpenHistoricalMap's country-level outlines for a span of years.
What is already in the folder is not asked for again."""
import argparse, json, re, time, urllib.parse, urllib.request
from pathlib import Path

API, BATCH = 'https://overpass-api.openhistoricalmap.org/api/interpreter', 25


def ask(query):
    for wait in (10, 20, 40, None):
        try:
            body = urllib.parse.urlencode({'data': query}).encode()
            got = json.loads(urllib.request.urlopen(urllib.request.Request(API, body, {'User-Agent': 'historical-border-comparison/1.0'}), timeout=200).read())
            if 'remark' in got: raise ValueError(got['remark'])  # it ran out of time or memory
            return got
        except (OSError, ValueError):
            if wait is None: raise
            time.sleep(wait)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--from', dest='first', type=int, required=True); p.add_argument('--to', type=int, required=True); p.add_argument('--out', required=True)
    args = p.parse_args()
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    year = lambda text, none: int(m[0]) if (m := re.match(r'-?\d{1,4}', text or '')) else none
    found = ask('[out:json][timeout:180];rel["boundary"="administrative"]["admin_level"="2"];out tags;')['elements']
    ids = sorted(e['id'] for e in found if year(e['tags'].get('start_date'), 0) <= args.to and year(e['tags'].get('end_date'), 9999) >= args.first)
    have = {e['id'] for f in out.glob('*.json') for e in json.loads(f.read_text())['elements']}
    ids = [i for i in ids if i not in have]
    print(len(have), 'here already,', len(ids), 'to fetch', flush=True)
    for at in range(0, len(ids), BATCH):
        some = ids[at:at + BATCH]
        got = ask(f"[out:json][timeout:170];rel(id:{','.join(map(str, some))});out geom;")
        (out / f'{some[0]}.json').write_text(json.dumps(got))
        print(at + len(some), 'of', len(ids), flush=True)
