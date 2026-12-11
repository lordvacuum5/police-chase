# The ambulance model

Please build a 3D model of an **American ambulance** for a browser driving game (three.js). It drives around as ordinary
traffic on every map. There are no reference pictures, so build it from the description below. It should be recognisably a
modern US ambulance.

Save it as **`ambulance.glb`**.

## What it looks like

A **Type III ambulance**: a cutaway van cab at the front with a big square box body behind it, like a Ford E-450 chassis.

* **Cab:** a full-size American van front: a tall square nose and bonnet, a wide chrome or black grille, big rectangular
  headlamps, a bumper, two doors with door mirrors on long arms.
* **Box (patient compartment):** a tall square box behind the cab, slightly wider and taller than the cab. It has rounded
  vertical corners, a rear door pair and a side door on the kerb (right-hand) side, both with small windows. There are
  diamond-plate (chequer-plate) kick panels along the bottom edge and a rear step bumper.
* **Rear wheels:** single at the front, **dual rear wheels** at the back, as the real chassis has.
* **Colour:** white body with a **red stripe** (or red-orange) running the full length at about waist height, and a thinner
  stripe above it.
* **Markings:**
  * **AMBULANCE** written in reverse across the front of the box above the cab (so it reads right in a mirror), and normally on
    each side and the back.
  * A blue **Star of Life** (six-armed star with a snake-and-staff) on each side, the back and the roof.
  * **EMERGENCY** or a unit number (for example "MEDIC 7") on the sides.
* **Warning lights:** these stay in the model as plain, unlit lens plastic, as follows:
  * a **light bar** on the cab roof, red and white;
  * **red corner lights** at the top four corners of the box;
  * red and white lights low on the sides and back.

  The game draws the flashing on top.

## Format

* **glTF 2.0 binary (`.glb`)**, uncompressed (no Draco, meshopt or KTX2).
* **Nose along +Z, Y up, metres**, standing on its tyres on Y = 0.
* **One material, one texture** (1024 × 1024, 2048 at most), with all markings baked in.
* **6,000–15,000 triangles.** Spend them on the silhouette, not the interior or underside.
* No animation, cameras, lights or collision meshes. Apply all transforms before export (scale 1, no rotation on the root),
  and do not mirror parts with a negative scale.

## Size

| | |
|---|---|
| length | 7.0 m |
| width (body, not mirrors) | 2.4 m |
| height (top of box, not lights) | 2.9 m |
| wheelbase | 4.2 m |
| track, front / rear | 1.75 m / 1.75 m (to the outer rear tyre's centre) |
| tyre radius | 0.40 m |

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
