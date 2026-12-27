// The backup router: brouter.de, used when the usual scenic router (Valhalla)
// doesn't answer. Pure helpers: the request's address, and turning the reply
// into the same route options Valhalla gives. No network access here.
(function (root) {
  const Roads = root.Roads;
  const SERVER = 'https://brouter.de/brouter';
  const PROFILE = { driving: 'car-fast', cycling: 'trekking', walking: 'hiking-mountain' };
  const pos = p => `${(+p.lon).toFixed(6)},${(+p.lat).toFixed(6)}`;

  // Same options as Services.quietRoute. alt: 0 the best route, 1-3 an alternative.
  function url(mode, pts, { useHighways = 0.2, avoid = {}, keepOff = [], alt = 0 } = {}) {
    const q = [
      `lonlats=${encodeURIComponent(pts.map(pos).join('|'))}`,
      `profile=${PROFILE[mode]}`, `alternativeidx=${alt}`, 'format=geojson', 'timode=2',
    ];
    if (mode === 'driving') {
      if (useHighways < 0.5) q.push('profile:avoid_motorways=1');
      if (avoid.tolls) q.push('profile:avoid_toll=1');
      if (avoid.unpaved) q.push('profile:avoid_unpaved=1'); // where possible
    }
    // Roads not to use, given as points on them: keep 40 m away.
    if (keepOff.length) q.push(`nogos=${encodeURIComponent(keepOff.slice(0, 45).map(p => `${pos(p)},40`).join('|'))}`);
    return `${SERVER}?${q.join('&')}`;
  }

  // OpenStreetMap road type -> the class names Valhalla uses.
  const CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential'];
  function classOf(tags) {
    const h = (tags.highway || '').replace('_link', '');
    return h === 'living_street' ? 'residential' : CLASSES.includes(h) ? h : 'service_other';
  }
  const isUnpaved = t => /^(unpaved|gravel|fine_gravel|dirt|ground|earth|compacted|grass|sand|mud|pebblestone)$/.test(t.surface || '')
    || (!t.surface && (t.highway === 'track' || /^grade[2-5]$/.test(t.tracktype || '')));

  // Usual car speeds by road type (km/h). BRouter's own times ran 5-68% long on winding
  // roads against Valhalla's on the same ones; these stay within about 18%.
  const KMH = { motorway: 105, trunk: 80, primary: 70, secondary: 62, tertiary: 56, unclassified: 45, residential: 35, service_other: 20 };

  const TURN = {
    2: ['Turn left', 'left'], 3: ['Turn slightly left', 'slight-left'], 4: ['Turn sharp left', 'left'],
    5: ['Turn right', 'right'], 6: ['Turn slightly right', 'slight-right'], 7: ['Turn sharp right', 'right'],
    8: ['Keep left', 'slight-left'], 9: ['Keep right', 'slight-right'],
    10: ['Make a U-turn', 'uturn'], 11: ['Make a U-turn', 'uturn'], 15: ['Make a U-turn', 'uturn'],
    17: ['Take the exit on the left', 'slight-left'], 18: ['Take the exit on the right', 'slight-right'],
  };
  function turnOf([, cmd, exit]) {
    if (cmd === 13 || cmd === 14) return [`At the roundabout, take exit ${Math.abs(exit)}`, 'roundabout'];
    return TURN[cmd]; // none for "continue"
  }

  // One reply -> an array of leg options, split at the points where the trip stops
  // (not at `through` points).
  function trip(data, pts, mode = 'driving') {
    const f = data.features[0], p = f.properties;
    const coords = f.geometry.coordinates.map(c => [c[0], c[1]]);
    const along = [0];
    for (let i = 1; i < coords.length; i++) along.push(along[i - 1] + Roads.distM(coords[i - 1], coords[i]));
    const len = along[along.length - 1] || 1;
    // Road type, surface and tolls of each stretch, with where it ends (m).
    const head = p.messages[0], iD = head.indexOf('Distance'), iT = head.indexOf('WayTags');
    let at = 0;
    const rows = p.messages.slice(1).map(m => {
      const from = at;
      at += +m[iD];
      return { from, to: at, tags: Object.fromEntries(m[iT].split(' ').map(t => t.split('='))) };
    });
    const scale = at ? len / at : 1;

    // Seconds from the start to each point.
    let r = 0, sec = 0;
    const times = mode === 'driving'
      ? along.map((d, i) => {
        while (r < rows.length - 1 && rows[r].to * scale < d) r++;
        if (i) sec += ((d - along[i - 1]) / 1000 / KMH[rows[r] ? classOf(rows[r].tags) : 'secondary']) * 3600;
        return sec;
      })
      : along.map(d => (d / len) * +p['total-time']);

    const cuts = [0];
    pts.slice(1, -1).filter(v => !v.through).forEach(v => {
      let best = Infinity, idx = cuts[cuts.length - 1];
      for (let i = idx; i < coords.length; i++) {
        const d = Roads.distM(coords[i], [+v.lon, +v.lat]);
        if (d < best) { best = d; idx = i; }
      }
      cuts.push(idx);
    });
    cuts.push(coords.length - 1);

    return cuts.slice(1).map((b, k) => {
      const a = cuts[k];
      const part = coords.slice(a, b + 1);
      if (part.length < 2) part.push(part[0]);
      const distance = along[b] - along[a], duration = times[b] - times[a];
      const km = {};
      let unpavedKm = 0, tollKm = 0;
      for (const row of rows) {
        const m = (Math.min(row.to * scale, along[b]) - Math.max(row.from * scale, along[a])) / 1000;
        if (m <= 0) continue;
        km[classOf(row.tags)] = (km[classOf(row.tags)] || 0) + m;
        if (isUnpaved(row.tags)) unpavedKm += m;
        if (row.tags.toll === 'yes') tollKm += m;
      }
      const marks = [{ i: a, text: 'Start', icon: 'depart' }];
      for (const h of p.voicehints || []) {
        const t = h[0] > a && h[0] < b && turnOf(h);
        if (t) marks.push({ i: h[0], text: t[0], icon: t[1] });
      }
      const steps = marks.map((m, j) => {
        const to = j + 1 < marks.length ? marks[j + 1].i : b;
        return {
          text: m.text, icon: m.icon, distance: along[to] - along[m.i], duration: times[to] - times[m.i],
          maneuver: { type: 'turn', location: coords[m.i] },
        };
      });
      steps.push({ text: 'Arrive', icon: 'arrive', distance: 0, duration: 0, maneuver: { type: 'arrive', location: coords[b] } });
      return {
        source: 'brouter', coords: part, hwKm: km.motorway || 0, tollKm, unpavedKm, via: [], duration, distance,
        roads: { km, unpavedKm, tollKm }, // known already: no second request needed
        leg: { duration, distance, steps },
      };
    });
  }

  root.BRouter = { url, trip };
})(typeof window !== 'undefined' ? window : globalThis);
