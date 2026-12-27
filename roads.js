// Road-level scoring: how green / wooded / waterside a route is, and how much
// of it backtracks over road already driven. Pure logic, no network or DOM.
(function (root) {
  const R = 6371000;
  const rad = Math.PI / 180;

  // ---------- geometry helpers (points are [lon, lat]) ----------
  function distM(a, b) {
    const x = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
    const y = (b[1] - a[1]) * rad;
    return Math.sqrt(x * x + y * y) * R;
  }

  function lineLengthM(coords) {
    let s = 0;
    for (let i = 1; i < coords.length; i++) s += distM(coords[i - 1], coords[i]);
    return s;
  }

  // Points every `step` metres along a line.
  function sampleLine(coords, step) {
    const out = [];
    if (!coords.length) return out;
    out.push(coords[0]);
    let carry = 0; // metres travelled since the last sample
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1], b = coords[i];
      const d = distM(a, b);
      if (!d) continue;
      let t = step - carry;
      while (t <= d) {
        const f = t / d;
        out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
        t += step;
      }
      carry = d - (t - step);
    }
    return out;
  }

  // Valhalla shapes are Google-style polylines with 6 decimal places.
  const decodePolyline5 = str => decodePolyline6(str).map(([x, y]) => [x * 10, y * 10]);
  function decodePolyline6(str) {
    const coords = [];
    let index = 0, lat = 0, lon = 0;
    while (index < str.length) {
      for (const which of [0, 1]) {
        let result = 0, shift = 0, b;
        do {
          b = str.charCodeAt(index++) - 63;
          result |= (b & 0x1f) << shift;
          shift += 5;
        } while (b >= 0x20);
        const delta = result & 1 ? ~(result >> 1) : result >> 1;
        if (which === 0) lat += delta; else lon += delta;
      }
      coords.push([lon / 1e6, lat / 1e6]);
    }
    return coords;
  }

  // ---------- backtracking ("out and back") ----------
  // Routes are sampled every 25 m and dropped into ~28 m grid cells.
  // Driving through a cell (or a neighbour) already used counts as retracing.
  const SAMPLE = 25;
  const CELL = 0.00025;
  function cellOf(p) {
    return [Math.round((p[0] * Math.cos(p[1] * rad)) / CELL), Math.round(p[1] / CELL)];
  }
  function addCells(samples, set) {
    for (const p of samples) {
      const [x, y] = cellOf(p);
      set.add(x + ':' + y);
    }
    return set;
  }
  function overlapKm(samples, used) {
    if (!used || !used.size) return 0;
    let n = 0;
    for (const p of samples) {
      const [x, y] = cellOf(p);
      let hit = false;
      for (let dx = -1; dx <= 1 && !hit; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (used.has((x + dx) + ':' + (y + dy))) { hit = true; break; }
        }
      }
      if (hit) n++;
    }
    return (n * SAMPLE) / 1000;
  }

  // ---------- green / water index ----------
  // kind, value when the road is inside the area, value when it's merely close
  function tagKind(t) {
    if (t.landuse === 'forest' || t.natural === 'wood') return { kind: 'wood', inside: 1.0 };
    if (t.leisure === 'park' || t.leisure === 'nature_reserve' ||
        t.boundary === 'national_park' || t.boundary === 'protected_area') return { kind: 'park', inside: 0.8 };
    if (['scrub', 'heath', 'grassland'].includes(t.natural) || t.landuse === 'meadow') return { kind: 'open', inside: 0.5 };
    if (t.natural === 'water') return { kind: 'water', inside: 0.9, near: 0.7, nearM: 150 };
    if (t.natural === 'coastline') return { kind: 'coast', near: 0.8, nearM: 250 };
    if (t.waterway === 'river') return { kind: 'river', near: 0.6, nearM: 120 };
    return null;
  }

  const BAND = 0.004; // ~450 m bands/cells for indexing polygon edges

  class GreenIndex {
    constructor() {
      this.features = new Map();
      this.list = null;
      this.hasData = false;
    }

    addOverpass(json) {
      for (const el of (json && json.elements) || []) {
        const id = `${el.type}/${el.id}`;
        if (this.features.has(id)) continue;
        const k = tagKind(el.tags || {});
        if (!k) continue;
        const lines = [];
        if (el.type === 'way' && el.geometry) lines.push(el.geometry);
        else if (el.members) for (const m of el.members) if (m.type === 'way' && m.geometry) lines.push(m.geometry);
        const edges = [];
        let minx = 180, miny = 90, maxx = -180, maxy = -90;
        for (const g of lines) {
          for (let i = 1; i < g.length; i++) {
            const a = g[i - 1], b = g[i];
            if (!a || !b) continue;
            edges.push(a.lon, a.lat, b.lon, b.lat);
            minx = Math.min(minx, a.lon, b.lon); maxx = Math.max(maxx, a.lon, b.lon);
            miny = Math.min(miny, a.lat, b.lat); maxy = Math.max(maxy, a.lat, b.lat);
          }
        }
        if (!edges.length) continue;
        let area = false;
        if (k.inside) {
          if (el.type === 'relation') area = true;
          else {
            const g = lines[0];
            const f = g[0], l = g[g.length - 1];
            area = g.length > 3 && f && l && f.lat === l.lat && f.lon === l.lon;
          }
        }
        if (!area && !k.near) continue; // an unclosed fragment of some polygon
        // Vector-tile water: "near" uses only real shoreline (not tile edges).
        let nearEdges = null;
        if (el.shore) {
          const ne = [];
          for (const g of el.shore) for (let i = 1; i < g.length; i++) ne.push(g[i - 1].lon, g[i - 1].lat, g[i].lon, g[i].lat);
          nearEdges = Float64Array.from(ne);
        }
        this.features.set(id, { ...k, area, edges: Float64Array.from(edges), nearEdges, bbox: [minx, miny, maxx, maxy] });
      }
      this.list = null;
      this.hasData = true;
    }

    // Big parks/reserves known only by bounding box (catches roads deep inside them).
    addBoxes(boxes) {
      for (const b of boxes) {
        const id = 'box/' + b.id;
        if (!this.features.has(id)) this.features.set(id, { kind: 'park', inside: 0.6, box: true, bbox: b.bbox });
      }
      this.list = null;
    }

    _bands(f) {
      if (f.bands) return f.bands;
      const bands = new Map();
      const e = f.edges;
      for (let i = 0; i < e.length; i += 4) {
        const y0 = Math.floor(Math.min(e[i + 1], e[i + 3]) / BAND);
        const y1 = Math.floor(Math.max(e[i + 1], e[i + 3]) / BAND);
        for (let y = y0; y <= y1; y++) {
          if (!bands.has(y)) bands.set(y, []);
          bands.get(y).push(i);
        }
      }
      f.bands = bands;
      return bands;
    }

    _cells(f) {
      if (f.cells) return f.cells;
      const cells = new Map();
      const e = f.nearEdges || f.edges;
      for (let i = 0; i < e.length; i += 4) {
        const x0 = Math.floor(Math.min(e[i], e[i + 2]) / BAND), x1 = Math.floor(Math.max(e[i], e[i + 2]) / BAND);
        const y0 = Math.floor(Math.min(e[i + 1], e[i + 3]) / BAND), y1 = Math.floor(Math.max(e[i + 1], e[i + 3]) / BAND);
        for (let x = x0; x <= x1; x++) {
          for (let y = y0; y <= y1; y++) {
            const key = x + ':' + y;
            if (!cells.has(key)) cells.set(key, []);
            cells.get(key).push(i);
          }
        }
      }
      f.cells = cells;
      return cells;
    }

    // Even-odd ray casting; works on unordered edge sets (multipolygons, holes).
    _inside(f, x, y) {
      const list = this._bands(f).get(Math.floor(y / BAND));
      if (!list) return false;
      const e = f.edges;
      let inside = false;
      for (const i of list) {
        const x1 = e[i], y1 = e[i + 1], x2 = e[i + 2], y2 = e[i + 3];
        if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
      }
      return inside;
    }

    _nearM(f, x, y) {
      const cells = this._cells(f);
      const cx = Math.floor(x / BAND), cy = Math.floor(y / BAND);
      const k = Math.cos(y * rad);
      let best = Infinity;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const list = cells.get((cx + dx) + ':' + (cy + dy));
          if (!list) continue;
          const e = f.nearEdges || f.edges;
          for (const i of list) {
            // point-to-segment distance in a local flat projection
            const ax = e[i] * k, ay = e[i + 1], bx = e[i + 2] * k, by = e[i + 3];
            const px = x * k, py = y;
            const vx = bx - ax, vy = by - ay;
            const len2 = vx * vx + vy * vy;
            let t = len2 ? ((px - ax) * vx + (py - ay) * vy) / len2 : 0;
            t = Math.max(0, Math.min(1, t));
            const dxm = px - (ax + t * vx), dym = py - (ay + t * vy);
            best = Math.min(best, Math.sqrt(dxm * dxm + dym * dym) * rad * R);
          }
        }
      }
      return best;
    }

    // 0..1: how scenic the roadside is at this point.
    scorePoint(p) {
      if (!this.list) this.list = [...this.features.values()];
      const [x, y] = p;
      const pad = 0.003; // ~300 m, enough for the "near water" checks
      let best = 0;
      for (const f of this.list) {
        const b = f.bbox;
        if (x < b[0] - pad || x > b[2] + pad || y < b[1] - pad || y > b[3] + pad) continue;
        const inBox = x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
        if (f.box) { if (inBox && f.inside > best) best = f.inside; continue; }
        if (f.area && inBox && f.inside > best && this._inside(f, x, y)) { best = f.inside; continue; }
        if (f.near && f.near > best && this._nearM(f, x, y) < f.nearM) best = f.near;
      }
      return best;
    }
  }

  // Overpass query for scenic land cover within `radius` m of a polyline.
  function buildCorridorQuery(points, radius = 120) {
    const line = points.map(p => `${p[1].toFixed(5)},${p[0].toFixed(5)}`).join(',');
    return `[out:json][timeout:45];
way(around:${radius},${line})->.w;
rel(around:${radius},${line})->.r;
(
  way.w["landuse"~"^(forest|meadow)$"];
  way.w["natural"~"^(wood|scrub|heath|grassland|water|coastline)$"];
  way.w["leisure"~"^(park|nature_reserve)$"];
  way.w["waterway"="river"];
  rel.r["landuse"="forest"];
  rel.r["natural"~"^(wood|water|scrub|heath)$"];
  rel.r["leisure"~"^(park|nature_reserve)$"];
  rel.r["boundary"~"^(national_park|protected_area)$"];
);
out geom;`;
  }

  // ---------- colouring a route by greenness ----------
  // Splits a line into stretches of one level: 2 woods, parks or water,
  // 1 open country, 0 neither. Judged every ~100 m; stretches under 300 m join
  // their neighbour so the line doesn't flicker. -> [{ level, coords }]
  function greenRuns(coords, index) {
    const pts = [];
    coords.forEach((b, i) => {
      if (i) {
        const a = coords[i - 1], n = Math.ceil(distM(a, b) / 100);
        for (let k = 1; k < n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
      }
      pts.push(b);
    });
    const runs = [];
    let from = 0, m = 0;
    for (let i = 1; i < pts.length; i++) {
      m += distM(pts[i - 1], pts[i]);
      if (m < 100 && i < pts.length - 1) continue;
      const v = index.scorePoint(pts[(from + i) >> 1]);
      const level = v >= 0.6 ? 2 : v >= 0.4 ? 1 : 0;
      const last = runs[runs.length - 1];
      if (last && last.level === level) { last.to = i; last.m += m; } else runs.push({ level, from, to: i, m });
      from = i; m = 0;
    }
    const out = [];
    for (const r of runs) {
      const last = out[out.length - 1];
      if (last && (r.m < 300 || last.level === r.level || last.m < 300)) {
        if (r.m > last.m) last.level = r.level;
        last.to = r.to; last.m += r.m;
        const prev = out[out.length - 2];
        if (prev && prev.level === last.level) { prev.to = last.to; prev.m += last.m; out.pop(); }
      } else out.push({ ...r });
    }
    return out.map(r => ({ level: r.level, coords: pts.slice(r.from, r.to + 1) }));
  }

  // ---------- winding roads ----------
  // Degrees of turning per km, measured on 50 m samples (ignoring tiny wiggles).
  // Motorways sit around 5-20 deg/km; country roads through hills 100-400+.
  function bearing(a, b) {
    const y = Math.sin((b[0] - a[0]) * rad) * Math.cos(b[1] * rad);
    const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) -
      Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos((b[0] - a[0]) * rad);
    return Math.atan2(y, x) / rad;
  }
  function turnDegPerKm(coords) {
    const s = sampleLine(coords, 50);
    if (s.length < 3) return 0;
    let total = 0;
    let prev = bearing(s[0], s[1]);
    for (let i = 2; i < s.length; i++) {
      const b = bearing(s[i - 1], s[i]);
      let d = Math.abs(b - prev);
      if (d > 180) d = 360 - d;
      if (d > 3 && d < 150) total += d; // skip noise and U-turn artefacts
      prev = b;
    }
    return total / ((s.length - 1) * 0.05);
  }
  // 0..1: share of "country-road character" (0 = straight highway, 1 = winding).
  function curviness(coords) {
    return Math.min(1, Math.max(0, (turnDegPerKm(coords) - 30) / 270));
  }

  // ---------- choosing the nicest legs ----------
  function legStats(coords, index, used) {
    const km = lineLengthM(coords) / 1000;
    let greenFrac = 0;
    if (index && index.features.size) {
      const g = sampleLine(coords, 100);
      let sum = 0;
      for (const p of g) sum += index.scorePoint(p);
      greenFrac = g.length ? sum / g.length : 0;
    }
    const samples = sampleLine(coords, SAMPLE);
    const curvy = curviness(coords);
    return { km, greenFrac, greenKm: greenFrac * km, curvy, overlapKm: overlapKm(samples, used), samples };
  }

  // options[i] = candidate ways to drive leg i: { coords, duration, distance, leg }
  // style: { timeWeight (points per extra minute), quietWeight (points per quiet km) }
  // Pick one option per leg, scoring the whole route together:
  //   + green/waterside km, + winding km (quietWeight), - extra minutes (timeWeight)
  //   - km re-driving any earlier road (overlapWeight)
  //   - km of each stop's way out re-driving its way in (spurWeight)
  // Total extra time must fit `slack`. Starts from a greedy pick, then improves
  // one leg at a time until nothing changes (options are few, so this is cheap).
  function chooseLegs(options, { slack, style, index }) {
    const overlapWeight = style.overlapWeight != null ? style.overlapWeight : 2.5;
    const spurWeight = style.spurWeight != null ? style.spurWeight : overlapWeight;
    const fastest = options.map(opts => Math.min(...opts.map(o => o.duration)));
    // Router-independent facts about each option, computed once.
    const info = options.map((opts, i) => opts.map(o => {
      const st = legStats(o.coords, index, null);
      return { o, st, cells: addCells(st.samples, new Set()), extra: Math.max(0, o.duration - fastest[i]) };
    }));
    const unary = x => x.st.greenKm + x.st.km * x.st.curvy * style.quietWeight - (x.extra / 60) * style.timeWeight;

    function evaluate(assign) {
      const used = new Set();
      let value = 0, extra = 0;
      const legs = [], spurs = [];
      assign.forEach((j, i) => {
        const x = info[i][j];
        const ov = overlapKm(x.st.samples, used);
        if (i > 0) spurs.push(overlapKm(x.st.samples, info[i - 1][assign[i - 1]].cells));
        value += unary(x) - ov * overlapWeight - (i > 0 ? spurs[i - 1] * spurWeight : 0);
        extra += x.extra;
        legs.push({ o: x.o, st: { ...x.st, overlapKm: ov }, extra: x.extra });
        for (const c of x.cells) used.add(c);
      });
      return { value, extra, legs, spurs };
    }
    const fits = r => r.extra <= slack + 1;

    // Greedy start (same as picking leg by leg).
    let assign = options.map((opts, i) => {
      let best = -1, bestV = -Infinity;
      info[i].forEach((x, j) => {
        const v = unary(x);
        if ((x.extra <= 1 || x.extra <= slack) && v > bestV) { best = j; bestV = v; }
      });
      return best >= 0 ? best : info[i].findIndex(x => x.extra === 0);
    });
    let cur = evaluate(assign);
    if (!fits(cur)) { assign = assign.map((_, i) => info[i].findIndex(x => x.extra === 0)); cur = evaluate(assign); }

    for (let sweep = 0; sweep < 4; sweep++) {
      let changed = false;
      for (let i = 0; i < assign.length; i++) {
        for (let j = 0; j < info[i].length; j++) {
          if (j === assign[i]) continue;
          const trial = assign.slice();
          trial[i] = j;
          const r = evaluate(trial);
          if (fits(r) && r.value > cur.value + 1e-6) { assign = trial; cur = r; changed = true; }
        }
      }
      if (!changed) break;
    }

    const chosen = cur.legs;
    const km = chosen.reduce((s, c) => s + c.st.km, 0);
    return {
      chosen,
      spurs: cur.spurs, // spurs[k] belongs to stop k
      stats: {
        km,
        greenPct: km ? chosen.reduce((s, c) => s + c.st.greenKm, 0) / km : 0,
        retracedKm: chosen.reduce((s, c) => s + c.st.overlapKm, 0),
        quietLegs: chosen.filter(c => c.o.source !== 'osrm').length,
        curvy: km ? chosen.reduce((s, c) => s + c.st.curvy * c.st.km, 0) / km : 0,
      },
    };
  }

  // Out-and-back at each stop: km of the way out that re-drives the way in.
  // legCoords[i] is the geometry of leg i; result[k] belongs to stop k (between leg k and k+1).
  function spurKms(legCoords) {
    const out = [];
    for (let i = 1; i < legCoords.length; i++) {
      const cells = addCells(sampleLine(legCoords[i - 1], SAMPLE), new Set());
      out.push(overlapKm(sampleLine(legCoords[i], SAMPLE), cells));
    }
    return out;
  }

  // Where a dead-end detour leaves the through road: walk back along the way in
  // until it stops coinciding with the way out. Returns [lon, lat] or null.
  function spurJunction(inCoords, outCoords) {
    const outCells = addCells(sampleLine(outCoords, SAMPLE), new Set());
    const s = sampleLine(inCoords, SAMPLE);
    const near = p => {
      const [cx, cy] = cellOf(p);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (outCells.has(`${cx + dx}:${cy + dy}`)) return true;
      return false;
    };
    for (let i = s.length - 1; i >= 0; i--) if (!near(s[i])) return s[Math.min(i + 1, s.length - 1)];
    return null;
  }

  function encodePolyline6(coords) {
    let out = '', pLat = 0, pLon = 0;
    const enc = v => {
      v = v < 0 ? ~(v << 1) : v << 1;
      let s = '';
      while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
      return s + String.fromCharCode(v + 63);
    };
    for (const [lon, lat] of coords) {
      const la = Math.round(lat * 1e6), lo = Math.round(lon * 1e6);
      out += enc(la - pLat) + enc(lo - pLon);
      pLat = la; pLon = lo;
    }
    return out;
  }

  // km of a single route that re-drives road it already used at least `gapM`
  // earlier (out-and-backs, or coming home the way you went).
  function selfOverlapKm(coords, gapM = 600) {
    const s = sampleLine(coords, SAMPLE);
    const first = new Map();
    const gap = Math.round(gapM / SAMPLE);
    let n = 0;
    s.forEach((p, i) => {
      const [x, y] = cellOf(p);
      let hit = false;
      for (let dx = -1; dx <= 1 && !hit; dx++) for (let dy = -1; dy <= 1 && !hit; dy++) {
        const j = first.get((x + dx) + ':' + (y + dy));
        if (j != null && j <= i - gap) hit = true;
      }
      if (hit) n++;
      const k = x + ':' + y;
      if (!first.has(k)) first.set(k, i);
    });
    return (n * SAMPLE) / 1000;
  }

  // Stitch chosen legs into one route object (OSRM-like shape the UI understands).
  function combine(chosen) {
    const coords = [];
    chosen.forEach((c, i) => {
      const pts = c.o.coords;
      for (let j = i === 0 ? 0 : 1; j < pts.length; j++) coords.push(pts[j]);
    });
    return {
      geometry: { type: 'LineString', coordinates: coords },
      legs: chosen.map(c => c.o.leg),
      duration: chosen.reduce((s, c) => s + c.o.duration, 0),
      distance: chosen.reduce((s, c) => s + c.o.distance, 0),
    };
  }

  // Corridor sample points for a set of lines, skipping areas already fetched.
  // Returns { pts, keys }: mark `keys` as covered only once the query succeeds.
  function corridorPoints(lines, covered, maxPoints = 450) {
    let pts = [];
    const keys = new Set();
    for (const coords of lines) {
      for (const p of sampleLine(coords, 200)) {
        const key = Math.round(p[0] / 0.002) + ':' + Math.round(p[1] / 0.002);
        if (covered.has(key) || keys.has(key)) continue;
        keys.add(key);
        pts.push(p);
      }
    }
    if (pts.length > maxPoints) {
      const step = Math.ceil(pts.length / maxPoints);
      pts = pts.filter((_, i) => i % step === 0);
    }
    return { pts, keys };
  }

  // ---------- scoring a whole drive ----------
  const CLASS_GROUP = {
    motorway: 'highway', trunk: 'highway', primary: 'main',
    secondary: 'small', tertiary: 'small', unclassified: 'small',
  }; // everything else (residential, service, …) is 'local'
  function kmInBox(coords, bb) {
    const [w, s, e, n] = bb;
    const isIn = ([x, y]) => x >= w && x <= e && y >= s && y <= n;
    let m = 0;
    for (let i = 1; i < coords.length; i++) {
      if (isIn(coords[i]) && isIn(coords[i - 1])) m += distM(coords[i - 1], coords[i]);
    }
    return m / 1000;
  }
  // Score one candidate route. Green and small-road km earn points; highway km,
  // re-driven road and (for one-way trips) extra minutes cost points.
  function scoreDrive(c, { style, fastDur, round, areas, avoid = {}, overlooks = [], byways = null }, greenIndex) {
    const o = c.o;
    const km = o.distance / 1000;
    const mix = { highway: 0, main: 0, small: 0, local: 0 };
    if (c.classes) {
      const total = Object.values(c.classes).reduce((s, v) => s + v, 0) || 1;
      for (const [k, v] of Object.entries(c.classes)) mix[CLASS_GROUP[k] || 'local'] += (v / total) * km;
    } else {
      // Before road classes arrive: motorway flags if we have them, else guess from speed.
      const avg = (o.distance / Math.max(o.duration, 1)) * 3.6;
      mix.highway = o.hwKm != null ? o.hwKm : km * Math.min(1, Math.max(0, (avg - 70) / 30));
      mix.main = km - mix.highway;
    }
    const st = legStats(o.coords, greenIndex.hasData ? greenIndex : null, null);
    const greenKm = greenIndex.hasData ? st.greenKm
      : Math.min(km, areas.reduce((s, a) => s + kmInBox(o.coords, a.bb), 0) * 0.8);
    const retracedKm = selfOverlapKm(o.coords);
    if (o.seenFrom !== overlooks) { o.seen = overlooksBeside(o.coords, overlooks); o.seenFrom = overlooks; }
    if (o.onFrom !== byways) { o.on = byways ? byways.along(o.coords) : []; o.onFrom = byways; }
    // A highway often runs right beside the old scenic road: its km can't count as byway.
    const onKm = o.on.reduce((s, b) => s + b.km, 0);
    const real = onKm ? Math.min(1, Math.max(0, km - mix.highway) / onKm) : 0;
    const on = o.on.map(b => ({ ...b, km: b.km * real })).filter(b => b.km >= 0.6);
    const bywayPts = on.reduce((s, b) => s + b.km * (b.scenic ? 1 : 0.5), 0);
    if (o.loopKm == null) o.loopKm = loopKm(o.coords);
    const looped = round ? 0 : o.loopKm;
    const extraMin = round ? 0 : Math.max(0, o.duration - fastDur) / 60;
    const w = style || { timeWeight: 1e6, quietWeight: 0, hwWeight: 0 };
    // A loop is driven for its own sake: greenery counts double, and busy
    // town arterials (which a loop from a city mostly is otherwise) count little.
    const gW = round ? 2 : 1, mainW = round ? 0.1 : 0.25, localW = round ? 0 : 0.1;
    const value = greenKm * gW + mix.small * 0.6 + mix.main * mainW + mix.local * localW + km * st.curvy * w.quietWeight
      - mix.highway * w.hwWeight - retracedKm * 3 - extraMin * w.timeWeight
      // An overlook is worth about 2 km of woods, a km of scenic byway 1 (historic: half).
      // A loop costs all it could earn.
      + (style ? o.seen.length * 2 + bywayPts - looped * 2 : 0)
      // Things you asked to avoid: heavy enough that such a road wins only when nothing else fits.
      - (avoid.unpaved ? (o.unpavedKm || 0) * 8 : 0) - (avoid.tolls && o.tollKm ? 10 + o.tollKm * 4 : 0);
    c.stats = {
      km, mix, greenKm, greenPct: km ? greenKm / km : 0, hasGreen: greenIndex.hasData || areas.length > 0,
      hwKm: mix.highway, classesKnown: !!c.classes, unpavedKm: o.unpavedKm, tollKm: o.tollKm,
      loopKm: looped, overlooks: o.seen.map(v => v.name),
      byways: on.map(({ name, km: k }) => ({ name, km: k })), retracedKm, curvy: st.curvy, spurs: [],
    };
    return { value };
  }

  // ---------- overlooks: roads people stop to look from ----------
  // Overlooks right beside the road, counted once per 500 m of driving so a
  // cluster at one car park is one view. Scenic parkways have 2-4 per 10 km;
  // ordinary roads and highways have none.
  function overlooksBeside(coords, spots, withinM = 150) {
    if (!spots || !spots.length || coords.length < 2) return [];
    const s = sampleLine(coords, 50);
    const hits = [];
    for (const v of spots) {
      let best = withinM, at = -1;
      for (let i = 0; i < s.length; i++) {
        if (Math.abs(s[i][1] - v.lat) > 0.002) continue; // over 200 m away
        const d = distM(s[i], [v.lon, v.lat]);
        if (d < best) { best = d; at = i; }
      }
      if (at >= 0) hits.push({ v, at });
    }
    hits.sort((a, b) => a.at - b.at);
    const out = [];
    let last = -Infinity;
    for (const h of hits) if (h.at - last >= 10) { out.push(h.v); last = h.at; }
    return out;
  }

  // ---------- designated scenic byways ----------
  // The byways of data/byways.json near a trip, ready for fast "am I on one?" checks.
  const B_CELL = 0.004;
  const BYWAY_M = 70; // the stored lines are within ~45 m of the road
  class BywayIndex {
    constructor(byways, box) { // box: { west, south, east, north }
      this.cells = new Map();
      this.byways = [];
      const pad = 0.01;
      const inBox = ([x, y]) => x > box.west - pad && x < box.east + pad && y > box.south - pad && y < box.north + pad;
      for (const b of byways) {
        const [w, s, e, n] = b.bbox;
        if (w > box.east || e < box.west || s > box.north || n < box.south) continue;
        const spots = [];
        let any = false;
        for (const str of b.lines) {
          const line = decodePolyline5(str);
          let since = Infinity;
          for (let i = 1; i < line.length; i++) {
            const p = line[i - 1], q = line[i];
            const d = distM(p, q), steps = Math.max(1, Math.ceil(d / 250));
            const keys = new Set();
            for (let k = 0; k <= steps; k++) {
              const pt = [p[0] + ((q[0] - p[0]) * k) / steps, p[1] + ((q[1] - p[1]) * k) / steps];
              // Points to aim at, about every 2.5 km.
              if (k) since += d / steps;
              if (since > 2500 && inBox(pt)) { spots.push({ lon: pt[0], lat: pt[1], name: b.name }); since = 0; }
              if (inBox(pt)) keys.add(`${Math.floor(pt[0] / B_CELL)}:${Math.floor(pt[1] / B_CELL)}`);
            }
            for (const key of keys) {
              if (!this.cells.has(key)) this.cells.set(key, []);
              this.cells.get(key).push([p, q, this.byways.length]);
              any = true;
            }
          }
        }
        if (any) this.byways.push({ name: b.name, scenic: b.scenic, spots });
      }
    }

    at(p) { // -> number of the byway this point is on, or -1
      const cx = Math.floor(p[0] / B_CELL), cy = Math.floor(p[1] / B_CELL);
      const k = Math.cos(p[1] * rad);
      let best = BYWAY_M, found = -1;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const [a, b, n] of this.cells.get(`${cx + dx}:${cy + dy}`) || []) {
          const vx = (b[0] - a[0]) * k, vy = b[1] - a[1], wx = (p[0] - a[0]) * k, wy = p[1] - a[1];
          const len2 = vx * vx + vy * vy;
          const t = len2 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2)) : 0;
          const d = Math.hypot(wx - t * vx, wy - t * vy) * rad * R;
          if (d < best) { best = d; found = n; }
        }
      }
      return found;
    }

    // km of a route on each byway: [{ name, scenic, km }], longest first.
    // Runs under 600 m are only crossings.
    along(coords) {
      if (!this.byways.length) return [];
      const km = new Map();
      let cur = -1, run = 0;
      const close = () => { if (cur >= 0 && run >= 6) km.set(cur, (km.get(cur) || 0) + run / 10); };
      for (const p of sampleLine(coords, 100)) {
        const n = this.at(p);
        if (n === cur) { run++; continue; }
        close();
        cur = n; run = 1;
      }
      close();
      return [...km].map(([n, v]) => ({ name: this.byways[n].name, scenic: this.byways[n].scenic, km: v })).sort((a, b) => b.km - a.km);
    }

    // Each byway as a chain of points, for overlookAims.
    chains() {
      return this.byways.filter(b => b.spots.length > 1).map(b => {
        const step = Math.ceil(b.spots.length / 40);
        return { spots: b.spots.filter((_, i) => i % step === 0), worth: b.scenic ? 1 : 0.5 };
      });
    }
  }

  // Chains of three or more overlooks, each within `linkM` of the next: the mark
  // of a scenic drive. -> [{ count, spots, ends }], ends = the two furthest apart.
  function overlookChains(spots, linkM = 3500) {
    const left = new Set(spots), chains = [];
    const d = (a, b) => distM([a.lon, a.lat], [b.lon, b.lat]);
    while (left.size) {
      const chain = [left.values().next().value];
      left.delete(chain[0]);
      for (let i = 0; i < chain.length; i++) {
        for (const v of [...left]) if (d(chain[i], v) <= linkM) { chain.push(v); left.delete(v); }
      }
      if (chain.length < 3) continue;
      const far = from => chain.reduce((m, v) => (d(from, v) > d(from, m) ? v : m), from);
      const a = far(chain[0]);
      chains.push({ count: chain.length, spots: chain, ends: [a, far(a)] });
    }
    return chains;
  }

  // Where to join and leave each chain (up to `max` pairs, in driving order):
  // the longest stretch of it that fits the time. For a round trip the two ends
  // should lie in different directions, so the way home isn't the way out.
  function overlookAims(chains, start, end, { speed, budget, round, max = 3 }) {
    const d = (a, b) => distM([a.lon, a.lat], [b.lon, b.lat]);
    const brg = v => bearing([start.lon, start.lat], [v.lon, v.lat]);
    const found = [];
    for (const { spots, worth = 1 } of chains) {
      let best = null;
      for (const a of spots) for (const b of spots) {
        if (a === b) continue;
        const along = d(a, b);
        const reach = d(start, a) + d(b, end);
        // Scenic roads are rarely driven faster than about 70 km/h.
        const est = (reach / speed + along / Math.min(speed, 19)) * 1.35;
        if (est > budget * 0.95) continue;
        let turn = Math.abs(brg(a) - brg(b));
        if (turn > 180) turn = 360 - turn;
        // Metres of scenic road less metres getting to and from it, so staying on
        // past the best turning for the destination never pays.
        const value = worth * along * (round ? Math.min(1, turn / 60) : 1) - 1.5 * reach;
        if (!best || value > best.value) best = { value, pair: [a, b], spots };
      }
      if (best) found.push(best);
    }
    // The overlooks of a byway and the byway itself often give the same stretch: keep one.
    const out = [];
    for (const { pair, spots } of found.sort((x, y) => y.value - x.value)) {
      const same = out.some(([a, b]) => (d(a, pair[0]) < 4000 && d(b, pair[1]) < 4000) || (d(a, pair[1]) < 4000 && d(b, pair[0]) < 4000));
      if (!same) out.push(Object.assign(pair, { inner: innerAims(spots, pair) }));
      if (out.length >= max) break;
    }
    return out;
  }

  // The same stretch aimed at from further inside: a quarter in from each end.
  // Parkways have few exits, and a point just past one forces a drive to the next.
  function innerAims(spots, [a, b]) {
    const at = f => {
      const p = [a.lon + (b.lon - a.lon) * f, a.lat + (b.lat - a.lat) * f];
      return spots.reduce((m, v) => (distM([v.lon, v.lat], p) < distM([m.lon, m.lat], p) ? v : m));
    };
    const p = at(0.25), q = at(0.75);
    return p === q ? [p] : [p, q];
  }

  // Drives a real share of itself twice.
  const doublesBack = st => st.retracedKm > Math.max(2, st.km * 0.1);

  // For a loop that comes home the way it went: where it turns round (the point
  // furthest from the start) and points along the way out, for the way home to
  // keep off. The first km or so is left free: there may be one road to the door.
  function wayOut(coords, max = 40) {
    let far = 0, best = -1;
    coords.forEach((c, i) => { const d = distM(coords[0], c); if (d > best) { best = d; far = i; } });
    const s = sampleLine(coords.slice(0, far + 1), 100).slice(12, -2);
    const step = Math.max(5, Math.ceil(s.length / max));
    return {
      turn: { lon: coords[far][0], lat: coords[far][1] },
      keepOff: s.filter((_, i) => i % step === 0).map(([lon, lat]) => ({ lon, lat })),
    };
  }

  // Two routes driven one after the other, as a single option.
  function joinOptions(a, b) {
    const sum = k => (a[k] == null || b[k] == null ? undefined : a[k] + b[k]);
    const steps = [...(a.leg.steps || []).filter(s => s.maneuver.type !== 'arrive'), ...(b.leg.steps || [])];
    const duration = a.duration + b.duration, distance = a.distance + b.distance;
    return {
      source: a.source, coords: [...a.coords, ...b.coords.slice(1)], duration, distance,
      hwKm: sum('hwKm'), tollKm: sum('tollKm'), unpavedKm: sum('unpavedKm'),
      via: [...new Set([...(a.via || []), ...(b.via || [])])].slice(0, 2),
      roads: a.roads && b.roads ? {
        km: Object.fromEntries([...new Set([...Object.keys(a.roads.km), ...Object.keys(b.roads.km)])].map(k => [k, (a.roads.km[k] || 0) + (b.roads.km[k] || 0)])),
        unpavedKm: a.roads.unpavedKm + b.roads.unpavedKm, tollKm: a.roads.tollKm + b.roads.tollKm,
      } : undefined,
      leg: { duration, distance, steps },
    };
  }

  // km spent in closed loops: leaving a place and coming back to it. On a trip
  // to somewhere else that is a detour to nowhere (loops under 600 m, like
  // motorway ramps, don't count).
  function loopKm(coords, gapM = 600) {
    const s = sampleLine(coords, SAMPLE);
    const first = new Map(), gap = Math.round(gapM / SAMPLE);
    let n = 0, done = 0;
    s.forEach((p, i) => {
      const [x, y] = cellOf(p);
      let j = Infinity;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const k = first.get(`${x + dx}:${y + dy}`);
        if (k != null && k < j) j = k;
      }
      if (j <= i - gap) { n += i - Math.max(j, done); done = i; }
      if (!first.has(`${x}:${y}`)) first.set(`${x}:${y}`, i);
    });
    return (n * SAMPLE) / 1000;
  }

  // ---------- handing the route to another map app ----------
  // Points that hold another router to this route: n of them, evenly spaced by
  // vertex. Vertices bunch up on winding roads, which is where a router is most
  // tempted to cut across, so this beats spacing by distance.
  function spacedPoints(coords, n) {
    const out = [];
    for (let k = 1; k <= n; k++) {
      const [lon, lat] = coords[Math.round((k / (n + 1)) * (coords.length - 1))];
      out.push({ lat, lon });
    }
    return out;
  }

  // Where along `s` (25 m samples of our route) each point falls, in order.
  function placeAlong(s, pts) {
    let from = 0;
    return pts.map(p => {
      let best = from, bestD = Infinity;
      for (let i = from; i < s.length; i++) {
        const d = distM(s[i], [+p.lon, +p.lat]);
        if (d < bestD) { bestD = d; best = i; }
      }
      from = best;
      return { i: best, lat: +p.lat, lon: +p.lon };
    });
  }

  // Stretches of our route (sample ranges, 300 m or longer) that `driven` misses.
  function strays(s, driven) {
    const cells = addCells(sampleLine(driven, SAMPLE), new Set());
    const runs = [];
    let a = -1;
    for (let i = 0; i <= s.length; i++) {
      const off = i < s.length && !overlapKm([s[i]], cells);
      if (off && a < 0) a = i;
      if (!off && a >= 0) { if (i - a >= 12) runs.push([a, i]); a = -1; }
    }
    return runs;
  }

  // Waypoints for another map app. Starts with a few spaced points, asks a real
  // router what it would drive through them (`routeVia(points)` -> coords), and
  // adds a point in each stretch it strays from. Stops are always kept, in order.
  // Returns { points, kept } for the best set seen; kept is the share of our
  // route that the router stays on.
  async function handoffPoints(coords, stops, routeVia, { max = 9, rounds = 3, spacedKm = 8 } = {}) {
    const s = sampleLine(coords, SAMPLE);
    const plain = list => list.map(({ lat, lon }) => ({ lat, lon }));
    let pts = placeAlong(s, stops.slice(0, max));
    const add = extra => {
      const fresh = extra.filter(g => pts.every(x => Math.abs(x.i - g.i) * SAMPLE > 300)).slice(0, max - pts.length);
      pts = [...pts, ...fresh].sort((x, y) => x.i - y.i);
      return fresh.length;
    };
    const km = (s.length * SAMPLE) / 1000;
    add(placeAlong(s, spacedPoints(coords, Math.min(5, Math.floor(km / spacedKm), max - pts.length))));
    let best = null;
    for (let round = 0; round < rounds; round++) {
      const driven = await routeVia(plain(pts));
      const runs = strays(s, driven);
      const kept = 1 - runs.reduce((n, [a, b]) => n + b - a, 0) / s.length;
      if (!best || kept > best.kept) best = { points: plain(pts), kept };
      if (!runs.length || pts.length >= max) break;
      runs.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]));
      if (!add(runs.map(([a, b]) => { const i = (a + b) >> 1; return { i, lon: s[i][0], lat: s[i][1] }; }))) break;
    }
    return best;
  }

  const api = {
    kmInBox, scoreDrive, spacedPoints, handoffPoints, BywayIndex, overlooksBeside, overlookChains, overlookAims, doublesBack, wayOut, joinOptions, loopKm,
    distM, lineLengthM, sampleLine, decodePolyline6, overlapKm, addCells,
    GreenIndex, buildCorridorQuery, legStats, greenRuns, selfOverlapKm, encodePolyline6, spurJunction, spurKms, turnDegPerKm, curviness, chooseLegs, combine, corridorPoints,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Roads = api;
})(typeof window !== 'undefined' ? window : globalThis);
