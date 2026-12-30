"""Build small offline profiles from a local factbook/factbook.json checkout.
Usage: python3 scripts/prepare-country-profiles.py CHECKOUT REVISION
Only exact normalized names or reviewed explicit crosswalks are accepted.
"""
import datetime, hashlib, html, json, pathlib, re, sys, unicodedata
root = pathlib.Path(sys.argv[1])
revision = sys.argv[2]
base = pathlib.Path(__file__).resolve().parents[1]
def clean(value):
    return re.sub(r'\s+', ' ', html.unescape(re.sub('<[^>]+>', ' ', value or ''))).strip()
def norm(value):
    return re.sub('[^a-z0-9]', '', unicodedata.normalize('NFKD', clean(value).lower()))
files, names = {}, {}
for path in root.glob('*/*.json'):
    data = json.loads(path.read_text())
    relative = str(path.relative_to(root))
    files[relative] = data
    for field in ['conventional short form', 'conventional long form']:
        name = data.get('Government', {}).get('Country name', {}).get(field, {}).get('text', '')
        if name and name != 'none': names.setdefault(norm(name), set()).add(relative)
overrides = {
    'WSB': 'europe/ax.json', 'CPV': 'africa/cv.json', 'CIV': 'africa/iv.json',
    'ESB': 'europe/dx.json', 'FLK': 'south-america/fk.json', 'HKG': 'east-n-southeast-asia/hk.json',
    'MAC': 'east-n-southeast-asia/mc.json', 'MMR': 'east-n-southeast-asia/bm.json',
    'SHN': 'africa/sh.json', 'SGS': 'south-america/sx.json', 'PGA': 'east-n-southeast-asia/pg.json',
    'VIR': 'central-america-n-caribbean/vq.json', 'VAT': 'europe/vt.json',
}
wiki = {'ALD': 'Åland', 'KAB': 'Baikonur Cosmodrome', 'CIV': 'Ivory Coast', 'CPV': 'Cape Verde',
        'HKG': 'Hong Kong', 'MAC': 'Macau', 'PSE': 'State of Palestine', 'SHN': 'Saint Helena',
        'SGS': 'South Georgia and the South Sandwich Islands', 'PGA': 'Spratly Islands',
        'VAT': 'Vatican City', 'WSB': 'Akrotiri and Dhekelia', 'ESB': 'Akrotiri and Dhekelia',
        'USG': 'Guantanamo Bay Naval Base', 'IOA': 'Australian Indian Ocean Territories',
        'GEO': 'Georgia (country)', 'COD': 'Democratic Republic of the Congo', 'COG': 'Republic of the Congo'}
topology = json.loads((base / 'public/data/ne_10m_admin_0_countries_dissolved.topo.json').read_text())
profiles = {}
for geometry in next(iter(topology['objects'].values()))['geometries']:
    p = geometry['properties']; key = p['ISO_A3'] if p['ISO_A3'] != '-99' else p['ADM0_A3']
    matches = set().union(*(names.get(norm(p.get(field, '')), set()) for field in ['NAME', 'NAME_EN', 'ADMIN']))
    path = overrides.get(key) or (next(iter(matches)) if len(matches) == 1 else None)
    if path and path not in files: raise ValueError(path)
    d = files.get(path, {}); geo = d.get('Geography', {}); economy = d.get('Economy', {})
    exports = economy.get('Exports - commodities', {})
    profiles[key] = {
        'name': p['NAME_EN'], 'wikipediaTitle': wiki.get(key, p['ADMIN']),
        'description': clean(geo.get('Location', {}).get('text')) or f"{p['NAME_EN']} is a mapped territory in {p['CONTINENT']}.",
        'capital': clean(d.get('Government', {}).get('Capital', {}).get('name', {}).get('text')),
        'exports': clean(exports.get('text')), 'exportsNote': clean(exports.get('note')),
        'sourceUrl': f'https://github.com/factbook/factbook.json/blob/{revision}/{path}' if path else None,
        'sourceHash': hashlib.sha256((root/path).read_bytes()).hexdigest() if path else None,
        'match': 'explicit' if key in overrides else 'exact-name' if path else 'unavailable',
    }
out = {'schemaVersion': 1, 'retrievedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
       'source': 'CIA World Factbook via factbook/factbook.json', 'revision': revision,
       'license': 'CC0-1.0', 'licenseUrl': f'https://github.com/factbook/factbook.json/blob/{revision}/LICENSE.md',
       'profiles': profiles}
(base/'public/data/countries/profiles.json').write_text(json.dumps(out, ensure_ascii=False, indent=2)+'\n')
print(f'{len(profiles)} profiles; {sum(bool(p["exports"]) for p in profiles.values())} export summaries')
print('Unmatched:', ', '.join(k for k,p in profiles.items() if not p['sourceUrl']))
