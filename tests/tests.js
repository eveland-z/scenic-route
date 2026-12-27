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
