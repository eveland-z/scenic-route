"""Builds data/byways-states.json and data/byways-osm.json: scenic roads beyond the national byways.

    python tools/build_state_byways.py [folder for downloads]

Run tools/build_byways.py first: roads already in data/byways.json are left out here.

- byways-states.json: layers of the states that clearly allow reuse.
- byways-osm.json: roads mapped as scenic in OpenStreetMap (ODbL), for every state. For Tennessee,
  where few are mapped, rural scenic highways from Tenn. Code 54-17-114 are traced along
  OpenStreetMap roads. Kept in its own file because of its share-alike licence.
"""
import importlib.util, json, math, os, re, sys, time, urllib.parse, urllib.request
from collections import defaultdict

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('nat', os.path.join(here, 'build_byways.py'))
nat = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nat)

FOLDER = sys.argv[1] if len(sys.argv) > 1 else '.'
MIN_KM = 1.5

# url, field with the byway's name, credit
STATES = {
    'Alaska': ('https://services.arcgis.com/r4A0V7UzH9fcLVvv/arcgis/rest/services/Scenic_Byway/FeatureServer/0', 'Byway_Name',
               'State of Alaska, Department of Transportation & Public Facilities, "Scenic Byway"'),
    'Iowa': ('https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/Scenic_Byway_View/FeatureServer/0', 'BYWAY',
             'Iowa DOT, "Scenic Byway" (CC BY 4.0), simplified'),
    'Kentucky': ('https://services2.arcgis.com/CcI36Pduqd0OR4W9/arcgis/rest/services/Scenic_Byways_Public/FeatureServer/0', 'ROAD',
                 'Kentucky Transportation Cabinet (CC0)'),
    'Louisiana': ('https://maps.dotd.la.gov/road/rest/services/Roads_and_Highways_OpenData/FeatureServer/46', 'BywayName',
                  'Louisiana DOTD (no use limitations)'),
    'Massachusetts': ('https://gis.massdot.state.ma.us/arcgis/rest/services/Roads/ScenicByways/FeatureServer/0', 'BYWAYNAME',
                      'MassDOT (public domain)'),
    'New Mexico': ('https://services.arcgis.com/hOpd7wfnKm16p9D9/arcgis/rest/services/NM_Scenic_Byways/FeatureServer/0', 'NAME',
                   'New Mexico DOT (other use not prohibited)'),
    'Wisconsin': ('https://dotmaps.wi.gov/arcgis/rest/services/agohub/SCENIC_BYWAYS/MapServer/0', 'BYWAY',
                  'Wisconsin DOT (other use not prohibited)'),
}
# Mainly history or culture, not scenery: count half, like the national ones.
HISTORIC = re.compile(r'^(?!.*scenic).*(herit|histor)|blues|duncan hines|country music|battle road|minuteman|zydeco|cajun|colonial|'
                      r'boom or bust|myths|jefferson highway|cordell hull|zollicoffer|san bernardo|camino real|route 66|national road', re.I)
# Freeways, a city strip, and back country byways, which are often 4x4 tracks.
SKIP = re.compile(r'interstate|bypass|suncoast|las vegas strip|chicago skyway|back ?country|proposed', re.I)

# Tennessee: name, roads (number, or part of a street name), points along them.
# The byways follow TDOT's driving directions (tnscenicbyways.com); the rest are rural
# scenic highways listed in Tenn. Code 54-17-114.
SMOKY, RIVER, WALTON, OCOEE = ('Great Smoky Mountains Byway', 'Tennessee River Trail Scenic Byway',
                               'Walton Road Scenic Byway', 'Ocoee Scenic Byway')
TENNESSEE = [
    (RIVER, ['641', '69'], [(36.0560, -88.0990), (35.6500, -88.1270), (35.5850, -88.1200)]),  # TN 69, signed US 641
    (RIVER, ['202', '69', 'Saltillo Road', 'Saint Paul Loop', 'Coffee Landing Road', '64'],
     [(35.4000, -88.1900), (35.3810, -88.2120), (35.2240, -88.3100), (35.2250, -88.2500)]),
    (WALTON, ['70N', '70'], [(36.2520, -85.9500), (36.1628, -85.5016), (36.1480, -85.2680), (35.9490, -85.0270)]),
    (WALTON, ['70'], [(35.9490, -85.0270), (35.8660, -84.6840), (35.8740, -84.5250)]),
    (OCOEE, ['64', '40'], [(35.0960, -84.6500), (35.0700, -84.4600), (35.0250, -84.4000)]),
    (OCOEE, ['77', 'Oswald'], [(35.0990, -84.6370), (35.1480, -84.6080)]),
    ('US 41 Tennessee River Gorge', ['41'], [(35.0137, -85.3722), (35.0100, -85.4650), (35.0560, -85.6200)]),
    ('US 321 Maryville to Townsend', ['321'], [(35.7420, -83.9300), (35.6780, -83.7560)]),
    ('Wears Valley Road', ['321'], [(35.6790, -83.7480), (35.7130, -83.6500), (35.7880, -83.5620)]),
    ('SR 70 to Kyles Ford', ['70'], [(36.4100, -82.9900), (36.5660, -83.0420)]),
    ('Pittman Center Road', ['416'], [(35.8730, -83.5100), (35.7490, -83.3900)]),
    ('SR 95 Fort Loudoun Dam', ['95'], [(35.7900, -84.2500), (35.6700, -84.1200)]),
]
# Long stretches of a numbered road: byway, OpenStreetMap relation, west, south, east, north.
TENNESSEE_ROADS = [
    (SMOKY, 2302544, -84.280, 35.6, -83.970, 35.9),    # US 321, I-75 to Maryville
    # Left out: US 411/441 from Maryville through Sevierville and Pigeon Forge to Gatlinburg, a built-up
    # strip. Its points made the plain fastest road win over the Foothills Parkway.
    (SMOKY, 2302544, -83.515, 35.7, -82.220, 36.4),    # US 321, Gatlinburg to Elizabethton
    (RIVER, 1562702, -87.90, 35.172, -87.65, 36.318),  # TN 13, Collinwood to Erin
    (RIVER, 1564440, -87.840, 36.2, -87.695, 36.6),    # TN 49, Erin to Dover
    (RIVER, 1629635, -88.320, 36.2, -87.840, 36.6),    # US 79, Dover to Paris
    (RIVER, 1566219, -88.35, 36.0, -88.00, 36.4),      # TN 69A, Paris to Big Sandy and Camden
    (RIVER, 1568913, -88.25, 35.3, -88.00, 35.590),    # TN 202, to TN 69
    (RIVER, 1568914, -88.25, 35.1, -87.70, 35.3),      # TN 203, Savannah to TN 13
]


def cached(name, fetch):
    path = os.path.join(FOLDER, name)
    if os.path.exists(path):
        return json.load(open(path, encoding='utf-8'))
    data = fetch()
    json.dump(data, open(path, 'w', encoding='utf-8'))
    return data


def http(url, data=None, headers=None):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data, {'User-Agent': 'scenic-route-build/1.0', **(headers or {})}), timeout=60) as r:
                return r.read().decode('utf-8')
        except Exception as e:
            if attempt == 2:
                raise
            print('retrying:', e)
            time.sleep(5)


def layer(url):
    out = []
    while True:
        d = json.loads(http(url + '/query?' + urllib.parse.urlencode({
            'where': '1=1', 'outFields': '*', 'outSR': 4326, 'returnGeometry': 'true', 'geometryPrecision': 5,
            'maxAllowableOffset': 0.0001, 'resultOffset': len(out), 'resultRecordCount': 300, 'f': 'json'})))
        out += d['features']
        if not d['features'] or not d.get('exceededTransferLimit'):
            return out


SPARQL = '''PREFIX k: <https://www.openstreetmap.org/wiki/Key:>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
SELECT ?r ?net ?name ?ref ?g WHERE { %s ?r geo:hasGeometry/geo:asWKT ?g .
  OPTIONAL{?r k:network ?net} OPTIONAL{?r k:name ?name} OPTIONAL{?r k:ref ?ref} }'''
QUERIES = {  # OpenStreetMap through QLever (University of Freiburg)
    'q_net': '?r k:route "road" . ?r k:network ?n . FILTER(REGEX(?n,"^US.*(scenic|byway|rustic|NSB|ORSB|Foothills)","i"))',
    'q_tag': '?r k:route "road" . ?r k:scenic "yes" .',
    'q_name': '?r k:route "road" . ?r k:name ?nm . FILTER(REGEX(?nm,"(scenic|byway|backway|skyway|rustic)","i"))',
    'q_way': '?r k:scenic "yes" . ?r k:highway ?h . FILTER(REGEX(?h,"^(trunk|primary|secondary|tertiary|unclassified|residential)$"))',
}


def osm(q):
    text = http('https://qlever.dev/api/osm-planet', urllib.parse.urlencode({'query': SPARQL % QUERIES[q]}).encode(),
                {'Accept': 'text/tab-separated-values'})
    out = []
    for row in text.split('\n')[1:]:
        c = row.split('\t')
        if len(c) < 5 or '/node/' in c[0]:
            continue
        out.append([c[0], c[1].strip('"'), c[2].strip('"'), c[3].strip('"'), wkt(c[4])])
    return out


def tennessee():
    out = []
    for name, roads, pts in TENNESSEE:
        body = {'locations': [{'lat': a, 'lon': o, 'type': 'break' if i in (0, len(pts) - 1) else 'through'} for i, (a, o) in enumerate(pts)],
                'costing': 'auto', 'costing_options': {'auto': {'use_highways': 0.3}}}
        trip = json.loads(http('https://valhalla1.openstreetmap.de/route', json.dumps(body).encode(), {'Content-Type': 'application/json'}))['trip']
        keep, km, off = [], 0, defaultdict(float)
        # "US 321", "TN 13", "SR 70" -> the number; a name counts as part of the street's name
        on = re.compile('|'.join(rf'(US|SR|TN|FR|FS|NF)[ -]*(Hwy )?{r}(?![0-9A-Z])' if r[0].isdigit() else re.escape(r) for r in roads))
        for leg in trip['legs']:
            shape = decode6(leg['shape'])
            for m in leg['maneuvers']:  # only what is really on the road
                names = ' / '.join(m.get('street_names', []) + m.get('begin_street_names', []))
                if on.search(names):
                    keep.append(shape[m['begin_shape_index']:m['end_shape_index'] + 1])
                    km += m['length']
                else:
                    off[names] += m['length']
        print(f"  {name}: {km:.1f} of {trip['summary']['length']:.1f} km is on {'/'.join(roads)}", dict(sorted(((n, round(v, 1)) for n, v in off.items() if v > 0.7), key=lambda x: -x[1])))
        out.append([name, keep])
        time.sleep(1.2)
    return out


def tennessee_roads():
    ids = ' '.join(f'osmrel:{i}' for i in sorted({r[1] for r in TENNESSEE_ROADS}))
    text = http('https://qlever.dev/api/osm-planet', urllib.parse.urlencode({'query': f"""PREFIX osmrel: <https://www.openstreetmap.org/relation/>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
SELECT ?r ?g WHERE {{ VALUES ?r {{ {ids} }} ?r geo:hasGeometry/geo:asWKT ?g }}"""}).encode(), {'Accept': 'text/tab-separated-values'})
    shapes = {}
    for row in text.split('\n')[1:]:
        if '\t' in row:
            shapes[int(re.search(r'relation/(\d+)', row)[1])] = wkt(row)
    out = []
    for name, rid, w, s, e, n in TENNESSEE_ROADS:
        keep = []
        for l in shapes[rid]:
            cur = []
            for p in l:
                if w <= p[0] <= e and s <= p[1] <= n:
                    cur.append(p)
                else:
                    keep.append(cur)
                    cur = []
            keep.append(cur)
        keep = [k for k in keep if len(k) > 1]
        print(f'  {name}: relation {rid}, {sum(map(length, keep)) / 1000:.0f} km (both directions where divided)')
        out.append([name, keep])
    return out


def wkt(g):
    lines = [[tuple(map(float, p.split())) for p in m.split(',')] for m in re.findall(r'LINESTRING\s*\(([^()]*)\)', g)]
    return [l for l in lines if len(l) > 1]


def decode6(s):
    out, i, v = [], 0, [0, 0]
    while i < len(s):
        for k in (0, 1):
            shift = result = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                result |= (b & 31) << shift
                shift += 5
                if b < 32:
                    break
            v[k] += ~(result >> 1) if result & 1 else result >> 1
        out.append((v[1] / 1e6, v[0] / 1e6))
    return out


# ---------- where a road is ----------
def in_states():
    """-> function: the state at a point; just off a (rough) coast counts too."""
    geo = cached('states.geojson', lambda: json.loads(http(
        'https://raw.githubusercontent.com/PublicaMundi/MappingAPI/master/data/geojson/us-states.json')))
    rings = []
    for f in geo['features']:
        g = f['geometry']
        for p in g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]:
            xs, ys = [a[0] for a in p[0]], [a[1] for a in p[0]]
            rings.append((f['properties']['name'], min(xs), min(ys), max(xs), max(ys), p[0]))

    def find(x, y):
        near, best = None, 0.12
        for name, w, s, e, n, ring in rings:
            if not (w - 0.12 <= x <= e + 0.12 and s - 0.12 <= y <= n + 0.12):
                continue
            inside = False
            for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
                if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                    inside = not inside
                vx, vy = x2 - x1, y2 - y1
                L = vx * vx + vy * vy
                t = max(0, min(1, ((x - x1) * vx + (y - y1) * vy) / L)) if L else 0
                d = math.hypot(x - x1 - t * vx, y - y1 - t * vy)
                if d < best:
                    near, best = name, d
            if inside:
                return name
        return near
    return find


# ---------- leaving out what is already there ----------
CELL = 0.0009  # ~100 m


class Seen:
    def __init__(self):
        self.cells = set()

    def points(self, line):
        for a, b in zip(line, line[1:]):
            n = max(1, math.ceil(nat.dist(a, b) / 60))
            for k in range(n):
                yield a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n
        yield line[-1]

    def add(self, line):
        for x, y in self.points(line):
            self.cells.add((math.floor(x / CELL), math.floor(y / CELL)))

    def has(self, p):
        x, y = math.floor(p[0] / CELL), math.floor(p[1] / CELL)
        return any((x + i, y + j) in self.cells for i in (-1, 0, 1) for j in (-1, 0, 1))

    def rest(self, line):
        """The parts of a line not covered yet; short gaps and crossings are ignored."""
        pts = list(self.points(line))
        runs, cur, covered = [], [], 0
        for p in pts:
            if self.has(p):
                covered += 1
                if covered > 8 and cur:
                    runs.append(cur[:-8] if len(cur) > 8 else [])
                    cur = []
                elif cur:
                    cur.append(p)
            else:
                covered = 0
                cur.append(p)
        runs.append(cur)
        return [r for r in runs if len(r) > 1 and length(r) > 600]


def length(line):
    return sum(nat.dist(a, b) for a, b in zip(line, line[1:]))


def decode5(s):
    return [(x * 10, y * 10) for x, y in decode6(s)]


def build(groups, seen):
    """groups: {(state, name): lines} -> byways not seen yet, longest names first come, first served."""
    out = []
    for (state, name), lines in groups.items():
        if SKIP.search(name):
            continue
        kept = []
        for l in nat.join(lines):
            for part in seen.rest(l):
                kept.append(part)
                seen.add(part)
        kept = [nat.thin(l) for l in nat.join(kept)] if kept else []
        km = sum(map(length, kept)) / 1000
        # Scraps of a road that is there already under another name don't count.
        if km < max(MIN_KM, 0.2 * sum(map(length, nat.join(lines))) / 1000):
            continue
        lons, lats = [p[0] for l in kept for p in l], [p[1] for l in kept for p in l]
        out.append({'name': name, 'state': state, 'scenic': not HISTORIC.search(name),
                    'bbox': [round(min(lons), 3), round(min(lats), 3), round(max(lons), 3), round(max(lats), 3)],
                    'lines': [nat.encode(l) for l in kept]})
        totals[state] += km
    return out


def nice(name):
    name = re.sub(r'\s+', ' ', name).strip()
    if name.isupper():
        name = re.sub(r"[A-Z][A-Z']*", lambda m: m[0] if m[0] in ('KY', 'US', 'USFS', 'BG') else m[0].capitalize(), name)
    if re.fullmatch(r'[\d /]+', name):
        name = 'Route ' + name
    name = re.sub(r'[- ]+(North|South) Segment$| Southbound$', '', name)
    return name


def write(path, **data):
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print(path, len(data['byways']), 'roads', os.path.getsize(path) // 1024, 'KB')


totals = defaultdict(float)


def main():
    seen, find = Seen(), in_states()
    for b in json.load(open('data/byways.json', encoding='utf-8'))['byways']:
        for l in b['lines']:
            seen.add(decode5(l))

    groups = defaultdict(list)
    for state, (url, field, _) in STATES.items():
        for f in cached(f'state_{state}.json', lambda: layer(url)):
            name = (f['attributes'].get(field) or '').strip()
            if name and 'FERRY' not in name and f.get('geometry'):
                groups[state, nice(name)] += [[tuple(p[:2]) for p in l] for l in f['geometry']['paths'] if len(l) > 1]
    write('data/byways-states.json', source='; '.join(c for _, _, c in STATES.values()), byways=build(groups, seen))

    groups = defaultdict(list)
    for name, lines in cached('tennessee_roads.json', tennessee_roads) + cached('tennessee.json', tennessee):
        groups['Tennessee', name] += [[tuple(p) for p in l] for l in lines if len(l) > 1]
    done = set()
    for q in QUERIES:
        for rid, net, name, ref, lines in cached(q + '.json', lambda: osm(q)):
            if rid in done or not lines:
                continue
            done.add(rid)
            if (net and not net.startswith('US')) or re.search(r'BCB|NFSR|NHT|LHT|GRR|JHMHT|Skyway$', net) and not re.search('scenic|byway', name, re.I):
                continue
            if 'BCB' in net:
                continue
            mid = max(lines, key=len)
            state = find(*mid[len(mid) // 2])
            if not state or state == 'Puerto Rico':
                continue
            if not name and net == 'US:WI:Rustic':
                name = f'Rustic Road {ref}'
            groups[state, nice(name or ref.replace(';', ' / ') or 'Scenic road')] += lines
    write('data/byways-osm.json', source='© OpenStreetMap contributors, ODbL 1.0 (opendatacommons.org/licenses/odbl)', byways=build(groups, seen))
    print({k: round(v) for k, v in sorted(totals.items())})


if __name__ == '__main__':
    main()
