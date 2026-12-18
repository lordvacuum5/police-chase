# Prompts for the boat models

Two briefs, for two separate Claude Code sessions. Open each in `C:\Code\police-chase` and paste the whole prompt. They can run at
the same time as each other and as other work: each one owns one file and touches nothing else. No pictures needed; everything
is written down here.

---

## Prompt 1: the police boat and the fire boat

You are making two boat models for police-chase, a browser driving game (three.js r185, plain ES modules, no build step). Read
`CLAUDE.md` first and follow it (short replies; commit and push when done; never incur Azure costs). Another Claude session is
working in this folder at the same time on the boats' gameplay, so **edit only `src/game/boatmodels/service.js`**. Do not change any
other file, and commit only that file.

**The file.** `src/game/boatmodels/service.js` is a placeholder made of a few boxes. Replace its contents with good models, keeping
the same exports: `SIZE`, `policeBoatModel()` and `fireBoatModel()`. Both functions take no arguments and return a new `THREE.Group`
each time they are called.

**Rules the game depends on.** These are strict: the physics and the gameplay rely on them.
- The bow points towards +Z. The origin is the middle of the hull seen from above, and **y = 0 is the waterline**.
- The footprint is `SIZE`: police 7.2 m long and 2.5 m wide, fire 7.2 m long and 2.5 m wide. The hull fills that box and doesn't
  overhang it by more than about 5 cm. You may change `SIZE` by up to 0.6 m each way if the boat really needs it.
- The hull goes down to about 0.6–0.8 m below the waterline. **Nothing may be more than 3.2 m above the waterline**, masts and lamps
  included, because boats go under bridges.
- Flashing lamps are meshes named `'beacon-blue'`, each with **its own material** (not shared), so the game can switch them on and off.
  Make them a bright `MeshBasicMaterial`, blue 0x1f5bff.
- The fire boat also needs an empty `THREE.Object3D` named `'monitorMount'`, placed on a flat bit of the foredeck where the water
  monitor's base sits. Its position is the bottom of the monitor. The game adds the monitor itself and aims it, so don't model one.
- Call `castShadow = true` on every mesh. Keep each boat under 8000 triangles.
- No model files and no image files. Build everything in code. Any text or texture comes from a canvas drawn in code.

**What they look like.**
- *Police boat:* a modern UK police patrol RIB or launch.
  - A dark navy GRP deep-V hull. The bow rises and narrows; use cross-sections, e.g. `addLoft` in `src/util/meshbuild.js`, or
    `THREE.BufferGeometry` built by hand. Don't use a box with a wedge on the front.
  - A grey inflatable collar (tube) round the sides and the bow.
  - A white wheelhouse with dark tinted windows all round, and a grab rail on its roof.
  - A blue and yellow battenburg checker band along both sides of the hull. "POLICE" in big white or dark letters on both sides of the
    wheelhouse, from a canvas texture.
  - A short radar or light mast on the roof, with two `beacon-blue` lamps, a white masthead light, and a small radar dome.
  - Two outboard engines on the transom, and a towing post.
- *Fire boat:* a harbour fire and rescue launch.
  - A red hull with a white band along the sheer line. "FIRE RESCUE" on both sides in white, from a canvas texture.
  - A white wheelhouse set a little aft, with windows all round, and a yellow or white roof.
  - Chequered red and yellow on the stern quarters.
  - One `beacon-blue` lamp each side on the wheelhouse roof (two in all), plus floodlights on the roof facing forward.
  - An open foredeck with railings, and the `monitorMount` on it, about 1.5–2.5 m ahead of the middle.
  - Hose reels on the deck, a grab rail, and fenders hung on the sides.
- Both: smooth painted hulls, not wooden boards. Use `THREE.MeshStandardMaterial` (roughness about 0.45, a little metalness on
  fittings) or vertex colours with `shinyVertexMaterial` from `src/util/meshbuild.js`. They will be seen from 5 m to 200 m away, in day,
  night, rain and snow. Make the silhouettes read clearly: you should know at a glance which one is the police and which the fire boat.

**How to look at them.** Start the dev server (`.claude/launch.json`, name `police-chase`, port 8477). Load the Saltmouth map:
in the page, run `sessionStorage.setItem('pc.map','seaside'); location.reload()` and wait about 30 s. Then run:

```js
const b = await import('/tests/boatmodels.js?v=' + Date.now());
await b.showBoats();                 // all four boats side by side on the water; take a screenshot
await b.showBoats({ angle: 90 });    // side on; 0 is from the bow, 180 from the stern; { dist: 9 } is closer
b.checkBoats();                      // sizes against SIZE, depth, height, triangles, whether the named parts exist
```

It reimports the models on every call, so edit and call again without reloading. The faint white sheet is the waterline. Check
that each hull sits in the water, neither sunk nor floating above it. `checkBoats()` has to show the length and beam within 5 cm
of `SIZE`, `highest` at 3.2 or less, `beacons: yes`, and for the fire boat `monitorMount: yes`. Look at every side, including from
above at about 40 m, and at night (pick night on the menu).

When they look right, run the game for a minute on the seaside map with no errors in the console. Then commit only
`src/game/boatmodels/service.js` and push. The commit message says what you made, with the sizes and triangle counts from
`checkBoats()`, and ends with your usual co-author line. Reply with one or two lines.

---

## Prompt 2: the two civilian boats

You are making two boat models for police-chase, a browser driving game (three.js r185, plain ES modules, no build step). Read
`CLAUDE.md` first and follow it (short replies; commit and push when done; never incur Azure costs). Other Claude sessions are working
in this folder at the same time, so **edit only `src/game/boatmodels/civil.js`**. Do not change any other file, and commit only that
file.

**The file.** `src/game/boatmodels/civil.js` is a placeholder made of a few boxes. Replace its contents with good models, keeping
the same exports: `SIZE`, `launchModel(paint)` and `speedboatModel(paint)`. Each takes a hull colour (a number, `0xRRGGBB`) and returns
a new `THREE.Group` each time it is called. Several of each are moored at once in different colours, so the hull paint must come
from `paint`. Keep the trim, decks and cabins in fixed colours.

**Rules the game depends on.** These are strict: the physics and the gameplay rely on them.
- The bow points towards +Z. The origin is the middle of the hull seen from above, and **y = 0 is the waterline**.
- The footprint is `SIZE`: the launch is 7.2 m long and 2.5 m wide, the speedboat 6.2 m long and 2.3 m wide. The hull fills that box
  and doesn't overhang it by more than about 5 cm. You may change `SIZE` by up to 0.6 m each way if the boat really needs it.
- The hull goes down to about 0.5–0.7 m below the waterline. **Nothing may be more than 3.2 m above the waterline**, because boats go
  under bridges.
- Call `castShadow = true` on every mesh. Keep each boat under 8000 triangles.
- No model files and no image files. Build everything in code. Any text or texture comes from a canvas drawn in code.

**What they look like.** These are the boats anybody can take, including the getaway driver. They should look like ordinary
boats from a small British harbour town, and nothing like the police or fire boats: no blue lamps and no checker bands.
- *Harbour launch* (`launchModel`): a small cabin motor boat, the kind used for fishing trips and harbour tours.
  - A displacement hull with a gentle sheer, a rounded bow and a flat transom.
  - The hull is in `paint`, with a white or cream band along the top and a dark red antifouling stripe at the waterline.
  - A wooden-looking deck (a light brown) and a small wheelhouse forward of the middle, with windows and a wooden door.
  - An open cockpit aft with a bench seat and a lifebuoy on the wheelhouse back.
  - A short mast with a white light, a rope coil, and fenders on the sides.
  - A made-up name and number on each bow, from a canvas texture, e.g. "SM 214" (SM for Saltmouth). Vary the name per call from a small
    list, picked at random.
- *Speedboat* (`speedboatModel`): a sporty open motor boat, low and fast-looking.
  - A sharp deep-V hull with a pointed raked bow and spray rails.
  - The hull is in `paint`, with a white deck and a contrasting go-faster stripe.
  - A curved, tinted wraparound windscreen, two bucket seats behind it, and a padded bench at the back.
  - A big black outboard engine on the stern, and chrome grab rails.
- Smooth painted hulls, not wooden boards; the launch's deck may look like wood. Use `THREE.MeshStandardMaterial` (roughness about 0.45)
  or vertex colours with `shinyVertexMaterial` from `src/util/meshbuild.js`. They will be seen from 5 m to 200 m away, in day, night,
  rain and snow, so give them clear silhouettes: the two have to be easy to tell apart.

**How to look at them.** Start the dev server (`.claude/launch.json`, name `police-chase`, port 8477). Load the Saltmouth map:
in the page, run `sessionStorage.setItem('pc.map','seaside'); location.reload()` and wait about 30 s. Then run:

```js
const b = await import('/tests/boatmodels.js?v=' + Date.now());
await b.showBoats();                 // all four boats side by side on the water; take a screenshot
await b.showBoats({ angle: 90 });    // side on; 0 is from the bow, 180 from the stern; { dist: 9 } is closer
b.checkBoats();                      // sizes against SIZE, depth, height, triangles
```

It reimports the models on every call, so edit and call again without reloading. The faint white sheet is the waterline. Check
that each hull sits in the water, neither sunk nor floating above it. `checkBoats()` has to show the length and beam within 5 cm of
`SIZE` and `highest` at 3.2 or less. Try a few colours (`launchModel(0x1f4e79)`, `0xb22222`, `0x2e6b3a`, `0xf0f0f0`, `0xd9a21b`). Look
from every side, and from above at about 40 m.

When they look right, run the game for a minute on the seaside map with no errors in the console. Then commit only
`src/game/boatmodels/civil.js` and push. The commit message says what you made, with the sizes and triangle counts from
`checkBoats()`, and ends with your usual co-author line. Reply with one or two lines.
