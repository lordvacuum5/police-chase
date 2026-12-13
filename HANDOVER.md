# Handover

Written for whoever picks this up next — most likely another Claude, on another
account, with none of the conversation that built it. Read `CLAUDE.md` first;
it carries the user's standing rules. This file is the state of play.

This is the whole inheritance: the conversation that built the project ended
when its account did, and nothing of it survives anywhere else. The repo is the
only record, and it was written on that assumption.

Everything that matters is already in the repo. The **commit messages are the
project's real history** — they carry the reasoning, the measurements and the
rejected attempts, and they are worth `git log`-ing before changing anything in
an area you are new to. The **README is long and is the design document**; it is
not marketing, and it is where the numbers live.

---

## What it is

A browser police-chase game. Three.js r185 and a Rapier WASM physics world, no
build step, no framework, ES modules served straight to the browser. 188 commits
at the time of writing.

You drive a getaway car and a police force chases you — or you play the police
and chase a getaway car the computer drives, or you do either with friends over
a WebSocket relay.

### Running it

```bash
powershell -ExecutionPolicy Bypass -File ./serve.ps1 -Port 8477
```

Or, inside Claude Code, `preview_start` with the name `police-chase` from
`.claude/launch.json`. The dev server sends `Cache-Control: no-store`, so stale
code is never the explanation for odd behaviour — do not waste time on it.

Deploys to Azure (free F1 plan) through GitHub Actions on push to `master`. See
the Azure rule in `CLAUDE.md`: never change the hosting.

### URL flags

| | |
|---|---|
| `?air=1` | Spawn solo in the helicopter, no chase. How flying is tested without two machines. |
| `?touch` | Force the phone control layout on a desktop. |
| `?net=local` | Multiplayer over BroadcastChannel between two tabs, no server. |
| `?apple=1` | The Apple joke mode (see the README). |

---

## Layout

```
src/
  main.js         the Game object: boot, the frame loop, spawning, multiplayer
                  glue, and the HUD/camera wiring. Large. Start here.
  ai/
    dispatcher.js perception, wanted-level tiers, role assignment, the
                  intercept solver, roster management
    officer.js    one police unit's state machine, role by role
    driver.js     the shared driving brain: pure-pursuit steering,
                  counter-steer, the speed planner, scenery avoidance, the
                  stuck/reverse recovery. Every car uses this.
    runner.js     the getaway driver, for BE THE POLICE
    tactics.js    PIT and the rolling box
  game/           vehicle specs, heat, HUD, audio, garage, roadblocks,
                  helicopter (AI) and flyheli.js (the flyable one), score,
                  commentary, weather, props, replay.js (the last 10 s),
                  dents.js (body dents at hard hits, single player only;
                  undone by Vehicle.repair), ambience.js (train, crossings,
                  birds, crows, owl; __amb('crows') etc. to hear one),
                  daily.js (the daily challenge: everything from the UTC
                  date, including its type -- Escape, Lone Unit (police,
                  arrest the getaway car alone) or Eyes in the Sky (heli,
                  30 s in sight); times to /api/daily in server/Program.cs,
                  one JSON file a day under HOME; serve.ps1 mirrors it
                  locally. To test a type: sessionStorage pc.dailytest and
                  pc.daily set to the day, e.g. 2026-11-21 stop, -24 air)
  world/          map generation: citygen.js, towngen.js, countrygen.js
                  (Haldon Vale), terrain.js (hills: height grid, heightfield,
                  ground mesh), roadgraph.js, cutgraph.js, common.js
  core/           input.js (keyboard/pad/mouse/touch), touch.js (the on-screen
                  controls), menu.js, platform.js
  net/session.js  rooms, roles, car packets, interpolation
  physics/world.js collision groups, masks, sweeps, raycasts
server/           the C# WebSocket relay; it forwards packets opaquely
tests/            ~60 measurement rigs (see below)
```

### The bits that are easy to get wrong

* **Collision masks** live in `physics/world.js`. `RAY_SOLID` is terrain and
  buildings and **does not include props** — trees and lamp posts are
  `GROUP.PROP`. `RAY_GROUNDS` includes them. Several real bugs have been "the
  probe used the mask that cannot see trees".
* **`Game.quarry`** is the car the force is chasing. It is the player normally
  and the AI runner in BE THE POLICE. The dispatcher, roadblocks, helicopter and
  heat all take it. If you add something that chases, take the quarry, not
  `game.player`.
* **The flyable helicopter is not a vehicle.** `flyheli.js` has no collider and
  is stepped by hand, but it is duck-typed to look like a car because the rest
  of the game treats "the player" generically. A missing field there is an
  exception inside the frame loop, every frame. `_update` is wrapped in
  try/catch so the frame still draws.
* **`Driver`** is shared by the police, the getaway AI and nothing else — a
  change there moves every car in the game at once.

---

## Testing

There is no node in this environment and the rigs are not unit tests. They are
**measurement rigs that run in the page**: load the game, import the rig, call
its global, read `window.__res`.

```js
// in the browser console, with a game running
await import('/tests/force.js?v=' + Date.now());
window.__runForce(30, 110, 8, 'a label');
// then, when window.__forceDone is true:
window.__res
```

The ones you will want most:

| rig | what it answers |
|---|---|
| `force.js` | `__runForce` — the whole force against a weaving player. The main one. Reports how close they stay, what they hit, role time, intercept quality. |
| `force.js` with kind `'trees'` | the same, weaving through trees; fills `window.__treeLog` with the second before each tree contact |
| `weave.js` | the weaving path other rigs drive the player along |
| `lonetree.js` | `__runLoneTree`, `__runCrossCountry` — driving at an isolated tree |
| `woods.js`, `trees.js` | the same through a copse |
| `flyheli.js` | the flyable helicopter end to end |
| `drivable.js`, `supercar.js`, `policeturn.js` | car handling figures; the numbers on the menu cards come from these |
| `wanted.js`, `response.js`, `standdown.js` | heat, how fast the force arrives, what happens after a chase |

**The measurement trap, stated once more because it has caught me twice:** two
settings compared back-to-back in one page session are not comparable. Damage,
debris and bent scenery carry forward, so whichever batch runs second scores
worse whatever it is. Reload and compare first-batch to first-batch. In one case
this made a real improvement look like a 50% regression, and in another it
hid a real improvement completely.

Some knobs are exposed on `window` for exactly this, so a rig can put the old
behaviour back without editing code: `__shovePatience`, `__arcLead`,
`__noCourseClamp`, `__searchFrom`. Follow that pattern when you add a tunable.

**Testing by hand**, which is how most bugs actually arrive: **type FIVE** in
the game for an instant five-star chase, or **FIVE then H** for the same with
air support left in play (typed stars ground the helicopter otherwise). The
number keys 0-5 set any wanted level directly (no F3 needed any more, at the
user's request). F3 puts the debug telemetry up. All of those stop the run
scoring, deliberately.

---

## Where things stand

### Recently finished

* **Police thrown sideways off hills** (13 Dec 2026). The hill heightfield is built with Rapier's
  `FIX_INTERNAL_EDGES` (`addHeightfield` in world/terrain.js; `?oldhill` in the address turns it off):
  without it a keel scraping a slope met the joins between triangles as walls, lost up to 39 m/s in
  a step, and `_rideUpHill` then put the speed back along the new sideways heading (41 m/s sideways).
  `_rideUpHill` now restores speed along the old heading only (`window.__oldRideUp`). Rig:
  `tests/hillfling.js` (the real police driver chasing a ghost up slopes, roads, Wexbury's bridge
  approaches and river banks, every physics step). Numbers in the README, last section. Left as
  found: bottoming-out jolts (the face's own push) and river-bank launches at 150 km/h (the bank's
  own 14.7 m/s upward). **Trap:** the claim below that jumps (`HILL | RAMP`) do not catch an upright
  car's body is false: its filter leaves out only HILL, so RAMP matches and the body meets them.
  **Rig traps:** a browser-tool call cut off at ~38 s stops the page inside a physics step and
  Rapier is dead until a reload (keep chunks under ~28 s); a rig that despawns its units between
  runs must stub `dispatcher.update`, which adds units by a dozen routes.

* **Remote cars and the hill** (20 Nov 2026). Cars another machine owns
  skip `Vehicle.prepare`, so nothing done there happens to them.
  `Vehicle.remoteHill` (called for remote cars in the substep loop) takes
  them off the hill entirely: they were stopping dead on steep slopes on
  the other player's screen ("invisible wall" in multiplayer).
  `tests/remotehill.js` replays a recorded drive into a remote car;
  `tests/hillwall.js` finds the physics step that took the speed and what
  was touched (trees count as objects, not walls). Anything new that a car
  needs on a hill must also be thought about for remote cars.

* **Respray and the car the police know** (20 Nov 2026). `game/known.js`:
  a chase that reaches 2 stars puts your car (kind + `v.paint`) on file with
  its top level; a car icon by the stars (`#knowncar`) shows while you are in
  it. Not wanted, a patrol car that sees it is taken off the board and driven
  by KnownCar (blips, follows); a 2.5 s close look restores the old level,
  getting 60 m away while it still sees you is 1 star "failing to stop";
  out of its sight 4 s, it gives up (STOP_SPOT 40, LOOK_CLOSE 10). Wanted lower than on file,
  any unit's close look raises it; never lowers. Respray in the garage bay
  (E, or the colour buttons; `Garage.canSpray`, `Game.respray`,
  `Game.paintCar`, `SPRAY_COLOURS`) clears the file. Paint index goes on the
  wire as the 17th number of `packCar`. Recognition is single player only
  (`!session.active`). Ground grain: `world/groundtex.js`, world-position uvs
  and a canvas texture multiplied over the vertex colours of ground, fields,
  terrain, roads and pavements. Buildings: `world/buildtex.js`
  (`buildingDetail`), walls/roofs sorted into two material groups per
  building mesh; it needs non-indexed flat-normal geometry (MeshBuilder).
  Sky: `game/sky.js`, made in `Weather._apply`, follows the camera in
  `_render`; it also sets the sun, hemisphere and fog colours per weather.
  Road wear: `world/roadwear.js`, the 4th mesh from `buildRoadMeshes`
  (Haldon lifts it in countrygen with a bigger polygon offset).
  Trees: `world/trees.js` (`drawTree` for all three maps, a far copy into
  `builder.low`; `chunkTrees` makes 120 m LOD cells). Never use the map
  rng in tree drawing: it would move every later thing on the map.
  **Timing frames: use `tests/gputime.js`** (GPU timer query); the
  render+readPixels timing swings 14-98 ms on this laptop.
  Measure with the game paused (`g.paused = true`): unpaused, readings
  have collapsed when the car wandered off and the camera saw only sky.
  More look work, all measured in the README: buildings in 150 m cells
  (`world/chunks.js`); shiny cars (`Sky.reflect`, `PAINT_ROUGH`); windows
  on every wall and a night-lit copy (`world/windows.js`, Wexbury);
  parked cars and drives on Wexbury (`towngen` picks and makes them
  solid, `game/parked.js` draws them); verge grass (`game/verges.js`);
  shadows 2048 over 200 m; night halos (lamp bloom, window glow). None of
  them draws from the map rng: placement is hashed from position.

* **Haldon Vale** (25 Oct 2026), the third map: open country, hedges, hills,
  three villages, farms you can drive through, woods. README "Haldon Vale" has
  the design, the bugs found on the way and the numbers. On a hilly map
  `sim.terrainAt` is set, and a few things change only there: wheels solve
  their contact along the ray, `Game.groundAt` lifts every spawn, the
  helicopter flies over the ground, the garage looks for a level plot, and
  the police keep to the lanes (`_mode 'lanes'`, `_laneAhead`, the grass rule
  in `_pursue` and `_crossCountry`). `tests/data/_check.js`, evaluated in the
  page, is the road-network check -- run it after any change to the
  generator. Police there now cross the fields and go through hedges like the
  player; at 150 km/h they still fall about 350 m behind.

* **BE THE POLICE** — a solo mode where you are the police and `ai/runner.js`
  drives the getaway car. It plans by running `RoadGraph.predict` (the same
  forward expansion the dispatcher uses to cut you off) and scoring junctions by
  distance from the nearest police car. It drives normally for 10–60 s before
  breaking, and the chase then starts through the ordinary provocation rule.
  **No longer spawned**: the user asked for solo police to be an open world
  (`Game.openWorld`, set whenever `soloPolice` is) -- no runner, the player's
  heat pinned at 0, no provocation/red-light checks, no score, nothing ends.
  The pursuits are traffic suspects (`game/suspects.js`), shown on the minimap
  via `Game._openWorldMarker` (marker, red ring via `hud.suspectRange`),
  announced with `hud.notice`, in the status line via
  `Suspects.statusLine`, and the flyable helicopter targets them
  (`Game._airSuspect`; its sighting sets `airSeenAt`). The minimap draws
  `Suspects.units()` as well as `dispatcher.units` (suspect units are off
  the dispatcher's list), flashes chasing units red/blue, and draws remote
  police *players* as a ringed blue dot. A police player's own lights,
  siren sound and traffic-yield follow `player.sirenOn` (Q, or the phone's
  SIRENS button; auto-on when someone becomes wanted; `FLAG.SIREN` on the
  net). Busted meter in open world = `Suspects.bust()`; every running
  suspect has a map marker (`hud.moreSuspects`); a traffic car hit by/into
  the police player runs 25% of the time, else `_pullOver` (verge, hazards
  via `HazardLights`, `v.hazards`). Runner
  code is kept; `_initRunner` runs only if `openWorld` is false.
* **A flyable police helicopter** — `game/flyheli.js`, with its own flight
  model, fuel, a helipad on the workshop roof, and two-thumbstick phone
  controls. Multiplayer-aware.
* **Suspects in the open world** give up: `s.nerve`, then `s.gaveUp` stops the car for
  the units to arrest (`tests/aibust.js`); `OPEN_WORLD_UNITS` is the larger table.
  Collision boxes are centred on the drawn body with `BODY_MIDDLE` in vehicles.js:
  a new model of very different proportions needs its value re-measuring.
* **AI police are stronger than a person's police car on purpose** (`AI_POLICE_*`, `HUMAN_POLICE` in
  vehicles.js), at the player's request. Anything on an Officer that means "how hard is this chase" must read
  `chaseTier`, never `game.heat.tier`: that was the whole of why they lagged behind civilians.
* **Units on a suspect are not told where it is** once it is lost: `Suspects._searchPoint`,
  `SUSPECT_TRACK`. Balance of catching and escaping is in `HEAT_FALL`, `OPEN_WORLD_UNITS`,
  `NERVE_*`, `fleeingSpec`; `tests/aibust.js` is the measure, and it moves a lot.
* **Rigs in a hidden pane:** Chrome throttles `setTimeout` in a background tab after 5 minutes,
  to as little as one a minute. A rig that yields with it crawls: shim it with a MessageChannel.
* **Traffic cars are very tough** (`durability` 11, `wreckPower` 0.7, `neverDisabled` in
  `trafficSpec`), and a fleeing one uses the police's planners (`Runner._planners`,
  `usePlanners`, set in `Suspects.offence`). It stops by nerve, not by wrecking.
* **No tractors, dump trucks, combine or parked rig in a multiplayer game**
  (`buildLife`, `session.active`), for its frame rate. Single player keeps them.
* **Suspects in multiplayer** run on the host and are sent like traffic, under
  `v.trafficId`; `Suspects._policePlayers` is the solo player plus remote police players.
* **Wedged between buildings is an arrest on a timer** (`Heat._checkBoxedIn`, `BOX_*`): the gaps themselves were left. A rig
  casting rays on a fresh page finds nothing until physics has stepped once: tests/wedge.js fell for this.
* **The quarry rim:** wheels ride whichever is nearer, the ground or the rock's collider, so never lower the real ground
  under the rock to hide it: lower the drawing (`underRock`). `smoothCollar` in terrain.js, `tests/quarryrim.js`.
* **`Game._driftLook` is off**, at the player's word: it drew a police car's tail swung out up to 34 degrees.
  `spec.bumpGrip` loosens the tyres in a bump; `spec.sceneryShare` halves what scenery costs them. `tests/ramslide.js`,
  `tests/hillcharge.js`, `tests/runnergrip.js`. `boxesNear` can return the huge ground slab: check real distance.
* **AI police have the grip for corners but not for stopping** (`AI_POLICE_BRAKE_G`, `spec.brakes.maxDecel`), and
  their tyre forces act high up (`pitchCentre`, `rollCentre`) so the grip does not tip them, at the player's request:
  they looked wrong otherwise. Anything planning a stop goes through `Driver._stopAccel`. Rigs: `tests/stoppie.js`, `tests/jolt.js`.
* **AI police have half the health and lose nothing for damage until 100** (`wreckAt`, `wreckPower`), at the
  player's request. A wreck stays a wreck: only `disabled` takes one off the board or the map, not a damage level.
* **A long-range line is checked against the real boxes** (`fineClear`, 2.6 m), not the 4 m grid, which
  lets a line within 0.2 m of a trunk. `tests/forestline.js` shows how close lines pass and what a car was doing
  at each knock. Forest hits are still not zero, and within-80-m fell in that rig: README, "Lines that actually
  miss the trees".
* **Long-range line planner** (`ai/fastplan.js`, `Officer._fastLine`): off the road on
  Haldon Vale and Wexbury, a planned line driven by `followPath`. Tree hits in the forest
  rig 12 -> 1. Off on Ashfield, where it measured no better. Not used by the fleeing Runner.
* **AI police on Haldon Vale**: pay no hedge drag (a human police car does:
  `humanDriven`), go round the parked tractor by its corners
  (`Driver._roundParked`, shape on `life.parked.userData.span`), and keep to the
  lane rather than aim between trees (`_treeLineFor`). Player asked for "really
  fast" on the hills (README, "Faster on the rolling hills"). The stopping clamps
  are loosened off-road on hilly maps only (`Driver._openGround`); towns measured
  worse for it, do not extend it there without a rig.
* **The police pack cap raised 18 → 30**, which needed the tier budget and
  `MAX_VEHICLES` raising with it.
* **Air support has two sensors.** `Helicopter.canSee` is the beam pool
  (`_lit`, 26 m on the ground) OR being within `CREW_EYES` (55 m) of the
  aircraft. The second was added because the beam alone made the crew a
  searchlight on a stick: during a search the car could pass directly under the
  aircraft unnoticed. The search pattern is also a resetting spiral rather than
  an expanding ring -- the ring marched outward and never revisited the middle,
  so a car near where it was lost was swept once and then never again.
* **Losing contact is two phases, not one.** Past `LOST_CONTACT_SECONDS` a unit
  more than `SEARCH_FROM` (90 m) from the last known position gets ROLE.RESPOND
  and drives there at pursuit pace; inside that it gets ROLE.SEARCH, which runs
  at a 1.5x limiter rather than 3.0x. It used to flip everything to SEARCH at
  once, so a car 400 m out crawled to the scene. `window.__searchFrom` puts the
  old behaviour back (Infinity) for measurement.
* **`Driver._mu` reads `gripScale`, not `highSpeedTyre`.** Worth knowing before
  tuning any car: raising the tyre grip alone gives a car more grip and tells
  its driver nothing, so it corners at the old speed with the rest in hand. The
  getaway car had exactly that bug — the cornering clamp was the binding limit
  on 95% of its running frames — and raising `gripScale` in step with the
  rubber took its mean speed in a chase from 88 to 122 km/h.

### Added 23 Oct 2026, measured but not yet seen in play

* **Containment** (`Dispatcher._assignContainment`): off the roads, spare units
  go to the exits of a ring round the car instead of predicted junctions. Neutral
  on `tests/force.js` (whose car never hides) with junction accuracy 8% -> 15%
  and contacts 68 -> 27. Needs a rig where the car goes to ground in an estate.
* **Rolling roadblock** (`Game.spawnBlockMates`, group logic in
  `Officer._block`): 2-3 cars abreast from three stars, one road, one line, a
  squeeze down to half the target's speed. `tests/rollblock.js`. The one-car
  block is unchanged; its end test is known to give up on bends (README).
* **Planner queue**: plans are made 4 ms a frame. The estate rig is no longer
  exactly repeatable because of it.
* **Junction rounding fixed** (roadgraph `pathFromPosition` rounded the junction
  ahead as a raw right angle -- the "90 degree" turns). Chase units now route
  down the middle of the road. The user wants a proper racing line through
  junctions; `arcFloor` 28 gives the look but measured on keepup.js it doubles
  spins and hard hits (README) -- turned down, at the user's own condition
  ("turn it on if it doesn't cause crashes"). The earlier-braking wider line
  was then built (route-radius arc limit + lead-in from 25 m back): 29 -> 40
  km/h through junctions on turnin.js. It is ON (`window.__routeArc = false`
  turns it off). Its keepup.js "write-offs" were the rig's ghost ramming the
  unit head-on -- the ghost is teleported and unstoppable; keepup now reports
  ghost hits apart. keepup.js is noisy (same settings: "lost it" 4 vs 8).
* **Police never spin** (user's call: "break the laws of physics ... as long
  as it looks realistic"). `Vehicle._guardSpin`, slip held to 0.3 rad, yaw
  rate capped, off for 0.8 s after a knock. Do not remove it for realism.
* **Faster through tight gaps: tried six ways, all worse or neutral, all
  reverted** (README "Through the gaps, faster: not yet"). Clean gaps are fast
  (tests/gapspeed.js, 80-90 km/h). The slowness is stops and stuck spells in
  real clutter, not a speed cap -- look there (weave.js run 5).
  Then "why do they stall and get stuck between houses": weave.js run 5 is
  the rig's start (units spawned into a wall), estate.js has not regressed
  (31-35/40; site 7 always wedged), and keeping local plans while the target
  moves cut plan-less driving by 72% but measured worse on the roads --
  reverted. No rig reproduces a real stuck unit; capture one from play.
  Noise: weave.js mean speed ran 52-60 km/h for identical code; keepup.js
  contacts 21-41. Two parallel tabs (tabs_create) halve the wait.
  Rig trap: a weave/keepup tweak that sets `d.arcFloor` does nothing (Officer
  rewrites it before driving); use `window.__cutArc`.
* **Route corners for distant units fixed** (ROUTE_ARC_SPAN 7 -> 14,
  LEAD_BACK 25 -> 60, CUT_CORNER 16 -> 30): junctions were all taken at the
  13 m arc floor because the arc check read polyline vertices. The grip cheat
  (assist.grip 1.3/1.5) measured no faster -- not kept. Police are drawn
  sideways in hard corners (Game._driftLook, drawing only) -- the user asked
  for a fake drift; a real one measured worse twice.
* **Open-ground racing line ON** (src/ai/freeline.js, from Officer._routeTo):
  min-curvature line through road + pavement within 200 m, clear of boxes by
  half-width + 0.8 m. Junctions 4.33 -> 3.84 s. At 150 km/h slightly further
  back on average, no more crashes. `__freeLine = false` turns it off. The drift
  look only shows on tight turns (radius < 22 m) -- the user found it weird
  on every turn.
* **Driving logs**: the player types `log` and `my-driving-*.json` downloads
  (Game._driveReport): their last 60 s at 10 Hz plus nearby police positions.
  Use it to compare their junction lines with the police's (the user says
  police still square off T-junctions in play, which turnin.js does not show).
* **Replay rig** (tests/replay.js + tests/data/): replays a player `log` with
  a unit put where a police car was. It found the angled-sweep wallBias
  pushing units off line for houses 10 m to the side (now WALL_CORRIDOR).
  `Officer._crossCountry` drives straight to a last-known point across open
  ground when the road is much longer (tests/across.js).
  Still open: "on the big curve they don't turn enough and hit a building"
  -- asked the user for an `st` report from one.
* **Police reports**: the player types `st` in game and a
  `police-report-*.json` downloads (Game._policeReport; each Officer keeps a
  12 s `trace`, Officer._record). When they hand one over, read the `still`
  units' `trace` (caps = speed limits in km/h, `lp` = local plan state, `mode`)
  against `nearby` boxes [x, z, half-x, half-z, yaw deg]. Same map and positions
  can be rebuilt in a rig by teleporting a unit to `trace[0]`.
* **Rolling blocks never spawn in view** -- `_siteUpRoad` used to fall back
  to the furthest point even when it was visible; it now returns null.
* **Rig trap: the map.** A fresh page opens on the menu, and START picks
  Ashfield City, not Wexbury. Set `sessionStorage.setItem('pc.map','wexbury')`
  (or `'haldon'`) and reload; it drops straight into that map. Check
  `__game.mapDef.id`.
* **Rig trap: the hidden Browser pane freezes the page.** While the pane is
  not on screen the page only runs while one of Claude's javascript calls is
  in flight. A sweep started with setTimeout and left alone looks exactly like
  a hang (a whole session went on chasing one). Keep it moving with calls like
  `await new Promise(r => setTimeout(r, 20000)); sessionStorage.getItem(...)`
  and have the rig write its result to sessionStorage. Screenshots of a hidden
  pane are stale too: render into the canvas yourself and POST
  `canvas.toDataURL()` to `/__shot?name=x` (serve.ps1 writes `shots/x.jpg`),
  then Read the file.
* **Rolling block siting** now walks the target's own road (`_siteUpRoad`) and
  lines only break up when the target is at the line and off its road.

### Known open problems

1. **Police cars occasionally hit a tree in a chase -- much reduced, not gone.**
   The old belief (shoved sideways by `avoidBias`) was wrong: `__runForce(...,
   'trees')` with `window.__treeLog` caught 18 contacts in 12 chases and every
   one had `avoidBias` at zero. They were off-road at 110-170 km/h with a trunk
   appearing 15-25 m ahead. Fixed with the off-road tree strip in `driver.js`
   (`TREE_STRIP`, `treeNear`): 18 -> 4. The remaining four are worth reading
   from `__treeLog` before changing anything; `__noTreeStrip` turns it off.
2. **Cars stuck among houses and trees -- much improved, one case left.** The
   big cause was `_regainRoad` hijacking any slow off-road unit (fixed, see
   README "Stuck among the houses"), plus speed clamps going to zero up close
   (now a creep) and the gap aim ignoring the turn (now `planTrajectory` when
   slow and close). `tests/estate.js` and `tests/betweentrees.js` measure it.
   **Now there is a local planner** (`src/ai/localplan.js`, README "One planner
   for the tight places"): an occupancy grid, a cost-to-go field seeded from the
   target, every nearby road (priced by road time) and the window edge, and
   hybrid A* with forward/reverse arcs. It runs in close quarters only; the old
   reflexes (gap fan, turn-round, road fallback) remain underneath for when it
   has no plan and at speed. Estate: 35/35 out. If cars still dither somewhere,
   suspect the hand-over between the planner and those older modes first --
   every loop found so far was two modes disagreeing. `__noLocalPlan` turns it
   off. Site 7 in `estate.js` spawns the car touching something; ignore it. Run
   `estate.js` at 35 s per case, not 20. Plans are queued and made 4 ms a frame
   (`requestPlan`/`pumpPlanner`, README "Planning without the judder"); the
   planner's timings are wall-clock budgets, so the estate rig is no longer
   exactly repeatable -- compare several runs, not one. Open: a couple of estate
   sites loop between two exits. `tests/pinned.js` covers a car starting close
   to a wall.
   The older note on this follows.
   **One reverse in five is followed by another within ten seconds.** A car
   reverses, re-routes, is handed much the same line, and meets the same thing.
   That is a routing problem rather than a recovery one, and it is untouched. The
   stall probe now fans out to ±25 and ±49 degrees when the direct line to the
   aim is blocked, so a car goes forward and steers round a trunk instead of
   reversing. Measured on the town map that improved the chase (near 39% to
   49%, seen 91% to 100%, closest 26 m to 19 m) but put light contacts up
   (walls 0 to 9, hard 0 to 16, with `wrecked 0` and `worst 0.00` either way,
   so scrapes rather than crashes). If that scraping becomes visible in play,
   narrowing the fan to the ±25 pair alone is the first thing to try.
3. **The off-road crawl.** The README section "why are they so slow" documents
   seven attempts that did not untie it: cutting across country causes crashes,
   the crashes cause an off-road crawl, and the crawl is a quarter of the chase.
   Read that before trying an eighth.
4. **A continuous 360° helicopter loop** is not possible. Attitude is commanded
   as Euler YXZ angles, so past 90° of pitch yaw and roll briefly couple. Going
   over and back works; round and round needs the attitude integrated from rates
   as a quaternion. The user has been told this and may ask for it.
5. **Multiplayer with the helicopter has now been played** (22 Oct 2026). The
   user's verdict: *"It's okay"*, it felt *"too easy to move around ... it
   should be heavier"*, and *"so many bugs"* -- none named. Addressed: rotational
   inertia on the cyclic and slower pedals, and the top speed, which had crept to
   505 km/h, capped at 251 with square-law drag (README, "Flying it with some
   weight"). Then one named: the escapee's HUD flashed TRACKING while a player
   pilot had eyes on them (fixed, `AIR_MARK_HOLD` in dispatcher.js). Ask for
   any others by name. A
   two-tab `?net=local` session cannot really be flown from Claude's browser
   pane while it is hidden (it runs at about one frame a second), so this needs
   the user's own reports.

### Things the user has asked for and had

Worth knowing so you do not undo them: police cars are heavier than the getaway
car on purpose so shoving works; the getaway car is tougher and grippier than
anything the force has but **not** heavier, for the same reason; the mouse
cyclic is a position stick that does not self-centre; the police may cut corners
and use the width of the road, and a patrol car on its beat may not.

The getaway car's current figures, all in `getawaySpec` and all asked for after
playing it: durability **7.0** (over twice the toughest car as it ships -- it
was being broken rather than outdriven), tyre grip **1.40/1.42** against the
police player's 1.24/1.25, `gripScale` **1.15x** its base so the driver commits
to that grip, and torque **1.28x**. Mass untouched. If it ever needs toning
down, durability is the dial that changes how chases end and `gripScale` is the
one that changes how fast it goes.

Asked for on Haldon Vale and not to be undone: **hedges are drivable
through** (they collide with no vehicle; `Vehicle._hedgeDrag` slows you for a
moment) and **the police drive through them too** (`GROUP.HEDGE`: in the sight
mask only, so they still hide you; the lane-keeping `FIELD_RULES` are off --
it doubled how long the force held on); **bales are loose** (`buildBales`);
**no bank steeper than 45%** (`BANK_GRADE`, after cars were thrown 8 m off a
120% cutting at 25 km/h); **police cars do not
roll over** (`Vehicle._guardFlip`); **landings cost 35%** of what the same stop
against a wall would (`LANDING_SHARE`); **the camera is never below the
ground** (`ChaseCamera._aboveGround`). Wheel rays use `RAY_WHEELS`, which asks
as a car -- anything a car does not collide with, a wheel does not stand on.
**Tree crowns are solid** (`addCanopy`, `GROUP.CANOPY`, never below 3 m so no
car on the ground can meet one), and **another player's landed helicopter is
solid** on your screen too (`Game._netAirParked`). **Cars turn round** when it
pays and they are slow (`pathFromPosition`, `UTURN_MAX`); at speed it was tried
and cost the chase. `tests/routecheck.js` is the route-quality rig.
**Hedges cost 40% of your speed** (asked for "more of a punishment"); **the
detection ring is round the subject for a police player**; **police spawn only
where no player can see** (`Game.seenByAnyone`); **a downed or dried-out
helicopter waits 30 s** with a countdown; **trees are never planted into a
building** (`nearBuilding`).
**The first unit to reach a lost car's last known position follows its road
on** (`Dispatcher._trail`, `RoadGraph.walkAhead`). `tests/patrol.js` measures
patrol driving; three fixes tried for "they're really bad at driving" changed
nothing measurable and were reverted -- ask the user what exactly looks wrong
before trying a fourth. Open: the getaway car "vanishing" at 50 m on Haldon in
BE THE POLICE (suspect hedges; unconfirmed).
**On a hilly map a car's body ignores the hill while upright; a frictionless
keel catches it and it keeps its speed along the ground when only the keel
touches** (`Vehicle._hillContact`, `_rideUpHill`). **Every game spawn tests the
car's outline for room** (`createVehicle` with `spawn: true`). Rigs that make
cars by hand do not pass `spawn` and are not refused.
**Traffic** (`game/traffic.js`) is on all three maps, 17 cars, with
the police pack cap down to 25 to pay for it (both asked for); the city was
added after measuring (README, "every police car and every traffic car
preset"). In the daily challenge both police and traffic are preset
(`DailyChallenge._planSpawns`) and the force's own spawns are off. Cars live 70-260 m from a
player (gone at 360), spawn only out of sight, and wake within 150 m *even in
view* -- a dormant car has no body, and one kept asleep because it was seen
was driven through. `tests/trafficseen.js` measures how many a driver meets.
Traffic cars have `isTraffic`; dormant ones (`v.dormant`) are out of the
physics and skip prepare/postStep. `Game.carCount()` is what the police limit
counts, not `vehicles.length`. A stopped AI car must hold on the handbrake:
brake at a standstill is reverse.
**Rig trap:** spawn anything on a hilly map at `groundAt + ...`, never a fixed
y -- response.js put its cars inside the hill and reported the AI as stuck.
**Haldon Vale's set pieces** (`world/countryextras.js`, all asked for): a
quarry dug into a hillside with a 35 m cliff (the user: "a massive cliff"), a
floor kicker and a table; a railway edge to edge with level crossings and a
modern five-car train; eight field shortcuts with smashable gates. Three
things not to undo: (1) they use their **own random stream** (`ctx.xrng`) and
skipped hedges/trees still take their draws -- on the map's stream they
re-rolled every field, wood and crest after them, and the vale is liked as it
is; (2) a wheel hit on a solid object on a hilly map is taken **as found**, not
lifted by the hill (`standing` in `Vehicle._suspensionPass`) -- lifted, ramps
read 8 m high; (3) jumps are `GROUP.HILL | GROUP.RAMP` so the body of an
upright car does not catch them. Crossings stop AI drivers through
`TrafficLights.stopDistanceAt`. The train's timetable follows the wall clock
(same train on every machine), so set `railway.clock` in a rig for repeatable
runs. `tests/quarry.js`, `tests/railway.js`, `tests/railbed.js`, `tests/spawnsight.js`.
The quarry floor is **below zero**, through a hole in the floor plate
(`plateHole` in `buildGround`); anything that assumes the ground is never under
zero is wrong on Haldon now (the searchlight and the skid marks both were). The
quarry's **haul road up its ledges was taken out on request** (1 Nov 2026,
"remove the ... zigzag"): the ledges are reached only by falling onto them,
and sitting on one is an arrest on a timer instead (`Heat._checkLedges`). Do
not put it back unasked. Its first rise's angles are still worked out in
`buildQuarry`, only so the scree heaps take the same random draws. The second
dump truck works along the foot of the back wall (`alongBackWall`), the other
runs the dirt track; a second track in was offered and not built.
`world/countrylife.js` puts tractors, dump trucks, a combine, birds and lit
windows on the map: **dynamic bodies with a van's weight or more** (not
kinematic -- the player wanted hitting a tractor to feel like hitting a police
van, not a wall), steered along wall-clock routes by velocity with a 1 g limit,
colliding only with cars and debris; **not cars** -- not
counted as police or traffic (the player asked that the police numbers never
change for them); the AI queues behind them via `map.movers`. The quarry's track and floor
are **roads in the graph**, added late (`addQuarryRoads`, `RoadGraph.reindex`),
with heights on their junctions (`nearestNode(x, z, y)`); `tests/quarrychase.js`. **Hedges do not hide a spawn** (`SPAWN_SIGHT`): the
player sees over them, though the police do not. The roadside hedges are
almost all refused by `overlapsRoad` -- the vale's hedges are field
boundaries, and that is how the chases are tuned; gates (`buildGates`) stand
in the field gateways and break in four; their posts are loose and take their
bit of fence with them. The train model brief is
`resources/models/TRAIN.md`. Models made to it went in and were taken out at
the player's word -- "I want the old one back in": the box train is what they
want; do not put a model back unasked. Anything static whose top is at the drawn
ground's height stands **HILL_SINK proud of the collider a car's body rests on**
-- the quarry's rim was an invisible kerb for that reason; let such edges down.
**`heightAt` on hilly maps is the drawn triangles** (split (i+1,j)-(i,j+1),
as the heightfield collider is), not a bilinear blend -- they parted by 4 m
on steep banks. Traffic routes with `noUTurn` and never turns round, and is made and sent
only on **through road** (`spurNodes`: lanes to farms and other dead-end
spurs pruned off; `tests/trafficspur.js`); R rights the car only when it is
resting on something (`Vehicle.resting`), never in mid-air; tractors
drive **loops** (`tractorLoop`) with a corner speed profile (`_timeLoop`).
Rock slices left out of the quarry must still take their random draws (`ghost`).
**Suspects** (`game/suspects.js`): traffic that offends in front of a patrol
becomes a Runner-driven car with its own heat; its units are **off
`dispatcher.units`** while on it (driven by `Suspects._run`, `v.onCall` lights
them), and go back via `dispatcher.adopt`. A caught one is parked off the road
for good (`v.parkedForGood`). `tests/suspects.js`. The solo police player
counts too (`_policePlayer`): traffic driving into them (`_hitPlayer`: by
proximity at the knock, not contact -- the cars bounce apart within a frame;
either car into the other), or two traffic cars
crashing within 60 m of any police car that can see it (`_crash`: one runs,
the other is a `victim` that pulls over and is removed once unseen).
`tests/crashwitness.js`.
A target on the railway is followed **down the line** (`Officer._railFollow`,
`tests/railchase.js`), not by the lead aim, which put units in the woods.
Level-crossing arms break (`Railway._hitArm`, needs `game` passed to
`railway.update`). The chase camera springs its **offset from the car**, not
its position (`ChaseCamera.update`): a spring on a moving point judders with
uneven frames (`tests/camjudder.js`). **Haldon's ground is
drawn at 4 m**, the height grid's own spacing, so it is the surface things rest
on (at 8 m cars and bales floated over it, seen from below). The bed has a **blended
layer of its own** in `buildHeightGrid` (`LW`) under the roads' -- as a place
claim it was a flight of steps. A player's helicopter **landed or
no higher than the car** sees like a patrol crew (100 m, any direction, line of
sight) -- it used to see nothing below 2 m of height difference.
A wheel finds the hills' ground along its ray with **`groundAlong`**
(bracketed regula falsi, `physics/vehicle.js`). Do not go back to stepping
"height under where I would be": it diverges once slope x lean passes one, put
the ground above the mount and launched cars off the banks onto their roofs
(`tests/bankroll.js`, from a player log). Every car's clutch slips in first
(`CLUTCH_SLIP`, `tests/hillstart.js`). Open: *"going up hills, it's a little
bit too bouncy sometimes"* -- not reproduced yet; the user is saving a log.
A **dormant traffic car** (`traffic.js _sleep`) reads its cruising speed
while standing still and is never counted as stuck, so judge "not moving" by
position. A patrol behind traffic that has not moved 2 m in 20 s turns round
(`Officer._turnAway`, `PATROL_GIVE_UP`); patrols do not pick dead-end tips.
Rig trap: a unit stopped over 14 s more than 200 m from the player is retired
(`Dispatcher._manageRoster`), so a stuck-unit rig with the player far away
measures nothing. `tests/quarrypatrol.js` (`__runQuarryPatrol`,
`__runDeadEndHold`). Asked for: **10 s on the quarry's ledges while wanted,
then a 10-to-0 countdown, then busted** (`Heat._checkLedges`, time summed over
all ledges, reset after 60 s off them; floor, rim and cutting do not count;
`tests/ledgebust.js`) -- it stands in for police that cannot reach a ledge.
The ledges' scrub was removed on request; it never had a collider.

The flyable helicopter tilts to a full **180 degrees** in pitch and roll, which
was asked for twice; the things that stop it being twitchy are `CYCLIC_RATE`
and, since it was asked to feel heavier, `CYCLIC_ACCEL`/`CYCLIC_GAIN` -- not the
limits, so do not reach for the limits if it ever feels nervous.

---

## The user

Plays the game, reports in long conversational messages, and often puts three or
four separate issues in one paragraph — read the whole thing and pick them all
out, because they will notice if one is dropped. Their diagnoses are frequently
wrong but their observations are almost always right: when they said buildings
were mis-mapped, the buildings were fine, but the cars really were rocking
backwards and forwards exactly as described. Treat the report as real and the
explanation as a hypothesis to test.

They do not read long replies. See `CLAUDE.md`.

**Wanted, in their words, for later** (23 Oct 2026): a countryside map --
"hills ... that you can kind of go fast and jump over", "a few farm buildings,
maybe, that you can go through", "maybe some woods" -- and traffic, about which
they are wary: "the police routing system ... would just kind of freak out and
start just hitting". They asked to talk about the countryside later. Also on
their list: cleverer police teamwork and rolling roadblocks (several cars
abreast across the road, slowing together -- a one-car rolling block already
exists, README "The rolling block"). Game-mode ideas they liked: heist,
survival, checkpoints, hide and seek, team cops and robbers.

When they report anything about routing, getting stuck or the police driving,
they mean **Wexbury, the town map**, unless they say otherwise ("I'm basically
always talking about the UK map, the town map"). Measure there first.
