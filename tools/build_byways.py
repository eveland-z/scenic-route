"""Builds data/byways.json from the FHWA "America's Byways" layer (public domain).

    python tools/build_byways.py [folder for downloaded pages]

Needs only Python and an internet connection. Run it again when FHWA adds byways.
"""
import json, math, os, sys, time, urllib.parse, urllib.request

LAYER = ('https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/'
         'FHWA_ScenicByways_08042026_gdb/FeatureServer/0/query')
SKIP = ("Alaska's Marine Highway",  # ferries
        'Las Vegas Strip', 'City of Las Vegas, Las Vegas Boulevard State Scenic Byway')
TOLERANCE_M = 25   # how far the thinned line may stray from the original
JOIN_M = 30        # pieces whose ends are this close become one line


def query(**p):
    p = {'where': '1=1', 'f': 'json', **p}
    for attempt in range(3):
        try:
            with urllib.request.urlopen(LAYER + '?' + urllib.parse.urlencode(p), timeout=60) as r:
                return json.load(r)['features']
        except Exception as e:  # big shapes sometimes time out
            if attempt == 2:
                raise
            print('retrying:', e)
            time.sleep(5)


def download(folder):
    path = os.path.join(folder, 'byways_raw.json')
    if os.path.exists(path):
        return json.load(open(path, encoding='utf-8'))
    n = len(query(outFields='OBJECTID', returnGeometry='false'))
    out = []
    for i in range(n):
        out += query(outFields='NAME,STATE', outSR=4326, returnGeometry='true', geometryPrecision=5,
                     maxAllowableOffset=0.00015, resultOffset=i, resultRecordCount=1, orderByFields='OBJECTID')
        print(f'{i + 1}/{n}', end='\r')
    json.dump(out, open(path, 'w', encoding='utf-8'))
    return out


def xy(p, lat0):
    return p[0] * 111195 * math.cos(math.radians(lat0)), p[1] * 111195


def dist(a, b):
    ax, ay = xy(a, a[1]); bx, by = xy(b, a[1])
    return math.hypot(ax - bx, ay - by)


def thin(line):
    """Douglas-Peucker, without recursion."""
    keep, stack = {0, len(line) - 1}, [(0, len(line) - 1)]
    pts = [xy(p, line[0][1]) for p in line]
    while stack:
        i, j = stack.pop()
        (ax, ay), (bx, by) = pts[i], pts[j]
        vx, vy = bx - ax, by - ay
        L2 = vx * vx + vy * vy
        worst, at = TOLERANCE_M, None
        for k in range(i + 1, j):
            px, py = pts[k]
            t = max(0, min(1, ((px - ax) * vx + (py - ay) * vy) / L2)) if L2 else 0
            d = math.hypot(px - ax - t * vx, py - ay - t * vy)
            if d > worst:
                worst, at = d, k
        if at is not None:
            keep.add(at)
            stack += [(i, at), (at, j)]
    return [line[k] for k in sorted(keep)]


def join(paths):
    """Chain pieces end to end, so fewer, longer lines are stored."""
    todo, out = [list(p) for p in paths if len(p) > 1], []
    while todo:
        cur, grew = todo.pop(), True
        while grew:
            grew = False
            for i, p in enumerate(todo):
                if dist(cur[-1], p[0]) < JOIN_M: cur += p[1:]
                elif dist(cur[-1], p[-1]) < JOIN_M: cur += p[::-1][1:]
                elif dist(cur[0], p[-1]) < JOIN_M: cur = p[:-1] + cur
                elif dist(cur[0], p[0]) < JOIN_M: cur = p[::-1][:-1] + cur
                else: continue
                todo.pop(i)
                grew = True
                break
        out.append(cur)
    return out


def encode(line):
    """Google polyline, 5 decimals."""
    out, plat, plon = [], 0, 0
    for lon, lat in line:
        la, lo = round(lat * 1e5), round(lon * 1e5)
        for v in (la - plat, lo - plon):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        plat, plon = la, lo
    return ''.join(out)


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else '.'
    quality = {}
    for f in query(outFields='NAME,IntrinsicQ,NSB_IQ,AAR_IQ', returnGeometry='false'):
        a = f['attributes']
        quality.setdefault(a['NAME'], set()).update(''.join((a[k] or '') for k in ('IntrinsicQ', 'NSB_IQ', 'AAR_IQ')))
    roads = {}
    for f in download(folder):
        name = f['attributes']['NAME']
        if name not in SKIP:
            roads.setdefault(name, []).extend(f['geometry']['paths'])
    byways = []
    for name in sorted(roads):
        lines = [thin(p) for p in join(roads[name])]
        lines = [p for p in lines if len(p) > 1 and sum(dist(a, b) for a, b in zip(p, p[1:])) > 100]
        lons, lats = [p[0] for l in lines for p in l], [p[1] for l in lines for p in l]
        byways.append({
            'name': name.split(' (')[0].strip(),
            # Designated for scenery, nature or recreation; the rest are historic or cultural.
            'scenic': bool(quality.get(name, set()) & set('SNR')),
            'bbox': [round(min(lons), 3), round(min(lats), 3), round(max(lons), 3), round(max(lats), 3)],
            'lines': [encode(l) for l in lines],
        })
    data = {'source': "America's Byways, Federal Highway Administration (public domain)", 'updated': '2026-09', 'byways': byways}
    with open('data/byways.json', 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print(len(byways), 'byways,', sum(b['scenic'] for b in byways), 'scenic,', sum(len(b['lines']) for b in byways), 'lines')


if __name__ == "__main__":
    main()
