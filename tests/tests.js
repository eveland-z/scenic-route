// Checks for the pure route logic. Open tests/index.html; nothing here uses the network.
(async function () {
  const R = Roads, P = Planner;
  const results = [];
  const queue = [];
  const test = (name, fn) => queue.push([name, fn]);
  const ok = (v, msg) => { if (!v) throw new Error(msg || 'expected true'); };
  const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, `${msg || ''} got ${a}, wanted ${b} ± ${tol}`);

  // A small flat world: metres east/north of a point near Asheville.
  const at = (x, y) => [-82.5 + x / (111195 * Math.cos((35.5 * Math.PI) / 180)), 35.5 + y / 111195];
  const line = (...pts) => pts.map(p => at(...p));
  const straight = line([0, 0], [20000, 0]);
  const north = line([0, 0], [4000, 0], [4000, 5000], [16000, 5000], [16000, 0], [20000, 0]);
  const drive = (coords, classes, min) => {
    const distance = R.lineLengthM(coords);
    return { o: { coords, distance, duration: min * 60 }, classes, vias: [], through: [] };
  };
  const SCENIC = { useHighways: 0, timeWeight: 0.1, quietWeight: 0.35, hwWeight: 2.5 };
  const wood = (x0, y0, x1, y1) => {
    const g = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(p => { const [lon, lat] = at(...p); return { lon, lat }; });
    return { elements: [{ type: 'way', id: 1, tags: { natural: 'wood' }, geometry: g }] };
  };
  const quiet = R.decodePolyline6(FIXTURES.quiet.shape);

  test('recorded route: decoded length matches the router', () => near(R.lineLengthM(quiet), FIXTURES.quiet.distance, 400));
  test('polyline encoding survives a round trip', () => {
    const back = R.decodePolyline6(R.encodePolyline6(quiet));
    ok(back.length === quiet.length && back.every((p, i) => R.distM(p, quiet[i]) < 0.5));
  });

  // --- scoring ---
  const none = new R.GreenIndex();
  const ctx = { style: SCENIC, fastDur: 15 * 60, round: false, areas: [] };
  test('scenic: a small road beats the highway', () => {
    const hw = R.scoreDrive(drive(straight, { motorway: 20 }, 15), ctx, none).value;
    ok(R.scoreDrive(drive(north, { secondary: 30 }, 30), ctx, none).value > hw);
  });
  test('scoring reports highway km', () => {
    const c = drive(straight, { motorway: 5, secondary: 15 }, 15);
    R.scoreDrive(c, ctx, none);
    near(c.stats.hwKm, 5, 0.1);
  });
  test('greenery: the wooded road scores higher', () => {
    const g = new R.GreenIndex();
    g.addOverpass(wood(3500, 4000, 16500, 6000));
    const c = drive(north, { secondary: 30 }, 30);
    const plain = R.scoreDrive(drive(north, { secondary: 30 }, 30), ctx, none).value;
    ok(R.scoreDrive(c, ctx, g).value > plain + 8);
    near(c.stats.greenPct, 14 / 30, 0.05, 'green share');
  });
  test('fastest style: only time counts', () => {
    const f = { ...ctx, style: null };
    ok(R.scoreDrive(drive(straight, { motorway: 20 }, 15), f, none).value > R.scoreDrive(drive(north, { secondary: 30 }, 30), f, none).value);
  });
  test('backtracking is measured and costs points', () => {
    const outBack = line([0, 0], [10000, 0], [0, 0]);
    near(R.selfOverlapKm(outBack), 10, 0.8);
    near(R.selfOverlapKm(north), 0, 0.1);
  });
  test('recorded route does not double back', () => ok(R.selfOverlapKm(quiet) < 1));
  test('winding: hills score above a straight line', () => ok(R.curviness(quiet) > R.curviness(straight) + 0.1));

  // --- handing off to Google Maps ---
  // A pretend router: straight lines between the points it is given.
  let asked = [];
  const router = (from, to) => async pts => { asked.push(pts.length); return [from, ...pts.map(p => [p.lon, p.lat]), to]; };
  const ends = c => [c[0], c[c.length - 1]];
  test('handoff: a route the router already drives needs no repair', async () => {
    asked = [];
    const h = await R.handoffPoints(straight, [], router(...ends(straight)));
    ok(asked.length === 1 && h.kept === 1, `${asked.length} requests, kept ${h.kept}`);
  });
  test('handoff: adds points where the router strays', async () => {
    asked = [];
    const one = await R.handoffPoints(quiet, [], router(...ends(quiet)), { rounds: 1 });
    const h = await R.handoffPoints(quiet, [], router(...ends(quiet)));
    ok(h.points.length > one.points.length && h.kept > one.kept, `${one.kept} -> ${h.kept}`);
    ok(h.points.length <= 9);
  });
  test('handoff: points follow the driving order', async () => {
    const h = await R.handoffPoints(quiet, [], router(...ends(quiet)));
    const s = R.sampleLine(quiet, 25);
    const pos = h.points.map(p => s.findIndex(x => R.distM(x, [p.lon, p.lat]) < 20));
    ok(pos.every((x, k) => x >= 0 && (!k || x > pos[k - 1])), pos.join(' '));
  });
  test('handoff: stops are all kept, in order, within the limit', async () => {
    const stops = [at(6000, 5000), at(14000, 5000)].map(([lon, lat]) => ({ lon, lat, name: 'x' }));
    const { points } = await R.handoffPoints(north, stops, router(...ends(north)));
    const pos = stops.map(s => points.findIndex(x => x.lat === s.lat && x.lon === s.lon));
    ok(points.length <= 9 && points.length > 2 && pos[0] >= 0 && pos[1] > pos[0], pos.join());
  });
  test('handoff: more stops than the limit keeps the first ones', async () => {
    const stops = Array.from({ length: 12 }, (_, k) => { const [lon, lat] = at(1000 + k * 1500, 0); return { lon, lat }; });
    const { points } = await R.handoffPoints(straight, stops, router(...ends(straight)));
    ok(points.length === 9 && points[8].lon === stops[8].lon);
  });

  // --- overlooks and loops ---
  const spot = (x, y, name) => { const [lon, lat] = at(x, y); return { lon, lat, name }; };
  test('overlooks: only those beside the road count, one per 500 m', () => {
    const seen = R.overlooksBeside(straight, [spot(9000, 60, 'b'), spot(3000, -80, 'a'), spot(9100, 40, 'b2'), spot(12000, 900, 'far')]);
    ok(seen.map(v => v.name).join() === 'a,b', seen.map(v => v.name).join());
  });
  test('overlooks: a chain is found with its two ends; strays are ignored', () => {
    const chain = [0, 2000, 4000, 6000].map(x => spot(x, 0, 'c' + x));
    const out = R.overlookChains([chain[2], spot(40000, 0, 's'), chain[0], chain[3], chain[1]]);
    ok(out.length === 1 && out[0].count === 4);
    ok(out[0].ends.map(e => e.name).sort().join() === 'c0,c6000');
  });
  test('overlooks: a round trip joins and leaves the ridge in different directions', () => {
    const [lon, lat] = at(0, 0), home = { lon, lat };
    const ridge = Array.from({ length: 13 }, (_, k) => spot(-12000 + k * 2000, 9000, 'r' + k));
    const [[a, b]] = R.overlookAims([{ spots: ridge }], home, home, { speed: 14, budget: 7200, round: true });
    ok(Math.abs(a.lon - b.lon) * 90000 > 12000, 'ends too close together');
    const tight = R.overlookAims([{ spots: ridge }], home, home, { speed: 14, budget: 3000, round: true });
    ok(tight.length && R.distM([tight[0][0].lon, tight[0][0].lat], [tight[0][1].lon, tight[0][1].lat]) < R.distM([a.lon, a.lat], [b.lon, b.lat]), 'less time, shorter stretch');
    ok(!R.overlookAims([{ spots: ridge }], home, home, { speed: 14, budget: 900, round: true }).length, 'no time, no detour');
  });
  test('way home: turns at the far end and keeps off the way out, but not at the door', () => {
    const { turn, keepOff } = R.wayOut(line([0, 0], [15000, 0], [0, 0]));
    near(R.distM([turn.lon, turn.lat], at(15000, 0)), 0, 1);
    ok(keepOff.length >= 20 && keepOff.length <= 45, String(keepOff.length));
    ok(keepOff.every(p => R.distM([p.lon, p.lat], at(0, 0)) > 1000));
  });
  test('way home: two halves join into one route', () => {
    const half = (c, name) => ({ source: 'valhalla', coords: c, duration: 600, distance: 8000, hwKm: 1, tollKm: 0, unpavedKm: 0.5, via: [name], leg: { steps: [{ maneuver: { type: 'turn' } }, { maneuver: { type: 'arrive' } }] } });
    const j = R.joinOptions(half(line([0, 0], [8000, 0]), 'A'), half(line([8000, 0], [0, 0]), 'B'));
    ok(j.coords.length === 3 && j.duration === 1200 && j.unpavedKm === 1 && j.leg.steps.length === 3 && j.via.join() === 'A,B');
  });
  test('doubling back is judged by share of the drive', () => {
    ok(R.doublesBack({ km: 112, retracedKm: 56 }) && !R.doublesBack({ km: 80, retracedKm: 3 }));
  });
  test('overlooks: earn points on scenic, not on fastest', () => {
    const o = [spot(5000, 5000, 'x'), spot(9000, 5000, 'y')];
    const v = (style, overlooks) => R.scoreDrive(drive(north, { secondary: 30 }, 30), { ...ctx, style, overlooks }, none).value;
    near(v(SCENIC, o) - v(SCENIC, []), 4, 0.01);
    near(v(null, o) - v(null, []), 0, 0.01);
  });
  const withLoop = line([0, 0], [8000, 0], [8000, 3000], [4000, 3000], [4000, 1000], [8000, 0], [20000, 0]) /* 13.1 km loop */;
  test('loops: a detour back to the same spot is measured; a normal route has none', () => {
    near(R.loopKm(withLoop), 13.1, 1);
    near(R.loopKm(north), 0, 0.1);
    ok(R.loopKm(quiet) < 1.5, `recorded route ${R.loopKm(quiet)}`);
  });
  test('loops: a loop through woods does not beat going straight on', () => {
    const g = new R.GreenIndex();
    g.addOverpass(wood(3900, 900, 8100, 4000));
    const v = (c, round) => R.scoreDrive(drive(c, { secondary: 20 }, 20), { ...ctx, round }, g).value;
    ok(v(withLoop, false) < v(straight, false), `${v(withLoop, false)} vs ${v(straight, false)}`);
    ok(v(withLoop, true) > v(straight, true), 'a round trip may loop');
  });

  // --- colouring the line ---
  test('colouring: woods are found where they are', () => {
    const g = new R.GreenIndex();
    g.addOverpass(wood(5000, -1000, 12000, 1000));
    const runs = R.greenRuns(straight, g);
    ok(runs.map(r => r.level).join() === '0,2,0', runs.map(r => r.level).join());
    near(R.lineLengthM(runs[1].coords), 7000, 250);
  });
  test('colouring: stretches join up and cover the whole route', () => {
    const g = new R.GreenIndex();
    g.addOverpass(wood(5000, 4000, 9000, 6000));
    const runs = R.greenRuns(north, g);
    near(runs.reduce((s, r) => s + R.lineLengthM(r.coords), 0), R.lineLengthM(north), 1);
    ok(runs.every((r, i) => !i || R.distM(runs[i - 1].coords[runs[i - 1].coords.length - 1], r.coords[0]) < 0.01));
  });
  test('colouring: a 100 m copse does not split the line', () => {
    const g = new R.GreenIndex();
    g.addOverpass(wood(5000, -500, 5100, 500));
    ok(R.greenRuns(straight, g).length === 1);
  });

  // --- avoiding gravel and tolls ---
  test('avoid: gravel and tolls lose only when you ask', () => {
    const mk = extra => { const c = drive(north, { secondary: 30 }, 30); Object.assign(c.o, extra); return c; };
    const v = (c, avoid) => R.scoreDrive(c, { ...ctx, avoid }, none).value;
    ok(v(mk({ unpavedKm: 5 })) === v(mk({})));
    ok(v(mk({ unpavedKm: 5 }), { unpaved: true }) < v(mk({}), { unpaved: true }) - 30);
    ok(v(mk({ tollKm: 1 }), { tolls: true }) < v(mk({}), { tolls: true }) - 10);
  });

  // --- saved drives ---
  test('saved drive: comes back the same', () => {
    const step = { text: 'Turn left', icon: 'left', distance: 100, duration: 9, geometry: { big: 'x'.repeat(999) }, maneuver: { type: 'turn', location: quiet[5] } };
    const p = {
      drive: true, mode: 'driving', roads: 'scenic', budget: 5400, start: { lat: 1, lon: 2, name: 'A' }, end: { lat: 3, lon: 4, name: 'B' }, stops: [],
      depart: new Date(), driveCands: ['big'], roadStats: { km: 48, greenPct: 0.4 },
      route: { geometry: { type: 'LineString', coordinates: quiet }, duration: 3000, distance: 48000, legs: [{ duration: 3000, distance: 48000, steps: [step] }], handoff: { points: [{ lat: 1, lon: 2 }], kept: 1 } },
      direct: { geometry: { type: 'LineString', coordinates: straight }, duration: 2000, distance: 20000 },
    };
    const text = JSON.stringify(Drives.pack(p, [{ level: 2, coords: quiet }]));
    ok(text.length < 40000 && !text.includes('xxx'), `${text.length} bytes`);
    const q = Drives.unpack(JSON.parse(text));
    const cs = q.route.geometry.coordinates;
    ok(cs.length === quiet.length && cs.every((c, i) => R.distM(c, quiet[i]) < 0.5));
    ok(q.route.legs[0].steps[0].text === 'Turn left' && q.route.handoff.points.length === 1);
    ok(q.route.savedRuns[0].level === 2 && q.direct.duration === 2000 && q.end.name === 'B' && q.stops.length === 0);
  });

  // --- choosing stops ---
  test('stop order: the best order is found', () => {
    const x = [0, 10, 6, 2, 8]; // start, end, three stops
    const best = P.optimizeOrder([0, 2, 3, 4, 1], (i, j) => Math.abs(x[i] - x[j]));
    ok(best.cost === 10 && best.order.join() === '0,3,2,4,1', best.order.join());
  });

  for (const [name, fn] of queue) {
    try { await fn(); results.push([name]); } catch (e) { results.push([name, e.message]); }
  }
  const bad = results.filter(r => r[1]);
  const title = bad.length ? `${bad.length} of ${results.length} tests FAILED` : `All ${results.length} tests passed`;
  document.title = title;
  document.getElementById('sum').textContent = title;
  for (const [name, err] of results) {
    const li = document.createElement('li');
    li.className = err ? 'bad' : 'ok';
    li.textContent = err ? `FAILED ${name}: ${err}` : `ok ${name}`;
    document.getElementById('out').appendChild(li);
  }
})();
