# The fire engine model

Please build a 3D model of an **American fire engine** for a browser driving game (three.js). It is driven by the AI around
the maps from the fire station. There are no reference pictures, so build it from the description below. It should be
recognisably a modern US fire engine.

Save it as **`fire-engine.glb`**.

## What it looks like

A modern **pumper engine** on a custom cab, like a Pierce or E-One.

* **Cab:** a tall, flat-fronted, forward-control cab with the engine under it. It has a big flat windscreen, a raised-roof
  crew cab behind it with four doors, and a chrome grille and front bumper. The bumper is extended, with a front hose well
  and twin air horns set in it.
* **Body:** behind the cab, a long box body with roll-up **equipment compartment doors** down both sides. They are polished
  aluminium shutters, three or four per side, and above them is a hose bed with ladders racked along one side.
* **Pump panel:** a pump control panel just behind the cab on both sides, with gauges and valve handles. A brief suggestion of
  them is enough.
* **Back:** a rear step and grab rails at the back.
* **Rear wheels:** single at the front, **dual rear wheels** at the back.
* **Colour:**
  * fire-engine **red** body;
  * a **white** cab roof;
  * a gold or white **stripe** along the sides;
  * polished aluminium compartment doors, wheels and diamond-plate.
* **Markings:**
  * **FIRE DEPT** or **FIRE RESCUE** and an engine number (for example "ENGINE 12") on the cab doors and sides;
  * a gold Maltese-cross badge on the cab doors;
  * red and yellow reflective chevrons on the back.
* **Warning lights:** these stay in the model as plain, unlit lens plastic, as follows:
  * a **light bar** on the cab roof, red and white;
  * red lights on the front corners, the sides and the back.

  The game draws the flashing on top.

## Format

* **glTF 2.0 binary (`.glb`)**, uncompressed (no Draco, meshopt or KTX2).
* **Nose along +Z, Y up, metres**, standing on its tyres on Y = 0.
* **One material, one texture** (1024 × 1024, 2048 at most), with all markings baked in.
* **8,000–18,000 triangles.** Spend them on the silhouette, not the interior or underside.
* No animation, cameras, lights or collision meshes. Apply all transforms before export (scale 1, no rotation on the root),
  and do not mirror parts with a negative scale.

## Size

| | |
|---|---|
| length | 10.0 m |
| width (body, not mirrors) | 2.5 m |
| height (cab roof, not lights) | 3.1 m |
| wheelbase | 5.2 m |
| track, front / rear | 2.05 m / 1.85 m (to the outer rear tyre's centre) |
| tyre radius | 0.53 m |

## Named nodes the game needs

**`wheel_fl`, `wheel_fr`, `wheel_rl`, `wheel_rr`**: front-left, front-right, rear-left and rear-right, as seen from the
driver's seat. The game measures them to line up the body, then hides them and draws its own wheels, which spin and steer.

* At the back, name only the **outer** tyre of each dual pair `wheel_rl` / `wheel_rr`.
* Leave the inner dual tyres as unnamed body parts.
* Model each named wheel as a closed tyre and rim, with a clear gap to the arch.
* Nothing else should be named `wheel_...`.

## Checking it

It goes in `resources/models/`. The game fits it by its wheels, so being a few centimetres out does not matter. A model
that faces backwards can be turned in the game's settings, but please export it nose along +Z.
