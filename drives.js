// Turns a planned trip into a small plain object for browser storage, and back.
// Pure logic, no network or DOM.
(function (root) {
  const R = typeof module !== 'undefined' && module.exports ? require('./roads.js') : root.Roads;
  const KEEP = ['drive', 'mode', 'round', 'budget', 'dwell', 'maxStops', 'cats', 'roads', 'allowSpurs', 'wantStops',
    'noUnpaved', 'noTolls', 'start', 'end', 'stops', 'through', 'roadStats'];

  // A direction step without its geometry: what the list shows and nothing else.
  const packStep = s => ({
    text: s.text, icon: s.icon, name: s.name, ref: s.ref, destinations: s.destinations, exits: s.exits,
    distance: s.distance, duration: s.duration,
    maneuver: { type: s.maneuver.type, modifier: s.maneuver.modifier, exit: s.maneuver.exit, location: s.maneuver.location },
  });

  function pack(p, runs) {
    const out = { v: 1 };
    for (const k of KEEP) if (p[k] !== undefined) out[k] = p[k];
    const r = p.route;
    out.route = {
      line: R.encodePolyline6(r.geometry.coordinates), duration: r.duration, distance: r.distance,
      legs: (r.legs || []).map(l => ({ duration: l.duration, distance: l.distance, steps: (l.steps || []).map(packStep) })),
      handoff: r.handoff,
      runs: (runs || []).map(x => [x.level, R.encodePolyline6(x.coords)]),
    };
    out.direct = { line: R.encodePolyline6(p.direct.geometry.coordinates), duration: p.direct.duration, distance: p.direct.distance };
    return JSON.parse(JSON.stringify(out)); // a copy: later edits to the trip don't touch it
  }

  const lineOf = s => ({ type: 'LineString', coordinates: R.decodePolyline6(s) });
  function unpack(d) {
    const p = {};
    for (const k of KEEP) if (d[k] !== undefined) p[k] = d[k];
    p.stops = p.stops || [];
    const { line, runs, ...rest } = d.route;
    p.route = { ...rest, geometry: lineOf(line) };
    if (runs && runs.length) p.route.savedRuns = runs.map(([level, s]) => ({ level, coords: R.decodePolyline6(s) }));
    p.direct = { duration: d.direct.duration, distance: d.direct.distance, geometry: lineOf(d.direct.line), legs: [] };
    // Only the chosen route is kept: no alternatives, nearby spots or travel-time table.
    return { ...p, cands: p.stops.slice(), all: [], matrix: null, spurIds: new Set(), reordered: false };
  }

  const api = { pack, unpack };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Drives = api;
})(typeof window !== 'undefined' ? window : globalThis);
