# Scenic Route

**Use it now: <https://eveland-z.github.io/scenic-route/>** (computer or phone, nothing to install)

Give it a destination and the time you have, and it plans the most scenic drive there: small roads,
scenic byways, parks and forests, with highways only when there's no other way in your time. It can also
make a round trip, or add stops such as viewpoints, waterfalls and beaches.

![A drive from Asheville to Waynesville along the Blue Ridge Parkway](docs/screenshot.jpg)

No build step, no API keys. Plain HTML/CSS/JS with Leaflet and free
OpenStreetMap-based services.

## Run it on your own computer

You only need this to change the app; otherwise use the [website](https://eveland-z.github.io/scenic-route/).

**On Windows, double-click `Start Scenic Route.bat`.** It serves the folder and opens
<http://localhost:8765> in your browser; keep its window open while you use the app.

Don't open `index.html` directly (a `file://` address): OpenStreetMap blocks map tiles for pages
without a web address ("403 Access blocked"), and location and sharing don't work there. The app
falls back to Esri's street map if that happens, but use the launcher or a server. By hand:

```sh
python -m http.server 8765
```

Then open <http://localhost:8765>.

## Put it on your iPhone home screen

It works as a home-screen app (full screen, its own icon, no Safari bars). In Safari, open
<https://eveland-z.github.io/scenic-route/> → Share → **Add to Home Screen**.

In the home-screen app:
- "Your location" works (HTTPS is required for it).
- **Start in Google Maps** opens the Google Maps app, with up to 9 points along the route so it keeps to
  these roads. The app checks the points against a real router first and adds more where it would stray.
  (Google supports only 3 points in a phone's *browser*, so have the Google Maps app installed.)
- **Share** and **GPX** use the iPhone share sheet (send the link; save the GPX to Files or open it
  in a GPS app such as Gaia GPS or OsmAnd).
- The interface opens without a connection, but planning a route needs one.

### Publishing changes

The website is GitHub Pages, served from the `main` branch: a push goes live after a minute or so. To host
your own copy, put these files on any static host with HTTPS (needed for "Your location"); there's no build step.

When you change the files, bump the `?v=` numbers in `index.html` (and `CACHE` in `sw.js` if you
change the list of app files) so phones pick up the new version.

## Features

- **Search as you type** for start and destination (Photon), plus recent places and "Your location"
- **Drive / Bike / Walk** routing
- **The drive is the point**: by default the app finds the nicest *route*, not places to stop.
  It keeps to small roads (country, secondary and state roads), goes through parks, forests and
  reserves when your time allows, and uses highways only when there's no other way in your time.
  The summary shows a road-type bar (country & minor / state & main / town / highway), the share
  of the drive that's green, and the minutes it adds over the fastest route.
- **Search like a map app**: results are ranked by distance from your start (or your location),
  with the distance shown, and appear as pins on the map; hover to highlight, click to choose.
  Search a store such as "lowes" and press Enter to see every branch on the map. For street
  addresses, press Enter (or tap "Find …") for an exact lookup that knows many more US house
  numbers (Nominatim, which interpolates along streets).
- **Every address**: type a house number and street ("6007 sherwood ct"); abbreviations are
  expanded, and matching streets nearby are offered with your house number. Picking one finds the
  exact house (Nominatim); if the number isn't mapped it points to the street and says so.
- **Home, Work, School**: tap a chip under the search boxes to go there, or to set it up the
  first time. To change or remove one, tap **Edit** next to the chips (or long-press a chip, or use the pencil in the suggestions list). They're stored only in
  the browser on that device (nothing goes to a server), so everyone has their own. Shared links
  and GPX files use the address, never "Home". On iPhone, Safari and the home-screen app keep
  separate storage, so set them up in the one you use.
- **Phone layout**: drag the sheet's handle for peek, half or full height; it opens fully while you
  type so suggestions sit above the keyboard.
- **Route options**: up to four clearly different routes (Recommended, Greenest, Quickest,
  alternatives), each with time, main roads or parks, green share, highway distance and a
  road-type bar. Alternatives show as grey lines on the map; click a card or a line to switch.
- **Roads** (Preferences): *Scenic* (avoid highways hard), *Balanced* (smaller roads when cheap), *Fastest*.
- **Avoid unpaved roads / Avoid tolls** (Preferences, driving only): keeps off gravel and dirt unless it's
  the only way there, and off toll roads. Unpaved miles and tolls are shown on the route either way.
- **Scenic byways** (US): knows the National Scenic Byways and All-American Roads, plus about 490 state
  and local scenic roads in 40 states. Routes are tried along the ones in reach, each mile on one earns
  points, and the route shows how far you drive on it. Byways chosen for history rather than scenery count
  half. Nothing beyond the national byways was found with clear reuse terms for AL, DE, IL, MO, ND, OK, RI,
  TX, VA and WY.
- **Overlooks**: routes are steered along roads with a chain of mapped overlooks (parkways, ridge roads),
  and each one beside the road earns points. (Geotagged photo density was tested for this and dropped:
  on Wikimedia Commons the Blue Ridge Parkway scored the same as I-40.)
- **Route coloured by greenness**: dark green through woods, parks or beside water, light green through
  open country, tan elsewhere.
- **My drives**: tap the heart to keep a drive. It opens again with exactly the same roads, without
  planning. Drives are stored only in the browser on that device.
- **Scenic stops (optional)**: switch on "Add scenic stops" for viewpoints, waterfalls, beaches and
  more. Stops are chosen so the route stays continuous (no dead-end out-and-backs) unless you
  allow them.
- **Round trips**: switch on "Round trip" to get a scenic loop that ends where you started
- **Time budget** in minutes, or **Arrive by** a set time, with a departure time
- **Scenic stop picking**: ranks spots by type, size (big parks beat plazas), height (real
  peaks beat city hills) and notability (has a Wikipedia entry). Fits as many as your time allows.
- **Daylight-aware**: flags stops you'd reach after dark, tags viewpoints at golden hour,
  and offers to move the departure to sunrise
- **Itinerary timeline** with arrival and leave times at each stop
- **Turn-by-turn directions**; click a step to zoom to it
- **Reorder stops** by dragging the ⠿ handle (mouse or touch), or focus it and use ↑/↓.
  If your order is slower than it could be, a **Fastest order** button shows how much it would save.
- **Edit the route**: remove stops, or add any of the "More spots" (each shows how much
  time it would add). Stops are inserted at the cheapest point in the route.
- **Map**: street, satellite and terrain styles; draggable start/end pins; right-click
  (long-press on phones) for "Directions from/to here"; locate-me; zoom-to-route
- **Share link** (the whole trip is in the URL), **GPX export** for GPS apps, **Open in Google Maps**
- **Keeps working when the scenic router is down**: a backup plans the drive, and a note says so
- **No busy map-data servers**: parks, land cover and scenic stops all come from vector map
  tiles on a CDN, plus a one-week local cache of scenic spots

Shortcut: press `/` to jump to the destination box.

## How the route is chosen

**Route-first (default).**
1. Get the fastest route (OSRM; Valhalla if OSRM is down) as the time baseline.
   Wherever Valhalla is named below, BRouter takes over if it doesn't answer.
2. Build candidates with Valhalla set to avoid highways: the quiet route and its alternatives,
   routes passing *through* nearby parks, forests and reserves (one or two at a time), and for
   round trips, tours of two or three parks visited clockwise around the start, sized with real
   drive times from one travel-time table (so water and hills are accounted for), plus plain loops
   sized to your time. Parks reachable only the long way round are skipped, and a park that
   makes a loop come back the way it went (e.g. over a bridge) is dropped from later tours.
   If a park's centre is down a dead end, the route passes the junction instead.
   Scenic byways and chains of three or more overlooks are tried too, joining and leaving where it's
   worth it for the trip. If a parkway's few exits force a loop, it tries again from further inside.
   A round trip that comes home the way it went is re-planned with the way out ruled out for the return.
   Routes that double back for over 10% of the drive win only if there is nothing else.
3. For the best few, look up the road class of every stretch (Valhalla `trace_attributes`; BRouter sends it with the route) and
   measure greenery from OpenStreetMap land cover along the route.
4. Score: + km on scenic byways, + overlooks beside the road, + green km, + country/minor road km, + some
   for state roads and winding roads;
   − highway km (heavily on *Scenic*), − road driven twice, − loops that come back
   to the same spot on the way to somewhere else, − extra minutes. Pick the best that
   fits your time. If land-cover data arrives late, re-score and switch ("Switched to a greener route").

**With "Add scenic stops" on**, stops are planned first:

1. Get the fastest route. Spare time = your budget minus that route's duration.
2. Search an area around the trip, sized by how far you could detour, for scenic
   features in OpenStreetMap, read from vector map tiles: peaks, lakes and named parks over the
   whole area; viewpoints, waterfalls, attractions and gardens from the detailed tiles nearest
   the route, plus detailed tiles around peaks and inside parks further out (where overlooks
   cluster). Places with a nearby English Wikipedia article are marked ★ notable and score
   higher.
3. Score each place, then keep the best ~40 whose straight-line detour could fit.
4. Ask OSRM for a travel-time table between start, end and those candidates.
5. Greedy insertion: repeatedly add the stop with the best *scenic value per extra
   minute* (including time spent at the stop), at its cheapest position. Value drops
   for repeated categories and for stops right next to one already chosen. Stop when
   nothing else fits or you hit the max number of stops.
6. Tidy the visiting order (2-opt and move-one-stop passes) so the route doesn't zig-zag.
6b. **Keep it continuous** (default): route the chosen stops and measure, at each stop, how much
   of the way out re-drives the way in. Any stop over 300 m is ruled out and the stops are
   re-picked (a few rounds), then remaining offenders are simply dropped.
6c. **Drive through green areas**: with the time left, try routing through the biggest nearby
   parks, reserves and named forests. If an area's centre is down a dead end, try the junction
   where that dead end leaves the through road. An area is kept only if it fits the time, adds
   at least 1 km of driving inside it, and causes no out-and-back. These show as
   "Through …" in the itinerary, with no stop time.
7. **Pick the roads for the whole route** (`roads.js`). Each leg has several candidates: the fastest
   road (OSRM), a quiet-roads version (Valhalla with highways discouraged), and, for legs that
   would re-drive a road, Valhalla alternatives. Each candidate is scored for:
   - **green / waterside**: share of the road inside woods/forest (best), parks and reserves,
     open country, or alongside water and coast. Uses OpenStreetMap land cover fetched along the
     route corridor (vector tiles), plus the outlines of big parks found in step 2.
   - **winding**: degrees of turning per km, a router-independent sign of country roads
   - **backtracking**: kilometres that re-drive road already used earlier in the trip, and,
     heavily, at a stop, the way out re-driving the way in
   - **extra time**, which must fit your remaining time.
   The legs are chosen together (best single pick, then improved one leg at a time), because
   the two routers reach a stop from different sides and mixing them can create a U-turn.
   Some spare time (12% Scenic, 6% Balanced) is held back from stop-picking so nicer roads can fit.
8. **Final check**: by default, any stop still needing an out-and-back on the final roads is removed.
   With out-and-backs allowed, a stop needing over 1 km of it is only swapped out if a
   comparable plan avoids it.

Planning a drive takes about 15-20 seconds, mostly because the free routing server allows about one request
a second. With stops, the route waits at most ~8 s for land-cover data; if the data arrives later,
the legs are re-picked in place ("Switched to greener roads").

## Tests

Start the app with the launcher, then open <http://localhost:8765/tests/>. The page checks the route
scoring, scenic byways, the backup router, the Google Maps points and stop ordering against sample routes. It needs no internet and
makes no requests to the map servers.

## Files

| File | What it does |
|---|---|
| `index.html` | Page structure |
| `styles.css` | All styling (desktop panel + mobile bottom sheet) |
| `manifest.webmanifest`, `icons/` | Home-screen app name, colours and icons |
| `sw.js` | Service worker: caches the app's own files so it opens offline |
| `roads.js` | Pure logic: road scoring (green/water land cover, winding, backtracking), scenic byways, overlooks, leg choice |
| `planner.js` | Pure logic: categories & scoring, candidate filtering, stop selection, sunrise/sunset, direction wording. No network or DOM. |
| `services.js` | Network: search, routing (OSRM, Valhalla, the backup), Wikipedia and Wikidata, with timeouts |
| `brouter.js` | Requests to and replies from the backup router (pure functions) |
| `tiles.js` | Map data: decodes OpenFreeMap vector tiles into parks, land cover and scenic stops |
| `drives.js` | Pure logic: packs a planned trip for storage and back |
| `data/byways.json` | Scenic byway lines, built by `tools/build_byways.py` from FHWA data |
| `data/byways-states.json`, `data/byways-osm.json` | State and local scenic roads, built by `tools/build_state_byways.py` |
| `tests/` | Browser test page for the pure logic, with a recorded sample route |
| `app.js` | UI: map, search boxes, planning flow, rendering, sharing/export |

## Services used (all free, please be gentle)

- Map tiles: OpenStreetMap, Esri World Imagery, OpenTopoMap
- Search: [Photon](https://photon.komoot.io) as you type, and [Nominatim](https://nominatim.openstreetmap.org)
  for exact addresses (on Enter only, per its usage policy)
- Routing: [routing.openstreetmap.de](https://routing.openstreetmap.de) (OSRM, fastest roads and travel-time tables)
  and [Valhalla](https://valhalla.github.io/valhalla/) (quiet roads, at `valhalla1.openstreetmap.de`; rate-limited to ~1 request/s)
- Backup routing: [brouter.de](https://brouter.de) (BRouter), used for a few minutes at a time when Valhalla doesn't
  answer. Same kinds of drives, but its directions have no road names and avoiding gravel is best effort. Car times are
  estimated from road types, because BRouter's own ran long on winding roads
- Parks, forests, roadside land cover and scenic stops: [OpenFreeMap](https://openfreemap.org) vector tiles
  (OpenMapTiles schema, read in `tiles.js`). Served from a CDN with no rate limit; the
  app doesn't use Overpass at all. Unnamed parks and woods on the chosen route are named with
  a Photon reverse lookup.
- Waterfalls: tiles have no waterfall points, so they come from
  [Wikidata](https://query.wikidata.org) (one query for the trip area, exact positions and
  Wikipedia links), plus places in the tiles named for one: attractions called "… Falls", and
  "… Falls Parking / Overlook / Viewing Platform / Trailhead"
- Scenic byways: [America's Byways](https://fhwaapps.fhwa.dot.gov/bywaysp/), Federal Highway Administration
  (public domain). It ships with the app, so no server is asked. State and local ones, simplified and without
  what the national file has:
  - State of Alaska, Department of Transportation & Public Facilities, [Scenic Byway](https://services.arcgis.com/r4A0V7UzH9fcLVvv/arcgis/rest/services/Scenic_Byway/FeatureServer) (December 2026);
    Iowa DOT, [Scenic Byway](https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/Scenic_Byway_View/FeatureServer) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/));
    Kentucky Transportation Cabinet; Louisiana DOTD; MassDOT; New Mexico DOT; Wisconsin DOT
  - Everywhere else © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors: `data/byways-osm.json` is under the
    [ODbL](https://opendatacommons.org/licenses/odbl/). For Tennessee it also has rural scenic highways listed in
    Tenn. Code § 54-17-114, and four byways from TDOT's
    [driving directions](https://tnscenicbyways.com/) (Great Smoky Mountains without its built-up Maryville–Gatlinburg
    stretch, Tennessee River Trail, Walton Road, Ocoee), traced along OpenStreetMap roads.
- "Notable" places: [Wikipedia API](https://en.wikipedia.org/w/api.php), names looked up 50 at
  a time and matched only if the article's coordinates are near the place

These public servers have usage policies and no uptime guarantee. For
anything beyond personal use, self-host OSRM or switch to a paid
provider (Mapbox, Google, GraphHopper) and put the keys behind a small backend.

## Ideas for next steps

- Follow the drive in the app, with your position on the route
- Elevation profile for bike and walk routes
- Photos in popups
