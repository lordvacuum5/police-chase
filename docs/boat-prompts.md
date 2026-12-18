# Prompts for the boats

Two briefs, one per Claude session. Paste one into a fresh Claude Code session opened in `C:\Code\police-chase`. They are written so the
other Claude needs nothing from this conversation. Run them one at a time (they both touch `src/game/boats.js`), or the second one
after the first is pushed.

---

## Prompt 1: the police boat

You are working on police-chase, a browser driving game (three.js + Rapier, plain ES modules, no build step). Read `CLAUDE.md` and
`HANDOVER.md` first and follow them: short replies, measure before and after any tuning (rigs in `tests/`, run in the browser on the
dev server at localhost:8477), quote the player in comments and the README, write the numbers in the commit message and README,
commit and push when done, never incur Azure costs, and before every push load all maps (city, wexbury, haldon, today's daily,
seaside) with `tests/allmaps.js` and check they run with 0 errors.

**What exists.** On the Saltmouth map (`seaside`) the player can take a boat from the beach (F, `src/game/steal.js`). Boats are
vehicles with `spec.boat` (`src/game/vehicles.js` `boatSpec`), floated and driven by `Vehicle._boatPass` in `src/physics/vehicle.js`.
`src/game/boats.js` places them (`map.boatSpots` in `src/world/seaside.js`) and runs the police boat: when you have been afloat
with stars for 4 s it launches out of sight towards the harbour mouth, chases you, and busts you if it is alongside (12 m) while
you are under 2 m/s for 3 s. Its body is `boatMesh('police')` in `boats.js`: a few boxes built with `MeshBuilder`
(`src/util/meshbuild.js`: `addBox`, `addTaperedBox`, `addLoft`, `addGeometry`), vertex colours, `rockDetail(mesh, 'wood', 1.4)` for
texture. The player said of it: "the positioning of the police boat isn't right".

**What to make.**
1. A proper UK police patrol boat model, still built in code (no model files): a deep-V hull (use `addLoft` sections so the bow
   rises and narrows), a wheelhouse with windows, a blue and yellow battenburg band along both sides, POLICE on the sides (a canvas
   texture decal, as `src/world/station.js` `signTexture` does), a mast with blue lights that flash when the boat's `lightsOn` is
   true (look at how police cars flash their lamps in `src/main.js`), and a white wake behind it at speed. Smooth hull paint rather
   than wooden boards (a GRP hull). Keep it about 7.2 m by 2.5 m so the physics (`boatSpec` dims) still fits; check that the drawn
   hull sits at the waterline when floating (compare `Vehicle.waterAt` to the hull bottom), and that it does not look sunk or
   hovering.
2. Make it chase better. Test it in a rig (copy the pattern in `tests/carnchase.js`) around the harbour arms, the pier legs and
   the headland, and fix any getting stuck. Record how long it takes to catch a drifting boat and how far behind it stays when you
   go flat out, before and after.
3. Its own radio lines when it launches and when it is alongside. Any new radio lines need the voice pack rebuilt:
   `cd tools/voice && /c/Code/kokoro-voice/venv/Scripts/python build.py` (in the background; it bumps VERSION in
   `src/game/radiovoice.js`); commit the changed `resources/voice/*.bin`.

Do not make wanted level 5 any easier. Keep `window.__old*` toggles for the old behaviour where you change one.

---

## Prompt 2: the fire boat

You are working on police-chase, a browser driving game (three.js + Rapier, plain ES modules, no build step). Read `CLAUDE.md` and
`HANDOVER.md` first and follow them: short replies, measure before and after any tuning (rigs in `tests/`, run in the browser on the
dev server at localhost:8477), quote the player in comments and the README, write the numbers in the commit message and README,
commit and push when done, never incur Azure costs, and before every push load all maps (city, wexbury, haldon, today's daily,
seaside) with `tests/allmaps.js` and check they run with 0 errors.

**What exists.** On the Saltmouth map (`seaside`) a fire boat lies off the lifeboat station. The player can take it (F,
`src/game/steal.js`). In `src/game/boats.js`, `Boats._monitor` gives it a water cannon: hold Space (or the mouse) and it sprays the
nearest burning square within 80 m (`FIREBOAT_REACH`), drawn as the fire crew's jet (`em.playerJet`, `src/game/emergency.js`
`addCannon`, `_drawFx`). Its body is `boatMesh('fire')` in `boats.js`: a few boxes with `MeshBuilder` (`src/util/meshbuild.js`),
vertex colours, board texture. Building fires douse at 0.14 a second (the engine's hose, `src/game/servicemode.js`, is 0.2 and
aimed by hand). The player said "It's also way too easy to put out house fires", so do not make it easier.

**What to make.**
1. A proper fire boat model, built in code: a red deep-V hull (`addLoft`), a white wheelhouse, two roof monitors (the real one from
   `addCannon` plus a second for show), hose reels and lockers on deck, FIRE in white on the sides (canvas texture), blue lights
   that flash when it is on a call, and a wake at speed. Keep about 7.2 m by 2.5 m (`boatSpec` dims) and check it sits at the
   waterline when floating.
2. Let the player aim the monitor by hand as the fire engine's hose is aimed (`ServiceMode._aimHose`, `_landing`), so it is not
   only self-aiming. Keep self-aim as a fallback on touch screens. Measure how long a 45 s-old building fire takes to put out with
   the boat, before and after (see `tests/firehose.js` for the pattern), and keep it no easier than the engine.
3. In fire crew mode (`ServiceMode`, `kind 'fireengine'`) on Saltmouth, offer the fire boat for fires within 80 m of the sea: a
   button or key to swap into the boat at the lifeboat slipway and back.

`src/game/emergency.js` may have uncommitted work from another session: read `git status` first and do not commit someone else's
hunks. Keep `window.__old*` toggles for the old behaviour where you change one.
