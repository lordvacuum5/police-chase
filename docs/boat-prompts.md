I'm making a browser driving game in three.js (version r185, plain ES modules, no build step) and I need four boat models
written in JavaScript code. I'll paste your finished file straight into the game, so please follow the rules below exactly.

## What I need back

**One complete JavaScript file**, `boatmodels.js`, in a single code block, with nothing left out or shortened ("..." or "rest the
same" breaks the game). It starts with `import * as THREE from 'three';` and imports nothing else: no loaders, no model files, no
image files, no other libraries. It exports exactly these:

```js
export const SIZE = {
  police:    { l: 7.2, w: 2.5 },
  fire:      { l: 7.2, w: 2.5 },
  launch:    { l: 7.2, w: 2.5 },
  speedboat: { l: 6.2, w: 2.3 },
};
export function policeBoatModel() { /* returns a new THREE.Group */ }
export function fireBoatModel() { /* returns a new THREE.Group */ }
export function launchModel(paint) { /* paint is a hull colour like 0x1f4e79; returns a new THREE.Group */ }
export function speedboatModel(paint) { /* the same */ }
```

Each function builds and returns a **new** group every time it's called (several of each boat are in the game at once).

Before the final file, please build an **HTML artifact preview**, so you can see the boats and fix them: all four side by side on a
flat blue water plane at y = 0, a bit of sky colour, a sun light and an ambient light, orbit controls, buttons for day and night, and a
way to switch the launch's and speedboat's paint colour. Use three.js r185 from a CDN with an import map. Look at it from every
side, close up and from far away, and fix anything that looks wrong before you give me the final file. The final file must have
exactly the same model code as the preview.

## Rules the game depends on (strict)

- **Facing and origin:** the bow (front) points towards **+Z**. The group's origin is the middle of the hull seen from above (half
  way along, half way across), and **y = 0 is the waterline**. The hull goes down to about 0.6–0.8 m below it (y ≈ -0.7). Everything
  else is above.
- **Size:** each boat's hull fills its `SIZE` box (`l` along Z, `w` across X) and doesn't stick out past it by more than about 5 cm.
  The game's physics uses that box. You may change a `SIZE` number by up to 0.6 m if a boat really needs it, but keep it in `SIZE`.
- **Height:** **nothing may be higher than 3.2 m above the waterline**, masts and lamps included. The boats go under bridges.
- **Flashing lamps:** on the police boat and the fire boat, the blue lamps are meshes with `name = 'beacon-blue'`. Each has **its own
  material** (not shared with anything), a bright `THREE.MeshBasicMaterial` in blue 0x1f5bff. The game switches them on and off.
- **Fire boat monitor mount:** the fire boat has an empty `THREE.Object3D` with `name = 'monitorMount'` on a flat bit of the foredeck,
  about 1.5–2.5 m ahead of the middle. Its position is where the base of the water cannon sits. **Don't model the water cannon**: the
  game adds its own there and aims it.
- **Shadows:** set `castShadow = true` on every mesh.
- **Size budget:** under 8000 triangles per boat. Reuse geometries and materials inside one boat where you can, except the lamps.
- **Text and textures:** only from a `<canvas>` drawn in code (`new THREE.CanvasTexture(canvas)`, with `colorSpace =
  THREE.SRGBColorSpace`). No image URLs.
- **Materials:** `THREE.MeshStandardMaterial`, roughness about 0.45, a little metalness on fittings (rails, engines). Smooth painted
  hulls (fibreglass), not planks. Use `side: THREE.DoubleSide` on anything thin and open, so it doesn't vanish from one side.
- **Shapes:** build real hull shapes, not a box with a wedge on the front. A hull from cross-sections joined into a
  `THREE.BufferGeometry` works well: the bow rises, narrows and comes to a stem, the bottom is a V, and the stern is a flat transom.
  Set the normals (`computeVertexNormals()`) so it shades smoothly.
- They'll be seen from 5 m to 200 m away, in day, night, rain and snow, so give them clear outlines. You should be able to tell all
  four apart at a glance.

## The four boats

They're from a small British seaside harbour town called Saltmouth.

### 1. Police boat (`policeBoatModel`)

A modern UK police patrol boat:
- A dark navy deep-V hull, with a grey inflatable collar (a fat round tube) running along both sides and round the bow.
- A white wheelhouse a little forward of the middle, with dark tinted windows all round, and a grab rail on its roof.
- A blue and yellow checker band (battenburg) along both sides of the hull.
- "POLICE" in big letters on both sides of the wheelhouse, from a canvas texture.
- A short mast on the wheelhouse roof, with two `beacon-blue` lamps, a white masthead light and a small radar dome.
- Two black outboard engines on the transom, and a towing post on the aft deck.

### 2. Fire boat (`fireBoatModel`)

A harbour fire and rescue launch:
- A red hull with a white band along the top edge, and "FIRE RESCUE" in white on both sides, from a canvas texture.
- A white wheelhouse set a little aft of the middle, with windows all round and a yellow roof.
- Red and yellow chequers on the stern corners.
- One `beacon-blue` lamp on each side of the wheelhouse roof (two in all), and floodlights on the roof facing forward.
- An open foredeck with railings round it, and the `monitorMount` on that deck.
- Hose reels on the deck, a grab rail, and fenders hung on the sides.

### 3. Harbour launch (`launchModel(paint)`)

A small cabin motor boat, the kind used for fishing trips and harbour tours. Anybody can take it in the game, including the getaway
driver, so it must look nothing like the police or fire boats: no blue lamps and no checkers.
- A round-bilged hull with a gentle sweep up to the bow, a rounded bow and a flat transom.
- The hull is in `paint`, with a cream band along the top and a dark red stripe at the waterline.
- A deck that looks like light wood, and a small wheelhouse forward of the middle with windows and a wooden door.
- An open cockpit at the back with a bench seat, and a lifebuoy on the back of the wheelhouse.
- A short mast with a white light, a coil of rope, and fenders on the sides.
- A name and number on each bow, from a canvas texture, like "SM 214" (SM is for Saltmouth). Pick it at random from a small list
  each time the function is called.

### 4. Speedboat (`speedboatModel(paint)`)

A sporty open motor boat, low and fast-looking, also one that anybody can take. Again, no blue lamps and no checkers.
- A sharp deep-V hull with a pointed, raked bow and spray rails along the sides.
- The hull is in `paint`, with a white deck and a contrasting go-faster stripe.
- A curved, tinted wraparound windscreen, two bucket seats behind it, and a padded bench at the back.
- A big black outboard engine on the stern, and chrome grab rails.

## Checklist before you give me the file

- All four are in the preview and look right from every side, day and night.
- Each hull sits in the water at y = 0 (not floating above it, not sunk), and the bow points to +Z.
- Length and beam match `SIZE` to within about 5 cm, and nothing is above y = 3.2.
- The police and fire boats have `beacon-blue` lamps, each with its own material. The fire boat has `monitorMount`.
- The launch and the speedboat change hull colour with `paint`.
- The file imports only `three`, exports exactly `SIZE` and the four functions, and is complete in one code block.
