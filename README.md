# First Responders (was Police Chase)

A 3D police pursuit game. You are the escapee; the police coordinate to stop you.

> **New to this project?** Read [HANDOVER.md](HANDOVER.md) for the state of play
> and [CLAUDE.md](CLAUDE.md) for how work is done here. This README is the
> design document and is long on purpose: it is where the measurements live,
> including the ones that failed.

Runs in the browser on **three.js** (rendering) and **Rapier** (rigid-body physics),
both vendored locally in `vendor/` so the game works offline. No build step, no
Node, no bundler — the browser loads the ES modules directly. All sound is
synthesised at runtime, so there are no audio files either.

---

## Running it

```bash
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

That starts a small static server (built on .NET's `HttpListener`, so nothing to
install) and opens the game. Use `-Port 9000` to change the port, `-NoBrowser`
to skip opening a window.

The files **must** be served over HTTP. Opening `index.html` from disk will not
work — browsers refuse ES module imports and WASM loads on `file://`.

**Ctrl+C** stops the server. If you ever need to kill one from elsewhere, note
that the listening port belongs to the kernel's HTTP.sys driver, not to
PowerShell — looking up the port owner gives you PID 4 (System). Find it by
command line instead:

```powershell
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.CommandLine -like '*serve.ps1*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

## Being the police on your own

**BE THE POLICE** on the menu puts you in a patrol car and gives the getaway
car to the computer. It was asked for as a way to try the police side without
arranging a multiplayer game: *"where you can be the police, but not chasing [a
person], but chasing a computer that's driving a getaway vehicle... so I can
easily test out and, you know, it's just a cool feature without having to play
in multiplayer."*

You pick your police car, your ground and your weather as usual. The suspect
turns up in one of the three runner cars, **on the road ahead of you and
pointing away**, 70 to 190 m off and within about 57 degrees of straight ahead.
It is **not wanted at all** when it turns up, and it drives like anything else
on the road for the first ten to sixty seconds -- lane discipline, the posted
limit, junctions taken properly. Then it goes. Nothing announces it: a unit
that can see it doing ninety calls it in through the same `_checkProvocation`
that has always watched the player, and the pursuit starts from one star and
climbs. You can sit behind it the whole time it is behaving and nothing will
happen, which is the point: *"they should drive normally for a bit and then
within a random time between ten seconds and one minute they should suddenly
start speeding off... and if a police car sees them like normal, then it will
start pursuit."*

There are really two drivers in `runner.js`, and which one is at the wheel
changes the route geometry as well as the speed -- the cruising one keeps a
lane and uses 9 m junction fillets, the running one uses the width of the road
and 16 m. One of them was most of a bug: corner-cutting through the gaps
between buildings used to be on from the first frame and with 0.6 m of
clearance, so the getaway car spent the chase threading alleys barely wider
than itself. Cuts are now only taken while running *and* more than 140 m clear
of everybody, with the 1.2 m the police use on the same network. The rest of the force comes out with
you, the radio works, roadblocks go in, and the helicopter flies. Stop them and
the screen says **SUSPECT DETAINED**; lose them and it says **SUSPECT LOST**
and the run carries on.

Both of those were wrong first time round and reported: *"the criminal car
should start in front of me... it spawns in a bad place"*, and *"it started at
wanted level two for some reason"*. The spawn took any road node in a distance
band, which on a city map is as likely to be behind you or across a dual
carriageway as in front, so the pursuit opened with half a minute of looking
for it; and two stars was forced so the force would turn out in numbers, which
skipped the part of a chase where it is still only you and them.

Facing away matters as much as being ahead. A car pointing at you has to turn
round before it can run, which looks like a bug and hands you the first ten
seconds.

**The getaway driver is in `src/ai/runner.js`**, and it is deliberately the
mirror of the intercept solver rather than anything new. `RoadGraph.predict`
already expands the road network forward from a car -- every junction it could
reach inside a horizon, when it would arrive, and how likely that way is for a
driver who mostly goes straight on. The dispatcher uses that to work out where
to cut you off. Run the same expansion from the runner and score each junction
by how far it is from the nearest police car instead, and *where do I go*
answers itself. It re-asks about once a second.

| | |
|---|---|
| Horizon | 22 s of road. At 40 s everything scores the same and it picks a corner of the map and drives at it through whatever is in between; at 8 s it cannot see past the nearest pursuer and dithers at junctions |
| Time cost | 6 m/s — a second of driving is worth about six metres of daylight, so it takes the longer road only when that road genuinely ends up further away |
| Threat radius | 60 m. Inside that a junction is scored as if the police car were sitting on it, which is what stops it driving into a roadblock it can see |

The reused primitive is most of why the file is small, and it means the
getaway car plans with exactly the same model of the road the force uses
against it, which is the right kind of fair.

**It keeps the road it is on.** The first version re-chose its junction from
scratch every plan, and the two best options are usually within a few points of
each other -- so it swapped between them, turning into a junction, changing its
mind halfway, and scrubbing across the road to pick up the other line. Reported
as *"they turn sort of weird"*. A new junction now has to beat the current one
by a fifth before it is taken, which is the same guard `Officer._goTo` has
carried on the police side for the same reason.

The other half of that was a mismatch nobody would see by reading either side
alone: routes are built with the 16 m cut-corner fillet a car in a hurry gets,
but the Driver's default `arcFloor` is 6 m, the lane-discipline figure. The
speed planner was braking for a corner far tighter than the one actually
coming and then arriving with the wrong line for the one that was. The police
use 13 on exactly these routes; so does this now. Between the two fixes the
time it spends on the carriageway went from **72% to 93%**.

**Two things it does not do itself.** Getting unwedged is the Driver's own job
and it already does it -- `planSpeed` notices a car that is asking to move and
not moving, reverses out, and raises `needsRepath`. A second recovery written
on top fought the first and left the car rocking against the wall it hit.

And a pinned car gives up. Measured on a chase that would not end: the suspect
was PITed onto a pavement, a unit stopped a few metres off it, and then nothing
happened for the rest of the run -- the Driver kept reversing, which moved the
car a few centimetres, which reset the arrest clock in `heat.js`, which wants
the suspect under 3 km/h. The police side has had exactly this guard for the
same reason since boxes were added (`Officer._holdingArrest`). With it, the
arrest completes.

**The car is quicker and tougher than anything the force has**, and only that
car: `getawaySpec` in `game/vehicles.js` gives it 1.40/1.42 of grip against the
police player's 1.24/1.25, a quarter more torque, and a flat durability of 4.0.

Durability was the one that decided the chases, and not the one reached for
first. *"The police seem pretty able to get them, it's pretty easy."* Traced,
the car was not being outdriven -- it was being broken. The three cars that can
turn up run from 1.40 (the Stiletto) to 3.2 (the Runner), so which one the
session happened to pick changed the difficulty more than any handling figure,
and the fragile one collected 75% damage from PITs and was stopped dead on the
road. Durability only divides incoming collision damage, so a flat 4.0 costs
the player nothing they were promised: mass is untouched, a shove is exactly as
effective as it was, and you can still push them into a wall. It just takes
more than a couple of taps. Asked for in those terms --
*"they need to be faster... better grip than the normal actual car has,
because they need to be better than the police cars. Don't downgrade the police
cars, obviously -- only upgrade the other car"* -- so nothing the force drives
is touched, including the half-tonne of extra mass `drivablePoliceSpec` gives
your own car. The getaway car stays light: being easy to shove is the price of
being quick, and it is the way back into a chase you are losing.

**Measured**, in three runs on the same map:

All with the player's car driven the way a pursuing unit drives, which is a
harder opponent than a person:

| | mean while running | top | damage taken | outcome |
|---|---|---|---|---|
| first cut | 49 km/h | 115 km/h | — | arrested at 46 s |
| grip and torque up | 67 km/h | 182 km/h | 52% | arrested at 103 s |
| durability 4.0 as well | 88 km/h | 178 km/h | 44% | **survived the full 180 s** |

The last one is the shape wanted: the gap closed to 2 m repeatedly and the
wanted level reached 2.7 with seven units out, so it is constantly nearly
caught -- it just cannot be ended with two taps any more. Time on the
carriageway went 72% to 93% over the same period, from the cornering fixes
above.

With nobody chasing at all, the AI force on its own no longer catches it, and
that is the right answer: the player is supposed to be what decides it.

**One getter did most of the plumbing.** The dispatcher, the roadblocks, the
helicopter and the heat were all handed `this.player` directly, because for the
whole life of the game the player *was* the quarry; they now take
`Game.quarry`, which is the runner's car when there is one. The dispatcher's
own perception then does the real work -- range by wanted level, line of sight
through buildings, the helicopter looking down -- so none of that had to be
rewritten. The single thing it cannot do is see out of the player's windscreen,
because a police player is not in `dispatcher.units`; that is a range check and
a raycast in `Game._runnerSight`, and without it you could sit behind the car
with it filling the screen and the force would call it lost.

The score does not run on this side. It is points for staying wanted, so it was
crediting the officer for the suspect's work; the line is hidden instead.

## Multiplayer

One player runs; everyone else is a police car, alongside the AI.

The menu offers four ways in, in two groups, because they answer two questions
rather than one -- how many of you there are, and which side you are on:
**ON YOUR OWN** (`RUN FROM THE POLICE`, `BE THE POLICE`) and **WITH FRIENDS**
(`HOST A GAME`, `JOIN A GAME`). Each button says underneath which side it puts
you on.

It was a flat row of four and did not survive meeting a player: *"the menu's
really kind of messy -- it's single player, then it says be the police, then
create a game, then join game, and obviously if you join a game you're the
police. So it makes no sense."* Two of the four put you in a police car and
nothing said so, and SINGLE PLAYER was the only one not named after what you
actually do in it.

Hosting asks for a name for the game and then the same three questions
running on your own asks — car, weather, ground — because the host is the escapee and
what they pick is what everybody plays. Joining asks for that name and one
thing more: which police car you turn up in. It does not show a map, because
the map is not yours to choose; it used to show one greyed out, which looked
broken rather than settled. There is no lobby to browse and nothing to sign
into — the name is the whole of it.

**Nothing starts until START is pressed.** Clicking a map used to start the
game on the spot, which meant you could not read what the second map was like
without playing it, and made hosting a game feel like it went off by accident.

A human police player drives a **pursuit car from the first star**, which an AI
unit would not get until three, and chooses which one on the way in. They are a
real unit as far as the rest of the game is concerned: the siren picks them up,
they show on the radar, and **they can make the arrest** — the bust clock is
heat.js measuring the gap to the nearest unit, and a human in a police car is a
unit like any other.

Measured on the car as a person gets it, not as the AI drives it
(`tests/policecars.js`; the escapee's three are in the table further down):

| | top speed | 0–60 | grip | shunts to wreck |
|---|---|---|---|---|
| **Interceptor** | 152 mph | 5.7 s | 1.52 g | 15 |
| **Police SUV** | 145 mph | 7.1 s | 1.53 g | 22 |

Shunts to wreck is hits from a *civilian* car. **One of your own costs a
third** — the same 50 km/h shunt does 2.6% to an interceptor when it comes
from a patrol car and 6.6% when it comes from a Runner, and the patrol car on
the other end of it takes 3.2% rather than 9.0%. As a police player you catch a
lot of those, because the pack is driving at the escapee and you are in the
way: *"the other police cars seem to do loads of damage"*. Two police cars
meeting is a paint swap and somebody's paperwork, not the end of either car,
and it applies both ways round so the pack does not wreck itself on you.

Two, and both marked. The rest of the fleet stays the AI's to drive: the patrol
car because, measured, it is slower than the interceptor, less grippy and no
tougher, so it was a choice nobody would make for a reason, and the unmarked
pursuit car because a police player turns up as a unit that has been sent, with
a light bar on the roof.

**The SUV turns at manoeuvring speed.** It is a long car on a small lock —
2.98 m of wheelbase turned by 0.55 radians — so getting it round a corner in a
town felt like a three point turn. Its own lock goes to 0.62, and its fronts
take a little more of the grip than its rears so the nose uses the extra lock
instead of pushing on (`tests/policeturn.js`, the `lock` set):

| full lock, radius | 20 km/h | 30 km/h | 50 km/h | 90 km/h |
|---|---|---|---|---|
| before | 5.0 m | 5.9 m | 15.5 m | 45.0 m |
| **now** | **4.4 m** | **5.5 m** | **14.3 m** | **42.3 m** |

Body slip is within a degree and a half of what it was at every one of those
speeds, so it turns tighter without being any looser, and more lock than this
only made the back end scrub. The AI's SUVs are untouched.

They are given a callsign, in the order they joined: the first police player is
**U1**, which the radio reads as "Unit one". Typing a name for yourself was
tried and taken out again — it is one more box to fill in before a game that is
meant to be a name and a button, and a callsign is what a unit has. The AI's
pool starts above the numbers held for players, so there is never a second U1;
on your own, with no players to hold numbers for, the AI starts at U1 as it
always did.

**Night and rain belong to the game, not to the player.** Whoever creates it
sets them and everyone else gets them, whatever their own menu says. They used
to be read from each machine separately, so the escapee could be out in the
rain at night while the police had a dry afternoon — and rain takes grip down
to 0.8 of dry, so the two of them were not even driving on the same roads.

**One radio net, not one each.** The chase is run on the escapee's machine, so
every line was said there and nowhere else: a police player heard their own
siren and silence, which is most of the radio missing. Lines now go out with
the rest of the traffic and are spoken on every machine at the same moment, in
the same voice each would have used. They are sent from the one place every
line already passes through, and a line that arrives is never sent on, so
nothing can echo round the room.

**The car is heavier than anything on the other side.** A quarter of a tonne
over the Runner was not enough to feel, because what moves a car in a contact
is momentum: it is now 1938 kg against the Runner's 1425, with the engine up
12% so the weight is not paid for in acceleration. Measured, pushing a Runner
that is standing on its brakes: 12.0 m in five seconds against the fleet car's
9.7, and it leaves them doing 17 km/h rather than 13. The handling is unchanged
— the numbers in the table above were re-measured with the extra weight.

### The car a person drives

Police cars are tuned for the AI, which plans its speed into a corner before it
arrives and never asks for more than it worked out it could have. A person
holds the wheel over and waits to see what happens, and in a stock interceptor
what happens is a slide: *"it's so hard to drive, honestly, it just slides."*

The difference is one setting. Both player cars carry a `highSpeedTyre` (see
"Grip at speed"), which stiffens the lateral curve above about 72 km/h so the
car points where it is going; the fleet has never had it, because nothing
driving those cars needed it. The car a human police player drives now gets the
Runner's version of it, as its own copy of the spec — same body, same model,
same engine — so every AI interceptor is untouched and the chase is unchanged.

Full lock held for two seconds, throttle on (`tests/highspeed.js`):

| body slip, mean / worst | 100 km/h | 140 km/h | 180 km/h |
|---|---|---|---|
| stock interceptor, as the AI drives it | 11.0° / 21.5° | 11.4° / 18.8° | 9.7° / 14.3° |
| **as a person drives it** | **0.4° / 0.8°** | **0.2° / 0.6°** | **0.6° / 1.3°** |
| the Runner, for comparison | 4.9° / 7.5° | 1.6° / 3.3° | 1.0° / 2.2° |

It also holds more grip while doing it — 1.37–1.47 g against 1.14–1.22.

**Where a chase actually happens is lower than that**, and the first attempt at
this matched the Runner exactly — which turned out to be aiming at the wrong
target, because the Runner is a handful too and that is the point of it. The
setting only came in from 72 km/h, so the whole 40–80 km/h band was still the
raw car. It now comes in from 29.

`tests/drivable.js` asks the three questions that spin a rear-drive car for
somebody holding a keyboard, where steering is all or nothing: hold full lock
at a steady speed, hold it and floor the throttle, hold it and lift off.

| at 60 km/h, body slip mean / worst | turn in | on the power | lifting off |
|---|---|---|---|
| the Runner | 3.2° / 4.9° | **8.5° / 18.6°**, and does not gather itself up | 2.1° / 5.0° |
| police car, first attempt | 1.0° / 1.8° | 3.2° / 5.6° | 3.2° / 6.2° |
| **police car, now** | **2.1° / 2.4°** | **1.7° / 2.1°** | **4.2° / 6.4°** |

At 80 km/h it is flatter still — 0.8° at full lock against the Runner's 7.4° —
and it keeps its speed through the corner rather than scrubbing it off: 75 km/h
out of 80, where the Runner leaves with 61.

Lifting off mid-corner at 40 km/h is the one thing still worth respecting —
about 10° of slip, which gathers itself up — and that is deliberate: the car
can still be rotated on purpose, and a handbrake turn is still a handbrake
turn.

#### Turning at chase speeds

*"At higher speeds — like fifty to a hundred — it needs to be slightly better
at turning."* Turning is not the same question as grip, and the grip was
already there: what a driver feels as a car that will not turn is the front
tyres giving up before the rears, so the nose runs wide of the lock they asked
for. The drivable spec's front grip was 1.15 against the rear's 1.25, which is
exactly that, on purpose — it is what kept the tail planted.

At 1.24 the two ends are almost even. Full lock, held at a steady speed
(`tests/policeturn.js`):

| | 50 km/h | 70 km/h | 90 km/h | 100 km/h |
|---|---|---|---|---|
| radius, before | 10.6 m | 21.9 m | 36.6 m | 43.9 m |
| **radius, now** | **10.3 m** | **19.7 m** | **30.6 m** | **36.4 m** |
| body slip, before / now | 4.9° / 5.0° | 1.4° / 1.5° | 0.5° / 0.5° | 0.3° / 0.2° |

A sixth off the circle at the top of that band, and the body is no more
sideways than it was at the bottom of it — it turns better without getting
loose. The three keyboard questions above are unmoved: turn-in at 60 km/h is
2.0° against 2.1°, on the power 1.6° against 1.7°, lifting off 4.4° against
4.2°, nothing spins and everything gathers itself up.

Two other ways in were tried and measured away. Stiffening the front made it
turn *worse* (90 km/h: 36.6 m → 37.9 m), and raising the steering limiter's
lateral target did nothing the tyre change had not already done.

Traction control was not the answer and is not part of this. Every car in the
game already has it (`makeSpec`, 0.85); turning it up moved wheelspin by four
hundredths on tarmac and on grass and body slip not at all. What the car was
short of was grip in the corner, not restraint on the throttle.

**It is not a slow car, and it is not meant to be.** A pursuit car that cannot
stay with the thing it is chasing is scenery: measured, the interceptor a
person drives tops 245 km/h against the Stiletto's 240, and since the front
tyres were evened up it holds 1.52 g against the Stiletto's 1.58 and the
Runner's 1.40. What it gives away is weight — it is half a tonne heavier than
the Runner, which is what makes a shove a shove — and, in the SUV, a second and
a half to sixty. None of this touches the AI's cars: every fleet interceptor is
the spec it always was, so a single-player chase is unchanged.

**Commentary needs somebody with eyes on.** Running a red light is called in
by the unit that saw it — within 120 m, with a clear line to the car — and when
there was nobody, the call fell back to whoever was primary, who then read out
a junction name from the other side of town while the entire force was
searching: *"they kept giving commentary, saying red light through Elmstown
Road, like they knew where I was."* The fallback now only stands in while the
force can actually see the car. The rest of the running commentary was already
gated this way.

### Seeing them, and losing them

A police player's radar shows the suspect **only while the pursuit can actually
see them**. The car is on their machine the whole time — it has to be, to be
driven past and crashed into — but knowing where it is has to be earned:
*"if the other person escapes the sight of the police officers, I can still see
them on the map… I should have to get closer to see them again."*

So the marker follows the same rules as the force's own knowledge: solid while
somebody has eyes on the car, then frozen at the last place it was seen and
**flashing** for the search window, then out altogether. Sight is the real
thing — range, and a line that a building blocks — and a human unit counts as a
spotter like any other, so driving closer is what brings the dot back.

**And only while there is a chase on.** With nobody wanted, the two of you are
just cars driving around a city and the force has no business knowing where the
other one is; the marker used to appear the moment the car came into view of
anything, which gave away somebody who had done nothing and was not being
looked for.

When they are past the edge of what the map shows — which in a chase is most of
the time — the marker is held against the rim as an **arrow pointing the way
they went**, so the map still answers "which way", and it flashes there too
once sight is lost.

### How it is put together

There is no server-side simulation. Every client runs the whole game, and each
one owns exactly the cars it drives:

* the **escapee owns the chase** — their machine runs the dispatcher, the AI
  cars, the heat, the roadblocks and the helicopter, because all of that is
  built around the car being chased, and broadcasts the result thirty times a
  second;
* each **police player owns their own interceptor** and broadcasts that.

Everything a client does not own arrives as packets and is **followed** by an
ordinary car with no engine or suspension of its own, whose velocity is set
each frame to run along the line those packets describe. The player who hits
somebody is the one whose physics decides what the hit felt like, so both cars
bounce on both screens without either side being able to push the other around.

They were kinematic bodies first, which is tidier — put the car where the
packet says and be done — until one touches you. A kinematic body has infinite
mass as far as the solver is concerned, so none of a collision goes into it and
all of it goes into you: an AI car clipping a stationary player at 54 km/h
threw them to **119 km/h** and did 42% damage, where the same hit from an
ordinary car gives 29 km/h and 7%. Following with velocity instead means the
car carries its real 1.7 tonnes into the contact and takes its share. Being
shoved off the line is allowed, and the pull that brings it back is capped
(10 m/s, 6 rad/s) precisely so that a car being leaned on gives way instead of
becoming a battering ram; more than five metres out and it is simply put where
it belongs. Within six metres of your own car the pull drops to a third of
that, because holding a car on its line while somebody leans on it is what made
a hit feel wrong — the car you hit carried on as though nothing had happened.
It gives way for the contact and catches up afterwards, which is what a car
does. Remote cars are drawn
90 ms behind the newest packet and interpolated between the two either side of
it — extrapolating all the time reads beautifully on a straight and badly
everywhere else, because a car that brakes hard carries on into the junction
and is then yanked back.

**Up close, that delay is dropped.** Ninety milliseconds at 80 km/h is two
metres, and two metres is the difference between a shunt and a miss: *"he hit
me, and on my screen he hit me from quite far away — like an in-game metre or
so — but on his screen it looked like he properly hit me."* Both machines drew
what they had; the one doing the hitting was looking at where the other car had
been. So the delay now eases off as a car comes near, and inside about seven
metres it is gone — the car is carried forward along its own velocity instead,
capped at 110 ms of guesswork. Measured, a car doing 80 km/h whose true
position is 0:

| distance away | 100 m | 40 m | 20 m | 5 m |
|---|---|---|---|---|
| drawn at | −1.97 m | −1.96 m | −1.08 m | **+0.02 m** |

The guess is only ever about a car a few metres away, travelling roughly the
way you are, over one packet's worth of time — which is a different thing from
predicting a car three streets off through a junction. The facing is left
alone: a heading does not run on in a straight line the way a position does.

**And a hit that arrives stale is dropped.** If the machine that reported it is
more than 14 m from the car it says it hit by the time the packet lands, it is
thrown away rather than shoving a car in front of somebody who saw nothing
touch it. Fourteen metres is deliberately generous — half a second at a closing
speed of 30 m/s — because hits that never registered at all were the complaint
before this one.

Cars on the wire are a list of numbers, not objects: position, rotation,
velocity, steering, speed, damage and a flags byte, rounded to centimetres --
about 80 bytes each, and a chase in progress measured 640 bytes a packet and
13 KB a second going up from the host. An AI car more than 400 m from every
human is not sent at all: it is a dot nobody can see, half the pack is usually
out there, and it comes back the moment somebody drives near it.

**A hit has to move the car as well as dent it.** The machine that did the
hitting sends the velocity change it measured, and the owner applies it to its
own copy — that part worked, and the damage landed. What did not is that the
car never went anywhere: ramming an AI patrol car as a police player wrote down
the dent on the escapee's machine while the car itself drove on, so on the
screen that did the hitting it was a car that would not budge. The hit now
carries the direction it went in as well, and the owner puts it through the
body as a real impulse, capped at 14 m/s so a bad frame cannot launch anybody.

**"a" is a letter players' ids start with.** Cars on the wire are told apart by
their id, and an AI car's used to be the letter *a* in front of its callsign
number, while a player's id is eight characters of `Math.random().toString(36)`
— so about **one player in thirty-six** was taken for an AI car by every
machine but their own. Their car was dropped from the world packet's
bookkeeping and blinked in and out on the other screens, they did not count as
somebody who could see a car appear, and a hit on them went looking for a
patrol car with their name on it. The marker is now `#`, which base 36 cannot
produce.

**Nothing appears or vanishes in front of anybody.** Every spawn already
checked that the escapee could not see the spot, and every retirement measured
its distance from the escapee — which in a game with other people in it is one
person out of however many are playing: *"I would see police cars just despawn
right in front of my eyes as a police officer."* Their cameras cannot be tested
from another machine, but their cars can, so anywhere within 170 m of another
player counts as in view, and the roster's distances are measured to the
**nearest person** rather than to the escapee. In a single player game that
list is empty and none of it changes anything.

**Two units, one parking space.** Each machine places its own car, so two
police players joining within a moment of each other both chose a spot knowing
only the cars they had heard about — and neither had heard about the other yet.
For the first six seconds after joining, if somebody else's car is within nine
metres, whoever has the higher id gives way and goes somewhere else. The ids
are the same strings on both machines, so exactly one of them moves.

**The arrest clock is on every screen.** It is measured on the escapee's
machine, because it is their car and their five seconds, so a police player
watching an arrest happen — even one they were making themselves — had no
meter at all. It goes out with the rest of the world state now.

`RemoteUnit` (in `main.js`) is what makes the rest of the game work without
knowing any of this: a police car somebody else drives is registered with the
dispatcher as a unit that takes no orders, so the siren, the radar and the
arrest all read it the way they read an AI one. The dispatcher skips `human`
units when it hands out roles and when it thins the roster, so a player is
never told to run a PIT or despawned for being too far away.

### The server, and testing it without one

`server/Program.cs` serves the game and relays packets at `/ws`; `Rooms.cs` is
the room list. It never looks inside a packet — it remembers who is in which
game, tells a newcomer which map is being played, and passes bytes on. A relay
is about all a Free plan's CPU quota would thank you for anyway, and WebSockets
have to be switched on for the site (the deploy script does it; it is a setting,
not a tier).

Multiplayer can also be played, and tested, with **no server at all**: with
`?net=local` the transport is a `BroadcastChannel` instead of a WebSocket, so
two tabs of the same browser are two players, against the static dev server.
The protocol above it is identical, which is how the whole of it — create,
join, world sync, an arrest by a human police car — was tested before it was
ever deployed.

### Endings, and what is not one

Being arrested is an ending **for everybody in the game**: the escapee gets the
full curtain, the score and "press R", and a police player gets a notice saying
so, with their car pinned shut exactly as the escapee's is. It used to leave
them driving — *"even though it says the subject has been busted, you can still
drive around"* — which is not an ending, it is a screensaver. Starting again is
still the escapee's call, and the restart releases everyone.

**Getting away is not an ending for anybody.** The escapee's banner says so for
a few seconds and they drive on, and the police now get the same banner from
the other side rather than a full-screen "play again" they could not act on:
*"the police car has this big thing comes up… but it doesn't work because the
host is free roaming."* Starting a fresh run is the escapee's to do, so R does
nothing on a police player's machine and the overlay no longer offers it.

### What it does not do

Nothing is smoothed over if the network stalls; a packet that does not arrive
means a car that holds its last known line. There is no reconnection: a refresh
is a new player. If the escapee leaves, the game is over for everyone in it,
which is said on screen rather than left to guess at. And the free plan allows
only a handful of WebSockets at once, so this is a game for a few friends, not
a public server.

## Putting it on the web

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy-azure.ps1
```

That publishes the game, and the small ASP.NET server in `server/` that hosts
it, to the Azure Web App — a Free (F1) Linux plan running `DOTNETCORE|10.0`.
`az login` first; everything else has a default (subscription, resource group
and app name are the ones the site was created with, and can be overridden).

The server is `server/Program.cs`: about sixty lines of static file hosting,
because the game is entirely client side. What it is there for is the things a
naive file server gets wrong:

* **Content types.** A module served as `text/plain` is a blank screen, and
  Rapier's WebAssembly needs `application/wasm` to stream-compile. `.glb` for
  the car models is not in .NET's default list either.
* **Compression.** App Service does not compress for you, and three.js alone is
  3.7 MB of JavaScript. Brotli and gzip, at the fastest setting — CPU is the
  scarce thing on a free plan.
* **Caching.** `vendor/` and `resources/` for a week; the game's own code and
  page revalidate every time, so a deploy is live at once.
* **The port.** App Service tells the container which port to answer on with
  `PORT`. Ignore it and the platform's health check never gets a reply, which
  shows up as "Application Error" with an empty log.

### How it deploys, and why not the usual way

The site has basic publishing credentials switched off (`/ftp` and `/scm` both
`allow: false`), which is the sensible setting and rules out FTP, the publish
profile, and every "deployment password" path — including `az webapp
deployment source config-zip`. The free plan has no Git integration either.

So the script posts a zip to Kudu with a **Microsoft Entra** token from the
Azure CLI: `az account get-access-token`, then `POST /api/publish?type=zip`
with `Authorization: Bearer`. It asks Azure for the SCM host name rather than
assuming it, because a modern site's is `police-chase-c8c8bbdrbeg8cfcx.scm.
ukwest-01.azurewebsites.net` — the unique suffix and the region cannot be
guessed from the app name.

With a .NET 10 SDK installed it runs `dotnet publish` here and ships the
output. Without one it ships the sources and lets Azure's own build (Oryx)
compile them, which needs nothing installed locally — `-ServerBuild` forces
that either way. The upload is `clean=true`, so files deleted from the
repository disappear from the site instead of lingering, and the script waits
for the deployment to finish and then for the site to answer before it says it
is done.

`-IncludeTests` also publishes `tests/`, so the browser-console harnesses can
be run against the deployed site; they are left out by default.

### Deploying from GitHub

`.github/workflows/deploy.yml` does the same thing on every push to `master`:
stages the game into the server's `wwwroot`, builds it with the .NET 10 SDK on
the runner, publishes it to the Web App, and waits for the site to answer
before calling the run green. It replaced a Static Web Apps workflow — that
service serves files, and multiplayer needs a server to relay through.

It signs in with **Microsoft Entra over OIDC**, not a publish profile: basic
publishing credentials are off on this site, and OIDC means nothing
long-lived is stored in the repository at all. That needs a one-time setup —
an app registration GitHub is allowed to impersonate, and permission for it on
the one web app. Nothing here is billable: an app registration, a federated
credential and a role assignment are all free.

```bash
az ad app create --display-name police-chase-deploy --query appId -o tsv
```

With that `appId`:

```bash
az ad sp create --id <appId>
```

```bash
az role assignment create --assignee <appId> --role "Website Contributor" --scope /subscriptions/0dc4d6c9-9c1f-493e-b13c-18bcf67c0749/resourceGroups/police-chase/providers/Microsoft.Web/sites/police-chase
```

```bash
az ad app federated-credential create --id <appId> --parameters '{"name":"github-master","issuer":"https://token.actions.githubusercontent.com","subject":"repo:lordvacuum5/police-chase:ref:refs/heads/master","audiences":["api://AzureADTokenExchange"]}'
```

**GitHub may present an immutable subject instead**, with the numeric owner and
repository ids in it rather than their names — which is the same identity said
a different way, and does not match the credential above. The first run said
so, at length:

```
AADSTS700213: No matching federated identity record found for presented
assertion subject 'repo:lordvacuum5@329247604/police-chase@1370451181:ref:refs/heads/master'
```

The fix is a second credential carrying exactly that subject; the two sit side
by side and whichever form a run presents, one of them matches. The ids are in
the error, so the quickest way to get them is to let a run fail once:

```bash
az ad app federated-credential create --id <appId> --parameters '{"name":"github-master-immutable","issuer":"https://token.actions.githubusercontent.com","subject":"repo:OWNER@OWNER_ID/REPO@REPO_ID:ref:refs/heads/master","audiences":["api://AzureADTokenExchange"]}'
```

Then three repository secrets (Settings → Secrets and variables → Actions):
`AZURE_CLIENT_ID` (the `appId`), `AZURE_TENANT_ID` and
`AZURE_SUBSCRIPTION_ID`.

Two things worth knowing, because both fail in ways that do not mention
themselves:

* **The subject has to match exactly.** The workflow names no `environment:`,
  because naming one changes the subject GitHub puts in the token from
  `…:ref:refs/heads/master` to `…:environment:NAME`, and sign-in then fails.
  Deploying from another branch needs its own federated credential.
* **The workflow asserts the app's settings** before it deploys — Oryx off
  (the build already happened on the runner), the startup command, and
  WebSockets on. They are settings rather than tiers, so this stays on the
  free plan; `Website Contributor` is enough to set them.

## Controls

| Key | Action |
|---|---|
| `W` / `↑` | Throttle |
| `S` / `↓` | Brake — and reverse once you have stopped |
| `A` / `D` | Steer |
| `Space` | Handbrake |
| `Shift` | Clutch kick (dumps the clutch to break the rear loose) |
| `C` | Cycle camera — chase / close / bonnet / cinematic |
| `R` | Flip the car upright, or restart after being busted |
| `Q` | Sirens on or off, in a police car (the SIRENS button on a phone) |
| `P` | Pause · `H` Controls · `N` Sound on or off · `M` Back to the menu · `F3` Debug telemetry |
| `0`–`5`, or type `zero`…`five` | Set the wanted level (stops the run scoring) |
| type `st` | Save a police report — see below |
| type `log` | Save your last minute of driving — see below |

**Type `st` when you see a police car stuck.** *"Add a key I can press when
I see police stuck, so it records what they were doing and you can see it ...
make sure the key is like really hard to press and no one else is in
accidentally press it."* Two letters, so no single key does it: it was the word
`stuck` until *"can you make it that I have to type in ST? Because it's
easier."* T is bound to nothing, so S then T only happens on purpose. Every police car
keeps the last twelve seconds of what it was doing, ten lines a second
(`Officer._record`): where it was, its speed, its role and mode, the plan or
route it was following, every speed limit and which was lowest, what it could
see ahead, the controls it chose, damage and knocks. `st` saves that for
every car within 250 m of you, and any car that has been nearly still for three
seconds anywhere, with the buildings and trees within 25 m of each and the
plan it held, as `police-report-<date>-<time>.json` in your downloads
(`Game._policeReport`). Nothing is sent anywhere; the file is yours to pass on.
In someone else's multiplayer game it says it only works on the host, where the
police are run.

**The first report.** *"I reported one, but couldn't find many stuck ... you
know when like two roads are kind of on each other."* A patrol car at 15 km/h
for two seconds where a road meets a roundabout through a 4.7 m stub: two
corners 4.7 m apart, each rounded inside half that gap, so the route turned on
a 2 m radius (0.2 m in the kerb lane, where the stub's six points crossed over
each other) and `planSpeed` slowed it to a crawl. Route points under 6 m apart
are now thinned before the corners are rounded (`roadgraph.js` `dropClose`), so
the pair is one bend — 35 m there. 205 random Wexbury routes: 0 points off the
hard surface either way (8 m put 7 there), kinks under 5 m radius 243 → 174.
`tests/keepup.js`, fresh pages side by side:

| | 90 km/h before | after | 150 km/h before | after |
|---|---|---|---|---|
| mean | 60 | 59 | 54 | 57 |
| behind at the end | 87 m | **60 m** | 229 m | **200 m** |
| contacts not with the ghost (hard) | 25 (2) | 17 (1) | 12 (0) | 10 (1) |
| written off | 0 | 0 | 0 | 1, by the ghost |
| lost it | 5 | 7 | 1 | 3 |
| worst damage | 0.49 | 0.68 | 0.44 | 1.00 (the ghost) |

Closer at both speeds and no more crashes of their own; the extra spins follow
the extra ghost contact (23 against 10 at 90), being close enough to touch it.

**Type `log` to save your own driving.** *"Is there any way that I can show you
how I drive and you try to make the police like drive a bit like how I drive?"*
The game keeps the last minute of the player's car, ten lines a second
(`Game._recordDrive`): position, heading, speed, body slip, yaw rate, throttle,
brake, steering and handbrake, wheels on road and on pavement — and each police
car within 200 m at the same moment, so a corner the player took and one the
police took can be laid over each other. `log` saves it as
`my-driving-<date>-<time>.json` (`Game._driveReport`). L, O and G do nothing else
in the game; `drive` would have needed R, which respawns the car.

The other number words: *"when I type in the 1 to level, I want like 4, 1, 2,
doesn't work."* Only `five` was ever a word; the digit keys did work. Now
`zero`, `one`, `two`, `three` and `four` do too.

A gamepad works too: left stick steers, triggers are throttle and brake, `X`
handbrake, `B` clutch kick, **`Y` changes the view**, and in a police car **`A` turns the sirens on, and
off again** (*"make it to turn on sirens on control ... press A and then A again to turn them off ...
[it clashes] with the handbrake, so move the handbrake to X"*; the clutch kick, on X before, went to B). Held controls are sampled
with the driving; the face buttons that act like a key press are read once a
frame and go through the same path the keyboard and the on-screen buttons use,
so nothing downstream has to know where a tap came from.

`N` mutes, and now says so on screen. It always worked — the master gain goes
to zero and the radio stops — but the only confirmation was a line in the radio
log, and the log is hidden, so muting was a key press with no visible answer at
all: *"I have to turn the sound off on the keyboard, and it doesn't seem to
work."* A mute you cannot see is indistinguishable from one that did not
happen.

**The speedometer reads in mph**, and so does the radio: a unit calling in
"speeds 130" while the needle in front of you said 80 was nonsense, and the
roads are British ones. The dial runs to 180, past anything in the game.

**The plate by the dash is the road you are on** — the same names dispatch
has always used on the radio, so "last seen on Cold Harbour" and the sign in
front of you agree, and a call about a road you are nowhere near is easy to
tell from a call about yours. Cut across a field and it keeps the last road,
dimmed, rather than blanking every time two wheels touch grass. It sits above
the dial on a desktop and beside it on a phone, where what is above the dash is
the road you are trying to look at.

Sound only starts after your first key press — browsers refuse to play audio
until the page has been interacted with.

### On a phone or tablet

The touch controls appear on their own on a phone, or on any screen the moment
it is touched, and a key press on a machine with a mouse puts the desktop layout
back. Add `?touch` to the address to see them on a desktop.

| Touch | Action |
|---|---|
| Left half of the screen | Steer: put a thumb down anywhere and slide it left or right. Wherever it lands is the middle, so there is no stick to find without looking |
| `GAS` / `BRAKE` | Throttle and brake — slide between them without lifting, as you would rock a foot |
| `HANDBRAKE` | Handbrake, usable while holding either pedal |
| `II` `CAM` `FLIP` `SND` | Pause · camera · flip upright · sound on or off |
| `FULL` | Full screen, and landscape where the phone allows it to be locked. On an iPhone it says how instead — see below |
| `MENU` | Back to the menu — tap twice, so a stray thumb does not end the run |

Sideways is the way to hold it. Upright works, with the view widened so there is
still road either side of the car, and a note suggesting you turn the phone.
The HUD shrinks to fit round the thumbs, and after being busted a `RUN AGAIN`
button stands in for `R`.

**Flying it on a phone** is a different layout, because the driving one has
nothing to fly with: a car needs one axis and three pedals, a helicopter needs
four axes. Take the aircraft and both halves of the screen become a round
thumbstick -- the same split as the Xbox pad, which is the split every game
with a helicopter in it uses.

| Touch | Action |
|---|---|
| Left stick, up and down | The collective. Up is more power; it is what starts the engine from cold |
| Left stick, across | The pedals, swinging the nose left and right |
| Right stick | The cyclic. Forward tilts forward and goes, back comes back, right banks right |

The pedals are hidden while it is up, `GAS` and `BRAKE` and `HANDBRAKE` being
three words for things a helicopter does not have: *"it shouldn't say break and
stuff."* The prompt on a cold aircraft stops saying `HOLD W TO START` too,
there being no W on a phone.

**The stick re-centres on a landing, a crash or a reset.** The mouse cyclic is
a position stick -- it holds where it was put, which is the whole reason it is
flyable -- and that meant it remembered a deflection across events it knew
nothing about. On the ground the cyclic is ignored and the body damps to level,
so a parked helicopter always *looked* right; the demand was still there, and
the instant the skids left the pad it was honoured. "The second I leave the
ground it remembers the last tilt position, so it instantly just crashes."
`FlyingHelicopter._levelOff` now zeroes the airframe *and* calls
`Input.centreCyclic`, from touchdown and from every teleport -- zeroing the body
alone does nothing while something is still asking for the lean.

The two sticks behave differently when a thumb lifts off, and the difference is
the point. The cyclic springs back to centre, so letting go levels the aircraft
-- the flight model already self-centres toward level, and that is the recovery
a phone pilot needs when it all goes wrong. The collective latches where it was
left, like the lever it is named after: a stick that sprang back to no power
would drop you out of the sky every time you adjusted your grip. It is a
relative lever as well, sliding up from wherever it already is, so the point
the thumb lands does not mean a particular power setting.

What was there before reused the driving controls -- pedals for the collective,
the steering stick for roll -- on the grounds that it meant nothing new to
learn and nothing new to draw. It could not work, and it was reported as not
working twice in one breath. There was no pitch axis anywhere on the screen, so
the one thing a helicopter has to do was unreachable: *"you can't go forwards at
the moment."* And the steering stick publishes a value negated for the car's
frame, so the half that did respond went the wrong way: *"the tilting's the
wrong way around."* Both are measured now -- thumb forward gives 34 m/s along
the nose and nothing sideways, thumb right gives 34 m/s to the right.

Chasing those signs turned up a third one with nothing to do with phones: the
pad's pitch was inverted against the mouse and the arrow keys, so pushing the
right stick forward flew the aircraft backwards -- the same inversion the mouse
had and had fixed. All four inputs now agree, and the sign is written down in
one place.

**Full screen on an iPhone** is not something the page is allowed to ask for:
Safari has never given the Fullscreen API to anything but video, so
`document.fullscreenEnabled` is false on every iPhone. The button used to hide
itself when it saw that — *"on some phones, and mainly on Apple phones, you
can't see the full screen button"* — which was wrong twice over, because there
is a way to play it full screen there; it is just not one a button can press.
The button now stays and explains it: **Share → Add to Home Screen**, and
opened from there the game gets the whole screen, because the page carries the
`apple-mobile-web-app-capable` and status-bar meta tags that make an added page
open without Safari's bars. Launched that way there is nothing left to hide, so
the button takes itself away.

It is all in `src/core/touch.js`, and it does not drive anything itself: it
publishes throttle, brake, handbrake and steering for `Input.sample` to merge
with the keyboard, and its buttons press the same virtual keys the keyboard
does, so `_handleKeys` is still the one place that decides what a key does.
Two phone rules needed handling. A finger going *down* does not count as
interacting with the page — only lifting it does — so audio is also woken on
`pointerup`. And an iPhone will only let a page speak once it has spoken from
inside a tap, so the first tap speaks a silent empty line to unlock the radio.

**Playing it on a phone** needs the game served somewhere the phone can reach:
`serve.ps1` only listens on `localhost`. It is plain static files with relative
paths, so GitHub Pages serves it as it is.

### Flying it with some weight

*"It's almost too easy to move around, you know, like it should be heavier."*
Two things in `src/game/flyheli.js` were making it light, and one of them was a
plain bug.

**It had no rotational inertia.** The attitude was a rate limit and nothing
else: the airframe went from still to 0.95 rad/s the frame the stick moved, and
stopped dead the frame it arrived. That is slower than a mouse pointer, but it is
still a mouse pointer. Now the stick asks for a rate in proportion to how far the
lean has still to go, and the airframe may only change that rate by
`CYCLIC_ACCEL` a second — so a lean winds in and a release winds back out, with
something heavy behind it. Stepping the stick, to 90% of the lean asked for:

| lean | before | now |
|---|---|---|
| 10° | 0.2 s | 0.85 s |
| 30° | 0.5 s | 1.0 s |
| 90° | 1.6 s | 1.75 s |

No overshoot at any of them. The small corrections changed most, and they are
most of what a pilot does. The pedals build and die away more slowly too, 0.75 s
to 90% of the yaw rate before and about 1.15 s now. `1.5`/`1.8` were tried first
and took 1.5 s to reach 30°, which was a barge.

**It could do 500 km/h.** Horizontal drag was a flat fraction of the speed, and
drag in proportion to speed has a terminal velocity of thrust over drag — so as
the thrust was raised over several fixes, the top speed quietly went with it. With
the nose 61° down and the lever on the stop it held its height at **505 km/h**,
twice the 250 the code said it was capped at and twice the fastest car. Drag now
has a part that grows with the square of the speed, which is what air does: the
same lean tops out at **251 km/h**, while pulling away from a hover is as quick as
it was (0–100 km/h in 2.5 s against 2.4) and it carries a touch more speed when
the stick comes back.

The menu card was wrong as well — it said 137 mph, 10 m/s of climb and six
minutes in the air — and now says what `tests/flyheli.js` measures: 156 mph,
13 m/s, 4.5 minutes. That rig had gone stale in the same way: its stick values
dated from before the idle and the thrust moved, so "ease up to a wall" was
arriving at 54 km/h and "set down gently" was hovering. It passes properly again.

`window.__heliLight = true` puts the old attitude, pedals and drag back for
comparison.

---

## How the driving model works

Nothing about the handling is scripted. Each car is one Rapier rigid body with
four raycast wheels:

* **Suspension** — a spring/damper per corner, plus anti-roll bars. Body roll,
  dive and squat all fall out of this rather than being animated.
* **Tyres** — a *combined-slip* Pacejka model. Longitudinal and lateral slip are
  normalised by the slip at which each peaks, combined into one slip vector, and
  a single curve gives the force magnitude, acting against the direction of that
  vector. Grip is also load sensitive: a tyre carrying 6 kN gives less than twice
  the grip of one carrying 3 kN, which is what makes weight transfer cost the car
  net grip and lets understeer and lift-off oversteer emerge on their own.
* **Wheel dynamics** — each wheel has its own angular velocity, integrated
  semi-implicitly (the tyre is far too stiff against a wheel's inertia to
  integrate explicitly at 120 Hz). Lock a wheel under braking and it stays
  locked; there is no ABS.
* **Drivetrain** — torque curve, six close ratios, reflected driveline inertia,
  engine braking, and traction control that backs the engine off when the driven
  wheels spin (disabled by the handbrake and the clutch kick, so deliberate
  slides still work).
* **Steering** — available lock is sized by what the tyres can actually use at
  the current speed: the Ackermann angle for the target lateral acceleration,
  plus an allowance for front tyre slip. It never drops below the lock needed to
  point the front wheels along the direction of travel, so a slide is always
  catchable. The rack also takes real time to move, because slamming to full
  lock in three frames just scrubs the front tyres.
* **Surfaces** — road (μ 1.42), pavement and city blocks (μ 1.12), grass
  (μ 0.62). The footway also stands 140 mm above the carriageway, so clipping a
  kerb costs grip *and* unsettles the car — see **Kerbs**.

Measured behaviour of the player car (`runner`), on a flat asphalt pad:

| Test | Result |
|---|---|
| Static wheel loads | 14.55 kN vs 14.52 kN kerb weight, 52.5 % front |
| Steady-state skidpad | 0.98 g with all four wheels loaded |
| Braking from 100 km/h | 1.15 g, front wheels locked |
| 0–100 km/h | 7.3 s · 0–160 km/h 15.4 s · top speed 214 km/h |
| Handbrake turn | body slip to −37°, catchable on opposite lock |
| Full lock at 20 km/h, coasting | front tyres at 0.76 of the limit (no scrub) |
| Full lock at 20 km/h, full throttle | rear slip ratio 0.62 (was 2.18 uncontrolled) |

Rendering uses 4x multisampling. The world is flat-shaded faceted geometry, so
almost all of the aliasing is on polygon edges -- exactly what MSAA fixes, and
far cheaper than rendering at a higher pixel ratio, which is why the device
ratio stays capped at 1.

**Every police car runs this same code.** When an officer botches a PIT they spin
out for exactly the reasons you would.

### Rubber-banding

Units closing from a distance are helped, and the help is gone by the time they
reach you. A pursuing car gets up to **+50% speed** (scaled by how far behind it
is, reaching the full amount at 250 m), extra grip, and a stability assist that
keeps it from getting out of shape. All three taper away between 50 m and 30 m,
so the part of the chase you can actually see is fought on the same physics you
are driving on. Ambient patrols are never assisted.

A unit still on its way is also **shielded**: it records impacts for sound and
camera but takes no damage, so a crash en route costs it time rather than
putting it out of the chase. Shielding ends at the same 30 m boundary.

Tuned in `Officer._updateAssist` (`src/ai/officer.js`); the vehicle side is the
`assist` block in `src/physics/vehicle.js`.

### Driving within their means

Path following gets its speed from the curvature planner, but driving straight
at a target bypasses all of that -- which is how units ended up flat out into a
building the target happened to be behind. `Driver.safeSpeed` caps every
command by two things: the distance it could stop in, probed by raycast *toward
the aim point* (probing along the nose reads the building on the outside of
every corner as a wall and reduces the whole force to a crawl), and the grip
limit of the arc it is being asked to turn through.

### Better brakes than yours

Fleet cars stop considerably shorter than the runner does, and it is built from
three separate things rather than a single fudge factor.

**Anti-lock.** Without it, brake torque past the grip limit simply stops the
wheel, and a locked tyre slides at the sliding-friction fraction of peak — so
the last part of the pedal makes the stop *longer*. It is modelled as a closed
loop on slip ratio, integrating the error to trim brake torque toward the peak
of the curve.

Getting there took two wrong turns worth recording. A bang-bang version that
waits for lock-up and then backs off stops nothing — by the time last step's
slip ratio says the wheel is locked, it *is* locked. A fixed torque cap at the
tyre's peak is no better, because that cap sits *above* the force a locked tyre
still generates, so nothing can spin the wheel back up.

**A bug in the wheel integrator**, which is what was really holding the wheels
down. The semi-implicit wheel update linearises the tyre about its current slip
using `f.stiffness` — but that is the slope at the *origin* of the force curve,
and past the peak the curve is flat. Out at full lock it is completely flat, so
the origin slope invents an enormous damping term that holds a stopped wheel
stopped however little brake torque is left on it. Anti-lock could correctly cut
the torque to a third and still not get a wheel turning. The stiffness estimate
now falls off with slip, so it is the real local slope; low-slip behaviour, which
is what the semi-implicit step was added for, is untouched. Wheel lock-up
through a stop went from 96% to **7%**.

**Braking rubber.** Anti-lock alone only brings the heavier patrol car level
with the runner, because in this tyre model a locked tyre keeps 84% of peak and
locking costs almost nothing. `brakes.gripBonus` scales the longitudinal force
while the pedal is down and the force opposes motion — so it buys stopping
distance and nothing else. A police car corners and accelerates exactly as it
did.

From 100 km/h on dry road:

| | stop | mean | wheels locked | vs runner |
|---|---|---|---|---|
| Runner (you) | 33.3 m | 1.18 g | 95% | — |
| Patrol | 26.8 m | 1.47 g | 7% | **6.5 m shorter** |
| Interceptor | 25.7 m | 1.56 g | 7% | **7.6 m shorter** |
| Unmarked | 24.4 m | 1.61 g | 7% | **8.9 m shorter** |

The AI plans against only four fifths of the advantage. Planning on all of it
means arriving at every junction on the limit with nothing in hand, and the
measured cost was five times as much car-to-car contact — a unit stops in the
distance it promised itself, and the one behind does not.

It is not free. Cars that can brake later carry more speed, and on the town map
the median pursuit pace went from 44 to 54 km/h with scenery contact rising
from 0.29 to 0.39 per car-minute. That is the trade being bought: they commit
harder because they can.

### Braking for the junction, not for the target

A unit running alongside its target commits to a speed on the strength of a
clear line *to the target*. Then the target turns, and the unit arrives at the
junction far too fast to take it — and goes straight on into whatever is on the
far side. It cannot predict your moves, and should not: what it can do is never
be going faster than the road it is on can absorb.

Two things were missing. The clearance probe only ever looked toward the aim
point, which answers "is the way I want to go clear" — at speed a different
question from "is the way I am *going* clear", and the second one is the one
that ends with a car in a wall. And every check was collider-based, so open
ground was invisible: a bend with a field on the outside of it has nothing
solid anywhere near it, and the way ahead reads as completely clear right up
until the car is in the field.

So there are now two more caps on every speed command:

* a second clearance probe along the direction of travel, giving a plain
  stopping distance;
* **road runout** — how far the car can carry on along its current trajectory
  before it leaves the carriageway, walked over the surface raster rather than
  cast as a ray, because what is being looked for is the absence of road, not
  the presence of an obstacle. Arriving somewhere the road ends in thirty
  metres means being slow enough to *turn* within thirty metres, so the cap is
  the cornering limit for that radius.

The runout probe follows an **arc**, curving at whatever rate the car is
turning at right now, and that distinction is the whole value of it. Probed in
a straight line, a car correctly following a bend is forever about to leave the
road — on the town map the check fired 84% of the time and degenerated into a
flat speed limit. Along the arc, a car turning enough to make the bend sees
clear road ahead, and a car that is not sees the field it is about to arrive
in. That is exactly the difference between making a junction and going straight
on at it.

Measured over 90 s at four stars, same script both ways. Impacts are counted as
step changes in speed rather than as damage, because units more than 30 m from
the player are damage-shielded and a damage-based count quietly ignores most of
the map:

| per car-minute | Ashfield before | after | Wexbury before | after |
|---|---|---|---|---|
| hit scenery | 0.44 | **0.00** | 1.37 | **0.29** |
| hit another car | 0.51 | **0.12** | 0.26 | **0.23** |
| stopped dead | 0.06 | 0.12 | 0.85 | **0.35** |
| time on grass | 0.8% | **0.4%** | 18% | **11.6%** |
| median speed | 50.9 km/h | 49.3 | 39.9 km/h | **44.2** |

Ashfield pays about 1.6 km/h of median pace, and 7 km/h off the top end, for
never hitting the scenery at all. Wexbury gets it for free — it comes out
faster, because the time was not being spent driving.

### Knowing how much grip they have

Both of those planners used to assume dry tarmac — a hard-coded 1.42 — whatever
the car was actually standing on. Grass is 0.62, less than half, so a unit with
two wheels on a verge was planning corners against more than twice the grip it
had; and having started to slide it went on asking for exactly the speed that
caused the slide, so the slide continued to the next junction. Three things
changed:

* **Plan against the real surface.** `Vehicle.surfaceMu` averages the peak
  friction under the grounded wheels, and both planners use it.
* **Believe the evidence.** `gripEstimate` falls while the car is genuinely
  sliding and returns slowly once it has hooked up, so a driver who has just
  been caught out spends the next few seconds driving within itself. Floored
  well short of a crawl — the point is to stop chasing grip that is not there,
  not to turn everyone who steps out once into a learner.
* **Actually lift.** While sideways, the speed target is capped *below current
  speed*, scaled by how far gone the car is and by whether this driver can hold
  a slide at all.

### Damage

Hard to collect, ruinous to carry. Contact is the texture of a pursuit -- kerbs,
cones, the pack bumping each other, a scrape along a wall -- and the runner was
taking bodywork damage from all of it. The impact threshold is up from 1.4 to
2.6 m/s of sudden velocity change, the rate is down, and the runner's
`durability` went from 1.25 to 3.2:

| impact | damage before | after |
|---|---|---|
| 3 m/s (a kerb) | 7% | **1%** |
| 10 m/s (a solid hit) | 38% | **10%** |
| 24 m/s (a real crash) | 99% | **28%** |

The trade is that what does get through matters. Engine torque used to bottom
out at a third; it now falls to **a tenth** at full damage, and starts falling
sooner:

| damage | 0% | 25% | 50% | 75% | 100% |
|---|---|---|---|---|---|
| torque | 100% | 100% | 80% | 35% | **10%** |

A clean run is now genuinely clean, and a wrecked car is genuinely wrecked --
rather than every chase ending with a car that is vaguely down on power.

### Pressure scales with the wanted level

One star should be shakeable by driving quickly; five stars should be what it
already was. Two things scale, and both land on exactly the old value at the
top of the range so nothing about a five-star chase changes.

**How far they can see.** The old rule gave a single first-star patrol car
142 m of vision, which is most of a city block in every direction and far more
than one car that has just been told to look out for you should have:

| stars | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| before | 142 m | 164 m | 186 m | 208 m | 230 m |
| after | **102 m** | 134 m | 166 m | 198 m | 230 m |

**How hard they press.** `Officer.pace` caps the speed a unit will ask for as a
fraction of what its car can do, and the rubber-band catch-up boost scales the
same way -- giving a first-star patrol the same help as a five-star pursuit is
what let one car hang on to a flat-out runner it had no business staying with.

| stars | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| pace | 0.74 | 0.81 | 0.87 | 0.94 | 1.00 |
| max boost | 1.25 | 1.38 | 1.50 | 1.63 | **1.75** |

Measured peak speed over one fixed motorway route, so the road is not a
variable: 151 km/h at one star rising to 163 at five, against 124 for the
player's car on the same route.

### Seeing behind them

Perception used to apply a forward cone while in contact, blanking anything
more than about 124 degrees off the nose -- which made a car sitting *directly
behind* a police unit completely invisible to it. Dropping in behind them is
the most natural thing in the world to do in a chase, and it worked far too
well. The cone is gone: a crew has mirrors, a passenger and a radio, and the
thing that actually stops them seeing you is a building, which the line-of-sight
test already handles.

### Committing to a route

Watched from across the map, the pack used to look like it could not make up
its mind: *"they keep changing their minds, and they keep on going forward, so
they just end up crashing."* Three separate things were re-deciding faster than
a car can act on a decision.

* **The intercept was re-solved every second** and the junction that looks best
  moves with the target, so a unit was handed a different one most seconds of
  the chase. It now keeps the junction it has while that junction is still
  worth having, and gives it up only when it can no longer get there in time or
  the target is clearly not coming that way.
* **A route to a moving point was re-planned every 1.1 s**, and the goal is the
  nearest junction to the last place the target was seen — which shuffles along
  the road as they drive. A route is now kept unless the goal has genuinely
  moved somewhere else (35 m near, 70 m far), and the periodic re-plan slows to
  4.5 s once the goal is more than 150 m away. A car that far out has nothing
  to gain from re-solving the same road twice a second.
* **The direct-line corridor** flipped with every tree (see "A tree is not a
  wall").

### Roadblocks need to know where you are

They were going in while the force was *searching*. Siting a block needs a
direction of travel to put it ahead of, and a force that has lost you has no
business setting up in front of a car it cannot see. Placement now requires
contact.

The check is deliberately split from the one governing teardown: `allowed` is
just the heat tier, `canPlace` adds contact. Gating both on contact would
dissolve a block already standing the moment you broke line of sight for a
second.

### Air support

At five stars a helicopter comes up. It changes the shape of the chase rather
than adding another car to it: no route to follow, nothing to shake off in a
corner, and -- the point -- it sees over the rooftops. It is a spotter like any
other unit but exempt from the line-of-sight test, so ducking behind a building
stops working while it is overhead. What still works is distance: it has a
190 m radius like everything else, drawn on the minimap as its own ring.

It is deliberately not a physics body. It flies above the world, touches
nothing, and exists to feed the dispatcher a spotter. Flight is steer-and-
accelerate rather than a position lerp -- it has momentum, overshoots, and
swings back, which is most of what makes it read as flying rather than sliding
along a rail. It banks into its turns, noses down with speed, and puts a
searchlight on you once it is actually overhead.

Measured: silent below five stars; launches from about 420 m out and closes to
106 m within seventeen seconds; and with **every police car removed from the
map** it alone keeps the dispatcher in contact. Drop below five stars and it
goes home.

**Faster than any car — actually.** Its top speed was 62 m/s, 223 km/h, which
was faster than any car until the Stiletto turned up at 303. `tests/outrun.js`
flies it on its own over a car driven along a fixed course, starting on station
overhead, so nothing else in the chase helps or hinders it:

| car on a long straight at | 62 m/s: light on the car | 78 m/s: light on the car |
|---|---|---|
| 200 km/h | 100% | 100% |
| 230 km/h | 72%, then lost for good | **100%** |
| 257 km/h (the Stiletto flat out) | 19%, then lost for good | **100%** |
| 280 km/h | — | **100%** |
| 300 km/h | 13%, 2.4 km behind at the end | 32% |

Once the light slipped off a car going faster than the aircraft, it never came
back: the light hunts around where the car was last seen, and the car was
already well past that. On a course of city blocks — flat out down a 400 m
straight, braking for a right angle at 70 km/h — it held the car the whole two
minutes at either speed, because every corner lets it cut across. It is now
78 m/s, about 280 km/h, which is roughly what a light twin does flat out and is
clear of the fastest car in the game.

**Losing it means losing it.** Once the force has lost you, the aircraft flies
where its own searchlight is hunting — round the last place anybody saw you,
widening the circle the longer it has been — rather than on over your car
wherever you went, which gave the game away: *"the spotlight looks around, but
the helicopter still stays with me."* It follows the car only while somebody
actually has it: the light on it, a ground unit with eyes on, or the three
seconds of tracking after sight is lost. Measured with `tests/outrun.js`, it
still holds a car at every speed any car can reach; a car that did get away was
6.6 km from it two minutes later, where before it was followed the whole way.

**The searchlight lights the ground.** The pool used to be only a bright disc
laid just above the road, and footways stand a kerb higher than that, so
wherever the beam fell on a pavement the pavement covered it: *"the police
helicopter is not lighting up the pavements."* It is now a real spot light as
well, from the aircraft to wherever the beam is
pointing, sized to the beam, so kerbs, pavements, walls and cars inside it are
all lit by it, at night and in the rain most obviously. It exists from the
start at zero brightness rather than being added when the aircraft arrives:
adding a light to the scene makes every material rebuild its shaders, a visible
hitch in the middle of a chase.

### The detection ring

A red ring on the minimap, always centred on your own marker, showing how far
the force can see you right now. It grows with the wanted level:

| stars | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| radius | 142 m | 164 m | 186 m | 208 m | 230 m |

It is a *range limit, not a guarantee*. Line of sight still has to be clear, so
a unit inside the ring with a building between you cannot see you -- but a unit
outside it cannot see you whatever the geometry. That asymmetry is the whole
value of drawing it: every car outside the ring is one you do not have to think
about.

The ring vanishes the moment they lose contact, because the rule it draws is no
longer the one in force -- searching units use a much shorter reacquire range
and no forward cone. The last-known marker takes over instead.

The radius is published by the dispatcher from the same variable the perception
test uses, rather than recomputed for the HUD, so the circle cannot drift away
from the rule it is claiming to show.

### Tracking, and the three seconds after you break sight

Losing line of sight does not lose you instantly. For **three seconds** the
force keeps a hard fix on exactly where you are — radio, other units, a fair
guess at where that road goes. A bar appears the moment they lose sight and
drains over those three seconds, turning from orange to blue for the last
third; regaining sight clears it and resets the clock.

Ducking behind one building is not an escape. Staying out of sight is. Only
once the bar empties do they fall back to your last known position, and only
after that does it become the sixty-second search.

**The whole bar, not half of it.** The window is one number and everything now
reads from it. It used to be two: the bar ran for three seconds while the force
downgraded itself to a reacquire at 1.5 — so halfway through, the detection
ring shrank from 198 m to 68, the screen announced a search, and the minimap
put up a "last known" marker for a car it could see perfectly well. *"It shows
that they're searching, but they still need to be in full pursuit of me... not
searching until that timer runs out."* Now, for the full three seconds: the
ring stays, the status line still says PURSUED, and no last-known marker
appears. The moment the bar empties, all three change together.

### Searching off the road

*"Make sure the police search off-road."* They did not. A search was a wander
between road junctions round the last place you were seen, and a car that has
stopped is only picked out from about sixty metres at three stars — so parking
in a field, a car park or behind an estate a little way from the road was
close to a guaranteed escape.

Now each searching unit picks a spot to check and drives to it (`Officer._search`):

* **Where.** Three spots in four are off the road, the further from any road
  the better, since nobody has looked there; the fourth is a stretch of road,
  which is still the quickest way to see a car tucked just off one. Spots are
  spread so two units do not check the same place, lean the way you were
  heading when contact went, and move further out the longer you have been
  gone.
* **Only somewhere with a way in.** An off-road spot is only taken if there is
  a straight, clear lane to it from a road, swept the width of the car. On
  Wexbury — houses with back gardens — reaching spots any other way meant
  scraping along the side of a house on the way in and again on the way out.
* **Getting there.** Along the roads at a searching pace (80 km/h at most, on
  a route planned round the bends, that runs along the stretch of road the
  lane leaves from), slowing for the turn off, then down the lane at 36 km/h.
  On the road a searching unit keeps to the carriageway like a patrol car: it
  leaves the road on purpose or not at all, because cutting corners between
  spots was most of what it hit.
* **Looking.** Close to the spot, a clear view of it counts: a unit that cannot
  get any closer does not sit nosing at the fence. One that stops getting
  closer at all gives up, remembers the place and goes somewhere else.
* **Leaving.** Out the way it came in — it keeps the line it drove — rather
  than straight for the nearest road, which on Wexbury is very often through
  a house.

`tests/search.js` parks the car off the road, tells the force it lost contact
at the nearest bit of road, switches spotting off so the search runs the whole
minute, and records where the searching units go. Three stars, five units:

| | hidden | | time off the road | found within the minute | impacts |
|---|---|---|---|---|---|
| Ashfield City, 8 places each | 30–60 m from a road | before | 5% | 8 of 8 | 4 |
| | | now | **27%** | 8 of 8 | **1** |
| | 60–70 m from a road | before | 2% | **1 of 8** | 4 |
| | | now | **21%** | **7 of 8** | **2** |
| Wexbury, 12 places each | 30–60 m from a road | before | 6% | 9 of 12 | 5 |
| | | now | **29%** | 8 of 12 | **2** |
| | 60–140 m from a road | before | 4% | **2 of 12** | 5 |
| | | now | **25%** | **8 of 12** | 5 |

"Found" is a unit inside the stopped-car sight range with a clear line to you.
Close to a road the old search did about as well — sixty metres of sight covers
both sides of the road it is driving — but anything further in was effectively
never looked at, and now is. The impacts are mostly bumps at walking pace; the
first version of this, which let units reach spots however they could and use
the ordinary road router between them, had nine and eight on Wexbury, some at
up to 90 km/h.

### A tree is not a wall

Seeing and driving are different questions, and one mask was answering both. A
unit decides whether to drive straight at the target by sweeping a corridor the
width of its own car toward them; that corridor was tested against buildings
*and props*, and a tree is a prop. So in woodland the line was "blocked" by a
trunk sixty metres away, and the unit went the long way round by road — *"they
seem too scared about hitting trees, they don't go in small gaps between
trees"* — while a trunk drifting across the corridor flipped the answer several
times a second and the unit changed its mind with it.

The corridor now tests walls only (`RAY_WALL`). Trees are still solid, still
hurt, and are still steered around by the sweeps that do that job; they are no
longer a reason to take the roads. The answer also has hysteresis: blocked is
believed at once, but a corridor that was blocked has to read clear for half a
second before the unit commits to the straight line again.

**And there are fewer of them.** Measured as tree colliders on each map:
Wexbury 1942 → **1193**, Ashfield 1321 → **918**. Copses are thinner, hedgerow
trees are spaced further apart and skipped more often. An English market town
surrounded by woodland is right; one whose outskirts are a forest is not, and
every trunk is a collider the broad phase pays for — the town's total collider
count came down from 3230 to 2481 with it.

### The sweep that was only right facing north

*"It was trying to turn into a gap between two buildings, but it thought it
couldn't make it, so it stopped — and it had loads of room. And they'd still
crash into trees at that high speed. It's like they have a bubble around all
these objects that is too big."*

Both halves of that were one line. Every obstacle check — will this fit, how
far to the thing in front, which side has more room — sweeps a box along the
direction of travel, and the box was created at the world's own rotation and
never turned. Its half-extents are (car half-width, 0.5, 0.25), so heading
north or south it was a car-width plate, which is right; heading east or west
it was that plate turned sideways: 0.5 m wide and 4.3 m deep.

Measured from twenty metres back, the same wall and the same 1.6 m hole in it
(`tests/bubble.js`; 18.75 m is the correct answer, the wall's own half-depth
and the plate's taken off):

| | wall | 1.6 m gap, which a 1.94 m car does not fit through |
|---|---|---|
| north / south, before | 18.65 m | 18.65 m |
| **east / west, before** | **17.95 m** | **clear for 60 m** |
| every heading, now | 18.75 m | 18.75 m |

So driving east, a unit believed a wall was 0.8 m closer than it was — the
bubble — and believed it could thread a gap two thirds of its own width, which
is how a car at speed ends up wearing a tree. Which of the two you got depended
on which way the car happened to be pointing, which is why it looked arbitrary.
The plate is now turned to face the way it is being swept, and all four
headings agree to the centimetre. `tests/gaps.js` is unchanged by it: still
through a 2.2 m gap, still nothing touched.

### Going up on two wheels

*"If you go on a kerb and turn really hard, it starts to tip over."*

Cornering force entered the body at the contact patch, which puts the whole
half-metre from tarmac to centre of mass under the car as a lever to roll it
on. The Stiletto was given a roll centre of 0.18 m when it turned out to have
the grip to turn that lever over; the saloons had the same lever, just less
grip to pull it with -- and a kerb makes up the difference.

Measured climbing a real kerb at full lock (`tests/tipping.js`), at 95 km/h:

| | roll before | roll now | wheel in the air, before | now |
|---|---|---|---|---|
| Runner | 8.7° | **6.1°** | 0.45 s | **0.20 s** |
| patrol | 8.3° | **4.5°** | 0.27 s | **0 s** |
| interceptor | 7.9° | **4.7°** | 0.38 s | **0.15 s** |

**The tyres pay for it.** A car on four wheels corners harder than one on
three, so the roll centre alone handed the Runner 1.40 g → 1.52 and the
drivable interceptor 1.52 → 1.72 -- which put a police saloon above the
Stiletto, the escapee's one real advantage, for a change nobody asked for. So
`gripScale` gives back what the geometry gained (`ROLL_PAYBACK`), and measured
after both: Runner 1.41 g, 0–60 in 7.0 s, 134 mph; interceptor 1.55 g, 5.8 s,
152 mph. Within a hundredth or two of where they were. What changed is the
tipping, and nothing else.

One thing did come free: the Runner used to lose it completely at 170 km/h on
full lock -- `tests/supercar.js` recorded 0 g there, meaning it spun rather
than cornered. Standing it up gives 1.47 g instead.

### Following their trail, tried and not kept

The pursuit's own geometry is what holds a unit back, and it is worth writing
down what that means before the next person tries to fix it.

A unit aims at the car it is chasing. `safeSpeed` then limits it to what the
arc to that aim point allows, because for a car an aim point off to one side
*is* a corner. Measured over a 120 km/h pursuit, the angle between a unit's
nose and its aim point ran 23° at the median, 40° at the third quartile and
68° at the ninetieth — and at a 41 m aim distance, 40° is a 32 m turn, which on
tarmac is 74 km/h. That is the whole answer to "why are they so slow": not the
engine (an interceptor tops out at 241 km/h against the Stiletto's 240), not
the signs (`planSpeed` is called zero times in a direct pursuit), and not the
grip. They are cornering, constantly, because they are pointed across the road
at a car that has already gone round the bend.

So the obvious fix is to follow the line the suspect actually drove instead of
the car itself: it is on the road, it bends the way the road bends, and a unit
following it is already pointed along it. Control kept a trail — a point every
eight metres, the last sixty of them — and a pursuing unit steered at the point
on it a lookahead ahead of wherever it had got to.

It measures worse, and it keeps measuring worse after the obvious bug in it was
fixed. Against a 120 km/h target: mean speed 49 km/h down to 39, the speed the
limiter allowed 83 down to 69, and the aim angle it was supposed to shrink went
the wrong way — 29° to 36° at the median, 114° to 129° at the ninetieth. A car
that has cut a corner is nearest to a piece of trail it has already passed, and
chasing a fixed breadcrumb eight metres from the next one swings the angle
about more than aiming at the car ever did.

### A standoff point behind them, tried and not kept

The other obvious shape of the same idea, and the better one: rather than
follow a trail of fixed breadcrumbs, aim at a point a share of the gap *behind*
the suspect along the way they are actually travelling. It has none of the
trail's problems — the point moves continuously with the car it is derived
from, so there is nothing to overshoot — and a car forty metres beyond a corner
and well off to one side becomes a point near the corner itself, more or less
straight ahead.

It does what it says to the geometry. The median aim angle came down from 31°
to 27°, the speed the limiter allowed went from 74 to 88 km/h, and it needed
one guard to be worth anything at all: a unit that has cut inside is already
past the point it would be hanging back to, and aiming behind itself is worse
than anything it was doing before.

And over four routes it is worth nothing. 59 km/h against 57, within 60 m of
the target 34% of the time either way, 119 m behind against 144. The single run
that sold it — 199 m behind becoming 96 — was noise, which is the lesson of
this whole section rather than a footnote to it: **one run of this rig is not a
measurement.** The route is deterministic, so repeating it answers identically;
the only way to sample is to run different routes, and `tests/keepup.js` now
averages four. Several of the numbers quoted earlier in this section were taken
one run at a time and should be read with that in mind.

The one real effect was on contacts, 27 down to 19, bought with 25 m of extra
distance — the wrong trade for a complaint about them being too far away.

### One thing at a time

The PIT, the rolling block and the van each had their own cooldown and nothing
held them apart, so a block could go in and the van arrive two seconds behind
it: *"the police car would appear and try to ram me, and then literally two
seconds afterwards the van will also appear and try to ram me."* Each of those
is meant to be a thing that happens to you; three at once is noise. They share
a nine-second gap now, set only when a car is actually produced — a tactic that
finds nowhere to deploy does not spend it.

The rolling block also went in from a flat 90 m whatever the speed, which at
180 km/h is under two seconds and is why those were the ones appearing on top
of you while the van, which has always insisted on 190 m, read fine. It is
seconds of closing now, and never nearer than the old figure: measured, the
nearest it will go in is 75 m at 50 km/h, 104 at 120 and 159 at 180.

### On the road you are actually on

A cone in front of the car is not the same thing as the road in front of the
car. Spawn points were picked from anywhere inside the band and the cone, so a
unit arrived on the street one block over, or out in a field — "just because I
was kind of facing that direction a minute ago" — and then there was a building
between it and the chase, which it drove into.

So a spawn in front now comes off a walk up the carriageway instead: from
wherever the player is, following the road forward and taking the straightest
way on at each junction, which is what somebody driving takes unless they
decide otherwise. It carries through an intersection rather than turning off at
the first one, and stops when the only ways on are real turns. Nothing else is
allowed in front at all; behind and beside still come from anywhere in the
band, because those are not being driven at.

A car on your own road beyond a bend also needs less of the warning margin than
one off to the side: the margin buys time to see something coming, and this one
is seen the moment you round the bend, at whatever distance that leaves. It
cannot be in front of you one frame and beside you the next, which is what the
margin is for.

Measured over 120 spawns on a driven lap: 4% land in front, **all of them on a
road and all of them over 200 m away**, and nothing fails to find a spot. On a
dead straight road nothing spawns in front at all, which is correct — there is
nowhere up there that is not in plain sight.

### Far enough away, in seconds

A car spawns at least 210 m from you and never where you are looking. Out of
view is not the same as out of the way: 210 m at a crawl is half the map, and
at 200 km/h it is under four seconds — less, if the spawn is in front of you,
because then you are driving at it. "They pop into existence with no time to
react" is a car that was never hidden for long, only hidden until you arrived
at it.

So the floor is seconds now rather than metres, turned into distance by how
fast the player is actually going, and it grows faster for a spawn ahead of
them than one behind, because only one of those is being driven at. The ceiling
moves with it or there would be no band left to spawn in at speed. Measured at
200 km/h, the nearest spawn ahead of you goes from 210 m to 747 m, and the
worst case anywhere from 3.8 seconds of warning to 7.4 — with no spawn
failures, which is the thing that would show up as a chase quietly thinning
out.

### The ceiling, measured: the limiter is not what holds them back

Before building a planner, it is worth knowing what one could possibly buy. A
planner's whole job here would be to let a unit carry more speed — so take the
speed limiter off altogether and measure that. Whatever it gives is the
ceiling; no amount of planning can beat simply being allowed to go as fast as
you like.

Over four routes against a 120 km/h target, `safeSpeed` returning infinity:

| | mean | with it | behind | contacts |
|---|---|---|---|---|
| as it is | 59 km/h | 36% | 118 m | 33 |
| no limiter at all | 56 km/h | 31% | **209 m** | 18 |

**The ceiling is below the floor.** Unlimited, they are slower on average and
end up nearly twice as far behind. Fewer contacts, too — because they are not
clipping things in town, they are out in the fields: without the cap they
arrive at every corner far too fast, understeer wide, leave the road and spend
the chase getting back onto it. The time lost to that is greater than the time
the cap ever cost them.

So the limiter is not a restriction on these cars, it is what keeps them on the
road, and the long chain of reasoning above — aim angle sets the arc, the arc
sets the speed, therefore fix the aim angle — is true in every link and leads
nowhere, because the speed it is protecting is speed they cannot use. That is
also why all six fixes failed, and it is worth more than any of them: the
remaining problem is car control, not planning. A unit that could place a car
through a bend at the limit would not need permission to go faster; it would
simply be faster. That is a much harder thing to build than a planner, and
nothing here says how much it would be worth.

### Driving the candidates before choosing one

*"I saw a police car avoid a tree and then hit headlong into another tree."*

That is the signature of a reactive avoider, and everything in here was one.
The wall bias, the avoidance bias, the gap search, the speed clamps — all of
them answer *what should I do this instant*, from whatever is nearest. Having
steered away from the first trunk the car is committed to a line with the
second one in it, and nothing ever looked. `planThrough` was a step up and
still not enough: its legs are straight lines from where the car is standing,
so it never asks whether the car could actually turn onto one.

`Driver.planTrajectory` drives the candidates instead. Eleven steering
fractions, each run forward on a bicycle model for up to three seconds — real
wheelbase, real available lock, so a line the car cannot take is never offered
— with the body swept along the result. The winner is the one that survives
longest, stays on tarmac and ends up nearest the goal. Sixty-six shape casts
per plan, four times a second per unit, and about 0.6 ms a frame with fifteen
cars on the board.

Three things fall out of the one mechanism. A path between two trees is found
because the whole path is tested rather than the first gap in it. The footway
stops being free, because surface is a cost along the way rather than a
yes-or-no about where the wheels are now — a direct push off the kerb was tried
first and made it *worse*, 20% of the chase on paving becoming 23%. And a
corner is entered at a speed the chosen line can hold, because the line is
known before the speed is picked rather than after.

In the copse, with and without, same session:

| | contacts | mean | left behind |
|---|---|---|---|
| without | 5 | 42 km/h | 383 m |
| **with** | **4** | **49 km/h** | **322 m** |

Fewer contacts, faster and closer — the first change in this whole section to
move all three the same way. An ordinary chase after a weaving target at 130
km/h is slightly better too: 57 km/h against 54, 196 m behind against 203,
worst damage 0.63 against 0.80.

It was worse than useless on the first measurement — seven contacts against
five — and the reason is worth keeping. The aim point was interpolated from the
car toward the plan's far end, which is a chord *across* the arc: the car was
steered at a line the plan never proposed, cutting the corner of the very thing
the plan had gone round. Aiming at a point actually on the path turned it from
a loss into a win without touching anything else.

### Why they cannot follow you between the buildings

*"I can just go through loads and loads of tight gaps really fast through loads
of buildings and then they just literally cannot do anything. They lose you
instantly, even on wanted level five."*

True, and `tests/weave.js` was built to find out why. Every other rig in here
chases along roads; this one sends a ghost weaving through the gaps of a
built-up area and asks how long the pursuit stays with it. On Wexbury, six
routes, a ghost at 110 km/h: at least one unit within 80 m for **30%** of the
run, the last one dropping past 150 m and staying there after **6.3 seconds**,
finishing 155 m back.

Getting the rig honest took two goes and both mistakes are worth recording. The
first version drew a straight line across the town and scored it on how many
buildings it passed *close to* — and every line it picked went clean through one
to three of them. A line that clips a building is not a weave, it is a teleport:
the ghost goes through the wall and no car on earth follows it, so the pursuit
lost the target at seven seconds whatever the driving did, and the rig could not
have told a good change from a bad one. Demanding a *clear* straight line then
found nothing at all, which is the answer to why: there is no such line across a
town, and the player is not driving one either. So the ghost weaves — eight
metres at a time, taking the heading nearest its bearing that is actually clear,
preferring steps that still have a building beside them so it threads the gaps
instead of strolling out into a field.

What the rig then showed is that they are not crashing and not stuck. One route
came back with no contacts, nothing reversing, nothing jammed — a clean drive at
76 km/h that still lost a ghost doing 110. They are simply slower, and
`Driver.caps` says exactly what makes them slower: each speed limit now records
itself every frame, and the rigs print the tally. The binding one is the
pure-pursuit cornering arc, **23% to 53% of all frames**, far ahead of the wall
clamp at 11–29%. Pure pursuit follows a circle of radius `Ld / (2 sin alpha)`,
and threading a gap means a large angle at short range, so that radius comes out
tiny and the grip limit collapses.

That instrumentation is the thing to keep. An afternoon went on the wall clamp
first, on the strength of a plausible story about it — units braking for
buildings they were going to steer round anyway. Making that clamp follow the
arc the car is actually turning on, rather than the straight line it happens to
point down, is a sound idea and measured as a wash. It was not the limit in
force. Guessing which clamp is binding does not work; the tally does.

Three ways of relaxing that cornering limit were then measured and none kept:

| | gaps: held on | gaps: hits | road at 150: behind | road: hits |
|---|---|---|---|---|
| as committed | 8.3 s | 10 | 215 m | 5 |
| plan's own radius | 9.4 s | 9 | 341 m | 16 |
| grip-limited plan fan | 10.2 s | 11 | — | — |
| longer lookahead | 6.4 s | 10 | — | — |

The first takes the radius from the plan, which chose its own steering angle and
so knows the curve the car will genuinely drive. In the gaps that is worth a
second of hanging on; on the road it is a disaster, because a plan knows about
colliders and nothing else, so a bend in open country reads as straight, its
radius is enormous, and the units stop slowing for corners at all. One wrote
itself off completely — damage 1.00 on a rig where nothing else has ever
exceeded 0.46. Confining it to close scenery fixed almost none of that, because
in a town there is a building seven metres from the kerb of every road. Gating
it on the plan being an actual S-bend, and bounding the lift, each recovered
part of it and not enough.

The second narrows the planner's fan to the steering the tyres can deliver at
the planning speed, so no line is planned that the car would have to slide to
take. One route was transformed — from losing the ghost at five seconds and 234
m back to never losing it at all — and the tightest route collapsed from 50 km/h
to 21, because at speed nothing grip-feasible fitted through the gap and the
planner had nothing to offer. Falling back to the full rack when the narrow fan
came back blocked recovered almost none of that either.

The third is the textbook remedy and the cheapest: look further along the plan,
so the aim point is less far off to one side, the angle falls and the radius
grows without anything being taken away. It moves speed and it moves contacts —
and it does not move how long they hang on at all, 6.3 s against 6.4 s against
6.3 s across the whole sweep. `planLook` and `planLookMax` are left settable for
the next person to try.

So the finding is not a fix. They do about 50 km/h through gaps a player takes
at 110, and every attempt so far to lift that has bought speed with crashes:
plus two contacts, plus eleven and a write-off, plus three. The limits are tuned
not to crash and the player is not. The thing that is probably wanted here is
not better following at all — a real pursuit does not thread the same gaps as
the car it is chasing, it uses the roads and converges on the far side — and that
belongs to the dispatcher and the roles, not to `safeSpeed`.

### Grip stretches with the band, not just power

The section above ends by saying that nothing tried had closed the gap, and that
the limit in force is the cornering one. This is the thing that moved it.

The rubber band hands a unit a long way back more power and 35% more grip. The
power is close to useless, which the band's own note admits: what holds a unit
back is cornering and no amount of engine helps with that. The grip is the part
that could, and it was not stretching with the band at all -- a car 300 m behind
got exactly the same 35% as one at 60 m.

Grip is the right lever for three reasons. `cornerSpeedLimit` goes as the square
root of it, so this is about 20% more speed through a corner. `Driver._mu()`
reads `assist.grip`, so the unit *knows* it has more and takes the corner faster
-- without that it would simply have more in hand and drive the same, which is a
mistake already recorded one section up. And the tyres get the same multiplier,
so the speed it takes is a speed it can actually hold. That last point is the
whole difference between this and the three ways of relaxing the limit directly,
every one of which bought speed with crashes.

It is distance-scaled like the rest of the band and gone by 30 m, so it is the
car three hundred metres back that gets it and the one on your bumper that does
not. The part of the chase you can see is still fought on the same physics you
are.

Weaving through a housing estate behind a ghost at 110 km/h, six routes:

| | held on | left behind | contacts | mean speed |
|---|---|---|---|---|
| without | 6.4 s | 186 m | 11 | 53 km/h |
| **with** | **7.9 s** | **152 m** | 12 | **60 km/h** |

And on the roads, four routes each, which is where it had to not break anything:

| | mean | with it | behind | contacts | worst damage |
|---|---|---|---|---|---|
| 90 km/h ghost, without | 66 | 54% | 103 m | 22 | 0.46 |
| **90 km/h ghost, with** | **70** | **61%** | **75 m** | **13** | **0.25** |
| 150 km/h ghost, without | 59 | 30% | 218 m | 20 | 0.44 |
| **150 km/h ghost, with** | **66** | 29% | **165 m** | 19 | 1.00 |

At 90 km/h it improves every column at once, which nothing else in this file has
done -- and it halves the contacts rather than paying in them, because a car that
can hold the corner does not need to hit the outside of it. At 150 it is 53 m
closer and 7 km/h faster for the same number of contacts, but one unit in eight
wrote itself off where the worst before was 0.44. That is the declared cost: at
motorway speed a car with more grip occasionally carries a corner it should not
have, and the unit is lost rather than merely delayed.

How much is a real question and the gaps rig alone answers it wrong. 0.70 is
clearly better there -- 132 m instead of 152 -- and ruinous on a road, where
the contacts go from 13 to 35. 1.12 is worse everywhere. 0.35 is the only value
that improves both, so that is the number.

### Why the extra grip made them slide out, and squeezing through gaps

*"The police cars seem to slide out more now and lose control... they also don't
seem to know that they can fit through tiny gaps, even if they hit the sides.
I'll shoot between two buildings but I'll slide slightly, so I end up hitting the
side of the building and bouncing off and keep going... they need to be less
scared almost of crashing."*

Both true, and the first was the section above's fault. Measured on the roads at
150 km/h, four routes, with the metric that was missing -- a unit can spin,
gather it up and carry on without touching anything, and that is still the thing
being complained about:

| | mean | behind | contacts | worst damage | sliding | lost the back end |
|---|---|---|---|---|---|---|
| before the grip change | 61 | 188 m | 13 | 0.51 | 5% | 2x |
| with it | 62 | 201 m | 15 | 1.00 | 8% | **7x** |
| **fixed** | **64** | **156 m** | 15 | 0.76 | **4%** | **3x** |

Three things were wrong and one of them is written in this codebase already.

**The bonus went to both axles equally.** Three lines into the high-speed grip
code in vehicle.js: *"Per axle, where a car needs it. Stiffening the fronts as
much as the rears on a car with 58% of its weight at the back makes the nose bite
harder than the tail can follow, and it spins."* A uniform multiplier is a front
multiplier in everything but name. The same average help pushed rearward --
`_assistGrip`, 0.65 front against 1.35 rear -- turns the extra grip into
understeer instead of oversteer and halves the sliding.

**It arrived and left instantly.** A unit closing from 50 m to 30 m lost all its
extra grip and all its stability assist inside a second, and if it was in a
corner at the time the floor went out from under it. The band's own note had
sized the old fade to avoid exactly that; stretching grip with distance made the
drop twice as big and brought it back. Both now ease with a time constant, over a
38 m fade rather than 20, and the stability assist stretches with the band too --
the thing being asked of a distant unit is to corner harder than it would dare,
and the assist is what stops that ending sideways. (More of it is not better:
four times the stability took the spins *up*, 5 to 10, because the corrective
torque starts fighting the driver.)

**The driver believed all of it.** `Driver._mu()` reads `assist.grip`, which is
what makes a unit actually use the grip rather than have more in hand -- but it is
a point mass with one number, and the car is rear-heavy and at its limit. The gap
between those two models is where the back end goes. The tyres now get the whole
bonus and the driver counts on 60% of it, so the difference is margin: the car can
hold more than the driver is asking of it, and gathers itself up instead of
spinning. Sliding that fraction with speed -- all of it in a slow tight gap where
the point mass is nearly right, less at road speed where it is not -- is the
obvious refinement and measured worse, putting the write-offs straight back.

### A map of the gaps, and learning to drive them

*"Why can't the police keep up? They are literally computers. They have perfect
accuracy. They know everything that's going on. I can chase my friend better than
they can chase me."*

The answer to the first part was not computation. The entire map the AI could plan
over was the road network -- streets, avenues, lanes, motorways, and nothing else.
The gap between two houses was not an edge in that graph, so it did not exist:
cutting through an estate made the pursuit stop navigating and start groping,
sweeping a fan of headings and taking the clearest arc three seconds at a time. It
is also why heading the car off failed, since `RoadGraph.predict` walks roads and
the junctions units were sent to were on roads the car was not using. A human
chasing a friend through the same estate does not follow their line at all; they
know the alley comes out on the next street, so they take the street. That is a
map, not a reflex.

`world/cutgraph.js` builds the part that was missing. A clearance field first: how
far the nearest solid thing is from every two-metre cell, taken from the physics
colliders rather than from the generator, so it knows what actually got built and
works on any map. Then A* across that field between pairs of road nodes, kept only
where going round by road is at least half again as far, measured at its tightest
point with a pair of rays, filtered to things that are genuinely gaps between
buildings rather than open ground, and finally verified by sweeping a car-shaped
box along the whole polyline end to end. On Wexbury that leaves 14 of them, each
saving between 30 and 480 m: 636 m round by street against 155 m through a
fifteen-metre gap. They go in as ordinary graph edges, so the router,
`pathFromPosition`, `routeTime` and the predictor all get them for nothing, flagged
`cut` and kept out of the spatial index so that nothing which asks "which road is
this" can ever be answered with an alley. The grid city yields none, which is
correct rather than a failure: a regular grid has no shortcuts worth taking,
because the roads already go everywhere directly.

All of it is switched off at `CUTS_ON`, for a reason two sections below.

**And on its own it was worth nothing.** Three of four sessions came back worse
with the gaps than without, and one number said why: a unit routed through a gap
spent about a third of its time in there under 4 m/s. The shortcut was shorter and
it was not quicker. The router costs edges by time, so it kept choosing one, and a
unit crawling down an alley is further from the car than one going round at speed.

### Why they crawled, and what each thing cost

`tests/gap.js` drives one car through one gap -- no target, no dispatcher, no
roster -- and reads which of `Driver.caps` was the binding limit while it was in
there. Three separate things were holding it back, and the tally found each in
turn rather than anyone guessing:

| mean through | the binding limit | what it actually was |
|---|---|---|
| 28 km/h | its own asked speed, 58% | the edge's posted 8 m/s, set to discourage the *router* and obeyed by the *driver* too |
| 38 km/h | the aim probe, 58% | "be able to stop in what you can see", aimed at the wall at the far end of the corridor |
| 37 km/h | the route itself, 44% | the route was never verified at its ends, so the first hop out of the junction clipped a corner |
| **55 km/h** | its own asked speed, 85% | nothing left in the way |

The first was a plain bug of mine: one number doing two jobs. `pathToPoints` copies
an edge's speed onto every point of a path and the driver obeys it, so the 8 m/s
meant to make the router reluctant was also telling the car to crawl. `cutSpeed`
now gives a gap a posted speed from its width, and `CUT_PENALTY` carries the
reluctance by itself -- four seconds, and the first attempt at fourteen overshot so
far that half the gaps were never driven at all.

The second is the more interesting one. Both of `safeSpeed`'s probes are straight
lines, and a corridor that turns at the end has a wall at the end of *any* straight
line -- so whichever is asked reports a short distance and the car brakes for a
building it is about to steer round. Swapping one probe for the other moved the
binding limit and nothing else, 38 km/h to 39. `Driver._pathClear` asks the right
question instead: sweep the car's own footprint along the path it is actually going
to drive, segment by segment, and report where that first touches something. On a
straight road it gives the same answer as before; through a gap it gives the honest
one. The travel probe stays as it was, because that is the one that catches a car
which has run wide and is leaving its route -- taking it out as well bought two
km/h and cost four contacts in fourteen gaps and real damage on the roads.

The third was mine again: the A* works in two-metre cells and its path starts at
the cell containing the road node rather than at the node, so the hop from the
junction into the mouth of the gap was unchecked. Harmless while the driver was
cautious; a unit driving into a wall once it started trusting its route.

With all three, 13 of 14 gaps are driven through at a mean of 55 km/h, never
dropping to a crawl, with one contact across the fourteen.

### And then it was switched off again, for an interaction

It was switched on, and the whole-force rig appeared to agree: near 71% and 74%
with the gaps against 64% and 60% without, both orders, arms that did not overlap.

That comparison was wrong, and the way it was wrong is the lesson. It toggled the
gaps and left the driver trusting its route as clear in *both* arms, so the second
half of the change was never varied at all. And the rig did not count damage, which
is the one number that would have shown it. "They seem to crash way more, like way
more." Done properly, six routes each:

| | contacts | hard | worst damage | near | nearest unit |
|---|---|---|---|---|---|
| gaps + route trust | **71** | 2 | **0.49** | 58% | 86 m |
| gaps only | 9 | 0 | 0.03 | 63% | 73 m |
| route trust only | 14 | 0 | 0.00 | 69% | 63 m |
| **neither** | 22 | 0 | 0.04 | **77%** | **56 m** |

Either change on its own *reduces* contacts. Together they treble them, do real
damage, and leave the force further away than with neither. That is an interaction,
and it is why neither single-factor test caught it.

The mechanism is specific. A cut is a tight corridor; `_pathClear` sweeps the route
and reports it clear; the car commits at speed. But a cut is verified to
`VERIFY_HALF` -- about forty centimetres of slack either side -- and the corner
rounding in `pathToPoints` moves the line by more than that. A cautious unit
survived the discrepancy because it was braking for the wall anyway. A committed
one clips the brickwork.

So both go back off: `CUTS_ON` is false and route-following speed comes off the
straight probes again, which is the state this had before any of it. The gap
machinery is all kept and still measured by `tests/gap.js` -- 13 of 14 driven at a
mean of 55 km/h -- and the thing to fix before turning it on again is the one named
above: verify a cut as the driver will actually be handed it, smoothed and with the
lane offset applied, rather than as the search produced it.

Two smaller things worth keeping from the attempt. `Driver.caps`, which made every
"why is it slow here" question readable instead of guessable. And the realisation
that the road rigs could not have found this: they build their officers by hand and
drive them straight at the target, so path following -- the thing that changed --
barely runs in them. The force rig is the only one where it dominates, and it was
the only one not counting crashes.

### Believing your own width, except when choosing a gap

*"They keep on crashing."*

They were, and it was the gap change above doing it. Letting a unit believe it is
80% of its real width was applied to *every* probe in the driver, including the
ones that brake for scenery and steer away from it -- and that is not being brave
about a gap, it is a car that has stopped believing its own width while deciding
whether it is about to hit a building.

What made it legible was separating a scrape from a crash. "Contacts" counts both,
and the whole point of the gap change was to accept scrapes, so the number going up
looked like the change working. Counting impacts hard enough to stop a car, and
cars destroyed outright, says something different. Four routes behind a 150 km/h
ghost:

| believed width | contacts | hard | wrecked | worst damage | left behind |
|---|---|---|---|---|---|
| its real one | 10 | **0** | **0** | 0.44 | 233 m |
| 90% of it | 22 | 3 | 1 | 1.00 | 177 m |
| 80% of it | 23 | 2 | 1 | 1.00 | 169 m |

At its real width, nothing hard and nothing written off. At 80%, a unit destroyed.
That is what reached the player, and the road rig had been saying so for two days
in a column nobody was reading: contacts had gone from 10 to 23 and were waved
through as the intended cost of being less careful.

The split is the fix, and it is the distinction that should have been there from the
start. `pickGap`, `planTrajectory` and `planThrough` choose a line -- they may
believe the car is narrow and commit to a gap it cannot quite clear, because the
scrape is the point. `clearAhead`, `_avoidScenery` and `_pathClear` decide whether
to brake and which way to steer -- they use the real figure, because a car that
lies to itself there does not scrape, it crashes.

With that, no arm of the road rig has a single hard impact or a single wreck, and
the squeeze is now straightforwardly worth having rather than a trade:

| | contacts | hard | wrecked | left behind |
|---|---|---|---|---|
| real width, 150 km/h ghost | 31 | 0 | 0 | 242 m |
| **80% for choosing, 150 km/h** | **18** | **0** | **0** | **158 m** |

Eighty-four metres closer, fewer contacts, and none of them hard. The gaps are
unaffected -- still 13 of 14 driven through at a mean of 55 km/h, and the one
contact in fourteen is now none. The weave rig gives back about a second and a half
of hanging on, which is the honest price of honest avoidance.

### The trees, and what the probes were allowed to see

*"They still seem to crash into trees a lot... I wonder if they don't know the size
of their cars."*

They know their size. The swept plate every probe uses is the car's own width --
`halfWidth` is half the collider plus ten centimetres -- and it starts at
`dims.l * 0.45` with a 0.25 m half-depth, so its front face lands within four
centimetres of the real nose. That was worth checking and it was not the problem.
What was wrong is what the probes were allowed to *see*.

Trees are `GROUP.PROP`, and `RAY_SOLID` is terrain and buildings only. Probed
straight at a trunk from 30 m: **`RAY_SOLID` reports the full 60 m clear** while
`RAY_GROUNDS` finds it at 28.9. `Driver._pathClear` -- the clamp that decides how
fast the route ahead can be taken, added the day before -- was written with
`RAY_SOLID`, copied from the wall clamp without thinking about it. The probe it
replaced used `RAY_GROUNDS` and did see trees. So every tree on a unit's route
became invisible to the one thing that sets its speed.

The second one is older and subtler. `clearAhead` threaded three rays -- centre and
either shoulder -- to catch the building corner a single centre ray misses. A trunk
is narrower than the 1.1 m between them: from 30 m the centre ray found it at 29.1
and **both shoulder rays reported nothing at all in 60 m**. Slide the trunk a foot
off centre and all three miss. One swept box of the car's cross-section catches it
at 28.9, is the question actually being asked, and is one shape cast where there
were three rays. It is also *less* conservative where it matters, because a ray
offset to the shoulder reports trees the car will drive past: crossing a wood went
from 15 km/h to 47 and the share of the run stopped from 61% to 23%.

The third is a lesson in this file being right in one place and wrong in another.
The last-resort brake clamp deliberately ignores trees, because there is a tree
beside every other street and braking for one is braking for nothing -- counting
them everywhere took the road rig from 11 contacts to 32 at a 150 km/h ghost and
wrecked two cars, since a unit that hauls the speed off mid-corner for a trunk it
was never going to touch is a unit that loses the back end. Among the trunks it is
the opposite: a wood is the one place a tree *is* the thing in front of you. So it
now counts them when the car is off the carriageway and not when it is on one,
which costs nothing on the road and takes the tree contacts in a wood from three to
one at exactly the same mean speed.

Six crossings of the densest wood on the map, 38 trunks thick, at 80 km/h:

| | contacts | of them trees | mean speed | stopped |
|---|---|---|---|---|
| as shipped | 2 | 1 | 15 km/h | 61% |
| swept probe, clamp still blind | 3 | 3 | 47 km/h | 26% |
| **swept probe, clamp sees trees off-road** | **1** | **1** | **47 km/h** | **23%** |

Same number of trees touched as the version that crawled, at three times the speed.
The roads are unchanged -- twelve contacts against eleven at a 150 km/h ghost, and
nothing wrecked in either.

One note on measuring this at all: the road rigs cannot. Their routes are on roads,
so what gets hit there is kerbs and other police cars -- at a 150 km/h ghost,
seventeen contacts over four routes and not one of them a tree or a building. That
is why `tests/trees.js` exists, and why the rigs now attribute a contact to a tree
or a wall instead of just counting it.

### Paving is not grass, and a gap is not a verge

Two more from the same report: *"when there's a tight gap, the police seem to slow
down loads"*, and *"there's just one single tree, and they hit it"* -- in a paved
courtyard.

Both are the same mistake in two places. `_offRoadNow` asks whether the wheels are
on *grass*, which is the right question for grip, and it was being used for two
questions that are not about grip:

- the brake clamp counts trees only when off the carriageway -- but a courtyard, a
  car park and a paved yard are surface 2, not grass, so the clamp stayed blind
  exactly where the single tree was;
- the "road is running out, slow for the verge" clause releases once the car is off
  the road -- but on paving it never released, so a unit threading a paved gap was
  held to an arriving-at-the-verge pace the whole way through. It bound 23% of the
  time a car spent inside one.

`_onCarriageway` is the question those two actually wanted: is there a road under
the wheels. Separately, the straight probe toward the aim point was binding 60% of
the time in a gap, and `pickGap` had already swept a box the car's own width along
the heading it chose -- the same question, better aimed -- so that measurement is
now used when the aim point came from it.

Driving straight at something through fourteen gaps, which is what a unit does for
most of a chase:

| | got through | mean in the gap | contacts | what was binding |
|---|---|---|---|---|
| before | 9/14 | 75 km/h | 4 | aim probe 60%, runout 23% |
| **after** | **14/14** | 75 km/h | **1** | nothing over 35% |

All fourteen negotiated instead of nine, contacts down from four to one, and no
single clamp dominating any more.

### The chord that thought a lateral offset was a corner

*"Mainly it's not fast enough. They just cannot keep up. Even if I just drive around
a few corners, they cannot cut corners and they cannot keep on the speed."*

This is the one. The cornering clamp is `cornerSpeedLimit(Ld / (2 sin alpha))`, the
radius of the circle through the car and its aim point -- and a car *behind* another
car has an alpha that comes mostly from lateral offset, not from any corner. On a
dead straight road:

| behind | sideways | chord radius | allowed |
|---|---|---|---|
| 10 m | 3 m | 17 m | **47 km/h** |
| 20 m | 5 m | 41 m | 72 km/h |
| 40 m | 8 m | 102 m | 114 km/h |

A unit ten metres back and three metres across was limited to 47 km/h on a straight.
Closing a lateral offset is a flick of steering and then straight again, not a circle
to sit on, and this was the binding limit for 42% of every run.

The quantity that matters is the corner the *target* is on -- its speed over its yaw
rate -- because that is the curvature a follower actually has to hold. Infinity when
the target is going straight, which is the common case and the one the chord was
getting wrong. The chord is now relaxed toward it, bounded by `COURSE_LIFT`:

```
radius = max(chord, min(targetRadius, chord * 3))
```

Taking the target's radius outright is better where it matters and dangerous where it
bites -- at a 90 km/h ghost the pack finished 45 m back against 61 and tyre usage went
63% to 72%, but at 150 usage went to 85%, the pack fell to 227 m from 154, and a car
was written off. The clamp was doing real work at speed. Bounded, it is not.

Alternating arms at 90 km/h, four routes each, because the finishing distance on this
rig swings wildly on its own (the chord arm gave 138 m and 58 m in the same series):

| | with it | behind | mean | tyre used | arc binding |
|---|---|---|---|---|---|
| chord | 50%, 59% | 138, 58 m | 61, 70 | 67% | **42%** |
| **lifted** | 53%, 54% | 68, 83 m | 65, 66 | **72%** | **27%** |

Averaged, the finishing distance goes 98 m to 76, the mean speed is level, time spent
with the car is a wash, and the clamp's grip on them is halved. At 150 it is better on
both: 140 m against 154 and 74 km/h against 70, with nothing wrecked. On the whole
force the contacts fall from 45 to 17 with no damage either way.

One dead end on the way, worth keeping because it sounds more right than it is:
differencing the car's *own* travel direction against the target's course. A
converging car's travel direction already contains the convergence, so the difference
reproduces the chord's angle and then some -- arc binding went *up*, 42% to 52%, and
the pack fell to 288 m. The angle has to come from the target alone.

That makes seven attempts on this clamp and the first that holds. What the other six
had in common is that they tried to make the car better at the corner. This one
stopped asking it to corner when there was no corner.

### The braking clamp, three ways, none kept

With the cornering chord fixed, the braking clamp became the next biggest limit --
a fifth to a quarter of a run -- and it is what *"when they're near an obstacle they
suddenly slow down so much"* describes. It asks the car to be able to stop before
whatever the forward probe sees, keeping 6 m in hand and assuming three quarters of
the tyre, so something twelve metres ahead holds a unit to 34 km/h. Three attempts:

**The probe, following the car's arc instead of its line of travel.** The same fix
that worked for the chord, and it fails here, twice measured. The straight line
brakes for the outside of a corner; the arc hugs the inside and finds the inside
kerb *sooner*. Mean 59 km/h against 68, and 257 m back against 174.

**An open flank as a way round.** Stopping is not the only option -- the car can
steer, and the avoidance fan has already measured both flanks for exactly that
reason. Neutral, and the reason is worth knowing: when the forward probe sees
something inside 34 m, the side probes are usually looking at the same wall. There
is rarely an open flank to exploit. The clamp bound 22% of the run against 23%, and
the mean fell 64.5 to 59.

**Cutting the margins**, 6 m and 0.75 of the tyre down to 3 m / 0.9 and 1.5 m / 1.0:

| kept in hand | 90: mean | behind | contacts | spun | 150: mean | behind | wrecked |
|---|---|---|---|---|---|---|---|
| **6 m, 0.75** | **63** | **125 m** | **16** | **4** | **74** | **140 m** | **0** |
| 3 m, 0.9 | 56 | 176 m | 15 | 4 | 62 | 207 m | **1** |
| 1.5 m, 1.0 | 61 | 118 m | 32 | 10 | 72 | 217 m | 0 |

The clamp stops binding -- 25% down to 11-16% -- and `Clear` and `Travel` take over,
so the margin was never the constraint. What the car gains in approach speed it pays
back braking harder, and at 1.5 m it doubles the contacts and spins.

That is the same shape as the grip sweep: close the gap to an obstacle and the car
arrives needing to brake harder than it saved. The clamp was already about right,
and the figures are in the comment beside it so nobody has to find that out again.

### Three more things that should have worked

All three came from the same place -- watching them corner and concluding something
must be missing -- and the rigs turned all three down. They are recorded because the
instinct behind each is good and the next person will have it too.

**A better turning circle at high speed.** The lock a car has is
`atan(wheelbase · latLimit / v²)`, grip-limited by construction, and `assist.steer`
can scale it for police only, still clamped to the rack's real maximum. Four routes
behind a 150 km/h ghost:

| extra lock | mean | with it | behind | contacts | wrecked | tyre used |
|---|---|---|---|---|---|---|
| **none** | **69** | **27%** | **167 m** | 15 | 0 | 59% |
| +25% | 62 | 24% | 248 m | 27 | **1** | 73% |
| +50% | 68 | 23% | 170 m | 15 | 0 | 70% |

The tyre usage climbs ten points and more, so the lock is being used. Time spent with
the car falls. They were never short of lock.

**Predicting the turn instead of the straight line.** *"If I'm turning this much I
have no option except to crash or go between these two buildings. Do they do that?"*
They did not: the aim point was `position + velocity × time`, which is where the car
would be if it carried straight on, and mid-corner that is the outside of the bend.
`Officer._leadAim` will integrate the turn instead -- heading plus yaw rate is a
constant-radius arc over the second this ever asks for. Measured across the share of
the turn followed, the straight line wins or ties nearly everywhere, and following the
whole arc is the worst of the three at speed: three hard impacts and seven spins
against one and two. Aiming at the true inside of somebody's line is aiming at the
kerb, and the wall clamp then fires on the inside of every bend. It is also a smaller
correction than it sounds -- about two and a half metres over a one-second lead.

That one came with a rig bug worth remembering. The first reading had it *reducing*
spins, and the ghost is teleported along a polyline, so its yaw rate had to be
synthesised -- and the raw frame-to-frame heading change spikes to several radians a
second where two segments meet. Smoothing it to something a car could do reversed the
result. The rigs keep the synthesised yaw rate, because a ghost that never appears to
turn is useless to anything that predicts a line, and that is why none of them could
have found this before.

**More grip**, which is the section above.

So the arc clamp has now turned away six attempts: the plan's own radius, a
grip-limited planner fan, a longer lookahead, more believed grip, a cornering lead,
and more steering lock. What they all have in common is that they try to make the car
better at the corner. The clamp is not about the corner -- it is about the speed the
car arrives at it, and it is computed from a chord to a moving aim point. Whatever
finally works will probably be about that chord.

One more thing worth knowing about the contacts, since they look alarming and mostly
are not: the rigs attribute each one, and on road routes it is neither trees nor
buildings. Fifteen to twenty-four contacts over four routes, and the tally comes back
trees 0, walls 0 -- they are kerbs and other police cars. A pack converging on one
target bumps itself.

### Do they have 100% grip?

*"I don't know why they don't go faster through the turns. Do they have like 100%
grip? Maybe just give them 100% grip."*

They effectively have more than that. `cornerSpeedLimit` is `sqrt(mu g r)` with no
margin of its own, a pursuit driver's `skill.grip` is 1.08, and the only haircut in
the chain is `MU_TRUST` at 0.87 -- so the figure they plan against is 0.94 of the
tyre close up, and the rubber band's extra grip takes it a third past 1 at full
stretch.

And the rigs now say what they actually use. In corners on the roads it is **62% of
what is available**, and the clamp in force is the pure-pursuit arc 36-48% of the
time, the wall clamp 16-24%, the turn-back clamp 8-12%. They are not grip-limited at
all, which is why handing them more does not help:

| planned against | mean | behind | contacts | wrecked | worst damage | tyre used |
|---|---|---|---|---|---|---|
| **0.87** | **68** | **134 m** | 20 | **0** | 0.44 | 62% |
| 0.95 | 64 | 188 m | 22 | 1 | **1.00** | 66% |
| 1.03 | 58 | 258 m | 15 | 0 | 0.83 | 63% |

More grip makes them slower *and* crashier. The usage barely moves because the
binding constraint is elsewhere; all a bigger number buys is corners entered faster
than they can be held, and the time lost gathering the car up exceeds the time saved.
At 0.95 a car is written off outright.

Which leaves the pure-pursuit arc as the thing that actually limits a corner, and
four attempts on it are now recorded in this file: the plan's own radius (worse on
roads, a unit destroyed), a grip-limited planner fan (transformed one route, ruined
the tightest), a longer lookahead (moved speed and contacts, moved hanging-on not at
all), and simply believing more grip (above). The honest state of it is that nobody
has found a way to relax that clamp that does not cost more than it returns.

### Turning the grip up, and why it stays where it is

With the balance, the easing and the partial belief in place, the obvious next
question is how much further the bonus can go. *"Yeah turn the grip up more and
measure it."* The answer is that it does not go further, and the measurement is
clean enough to be worth keeping.

Six routes weaving through a housing estate, extra grip at full stretch:

| | stayed | held on | left behind | contacts | mean |
|---|---|---|---|---|---|
| 0.35 | 33% | 8.8 s | 137 m | 12 | 59 |
| 0.70 | 34% | 8.6 s | 135 m | 10 | 60 |
| 1.05 | 35% | 8.3 s | **124 m** | 16 | **64** |
| 1.40 | **37%** | **9.3 s** | 145 m | 15 | 59 |

In the gaps it genuinely helps, and nothing loses control at any level -- the
spins stay at three or four and the sliding at one per cent throughout, which is
the balance fix doing its job. On a road it is a different story. Four routes
behind a 150 km/h ghost, alternating the two settings so the noise is visible
rather than inferred:

| | with it | behind | contacts | sliding | lost the back end |
|---|---|---|---|---|---|
| 0.35 | 29% | 179 m | 16 | 4% | 3x |
| 1.05 | 27% | 179 m | 29 | 7% | 7x |
| 0.35 | 29% | 144 m | 10 | 4% | 3x |
| 1.05 | 26% | 236 m | 22 | 7% | 9x |

The sliding and the spins repeat to the figure. The contacts roughly double. And
nothing comes back for it: time spent with the car is flat to slightly worse, and
the finishing distance is noise in both directions.

Which says something about what the band is for. Tyre force stopped being the
constraint as soon as there was enough of it to hold the line the driver is
asking for. Past that point more grip only raises the speed the driver commits
to, because `Driver._mu()` reads it -- and that speed is spent arriving at the
next corner too fast. Partial belief is what bounds the overcommitment, and
raising the grip raises the believed figure in proportion, which hands it back.
Three attempts in this file have now tried to buy cornering with a bigger number
and the useful ones have all been about *balance* instead: which axle gets it,
how fast it may change, and how much of it the driver is allowed to count on.

### Narrow enough, if you do not mind the scrape

The gaps complaint is a different thing and the simplest fix in this whole
section. Every probe that looks for a way through swept the car's real footprint
plus a 10 cm margin, so a gap a hand's breadth too narrow read as a wall and the
unit went round -- while the player goes through it, clips the brickwork and
carries on. The scrape is not the disaster the sweep treats it as: units on their
way in are shielded precisely so a knock costs them time rather than their chase.

So for deciding where to go, a unit now believes it is 80% of its real width and
will commit to a gap it cannot quite clear. The collision still happens, which is
the point. Weaving through a housing estate behind a ghost at 110 km/h, six
routes:

| | held on | left behind | contacts | mean speed |
|---|---|---|---|---|
| its true width | 6.8 s | 151 m | 10 | 55 km/h |
| **80% of it** | **9.0 s** | **138 m** | 12 | **60 km/h** |
| 65% of it | 9.7 s | 145 m | 14 | 58 km/h |

Two and a bit extra seconds of staying with the car for two more scrapes, and it
helps on the roads as well -- at a 150 km/h ghost the pack finishes 156 m back
instead of 235. 65% hangs on a little longer still and gives back the distance and
the speed, so 80% is the number. This is the one change in the whole file where
being *less* careful was straightforwardly right.

### The whole force, not two cars told to follow

Every rig before this one builds its police by hand and tells them to chase.
That measures following, and following is not the force's only answer: the
dispatcher predicts where the car will be and sends units to junctions it can
beat it to, and at five stars the rules allow five pursuers and six of those.
`tests/force.js` steps the whole game instead -- spawning, heat, roles, radio,
air support -- with only the player on rails.

It immediately found a bug in all three rigs rather than in the game. They set
the ghost's velocity *after* reading its state, so `forwardSpeed` was derived
from the velocity `teleport` had just cleared and the car read as stationary to
anything that asked how fast it was going. The rolling block and the head-on van
both want more than 12 m/s and so never fired once in a whole run; the box's
"slow enough to surround" test was permanently true. Putting the two lines in
the right order moved the nearest unit from 251 m to 127 m -- which is to say
most of what the rig had been reporting as the force failing was the force never
being allowed to try.

What it says once it is honest: with air support on station the dispatcher knows
where the car is essentially all of the time, so this is not a problem of
losing sight -- and the force still averages 127 m behind. The intercept solver
is where it goes wrong. It finds candidate junctions every time, and then
rejects unit after unit for want of margin, 114 to 226 times for every one it
places, because against a car doing 110 km/h through a town no unit can beat it
to anywhere. Two thirds of the force falls through to RESPOND, which means
driving at where the car is, from behind, which is hopeless. The runs with the
most INTERCEPT are the runs where the force stays closest: 27% of unit-time on
intercept keeps the nearest unit at 91 m, 11% leaves it at 213 m.

So the window is the obvious thing to widen, and widening it is not the answer.
Nor is anything else done to it. Eight routes each, sight held so the rig is
measuring the orders and not the noisier question of whether they can see you:

| | near | mean nearest | someone in front |
|---|---|---|---|
| as committed | 36% | 130 m | 53% |
| 45 s horizon, 32 s margin | 36% | 130 m | 53% |
| a junction up to 9 s late still taken | 33% | 124 m | 55% |
| shortlist by what it could nearly make | 37% | 129 m | 52% |
| four more interceptors | 36% | 130 m | 53% |
| 3-to-12 s window | 23% | 149 m | 44% |

Allowing a late arrival is the one with a real argument behind it: a unit that
cannot quite beat them there is still better pointed at a junction ahead of them
than at a point they have already left, which is what RESPOND does. It comes out
neutral. Four more interceptors takes the over-limit refusals to zero and
changes the outcome not at all. Ranking the shortlist by how nearly each
junction could be made, rather than by how close it is -- on the reasoning that
the junctions nearest a unit behind the target are exactly the ones the target
gets to first -- actually places *fewer*, 129 against 140, because in a town of
crooked lanes a straight line is a bad guess at road time. Narrowing the window
is much worse.

**The car goes past 11% of the junctions units are sent to.** That is the number
that explains all six. The margin arithmetic is sound; the predictions it works
from are not. `RoadGraph.predict` walks the road network, and a car cutting
through gardens and car parks is not on it, so the units are being placed
correctly at the wrong junctions and no amount of placing them better can help.

Two attempts at fixing the prediction itself, both worse:

A car weaving between buildings makes far less ground than it covers. Measured on
the paths the rig threads through a housing estate, net displacement over fifteen
seconds is 0.21 to 0.47 of the distance actually driven -- 110 km/h of driving is
about 45 km/h of getting anywhere. The prediction is handed the speedometer
reading, so every junction comes out over twice too far up the road. Feeding it
the truer rate instead, from where the car was six seconds ago against where it
is now, moved accuracy from 11% to 9% and the chase slightly the wrong way.
Adding candidates from a cone ahead of the car rather than along the roads was
worse still, 5% -- for the same reason the helicopter is better off circling the
last sighting than running on down the last heading. A weaving car does not go
where it is pointing.

Which is the honest end of it: where the car will be fifteen seconds from now,
when it is threading a housing estate, is not knowable to within a junction. The
intercept is the right idea on a road and cannot be made to work off one. What
closed the gap instead was grip -- the section above -- and that is a different
kind of answer: not knowing where they will be, just being able to cover the
ground once you do.

All five parameters are left as fields with the committed defaults, along with
the counters and the prediction-accuracy figure that showed this, so the next
attempt starts from the measurement rather than from the same guess.

Two warnings about this rig, both learned the hard way. It is much noisier than
the others: the same settings measured twice gave the dispatcher seeing the
target 100% of one batch and 49% of the next, because spawn positions and the
aircraft's approach draw on the game's rng and the physics world carries state
between runs. Reseeding the rng per run fixes the detection half of that and not
the rest, so it is a diagnostic instrument rather than a way to judge small
changes -- the two rigs above are for that. And the air search looks like an
obvious defect and is not: hunting expands the search at 4 m/s round the last
sighting while a car doing 110 km/h leaves at 30, so on paper it can never catch
up. Making it run on along the last known heading instead, at half the last
known speed, measured clearly *worse* -- found the car again in one run of six
against three or four -- because a car weaving through gaps makes far less
ground than its speed suggests, and the small circle round where it was last
seen is a better bet than the direction it was last going.

### Something in hand

*"At high speed they seem to turn too much, a little bit, and then completely
lose control... they don't need to overcorrect. As long as they stay roughly on
me."*

The steering command is normalised against the lock currently available, not
the absolute maximum — and the available lock shrinks with speed, so the same
small heading error produces a far bigger command at 150 km/h than at 50. That
figure already has the spec's overshoot built into it, so a command of 1 is
asking for rather more than the tyres have. Measured in pursuit, 13% of frames
above 80 km/h were sitting at full lock: at the limit already, with nothing
left for a kerb, a verge or another car.

So the command is capped below full once the car is moving — 0.82 of what is
available, faded in between 50 and 115 km/h. A few degrees off line costs
nothing; the recovery from a spin costs the chase.

The ordinary rig could not see this at all, because a ghost holding a perfect
line never asks a unit to change its mind and a player never holds one.
`tests/keepup.js` can weave the target now, which is what overtaking parked
cars looks like from behind. Against a weaving target at 130 km/h, three
routes, with and without:

| at speed | without | with |
|---|---|---|
| at full lock | 11% | **6%** |
| losing it (slip > 15°) | 2% | **1%** |
| spun (slip > 25°) | **1%** | **0%** |
| contacts | 20 | **15** |
| time within 60 m | 32% | 32% |

Spins gone, a quarter fewer contacts, the same time on the target, for 3 km/h
of average speed and 23 m of distance. That is the trade that was asked for.

### Turning round, and the sine that did not care which way

*"If the police car is on a street to the right of me and a bit in front, they
try to turn around and they just hit a building."*

The pure-pursuit speed limit works off the arc through the aim point, radius
`Ld / (2 sin alpha)`. The sine is the same at 170 degrees as it is at 10. So
for a unit that has to turn *round* — pointing up a side street with the
suspect going past the end of it — the formula reported an enormous radius and
applied no limit at all, exactly where the car needed to slow more than
anywhere else. It arrived at the turn flat out and put itself into the building
on the far side. Every run of the U-turn case in `tests/sidestreet.js` hit
something.

Past a right angle there is no arc worth the name: the car has to come round,
and it can only do that at a speed its own turning circle fits. So beyond about
100 degrees the limit is the tightest turn the driver believes in, and the
ordinary braking gets it there.

Seven U-turn approaches: contacts 4 down to 2. And it is not a special case
paid for by the ordinary chase — over four routes against a 120 km/h target,
with the cap and without, run back to back:

| | mean | with it | behind | contacts | worst damage |
|---|---|---|---|---|---|
| without | 58 km/h | 36% | 152 m | 52 | 1.00 — written off |
| with | 53 km/h | 32% | **138 m** | **22** | 0.45 |

Five km/h slower and nearer the car anyway, with less than half the contacts
and nothing wrecked. After six attempts at the pursuit that all traded speed
for crashes in one direction or the other, this is the first that buys both —
because it is not a tuning choice, it is a term that was missing.

### Where the time actually goes

The ceiling measurement says the speed limiter is not the constraint. So where
does a pursuit lose its time? Sampled over a chase, bucketed by speed:

| speed | share of the chase |
|---|---|
| 0–20 km/h | **28%** |
| 20–40 | 12% |
| 40–60 | 21% |
| 60–80 | 14% |
| 80–100 | 18% |
| over 100 | 5% |

**More than a quarter of the pursuit is spent under 20 km/h.** And in those
frames: 61% off the road, 42% within two seconds of a crash, 36% reversing.

That is the answer to "why are they so slow", and it is not cornering, not
aiming and not planning. They crash, end up in a field, and spend several
seconds extracting themselves, over and over. The other half of it shows in the
frames where the limiter is *not* binding — 47% of the chase, with 77 km/h
available and 36 km/h on the clock — where the car is in first gear at 82%
throttle making 2.1 m/s², which is less than half what it can do. It is not
holding back. It is climbing out of a hole.

Shortening the recovery was the obvious next thing and it does not help: the
unstick waits 1.2 s, reverses for up to 2.6 s and stops after 7 m, and taking
that to 0.7 s, 1.6 s and 4 m gives 58 km/h against 61, 119 m behind against
108, with contacts down from 28 to 21. Flat to slightly worse, because the time
is not going on the reverse manoeuvre — it is going on being off the road at
all.

So the chain is: cutting across country causes the crashes, the crashes cause
the off-road crawl, and the crawl is a quarter of the chase. Keeping them on
the roads fixes the crashes and loses more than it gains (the committed line,
below). That is the knot, and seven attempts have not untied it.

**Reversing when it did not need to.** A separate bite out of the same crawl,
and reported by eye rather than found in the numbers: *"they'll overshoot their
turn-ins... so they stop, and they try to go backwards, even though they could
just keep on at that current trajectory. They could just make the turn."*

Exactly right, and the stall test is why. A car that overshoots its turn-in
stops because the corner it is now pointing at is tighter than the one it
planned for, so the speed planner asks for a crawl — and a crawl under
1.2 m/s with a plan above 3 is precisely what the unstick looks for. It
reversed with somewhere to go the whole time.

The first attempt at this swept the car's cross-section straight down its nose
and asked whether that was clear. It measured as doing nothing — 31 reverses
against 29 over twenty minutes of unit time — for a reason that is obvious
afterwards: a car that has overshot has overshot *into* something, so of course
the probe down its nose is blocked. The question was never "is the road ahead
clear", it is **"is the way I would go if I turned clear"**, and that direction
is the aim point. The aim has to be ahead as well, because past about 75° off
the nose no amount of lock reaches it going forwards, and that case really does
want reverse.

Counting the decision rather than the outcome is what settled it, because the
event is too rare for an A/B to see — 18 of them in 34 unit-minutes, which is
far smaller than the drift between one rig batch and the next. `Driver.shoveStats`
tallies every stall as blocked or could-have-driven:

| five-star pursuit, 34.5 unit-minutes | |
|---|---|
| stalls long enough to count as stuck | 45 |
| genuinely blocked — reversing is right | 27 |
| **clear and reachable — reversing was wrong** | **18 (40%)** |

Two in five. The forward attempt is bounded at 3 s (`SHOVE_PATIENCE`) because a
car can also be held by something the probe cannot see — a kerb under the
sills, a wheel off a verge — and a recovery that never gives up is a unit lost
for the rest of the chase. Overall pursuit quality is unchanged, measured
first-batch against first-batch on a fresh page: near 51%, closest 9 m, seen
100% either way.

A note for whoever measures this next: **comparing two settings back-to-back in
one page session cannot see an effect this size.** Whichever configuration ran
first scored ~17 reverses and whichever ran second scored 23–34, regardless of
which was which. The rig says as much about batches carrying damage and debris
forward; this is what that looks like when the signal is small.

**Rocking, and why the forward attempt is only tried once.** The first version
of the above cleared the patience timer whenever it did give up and reverse,
which handed every stall a fresh three seconds of trying to drive out. On a car
that was genuinely held -- a kerb under the sills, a wheel off a verge, the aim
reachable on paper and not in fact -- that is a loop: forward, fail, reverse,
forward, fail, reverse. Reported as *"a police car backed up and I'm trying to
just gone forwards, but it backed up again."* The timer now survives the
reverse, so the attempt happens once and the car then recovers the way it
always did; it is cleared only once the car is properly moving again.

Measured on the town map, each as the first batch on a fresh page, about 26
unit-minutes of five-star pursuit each:

| | reverses | repeated within 10 s | |
|---|---|---|---|
| always reverse (the original) | 47 | 13 | 28% |
| try forward once, then reverse | **40** | **8** | **20%** |

Fewer reverses and fewer repeats, so the forward attempt is not what causes the
rocking -- it slightly reduces it. One in five reverses is still a second one
soon after, and that is not solved: a car that reverses, re-routes and is
handed much the same line can meet the same obstacle again.

**Trees: the lone one is solved, the one in a pack is not.** *"A police car
literally driving off road, cutting across the grass, and then it literally
just rammed head on into a tree."* Measured rather than guessed at.
`tests/lonetree.js` drives a unit straight at an isolated trunk on open ground,
which is the case its own header says used to be fatal -- a tree dead ahead
sits inside all three avoidance sweeps, so both flanks report the same
distance, the difference is zero and the steering bias is zero. It now misses
**0 hits out of 5 at 80, 110, 140 and 170 km/h**, so a car on its own driving
at a tree is no longer the bug.

What is left is the case the code comments already name: a unit being pushed
sideways by `avoidBias` while dodging another car is not going where it is
pointing, and a trunk square off the wing is outside every forward cone until
it has already turned into it. That needs the pack, and it is rare enough that
a full eight-run five-star chase on the town map came back with **trees 0,
walls 0** -- so there is nothing here to iterate against yet. Left alone
deliberately: the avoidance is heavily tuned, several past attempts at the
wider off-road problem measured worse, and a change aimed at something that
cannot be reproduced is a change that cannot be checked.

**The buildings are not the problem, and this was worth checking.** The
suspicion was a fair one -- *"maybe they don't know where buildings actually
are... this is in the UK map"* -- and the town is the map with crooked streets
and rotated houses, so a collider that ignored the rotation would have been
exactly the kind of bug that produces phantom walls. It does not: the mesh and
the collider in `towngen.js` are given the same footprint and the same `rot`.
Checked by sweeping a car-sized box down every road edge on the map, starting
from the carriageway, and counting the ones that hit something solid with open
road on the far side of it -- 4414 probes, **zero** hits. Whatever the cars are
reversing out of, it is not a building in the wrong place.

### The band, doubled and shortened

With the six fixes all failed, the remaining honest move is a cheat that says
it is one. The rubber band already existed; it was reaching full stretch at
250 m, which is further behind than any unit still in a chase ever gets. At the
hundred-odd metres they actually sit at it was handing out about a third more
power while the number on the tin said three quarters. It reaches full stretch
at 160 m now and is worth twice as much there.

What that buys, measured over four routes against a 120 km/h target with the
old and new settings run back to back: **130 m behind becomes 116**. That is
all of it. Average speed does not move — 59 km/h either way — and nor does the
share of the run spent within 60 m. Contacts go up, 24 to 31, because a car
with more power arrives at the same corner faster.

Fourteen metres for a quarter more crashes. Worth having, because the
complaint is that they are too far away and this is the only thing that moved
that number at all, but it is a small thing honestly measured — and an earlier
reading that showed it buying five km/h as well did not survive running the two
settings one after the other instead of in separate sessions.

What it cannot do is help with cornering, which is what actually limits them,
so it buys back the straights and nothing else. And none of it reaches inside
30 m: the part of the chase you can see is still fought on the same physics
you are.

### A committed line, tried and not kept

The one the evidence pointed at, and the one that fails most clearly. If the
trouble is that a unit re-decides its aim every sixtieth of a second and so
never has a line, give it one: beyond contact range, route to the junction
nearest where the target is heading and follow that path, the way a unit going
anywhere else already does. The path supplies an aim point with a lookahead
along the road instead of a bearing to a moving car, and `planSpeed` gets a
corner it can see coming and brake for in advance rather than discover.

Over four routes against a 120 km/h target: mean speed 58 km/h down to 44,
within 60 m of the target 34% of the time down to 30, and 107 m behind becoming
188. Contacts halved, 29 to 15 — which is the tell. **Driving properly is the
problem.** A road route is longer than the straight line, and a unit that goes
round the houses politely while the car it is chasing cuts the corner arrives
late however well it drove. The direct line is wrong in every way except the
one that decides a pursuit.

### What is left

Six levers measured and rejected: `limitScale` (a direct pursuit never reads
it), `offRoadArc` (noise), `arcFloor` (helps at 120, catastrophic at 150 — 49
km/h down to 30 and one hit up to sixteen), the trail, the standoff point and
the committed line.

The diagnosis is not in doubt — a unit aiming at the car it is chasing is
asking for a corner, and the limiter is right to charge it for one. What the
six attempts establish is that it is not a tuning problem and not an aim-point
problem. Every way of making the line smoother makes the line *longer*, and
the pursuit is lost on distance before it is won on tidiness.

That leaves three honest options, none of them small:

* **Accept it.** Against a real player — who brakes for corners, and crashes —
  they are not as far off as the rig suggests. The rig's ghost drives a perfect
  line at a constant speed and never makes a mistake, which nobody does.
* **Give them a declared advantage.** Taken, and declared: see below.
* ~~**Rebuild the pursuit as a real planner.**~~ Measured, and it would not
  help. See below.

`tests/keepup.js` is the rig. Its ghost follows the roads' own polylines rather
than the chords between junctions — the first version cut every bend, so the
thing being chased was not driving on the road and nothing measured against it
meant anything.

### More grip on the grass, tried and not kept

*"If you think it will help the routing system, you could improve grip for the
police cars on off-road."* It does not, and the measurement is worth keeping
because the idea is a reasonable one. The fleet's `offRoadGrip` went up about
11% (an interceptor 1.85 → 2.05) and the same copse, both settings run inside
one session so nothing else differs:

| | hits in 40 s | worst impact | mean speed through the copse | damage |
|---|---|---|---|---|
| as it is | 2 | 9.5 m/s at 65 km/h | 14 km/h | 1% |
| with more grip | 6 | 35.1 m/s at 102 km/h | 40 km/h | 57% |

They spend the extra grip on speed and then bin it. Nearly three times the pace
through a wood, three times the contacts, and one of the two cars more than
half wrecked. The grip is where it was.

### Asking the grass for tarmac grip

The steering limiter sizes the available lock to what the tyres could actually
use at this speed: the Ackermann angle for `latLimit`, the lateral
acceleration it plans for. That figure is a tarmac figure -- 14.6 m/s², about
1.5 g -- and it was applied whatever was under the car. Grass gives a police
car about two thirds of it, so out there the limiter was handing the driver
enough lock to ask the ground for half as much grip again as it had. A car that
turns in on that promise loses the back end and goes round.

It is scaled by the surface now (`Vehicle.surfaceMu` over the road's own mu,
floored at 0.45), so the car cannot ask the grass for more than the grass has,
and tarmac is untouched because there the ratio is one -- measured, seven units
in a city chase drive at the same 61–78 km/h with the same 0.17–0.24 rad of
lock as before.

In the copse `tests/woods.js` runs in, the hits over forty seconds went from
four to three. Two further changes were tried on top and both measured worse,
so neither is in the game: lifting off sooner and harder on the loose (onset at
eleven degrees of body slip instead of twenty, with counter-steer scaled up to
match) came out at four hits, and the full-stop the plan cap asked for when all
four wheels were momentarily off the ground was worse than useless.

### The lock a wood needs

*"Police cars still seem to hit trees even when they have loads of time to
react... you could make them be able to turn tighter at higher speed if you
want."*

Measuring this took longer than fixing it, because `tests/woods.js` was not
measuring it at all. It used to chase the player's own car through the copse
for forty seconds. The player drove into the first trunk at about two seconds
— 90 km/h, then 39, then stopped — and the remaining thirty-seven seconds were
two police cars parked behind a stationary car in a wood. "0 hits, mean 10 km/h"
read like a flawless drive and was two cars that never went anywhere. The test
now chases a ghost: a point carried along a straight line through the middle of
the copse at a fixed speed, which cannot crash, so the pursuit lasts as long as
the wood does and every car in the count is a police car doing its own driving.

With something real to look at, the fault is not what it looked like. The cars
are not sliding into trunks — body slip is under six degrees nine tenths of the
time — they are *braking*. A unit threading trunks at 50 km/h was being handed
about fifteen degrees of a thirty-one degree wheel, so one that wanted to go
round a tree could not turn tightly enough to, and stopped instead: on the
brakes a quarter of the time, averaging 41 km/h, and still clipping trunks at
walking pace while it shuffled about. One frame in six had the driver asking
for full lock against the limiter.

So the fleet sizes its lock for more than it will really pull, but only on the
loose, where it has the tyres for it. Understeering past a trunk with the wheel
further over is worse cornering and better driving: you scrub, but you miss it.
`offRoadLatLimit` is 18.5 m/s² against the road figure's 14.6, and it was
picked by sweeping it: 16.5 was not enough to show, 18.5 was the best of them,
and past about 21 it went the way the extra grip went — spent on speed and then
binned, six hits instead of three.

It is an improvement, not a transformation, and it is worth being exact about
the size of it. Fifteen approaches through the copse at three target speeds,
run twice on different days:

| | hits | mean speed | ground lost to the target |
|---|---|---|---|
| the road figure everywhere | 13, then 12 | 45 km/h, 47 | 341 m, 332 |
| with the off-road allowance | 10, then 10 | 49 km/h, 47 | 315 m, 331 |

About a fifth fewer contacts, both times, for about the same pace. The cars
still hit trees; they hit fewer of them.

One number moved more than the rest and it is the one that says why: at a 70
km/h target — the speed where the trunks come up quickest relative to how hard
the car has to turn — it is five hits to four, 35 km/h to 39, and 26 m less
ground lost.

It cannot touch the road. The branch is only reached when a wheel that is
carrying the car is on grass, so `tests/policeturn.js` comes back byte for byte
identical with it on and off, and a five-leg route across the city with
off-road cutting allowed differs by a tenth of a second in 339. The van does
not get it: three and a half tonnes of box is not threading a wood, and an
allowance it was never measured with is not worth the risk of standing it on
its side.

What is left of the problem is the worst impact, and it is worth writing down
what it actually is: a unit at seventy-nine degrees of slip -- travelling very
nearly sideways at 23 km/h -- meeting a trunk three metres in front of it. The
velocity change reported for that is 31 m/s because the figure includes the
spin the trunk stopped. It is not a car that drove into a tree; it is a car
that had already lost it, and the tree is simply what was there.

### Braking only for what is in the way

The obstacle sweep casts three swept boxes: one straight ahead and one
twenty-four degrees either side. All three were feeding the braking distance —
and the angled pair point at the kerb. On a fifteen-metre street they run into
the buildings alongside at about twenty metres with the way ahead completely
clear, so cars were hauling down to 50 km/h for a building they were never
going to touch.

Only the straight-ahead sweep sets the braking distance now. The angled pair
exist to say which side has more room, and that is all they do:

| | before | after |
|---|---|---|
| median pursuit speed | 49.2 km/h | **60.2 km/h** |
| nearest unit, median | 29.6 m | **14.6 m** |
| someone within 60 m | 69.4% | **85.4%** |
| scenery impacts /car-min | 0.12 | 0.12 |

Faster, closer, and no more likely to hit anything — the braking was pure loss.

### Seeing far enough to go fast

*"Even on wanted level five, I can just floor it on a straight road, and they
will just lag behind so far. How fast can the police cars go?"* Faster than the
car asking, as it turns out. Flat out on the flat plate, with nothing in the
way and no corner to take:

| | 0–100 km/h | top speed |
|---|---|---|
| Stiletto (the fast one) | 5.05 s | 240 km/h |
| Runner | 7.37 s | 215 km/h |
| Patrol | 6.38 s | 230 km/h |
| Interceptor | 5.93 s | 241 km/h |
| Unmarked | 5.52 s | 247 km/h |

So the cars were never the problem. The problem was that a police driver may
only go as fast as it can stop in what it can see, and it could only see 70 m.
That is an arithmetic speed limit: 63 usable metres at a police car's braking
gives about **206 km/h**, and no amount of open motorway in front of it made
any difference. A supercar at 240 simply left.

The probe now reaches as far as the speed actually requires — the car's own
stopping distance plus a margin, out to 220 m — so on genuinely open road the
rule stops binding at all, which is the right answer to "is there anything to
slow down for". Nothing else changed: same engines, same grip, same braking.
`tests/straightline.js` puts a unit 60 m behind a Stiletto held flat out, on
open road, for 30 s:

| chasing a Stiletto at 240 km/h | before | now |
|---|---|---|
| Patrol — gap after 30 s | 285 m | 113 m |
| Interceptor — gap after 30 s | 193 m | **66 m** |
| Unmarked — gap after 30 s | 214 m | **43 m, still closing** |
| what the interceptor settles at | 203 km/h | **247 km/h** |

In a full chase it shows up as the pursuit simply being *there*: over four
runs at four stars the nearest unit sat 6–26 m away instead of 90, with no
more scenery contacts (0.6 per minute) and no change in frame time — nine
units at five stars cost 3.85 ms a frame with the long probes against 4.15 ms
with the old ones, which is to say the rays are free and the braking was not.

What the Stiletto keeps is cornering: 1.50 g at 60 km/h and 1.64 g at 170,
against a police car's 1.30. It is no longer a car you escape in a straight
line; it is a car you escape in the bends.

### Cones

Roadblock cones are dynamic bodies of about 2.5 kg in their own collision
group, `DEBRIS`, which the AI's obstacle sweeps ignore entirely: a cone is
something you drive through, and a police car that brakes for one is worse than
useless. Driving through five of them at 90 km/h scatters them 1.6–3.2 m and
does **no damage at all**.

### Junctions

Every road is drawn as a ribbon of its own full width, which is fine for the
tarmac — tarmac on tarmac is invisible — but not for anything drawn on top of
it. Kerb lines used to run straight out across the middle of a crossroads and
lane dashes carried on through it.

`src/world/junctions.js` works out, for every approach to every node, how far
back its markings have to stop in order to clear the other roads. For two roads
crossing at angle θ the corner where their kerb lines meet sits
`otherHalfWidth / sin θ` along each of them, so that is the setback; it is
floored so a shallow crossing does not run away, and capped at a third of a
short road. Kerbs and centre lines are sliced to it, each signalised approach
gets a stop line, and the re-entrant corner where the two ribbons meet is
filled out to a kerb radius so the carriageways run into each other on a curve.

Three separate things made roads look like they did not join up, and all three
are fixed: `addRibbon` mitred without scaling the join, so the ribbon pinched
in at every bend and left a wedge of bare ground on the outside; ribbons end
square at their node, so a bend leaves a notch even with a correct mitre (a
small apron disc at each node covers it, since both ends pass through the
node); and corners that fell on a node stayed sharp, which `smoothBends` now
replaces with an arc, moving the node to the middle of it so it is still a real
point on the road.

### Crossings the graph did not know about

A junction only exists if two edges share a **node**. Two roads can cross on
screen and share nothing at all, and then the police cannot turn between them:
the route search is never offered the turn, so a unit drives over a crossroads
it cannot see and carries straight on. On the city that was 18 crossings,
including country roads over the ring motorway — which is why a unit would sail
past a way onto the motorway it could plainly have taken.

`RoadGraph.stitchCrossings` finds them. Every segment goes into a 60 m bucket
grid; each pair from neighbouring buckets that intersects in both interiors and
shares no node is a junction the graph is missing. If one of the four end nodes
is already within 7 m, the roads meet there in all but name and it is left
alone; otherwise a node is created at the crossing and both edges are rebuilt
as a chain through it, so the turn then exists for routing, for `planJunctions`
and for the signal heads alike.

It runs **twice**, before and after `smoothBends`/`smoothEdges`, because moving
geometry to round off a bend creates crossings that were not there when the
first pass looked.

| on the city | |
|---|---|
| crossings with no junction | 18 → 2 (after smoothing) → **0** |
| motorway nodes joined to an ordinary road | 12 → **17** |
| random cross-map routes that use the motorway | **18 of 39** |

Wexbury reports one, and it is a false positive: two roads that meet 5 m apart
through a short link edge, which routing uses like any other.

### Kerbs

The footway stands **140 mm** above the carriageway, and you can feel it. It
used to be a colour stripe — pavements were drawn *below* the road, and the
world's only collision geometry is one flat plate, so there was nothing to
drive over.

It is done with a **height field**, not geometry. `sim.heightAt(x, z)` says how
high the surface is; the suspension ray lifts its contact by that and tilts the
normal by the local gradient. Colliders for every footway in two towns would
have been thousands of static boxes, and would have dragged the AI's obstacle
sweeps and the wheel rays into caring about them. This costs four lookups a
wheel — and because the answer arrives *through the suspension*, the car gets
the bump, the weight transfer and the tyre's reply to all of it for free.

| mounting it at | suspension (87 mm at rest) | body lift |
|---|---|---|
| 4 m/s | — | — |
| 10 m/s | 90 mm | — |
| 18 m/s | 178 mm | — |
| 26 m/s | 185 mm, near the bump stop | 34 mm |

No speed lost and no damage from the kerb itself: it unsettles you, it does not
stop you. Driving along the road is unaffected — 3 mm of body movement down the
middle, and 3 mm hard in the gutter.

The surface grid went from 4 m cells to 1 m, because it now carries height as
well as grip and a kerb two metres from where it is drawn is very much
something you can feel. Measured: the ground rises at 7.10 m against a drawn
half width of 7.50. That is *cheaper* than before, not dearer — disc painting
used to step by the cell size, so metre cells laid down sixteen times the discs
for a scallop of six centimetres. Stepping by a quarter of the disc radius took
the map build to 2.5 s, against 3.0 s before any of this.

**Raising it breaks the road, and it is worth understanding why.** A footway
band runs *alongside* its own road, so it also runs straight across every road
that crosses it. Harmless while the footway is the lower of the two and the
carriageway draws over the overlap — invert that and every band paints over the
junction it passes through, turning a town of crossing roads into a patchwork
of grey slabs. **14.5% of the town's carriageway ended up under pavement.**

Trimming the bands back at the junction mouths is the obvious fix and it is not
enough: it only helps where two roads actually meet, and does nothing for a
bend, for two estate roads that run close by without ever crossing, or for a
roundabout sitting across the corner of a city block. Twice I looked at
screenshots and called it fixed. What settled it was measuring —
`tests/surfaces.js` fires 4,000 rays straight down onto the carriageway and
asks which surface is nearest the sky.

The first fix clipped everything raised against the surface grid, which had the
carriageways burned into it and so knew where footway was. It measured well —
carriageway drawn over went from 14.5% to 0.00% in Wexbury — and it looked
terrible. A pavement cut to fit a metre grid has a metre-grid edge: every
junction mouth and every bend in the town grew a **staircase of grey teeth**,
block plates in the city got stepped edges along every road through them, and
from a distance the whole town shimmered with them.

**So the pavement is no longer cut at all.** Pavement shapes are back to the
smooth ones from before the kerbs were raised — a full-width ribbon along each
town road, a plain plate across each city block — only now at kerb height. What
changed is the *drawing order* (`DRAW_ORDER` in `world/common.js`): grass, then
pavement, then tarmac, and the tarmac ignores the pavement's depth, which is
what a road painted onto the ground is anyway. Where road and pavement overlap,
the road shows; everywhere else, the pavement. The kerbs — the face and the
stone on top, which are what actually tell you the footway is raised — are
drawn after that with an ordinary depth test. The catch is a sliver: at a very
low angle a raised pavement edge should hide a few centimetres of road just
behind it, and the road draws over that edge instead. From a chase camera it
cannot be seen.

That moved the problem onto the kerbs, which were never right either:

* **Kerb lines across other roads.** A kerb ran the length of its road, trimmed
  back only at the junctions at its two ends — so wherever another road crossed
  it mid-length, merged into it or passed close by, the kerb carried straight on
  across that road's tarmac. Kerbs are now walked a metre at a time and dropped
  wherever the kerb itself, or the ground just behind it, lies on another
  road's carriageway, tested against the roads' actual shapes rather than the
  metre grid. The kerb round each junction corner gets the same test: where
  more than two roads meet, a corner can land on a third road's tarmac, and a
  kerb there was a U of stone standing in the middle of the junction.
* **Kerbs crossing in an X at bends.** A kerb drawn road-piece by road-piece
  ends at every node, so at a bend the two inside kerbs ran past each other and
  the two outside ones stopped short. Kerbs are now drawn along whole runs of
  road joined through plain bends, so the offset line mitres round the corner
  like any other ribbon. Two traps on the way: splitting the run into metre
  pieces put points so close to the bend that the kerb, drawn five metres out,
  folded back over itself — only the road's own vertices and the cut points go
  into the line now — and a road that doubled back on itself joined into a
  hairpin, which mitred into a kerb shot straight across the carriageway, so
  runs only continue through genuine bends. The kerb *face* was also offset
  without a mitre and cut every corner short of the stone on top of it; it
  mitres now too.
* **Corners.** The gaps between square road ends at a node were filled with a
  disc the size of the widest road there, which at a junction of an avenue and
  two narrower streets stood out past the streets' kerbs as a polygon of tarmac.
  They are filled with the exact wedge between the ends now, reaching out to the
  mitred corner on the outside of a bend. Corner kerbs are raised like the rest,
  where they used to be flat stripes.

| what you would see on the carriageway (`tests/surfaces.js`) | grid clipping | now |
|---|---|---|
| Wexbury | 0.00% covered, but a staircase everywhere | **0.00%**, smooth |
| the city | 0.13% | **0.00%** |

`tests/surfaces.js` now works out what would actually be *drawn* at each point,
taking the drawing order into account, rather than what is nearest the sky —
which means a kerb carried across somebody else's road now counts against it.
`tests/roadshots.js` photographs fixed places on each map by coordinates, so the
same views can be taken of any version of the game and compared; that is how
every one of the problems above was found. The height field is untouched by any
of this, so the kerb feels exactly as it did.

**This is the mechanism terrain would use.** Give `heightAt` a hill and cars
drive over it, pitching and rolling on the gradient, with nothing else
changing. The one number that has to keep up is `GROUND_RELIEF` in
`physics/vehicle.js` — how far the ground may stand above the flat plate, and
therefore how far the suspension ray has to reach. It is 1.0 m for kerbs and
would be the terrain's relief for hills. The visible ground plane would have to
follow the field as well, which it does not yet.

### Traffic signals

Junctions with three or more street-grade approaches get signals. Two phases,
split by bearing — on a crossroads that is exactly the two carriageways — and a
UK sequence: green 13 s, amber 3 s, all-red 1.7 s, then red-and-amber 1.6 s on
the other phase. Junctions are staggered by position, so they do not all change
together. Not where an approach is shorter than 24 m: the A361 crossroads into
Wexbury sits seven metres from a roundabout, and its stop lines landed at odd
angles in the middle of the junction. Nobody signals a junction that close to a
roundabout anyway, so that one and any like it are left unsignalled.

The head goes on the nearside kerb at the stop line, facing back up the
approach. With `DRIVE_SIDE = +1` the nearside for arriving traffic works out as
the `+perp` side, which is the same side the stop line is drawn on.

Both the head and the stop line follow the road's own polyline out from the
node rather than projecting along the tangent there. That distinction is not
academic now that bends are smoothed: an approach curves away from its
junction, and on Wexbury the tangent put **102 of 131 heads in the
carriageway**. There is a clearance check behind it that walks a head onto the
footway if it still lands on tarmac, and drops the approach rather than
planting a pole in the road.

Signal posts are knockable, like everything else on the kerb. A flattened
signal goes dark and stops being a signal — the lamps hide and `stopDistance`
returns `Infinity`, so a patrol treats that arm as unsignalised rather than
obeying a light lying in the gutter.

**Only patrolling units obey them.** A unit running to a shout, searching, or
already in a pursuit has blue lights on and goes through — the same rule that
governs whether it will leave the carriageway. A patrol brakes at 3.4 m/s², so
it eases to a halt rather than standing on the pedal.

| | |
|---|---|
| stopped, on red | **0.8 m before the line** |
| furthest past the line | **0.0 m** |
| moved on in the 8 s after green | **93.3 m** |

Cost is close to nothing: the poles and housings merge into one static mesh,
and each head's three lamps sit at a fixed slot in three instanced meshes, with
the unlit ones scaled to nothing rather than packed out of the list. A signal
changing writes three matrices. 702 heads on the city map come to about
0.16 ms a frame and three draw calls.

### Stuck behind you

A patrol car that finds your car stopped in its way pulls up close behind you
and waits. After five seconds it gives you a one-second blip of the lights and
the siren — move along — and says so on the radio. Ten seconds later, a second
blip and a last warning. Still there three seconds after that, and it is
obstruction: the car says so ("Two warnings and they still won't move. Lights
on, I'm stopping them."), Control puts out the call ("vehicle obstructing a
police officer"), and you are in a one-star chase with that car on your tail.
*"After the police say two things... wait three seconds... then just begin a
one star pursuit."* Drive off at any point before then and it follows you,
reports that you have moved on, and nothing comes of it. Only patrolling cars
do any of this — a unit that is after you has no reason to wait politely.

It used to drive into you. A patrol car's only answer to a car in its lane was a
steering nudge that lost to its own lane keeping, and nothing made it brake for
a car at all: measured with you stopped in its lane on a 20 m road, it drove
into the back of you at 43 km/h and shoved your car seventeen metres down the
street.

**Going round you — tried, removed.** *"Make it so if I'm not stopped in the
middle of the road, they go around me."* The first answer measured the tarmac
either side of you and pulled out round whichever side had room. In tests it
did go round, but it needed a guard against you moving, a follow mode for when
you rolled along, and a reverse-and-swing-out for corners, where it came out of
the turn nose-on to you and too close to steer round. *"Get rid of the trying to
go around me bit... just make it so the police guys just kind of get really
close to me and just stop."* What is left is the parts that were about not
hitting you:

* **Never into you** (`Driver.holdBehind`). Every frame the patrol car works
  out how long until it touches you if you both carry on as you are — each car
  as three circles down its length — and if that is inside three seconds it
  brakes so as to stop two metres short, on gentle braking so it starts early.
  Pull out in front of it, swerve across it, reverse at it: it stops.
* **In the way, it closes up and stops.** Your car in its line — measured along
  its route, not in a straight line, so a car parked just past a junction is
  seen from the far side of it rather than mid-turn — and it brakes to arrive
  two metres behind you. Moving, it follows instead, a couple of metres back
  plus a little for every metre a second you are doing.
* **Not in the way, it carries on.** Parked at the kerb or across the centre
  line leaves its lane clear, and it drives past in it.
* **Waiting at the lights is not blocking.** Stopped behind you at a red, with
  the stop line just past you, it queues and says nothing
  (`Officer._queueingAtLights`).

The blip is `vehicle.blipFor`: the lamps and the siren read it as well as the
wanted level, so one car can light up with nobody wanted. The siren is always
the yelp for it — a couple of whoops, not a wail starting up. The calls are
British traffic-officer patter ("Stationary vehicle, won't shift. Quick blast on
the twos.", "Driver's ignoring me. Might have to have a word."), a wording at a
time from each set so they do not repeat.

`tests/pass.js`, the patrol car arriving at 43 and 60 km/h:

| you | what it does | contacts |
|---|---|---|
| stopped in its lane | stops 1.8 m behind; blips at 5 s and 15 s; one-star chase at 18 s | **0** |
| stopped, then drive off after the first warning, or in the 3 s after the last | follows; "vehicle's moved on"; no chase | **0** |
| stopped in its lane, facing it | stops 1.9 m from your bonnet; the same warnings and chase | **0** |
| at the kerb, or on the centre line | drives past in its lane | **0** |
| creeping along its lane | follows about 5 m back | **0** |
| pull out from the kerb in front of it | brakes, follows | **0** |
| swerve across it at 14 m, 7 m, alongside | stops | **0** |
| drive off, then stand on the brakes in front of it | stops 1.7–3.3 m back | **0** |
| stopped just past a corner, 6 corners × 2 distances | stops about 2 m back, blips at 5 s (10 of 12; in the other 2 its route goes straight on at the junction instead of down your street) | **0** |
| waiting at a red light | queues behind you, says nothing; blips 5 s after it goes green if you don't | **0** |

### Street furniture

Lamp posts, bollards, bins and signs along the kerbs — 1608 of them on the city
map, 402 in the town. Standing, they are instanced meshes with a thin static
collider and cost nothing per frame. Hit one and it becomes a real dynamic body
that topples and slides, and the car takes the momentum it actually lost.

| | speed | damage |
|---|---|---|
| signal post (150 kg) | 20.5 → 17.8 m/s | +1.3% |
| lamp post (62 kg) | 23.7 → 22.5 m/s | +1.1% |
| bin (26 kg) | 24.7 → 23.8 m/s | +0.3% |
| bollard (24 kg) | 21.1 → 20.6 m/s | +0.2% |
| sign (18 kg) | 22.7 → 22.3 m/s | +1.3% |

*(Measured at 24 m/s, before bollards were made heavier — see below.)*

A shove and a scratch, not a wall. They live in `GROUP.STREET`, which no ray or
sweep in the game looks at — the police AI must not brake for a bollard and a
suspension ray must not climb a lamp post — so all the interaction happens in
`src/game/streetprops.js`, where it can be tuned. Toppled props stop being
simulated once they settle, and only the last 26 stay live at once.

The geometry is modelled with its base at the origin while the collider is
centred on the body, so a fallen prop's mesh sits half a height *below* its
body — along the body's own up axis, not the world's. Getting that wrong is
worth knowing about: subtracting on world Y is correct only while the prop is
upright, and once a lamp post is lying flat it buries it under the road by its
own length. Which way it fell decided how badly, which made it look like a
problem with one side of the street.

**Not a wall at 200.** *"I can do 200 miles an hour and they'll just stop me
dead."* They could. Knocking a prop over is decided once a frame, for anything
within 0.9 m of the car's nose — but physics runs up to five substeps in a
frame, and a fast car on a slow frame travels further than that before it is
checked again. It reached the post's static collider first, and a static
collider is an immovable wall. `tests/bollard.js` stands one bollard out past
the map edge and drives into it: at 60 frames a second everything was fine,
but at 30 — an ordinary phone — 230 km/h went to **21 km/h in one substep, and
the car was wrecked**. The check now sweeps the car's footprint along its
velocity for everything it will cover before the next check, so the prop goes
over before contact at any frame rate.

Asked for at the same time: *"they need to do damage and knock me back a bit."*
A bollard is now 95 kg rather than 24 (a real one is cast iron set in concrete)
with a little more bite, the knocked prop is sent off slightly faster than the
car so it is not hit a second time, and the speed loss no longer also gets
counted as a crash by the impact detector — the jolt and the thud are given
directly instead. Stiletto, straight on:

| | before, 60 fps | before, 30 fps | now, any frame rate |
|---|---|---|---|
| 100 km/h | −1 km/h, 0.5% | −1 km/h, 0.5% | −4 km/h, 2.3% |
| 190 km/h | −6 km/h, 1.0% | −8 km/h, 1.0% | −13 km/h, 4.4% |
| 230 km/h | −10 km/h, 1.2% | **−209 km/h, 100%** | −18 km/h, 5.3% |

### Knowing how big the car is

Every lateral check used to be a constant. Length and wheelbase were read from
the spec properly, but width was not: one shared 2.36 m sweep shape for every
car, clearance rays at a fixed 1.1 m, a car-avoidance clearance of 2.2 m, and
-- the one that actually showed -- a pursuit corridor cast at plus and minus
2.2 m, demanding a **4.4 m** opening for a car 1.94 m wide. Gaps between
buildings that a police car would drive straight through were declared blocked,
and the unit went the long way round by road.

All of it now comes from `spec.dims`, through one accessor (`Driver.halfWidth`)
that adds the margin a driver would want before committing to a gap at speed.
The sweep shape is built per width and cached, so a wider vehicle added later
probes as its own size rather than inheriting somebody else's.

Measured on a wall with a hole in it, for the 1.94 m patrol car:

| gap | verdict | drives through | touches the sides |
|---|---|---|---|
| 1.6 m | blocked | no | yes, if forced |
| 2.2 m | blocked | no | yes, if forced |
| 2.6 m | **clear** | **yes** | no |
| 3.2 m | clear | yes | no |
| 4.4 m | clear | yes | no |

The threshold is about 2.6 m -- roughly a third of a metre each side -- and
everything from there up to the old 4.4 m limit is newly available. Below the
car's own width it correctly refuses, and would scrape if made to try.

The roadblock's coverage maths also took its car size from literals, which
mattered more quietly: a wider vehicle would have left a gap up the middle of a
block it believed it had closed.

### Seeing what will actually fit

Every obstacle check used to be a ray, and a ray is a line with no width. A fan
of them threads either side of a tree, or clips past the corner of a building,
and reports open road — which is how a car two metres wide ends up wrapped
round a lamp post that nothing ever saw.

They now sweep the car's own footprint (`sweepBox`, over Rapier's `castShape`):
three swept boxes along the line of travel and a little either side, which give
both the distance to slow for and a side to steer toward. It asks the question
the car actually cares about — will *this* fit through there.

| scenery impacts /car-min | ray fan | swept box |
|---|---|---|
| Ashfield | 0.13 | **0.10** |
| Wexbury | 0.12 | **0.07** |

The swept box on its own measured 0.04 on both maps. The faster fleet engines
above cost a little of that back — more speed means more energy to get rid of —
and the widened probe recovers part of it. Every remaining contact on either map
is the rolling block.

One thing tried and rejected: extending the close-range speed clamp into a
general "be slow enough to turn within whatever you can see" rule. It reads as
obviously correct and made the city *worse* — there is a building about thirty
metres ahead at every junction, so units simply became timid, the nearest one
sat 50 m back instead of 25, and contacts went up as they bunched behind each
other.

### Keeping up

The patrol car — the one you meet most, and the only kind fielded below three
stars — was genuinely slower than the runner: 0–100 in 8.18 s against your 7.50,
and 9 km/h down after ten seconds. Flooring it simply left them behind, which is
not a chase. The fleet engines are up, and every car they field now
out-accelerates you:

| | 0–100 km/h | at 10 s | vs you |
|---|---|---|---|
| Runner (you) | 7.50 s | 123 km/h | — |
| Patrol | 6.98 s | 129 km/h | **+6** |
| Interceptor | 6.45 s | 135 km/h | **+12** |
| Unmarked | 5.97 s | 143 km/h | **+20** |

The verge is less of a cliff for you too. Bare grass at μ 0.62 feels like ice
the moment you clip it; the runner now gets `offRoadGrip` as well, taking it to
about 0.96 — enough to gather the car up rather than be a passenger. Still well
short of the fleet's 1.80, so they keep the advantage off the tarmac.

### Going straight at you

A unit in pursuit drives at you as the crow flies, at any range. Distance is not
a reason to take the roads and neither is the surface — grass, verges, playing
fields and car parks are all just ground, and a car crosses them at whatever
speed they will take. The only thing that sends a pursuer back to the road
network is something solid actually in the way.

The obstruction test is a **corridor, not a ray**. A single centre line
threading the gap between two buildings reads as clear for something with no
width; the car is two metres across and closing at whatever you are doing, and
it takes the corner of the building. Three lines a car's width apart is the
difference.

Measured over 120 s at four stars, against the same code with the old
"direct only within 85 m" rule:

| | by road beyond 85 m | crow flies |
|---|---|---|
| nearest unit, median | 64.7 m | **31.4 m** |
| someone within 60 m | 44.8% | **81.9%** |
| scenery impacts /car-min | 0.10 | 0.13 |
| median pursuit speed | 55.3 km/h | 58.6 km/h |

Half the distance, for two extra scenery contacts in two minutes across a
dozen cars. On Wexbury the nearest unit sits at a median of 21 m with someone
inside 60 m for 84% of the chase.

Note what is *not* in that change: intercepts, responses to a shout and patrols
still use the roads (searches no longer do — see *Searching off the road*). An
intercept's whole purpose is to get
somewhere you are not yet, and a unit crossing town to a position you were last
reported at is genuinely quicker on the network than in a straight line through
a housing estate.

### They do not copy your line — tried, removed

A unit that cannot see the car drives at it anyway, picking its way through
whatever is in between (above), and that is all it does. There was a version
that did something else: the game kept a breadcrumb trail of where the player
had actually driven, and a pursuing unit that found itself on that trail drove
it — the same gap, the same corner, at a speed planned from the trail's own
bends — the argument being that a straight line to a car that has just turned
past a house goes through the house.

Following someone's exact line turns out not to be tracking them. It is
copying them, and it copies everything, including the parts that were a
mistake:

* *"Sometimes I might accidentally skid a bit off road, but then continue on,
  and then they would always all skid off road."* The line went onto the verge,
  so every car in the pursuit went onto the verge, one after another.
* *"I went into the repair station and I backed out, and then they all started
  trying to go into the repair station."* The line went into the bay and out
  again, so the pursuit turned into the forecourt.

Both were narrowed first — only from right behind, only with no line of sight,
with doubling-back cut out of the trail — and then the whole thing came out:
*"I like the previous routing system actually."* The chase reads better with
units that are visibly making their own decisions, badly sometimes, than with
units that are visibly doing what you just did. The one case it was good at,
threading a gap directly behind you, `_driveDirect`'s gap fan and staging
point already handle.

What stayed from that work is the following distance. A pursuit converging on
one car converges on one line, with every unit on it closing on the car ahead
as if it were you: twenty police-on-police shunts a minute. So a unit with
another police car between it and you keeps a gap of seven metres plus about
half a second. Only the car at the front closes, and a unit alongside you
running a PIT does not count as being in the way.

### Ramming

*"The police also seem reluctant to ram me — make them ram me more, and increase
the closing speed at which they ram me and aggression as the wanted level
increases."*

Set up on its own (`tests/ram.js`: one interceptor forty metres behind a car
doing 70 km/h, nothing else on the map), a pursuer arrived, hit once, and then
sat on the bumper for the rest of the run at exactly your speed with its foot
flat down. That is a push, not a ram — nothing registers as an impact, and from
the driver's seat it is barely there. Now contact, or half a second of leaning
on you, sends the unit back for a run-up, and when it has one it comes again.

How hard a ram lands is mostly how much road the unit had to build up speed
on: starting four metres back it reaches your bumper at five or six metres a
second whatever it asks for. So the run-up is what scales with the wanted
level — a shove from 7.5 m at one star, a proper hit from 17 m at five — along
with the speed it asks for on the way in, from 20 km/h faster than you to
58 km/h. None of it is extra power; the charge is the car's own acceleration.
Nor does a unit back off a car that has stopped: that is an arrest, and it
stays against you.

Three runs of 30 s at each level:

| | before: hits per 30 s | now: hits per 30 s | closing speed at impact | knock on your car |
|---|---|---|---|---|
| one star | 1.0 | **5.3** | 7.1 m/s (26 km/h) | 4.1 m/s |
| three stars | 1.0 | **3.7** | 9.3 m/s (33 km/h) | 5.9 m/s |
| five stars | 0.7 | **4.0** | 9.9 m/s (36 km/h) | 6.2 m/s |

No scenery contacts by the pursuer in any of them. At one and two stars a unit
still sits slightly off to one side once close, lined up for a PIT; from three
it puts its nose straight at your boot. Either way it aims through the car
rather than at it — up to 2.6 m past your middle at five stars — because a
driver aiming at a car arrives alongside it, and one aiming beyond it carries
on into it.

### Cutting corners

Everything except a patrol car may leave the carriageway: cut a corner, put two
wheels on the verge, or take a line straight across open ground. A patrol car on
its beat keeps to the road, and that difference in how they move is part of how
you tell one from the other before the lights come on.

Allowing it is four changes, not one, because several separate things were
quietly holding units on the tarmac:

* **Lane keeping** is the term that stops a car cutting a corner, so a driver
  allowed off-road keeps only a quarter of it — enough not to wander.
* **Running out of road stops being a wall.** For these units it is a change of
  surface: the speed check brakes toward a pace the verge can hold rather than
  toward a stop — on the way *to* the verge, and only then (see below).
* **The direct-pursuit test no longer requires the line to be road.** Driving
  at the target across whatever lies between *is* the corner cutting.
* **"Get back on the road" became a rescue, not a rule** — it now fires only
  for a unit that has genuinely bogged down, not one that is deliberately
  taking a line.

They also get tyres for it. `offRoadGrip` applies only on the loose, so a
police car is no better on tarmac — it is simply less helpless the moment it
leaves it. Grass mu goes 0.62 to about 0.96. Before, a unit that cut a corner
crawled at 6–10 km/h on the other side, which is not a shortcut; it now carries
about 42 km/h off-road.

#### Slowing down for the corner, then taking it

*"When they're turning they slow down loads and then they turn. They need to
keep a relative good speed and cut the corner, like a human would."*

A unit follows its route by pure pursuit: aim at a point `look` metres ahead
and hold the arc that reaches it. `safeSpeed` then limits the speed to what
that arc's grip allows — and both the arc and the lookahead shrink as the car
slows. So a junction ran away with itself: the corner limit slowed the car, the
shorter lookahead tightened the arc, the tighter arc lowered the limit again,
and units arrived at every junction in the city doing 27 km/h. Measured, the
arc term was the binding constraint on **100%** of the samples where a unit was
under 50 km/h — the road's own geometry allowed 200 to 300 km/h at the same
moments.

Two things changed, both sized by measurement over one fixed route across the
city (`tests/corners.js`). A unit allowed to use the width of the road now
starts its turn 16 m back rather than 9, and the speed limiter will not believe
in a turn tighter than 13 m:

| junction minimum, km/h | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| before | 18 | 31 | 33 | 41 | 45 | 32 |
| **now** | **30** | **41** | **41** | **41** | **47** | **40** |

Every corner on the route is quicker and the slowest one by two thirds, with no
more scenery contacts than before. Tighter floors than 13 m were tried and are
worse, not better: at 21 m some junctions are taken at 53 km/h and others
collapse to 12 as the car runs wide and has to gather itself up, and by 26 m it
starts hitting things. Putting a floor under the lookahead as well changed
nothing measurable and is not in the game.

#### Flat out across a field

*"Is there any reason that when I go off-road, the police cars suddenly slow
down a lot?"* There was. The pace-for-the-verge check assumed a unit might have
to turn through a 45 m arc on grass, and slowed it to what the grass could hold
for that — about 75 km/h. That is right for a car *arriving* at the verge. But
the check works from how much road is left ahead, and once the car is out on
the grass there is none left in any direction, so the same figure became a
flat speed limit for as long as it stayed there: every unit held at 75 km/h
across open fields while you went across them at 190.

It now applies only while the car still has wheels on the road. With three on
the grass it stops, and the limits that remain are the ones that were always
there and already know they are on grass: how far it can see to stop in, on
the grass's own grip, and how fast it can take the turn it is actually making.

`tests/offroad.js` — the longest straight run of open grass on the city map,
490 m, you at 145 km/h, one unit forty metres back; and `tests/straightline.js`
on a grass plate with nothing on it at all:

| | before | now |
|---|---|---|
| on the map: unit's speed on the grass | 74–78 km/h | **135–138 km/h** |
| on the map: gap after 12 s (from 40 m) | 255–266 m | **54–65 m** |
| open grass plate, you at 190: gap after 20 s | ~500 m, and growing | **13–36 m** |
| crashes, either test | 0 | 0 |

### Not driving into buildings

Every clearance check before this answered "how hard must I brake", and braking
is not always the answer — a car that has run wide is going to touch the wall on
its outside whatever it does with the pedal, because the wall is not in front of
it. Units now cast a fan either side of the line of travel and steer toward
whichever side has more room.

Three details, each of which was a real bug found by measuring:

* **A wall dead ahead produced a bias of exactly zero.** Summing a push per ray
  gives the centre ray no side to push toward, so a building directly in front
  produced no avoidance at all and the car drove into it at 60 km/h. Measuring
  both flanks and steering to the roomier one fixes it.
* **The wide rays must not feed the braking clamp.** On any ordinary street
  there is a building about seven metres to either side; braking for those
  would reduce the whole force to a crawl everywhere. They steer, they do not
  slow. Only what is roughly in the way slows the car.
* **The rolling block was aiming into buildings.** It picked its aim point by
  extrapolating a straight line down the road's current tangent — fine on a
  straight, and on any bend it lands outside the curve, which is inside a
  building. Every scenery impact left in the pursuit was a blocker doing this,
  at 58–64 km/h with something solid at just about its own lead distance. It
  now follows the carriageway polyline.

The last-resort clamp inside `driveTo` is deliberately pessimistic where the
planners above are not: it fires only when the plan has already gone wrong,
which usually means the car is also turning and spending its friction on that,
so it assumes three quarters of the grip and keeps six metres in hand.

Scenery impacts per car-minute, measured over 150 s at four stars, counted as
step changes in speed with no other car nearby:

| | before | after |
|---|---|---|
| Ashfield | 0.44 | **0.07** |
| Wexbury | 0.49 | **0.03** |

### Getting back on the road

Two more failures put units on grass and kept them there, and neither was a
slide.

`_pursue` drove straight at the target whenever it had line of sight within
85 m. On a grid, a clear view of the car ahead usually does mean you are both
on the same street; on a town map of curving roads it means the line cuts the
bend, straight over whatever is inside it. Line of sight is now checked against
the surface as well as the geometry — a clear view over a field is not a road.

And nothing said what to do once off the carriageway. A unit shoved onto a
verge kept aiming at its lookahead point on the road it was no longer on and
ground along beside it at walking pace, sometimes for the rest of the chase.
Routes were never the problem: **not one planned waypoint was ever off-road** —
the cars had simply left them, a median of 25 m. Now, being off the hard
surface makes rejoining it the only job, aiming a little way *along* the road
rather than at the nearest point on it, because aiming at the nearest point
means driving at the kerb square on and sitting against it with the wheels
turned.

Measured over 90 s at four stars, same script both ways:

| | Ashfield before | after | Wexbury before | after |
|---|---|---|---|---|
| time on grass | 4.5% | **0.3%** | 25.5% | **12.4%** |
| more than 6 m off the carriageway | 15.7% | **7.9%** | 20.7% | **11.4%** |
| sideways past 26° | 0.5% | **0.3%** | 0.9% | **0.1%** |
| mean damage | 0.045 | **0.000** | 0.089 | **0.018** |
| median speed | 52.9 km/h | 51.7 | 42.9 km/h | **49.5** |

On the town map they end up both tidier and *faster*, because the time was
never being spent driving — it was being spent stuck on a verge.

### Backing out

A unit that has buried itself in something stops, selects reverse, backs out
with opposite lock so the nose swings toward where it wanted to go, and then
throws away its route — otherwise it drives straight back into whatever it just
left. It gives up early once it has made seven metres of room.

And then it stops going backwards. In reverse the pedals swap — the brake is
what drives the car backwards — and the speed control, which works on the size
of the speed, read a car still backing off faster than its target as "too
fast, brake" and sent it off backwards harder: a patrol car finished backing
away from a parked car at 26 km/h and was doing 29 and climbing ten metres
later. Still rolling backwards in reverse gear, the throttle is now always
what it gets — which stops it, and selects forward.

The detection has to work off the speed the *caller asked for*, not the speed
the safety limiter allowed. A car pinned against a wall is correctly told to
target zero, so testing the limited value means it is never considered stuck and
never reverses. That single confusion left reverse firing 0% of the time and
units stuck for over five seconds in 26% of samples.

### Lane keeping

Pure pursuit alone leaves a standing cross-track error through curves — the car
tracks a chord inside the bend rather than the lane. A Stanley-style correction
term pulls it back onto the line, scaled down with speed so it does not become a
twitch at motorway pace.

### One tactic at a time

A PIT and a rolling box are mutually exclusive across the whole pursuit. Boxing
units hold station relative to the target; a PIT car arriving across their line
wrecks both manoeuvres.

### Give way to the manoeuvre

A PIT or a box only works if the car running it can get to where it needs to
be, and in a pursuit of seven cars the main thing in its way is the pursuit.
Nothing used to say so: every unit treated every other unit as scenery to nudge
around, so a car authorised to strike had to thread the pack at whatever speed
the pack was doing.

A unit running a manoeuvre now carries right of way. Anyone who is not moves
off its line and eases back to let it through — short range, and only for a car
coming through from behind, because a unit two hundred metres back is not being
held up by anybody.

Mostly this is done with the throttle rather than the wheel, and that was
measured rather than assumed. A firm sideways push does let the manoeuvre car
past, at the cost of putting the rest of the pursuit on the verge: on the town
map the units well off the carriageway went from 5% of the chase to 15%. On a
street with a house either side there is nowhere to move *to*, and easing off
works there as well as it does on a dual carriageway.

### Closing a box

A box is called on units up to 55 m out and then has to form up, and for a long
time it could not: every unit was told to hold the target's speed plus 0.8 m/s,
which closes forty metres in fifty seconds — by which time the box has been
dropped for falling apart. So a crawling target simply collected two police
cars that sat beside it doing nothing. Three things were wrong, and the third
is the interesting one:

* **The speed.** A boxing unit now gets closing speed proportional to how far
  short of its slot it is, on a braking profile — fast from thirty metres, a
  walk over the last two, so it arrives rather than overshoots.
* **The aim.** Beyond 18 m from its slot it stops being a manoeuvre and goes
  back to being a chase, using the ordinary pursuit logic. That logic checks
  whether the line to the target is actually open and takes to the roads when
  it is not; driving straight at a point beside a car forty metres away was
  sending boxing units across gardens.
* **The direction.** Closing speed from the *distance* to the slot drives a car
  that has overshot faster and faster away from it, because going forward makes
  the distance bigger and the distance is all it is reading — a formed box came
  apart in three seconds with every unit flat out in the wrong direction. What
  speed can fix is the error *along the road*, measured in the target's frame,
  which is also heading-independent: a car knocked sideways in the scrum still
  knows which way its slot lies. Sideways error is the steering's job.

The pack also takes two cars off intercept duty when a box is genuinely on —
two units already in touch and the target down to walking pace. Without that
the third car was always away claiming a junction, and the box was never called
at all: there is nothing to get in front of at walking pace anyway.

Measured, 90 s at four stars: boxes called 0 → 3–4 a chase, and on a crawling
target the player is pinned and arrested. Three cars standing in their slots to
the centimetre stays rare, and that is fine — the box is for stopping you, not
for the formation.

### Why a PIT used to bounce off

The setup phase closes the gap and the strike phase turns in. Both were too
polite, in different ways.

The setup was allowed a flat 2 m/s of overspeed with a taper that had not begun
yet, so a car authorised from thirty metres back spent most of its twelve
second window barely gaining and timed out before it reached the strike window.
It now closes at a rate proportional to the gap, the way an ordinary pursuit
always has.

The strike was worse, and the cause is worth recording. It aims *through* the
target's far rear corner — a point three or four metres away and forty degrees
off the nose — and the driver's pure-pursuit grip limit reads that as a
four-metre-radius corner. So a 29 m/s strike was clamped to about 9 and the car
braked: measured, the unit arriving on the rear quarter exactly on the money,
then shedding half its speed and dropping sixteen metres back, every single
time. The strike is the one piece of driving that is *meant* to end in a
collision, so it now ignores the cornering limit for the second or so it lasts.
The last-resort clamp on anything solid straight ahead still applies — and the
ray it uses cannot see cars anyway.

| holding 22 m/s on a long straight | before | after |
|---|---|---|
| PITs authorised | 5 | 5 |
| reached the strike | 3 | 3 |
| speed held through the strike | 24 → 12 m/s | **24 m/s** |

Reaching the strike was never the problem. Carrying it through was.

### Roadblocks

From three stars, control starts putting cars across roads. Sites are not
picked at random — they come out of the same forward expansion of the road
graph the dispatcher uses to solve intercepts, so a block only ever goes in
somewhere you are actually heading, and driving unpredictably is a real defence
against them.

They go in **four to six seconds ahead of you**, not a fixed number of metres:
the window starts at 170–260 m and scales with your speed, out to 520–760 m.
A fixed window is a speed limit on the tactic — at 240 km/h, 260 m is under
four seconds away, and the block was going in behind a car that had already
gone past: *"the roadblock keeps on appearing behind me because I was going
really fast."* The same reasoning tightens the cone a site has to sit in: at a
crawl any road off the junction ahead is fair game, at 200 km/h there is
realistically one road you are going to be on, so sites off to the side are
dropped. Measured at 180 and 240 km/h, blocks now go in 172–193 m up the road
and 4.6–6.1 seconds ahead, on the road being driven. They are taken away once
you are 200 m past. Distance alone did not keep them
out of sight — on a straight road 160 m is plainly visible, and four cars and a
line of cones appearing there was the most obvious spawn in the game — so a
site is only used if the camera cannot see the middle of the block or either
end of it (see [Nobody appears in view](#nobody-appears-in-view)). The soonest
hidden site wins; if every site is in view, there is no block this time.

**The cars are real police units, not scenery.** They are parked across the
carriageway with the handbrake on, they take damage, they can be shunted, and
they stay where they are until one of two things happens: you get through the
block, or you give up and go back the way you came. Either way the block has
done its job, so they come off the handbrake and join the chase. Beating a
roadblock therefore costs you three more cars behind you — which is the price
of going round rather than turning back.

"Turned back" is deliberately not the same as "far away". A target that has not
reached the block yet is far away by definition, and a block that abandoned its
post on that basis would never be there when you arrived. It means a target who
was closing and has stopped: they got near enough to see it, and are now well
beyond that again, for a sustained couple of seconds.

How many cars depends on how much road there is to cover. Two cars on a
fifteen-metre street leave a five-metre gap straight up the middle, which is
not a roadblock, it is a chicane — so the block works out what one angled car
actually spans and puts down enough of them to close the carriageway, staggered
into two rows so that packing them edge to edge does not sit them inside each
other. A line of cones goes in 11 m up the approach, so the block reads before
you are in it.

They are also deliberately occasional: at least 34 s apart, longer after one
has been beaten, and never within 320 m of the last one. Set any shorter and a
block stops being a set piece and becomes weather — you round a corner, there
is a block, you go round it, and there is another one.

Measured at four stars on both maps: never more than two alive, going in at a
median of 157–198 m ahead and coming out at a median of 200–202 m behind. Held
for the full 90 s of a test where the target never came near; released on
`past` when the target drove through at 54 km/h, and on `turned back` after
21.6 s when it went elsewhere.

**Stingers.** Every roadblock now lays a stinger right across the road, kerb to
kerb, 19 m up the approach — further out than the cones, so a car that sees the
block late and threads a gap between the cars still goes over it. A wheel that
crosses it is punctured and goes down over about two seconds to a third of its
grip (`FLAT` in `vehicle.js`): still drivable, but slow to accelerate and
hopeless at speed in a corner. The tyre lights on the dashboard flash red, the
radio says so, and the garage fits new ones. Going round the block on the
pavement is the one way past it clean.

Each wheel's *path* over the frame is tested, not just where it is: at 200 km/h
on a slow frame a wheel travels two metres, and a strip 90 cm deep is easily
stepped over between two checks. Driven out past the map edge straight at a
stinger: all four tyres at 252 km/h at both 60 and 20 frames a second, and
at 144 km/h two when driven down its very end and none a metre clear. A jump in
wheel position larger than the car could have driven — flipping it upright,
a restart — is ignored, after that exact case punctured all four tyres of a car
teleported past a strip.

One bug worth recording, because it produced behaviour that looked like
anything but its cause: the road tangent runs from an edge's `a` end to its
`b` end, so a target arriving *at* the `a` end is travelling against it.
Getting that sign backwards pointed every car the wrong way down the road and
made the block read every approaching car as one that had already gone
through — so blocks dissolved on the frame they were built.

### The head-on van

An armoured van put on the road a quarter of a kilometre ahead, pointing back
down it, on your side of the white line, which then drives at you as hard as
three and a half tonnes will go. It does not brake for you, it does not steer
round you, and every other unit gives way to it.

It is rare and it is conditional, because a van aimed down a road you are about
to turn out of is just a parked van:

* **Four stars and up**, one at a time, thirty seconds between attempts.
* **Only on a road you are committed to.** The dispatcher tracks how long you
  have held a heading (`_trackCourse`) — a steady curve counts, a turn at a
  junction resets it — and wants three seconds of it plus 80 km/h.
* **Already doing 86 km/h when it appears** — three and a half tonnes takes
  its time, and the meeting is only seconds off.
* **Sited 190–400 m ahead**, aiming for about 260: far enough to build speed
  and to be seen coming, near enough that the meeting happens on this stretch
  of road. Out of sight if there is anywhere out of sight, and never closer
  than 260 m if there is not.
* **Genuinely nose to nose.** A site on a road crossing yours is rejected: the
  van's heading has to oppose your own, or it is a van parked across a side
  street rather than a van coming at you.

Getting there is by road, not as the crow flies. Measured first with the
straight-line version: the van left the carriageway the moment the road bent,
found a wall on a forecourt, and stopped 136 m short of the meeting. It now
follows the road toward you — routed to a junction 160 m *beyond* you, because
a path that ends where the meeting happens is one the driver slows down to
arrive at, and that version coasted into the contact at 20 km/h. Inside 70 m it
stops following the road and aims at where you will be.

`tests/rhino.js` drives the car down a long straight at 130 km/h and sends one:
placed 263–301 m ahead, pointing back at the car (facing −1.0 of a possible
−1.0), meeting it at up to **178 degrees** — dead ahead — and closing at
108–139 km/h. Contact is not guaranteed and is not meant to be: hold your line
and it hits you, move and it goes past. Afterwards it is an ordinary pursuit
unit again, a very heavy one, facing the wrong way.

It says so on the radio, going out and coming back: *"All units, van the wrong
way on Cold Harbour. Stand clear."* — then either *"Contact! Straight through
them."* or *"Missed them, turning round."*

### The rolling block

Distinct from an intercept, which races to a junction and waits. A rolling
block is a car put down on the road *in front of* you, pointing the same way
and already doing 18 m/s, whose whole job is to sit there and be slower than
you are.

How much slower depends on the gap: from a long way ahead it gives away a third
of your speed so the gap closes in seconds rather than half a minute, easing
back to just under your pace once you are on it — enough to hold the block, not
so little that it simply gets rammed off the road. It tracks the centreline of
whatever road it is on and matches your position across the carriageway, which
is what keeps it in front of you rather than politely alongside. Once you are
past it, or it has been left 14 m off to one side, it gives up the role and
rejoins the chase as an ordinary pursuer.

Three things about it took some finding, and all three are the same mistake in
different clothes — a unit that *is* the blocker being quietly treated as
though it were not:

* it was spawned into the roster after the frame's list of available units had
  already been taken, so the validation a few lines below decided it was not a
  real unit and dropped the block on the frame it was created;
* it gave up by returning pursuit controls while still holding the BLOCK role,
  so it came straight back in next frame and reported the block ended all over
  again — which held the dispatcher's cooldown open and stopped any further
  block ever being called;
* and because a car sitting on the road in front of you is one of the closest
  units there is, the pursuit loop drafted it straight back into the pack on
  the next role tick. Blocks lasted 0.2 s.

With those fixed, measured over 120 s at four stars on each map: eight blocks
called per run, **100% of them in front**, no spawn failures, at a median of
123–127 m. Blockers are the best-behaved cars on the road — **0%** of their
time is spent more than 6 m outside a carriageway, against 8–14% for ordinary
pursuers.

Every block ends the way it should: the give-up points recorded were the target
73 m past it, or 14–37 m off to one side. None ended for any other reason. A
block lives a median of 3.4–4.5 s against the test's harness driver, which
picks a fresh random destination every couple of hundred metres and so turns
off far more erratically than anyone actually fleeing; against a quarry
committed to a road the same code held blocks for a median of 12 s with half of
them turning into a sustained engagement. It is a tactic, not a wall — going
round it is meant to work, and costs you the time it takes.

### The rolling roadblock

*"It'd be nice if you could try and make, like, rolling roadblocks."* The one-car
rolling block above is a car you drive round. From three stars, a block is now a
line: `Game.spawnBlockMates` puts more cars abreast of the first, two on a road
over 7 m wide and three over 11 m, each in the middle of its own share of the
width (slots as fractions of the width; spaced evenly, because the first version
bunched them toward the middle and the blocked car drove through the 4–5 m left
at the kerb). They stay one group (`orders.group`):

* **One road.** Every car follows the first car's road at its own place across
  it. Each following the road nearest to itself, a line reached a junction and
  split — one car each way, two hundred metres apart a few seconds later.
* **One line.** A car ahead of the group's average along the road eases off, one
  behind closes up.
* **The squeeze.** Once the target is within 30 m behind the line, the line slows
  together from 0.88 of the target's speed to half of it over eight seconds —
  the whole point of a rolling roadblock. While still well ahead it gives away
  half the target's speed, not a third, so it is reached in a few seconds rather
  than fifteen.
* **One ending.** One car passed is all of them passed. And *gone round* is
  judged by the road — the target on a road that does not even touch the line's,
  or off the road altogether — not by a straight-line sideways distance, which on
  a bend reads a car following right behind as 15–20 m off to one side. The
  one-car block ends that way and was seen to give up at the moment it was
  reached; it is left as it was.

`tests/rollblock.js` drives a car down a route at 110 km/h with the police
`Driver` (which steers round any car in its way) and puts the line on that route
150 m ahead — where a block is *sited* is the dispatcher's guess and a separate
question, and the rig's random routes turned off before it nearly every time.
Of eight seeds, two found no site and two lines were never caught; of the four
met, the car was taken from 105 → 48, 79 → 26 and 83 → 24 km/h, once held to
the end of the run, and otherwise got by in 1–4 s, usually up a footway. Like the
one-car block and the roadblocks, it is a tactic and not a wall.
`window.__oneCarBlock = true` sends the old one-car block instead.

**Then played, and placed badly.** *"I haven't encountered it once because it
keeps on putting it in awful places, and then they instantly break up because
it's in the wrong place."* The rig above had sidestepped siting. Two causes:

* **Siting.** `spawnPoliceAhead` took junctions from a forward expansion of the
  graph in a 50° cone and accepted only a site the camera could not see — which
  on the road you are actually on, if it is straight, there usually is not, so
  it went round a corner or up a side street. Now `Game._siteUpRoad` walks the
  road you are on, straight on through each junction (the continuation nearest
  straight ahead, none past 50°), samples it every 10 m from 110 to 220 m, takes
  the nearest point out of view, and if all of it is in view takes the furthest.
  And a block is only called after two seconds on one heading.
* **Breaking up.** The line's "gone round us" test ran from 45 m back and
  counted a target on any road not touching the line's as gone. Wexbury's edges
  are short; from 45 m back a car following the line is often two edges behind,
  so lines broke up on sight. It is now judged within 20 m, by the target's
  distance from the line's own stretch of road.

On the same rig with the game's siting (`window.__rbGameSite`), eight seeds,
both arms with the new break-up test, so this is the siting alone:

| | old siting | `_siteUpRoad` |
|---|---|---|
| time behind the line, all runs | 3.3 s | **10.2 s** |
| runs that took real speed off the car | 1 of 6 | **5 of 6** |
| typical | 85→79, 37→36, 107→107 km/h | **63→33, 70→33, 80→38 km/h** |

Two seeds found no site in either. The car still gets by in 1–2.5 s — the line
is often still settling into its slots when it arrives — so it reads as a
slowing, not a stop. `window.__oldBlockSite = true` puts the old siting back.

### Containment

*"Make the police smarter as a team."* When the car has been off the roads for
1.5 s, `Dispatcher._assignContainment` stops predicting junctions along roads
the car is not on — right one time in ten — and covers the ways out instead: a
ring round where the car was last known (1.5 s along its heading), grown from 70
to 110 to 160 m until it has two exits; for every road crossing it, the end
outside the ring is an exit (within 120 m of it). Exits ahead of the car are
worth up to 1.6 times one to the side, each goes to the free unit that can reach
it soonest by road, a unit keeps an exit it already holds, and each then runs as
an ordinary intercept — drive there, wait facing in, engage within 70 m. The
pursuers are untouched. The radio says so: *"All units, contain the area. Cover
the exits."*

Measured on `tests/force.js` (the whole force against a car weaving between the
buildings at 110 km/h, eight 30 s runs, fresh page each):

| | containment off | on |
|---|---|---|
| a unit within 80 m | 46% | 44% |
| held on (s) | 26.3 | 24.5 |
| nearest unit, mean | 105 m | 103 m |
| someone in front | 65% | 63% |
| junctions sent to that the car came through | **8%** | **15%** |
| contacts | 68 | **27** |

Neutral on the chase itself, with the junction accuracy doubled and the contacts
cut by more than half. That rig is not the case containment is for: its car
never stops or hides, it weaves straight across town without a pause, so it is
never contained in anything. A car gone to ground in an estate is, and a rig for
that is the next thing to build. `window.__noContain = true` turns it off.

### Getting busted

Drop below 3 km/h with a police car within 3 m of your bodywork and a five
second countdown starts, shown as a bar across the screen. Break contact or get
moving and it drains back at roughly twice the rate it filled, so shoving free
genuinely buys time rather than just pausing the clock.

**The police stay put while they arrest you.** *"When the police cars are
busting me, they should just stay still if they're near me, because otherwise
they just keep moving, and then it stops the busting."* They did: a unit that
had you pinned went on doing whatever its role said — backing out of the
contact, going round for another shove — which opened the gap and cancelled the
arrest it had started. Now any unit within 3 m of a stopped suspect, or within
5 m once the clock is running, sits on its brakes until you move off
(`Officer._holdingArrest`). Three cars driven in against a stopped car: all
three at a standstill within a second, and the arrest after exactly 5.0 s.

**And once it is over, everybody stops.** The radio has always said *"all
units, stand down"* at the arrest; behind the overlay the chase used to carry
on regardless — cars still driving at a car that is not going anywhere, boxes
still forming. Every unit now sits on its brakes the moment the outcome is
`busted`. Measured: seven units moving at the arrest, none a second later.

### Getting away

Getting arrested is an ending. Getting away is not, and it used to be: escaping
dropped the same full-screen curtain with *press R to run again* on it, so the
reward for a good escape was having the game taken away from you.

Now the heat clears, a banner says so for a few seconds and fades, and you are
still sitting in a car in the middle of a town. The force stands down: every
tactic is cancelled, every unit goes back on its beat at the posted limit, and
the shared model of where you are is thrown out — so a patrol that drives past
you a minute later has to notice you again from scratch, exactly as it would
have before any of it started. Drive badly in front of one and it will.

The roster comes back down with it. A five-star response is twenty-seven cars
sent, holding up to thirty on the board once the chase has collected a few, and
an ambient patrol is three, and nothing used to reduce that except the rule that
retires a unit 900 m away, so the town stayed full of police long after they
had stopped looking for you. Surplus units are now retired furthest-first, and
only once a car is far enough off or out of sight — the force thins out over
the next half minute rather than blinking out in front of you. **How hard that
bites scales with the excess**: one spare car is a straggler and gets the
patient treatment, five is a crowd, and the crowd goes quickly (160 m, or 70 m
and out of sight, up to every half second).

That matters because the board has a hard limit on vehicles, and a long chase
fills it: every roadblock you beat releases its crews into the
pursuit, and they are not counted when deciding whether to send more. Once the
limit is reached, nothing else can be built — including the next roadblock,
which gets called on the radio and then simply is not there: *"I couldn't see
half the roadblocks because there were too many police cars."* Four slots are
now held back from pursuit spawns for exactly that reason.

**How big the pack is allowed to be.** Trimming straight back to the number
the tier says to *send* left the chase looking thin — *"there's almost too few
units now"* — because a chase legitimately collects cars: the crews off every
roadblock you beat. So there are two ceilings. The tier budget governs how many
are dispatched; the pack may then keep what it has collected on top of that,
three cars' worth, up to a hard cap of **30**, and past that the car furthest
away drops off. It still never vanishes in view. Below five stars the ceiling
comes down with the wanted level, so dropping from five to three thins the
pursuit rather than keeping thirty cars on a three-car call:

| wanted level | sent | ceiling on the board |
|---|---|---|
| 1 star | 2 | 5 |
| 3 stars | 7 | 10 |
| 4 stars | 14 | 17 |
| 5 stars | 27 | **30** |

Reaching the ceiling takes a chase, and that is worth knowing before wondering
why there are not thirty cars behind you yet. Measured on a looping five-star
route at 90 km/h from an empty roster, against the same route with the old
numbers:

| cars on the board | 10 | 15 | 18 | 22 | 26 | 30 | settles at |
|---|---|---|---|---|---|---|---|
| old: 15 sent, cap 18 | 14 s | 23 s | 65 s | — | — | — | 18 |
| now: 27 sent, cap 30 | 14 s | 18 s | 19 s | 31 s | 37 s | 68 s | 30, peak 34 |

Both saturate in about the same minute, because what paces the climb is the
dispatcher topping up one car every 1.6 s and the crews arriving in bursts off
beaten roadblocks, not the ceiling. The old pack hit 18 and stopped dead there
-- 18 peak, 18 held, never one more. The peak of 34 is roadblock crews, which
are exempt from the pack ceiling while they are manning a block and get
trimmed furthest-first once they join the pursuit.

Straight-line tests are worth nothing here, for the record: a player held at
full throttle with no steering either outruns the force into the 900 m retire
rule or parks in a wall, and the same two configurations measured that way came
back 6.3 and 6.4 cars -- identical, and nothing to do with either cap.

**The cap was eighteen until it was asked to be thirty** — *"increase the cap
limit of police officers ... at the moment it's 18, change it to like 30"* — and
raising the cap was the smallest part of doing it. The ceiling is the *tier*
budget plus three, so eighteen was really `15 + 3` and moving the cap alone
changed nothing; tier five had to be allowed to send 27. The board's own
`MAX_VEHICLES` was 24, which ran out at about twenty police and then refused to
build roadblocks, so that went to 40 — the dispatcher's own ceiling is
`vehicleLimit - 6`, which puts the floor for a thirty-car pack at 36, plus the
four slots held back for a roadblock and room for other players' cars.

The role budgets went up with it, and that mattered more than the pack size. A
unit with no role falls back to RESPOND, which drives at the last known
position; with 27 cars and the old five pursuers and six interceptors, sixteen
of them would have been driving at the same point. Measured over the same eight
routes in one session, 27 cars with the old role budgets against 27 with 8
pursuers and 12 interceptors: the mean distance to the nearest unit went from
135 m to **100 m**, the share of the run where the dispatcher knew where the car
was from 81% to **100%**, someone in front of the car from 43% to 53% — and
cars hitting scenery from nine knocks (seven walls, two trees) down to two. The
old eighteen-car pack on those same routes sat at 131 m and 59% seen, so the
whole change is worth about a third off the distance to the nearest police car.

Thirty cars cost more simulation than eighteen, but not as much more as the
numbers suggest — a 31-car board still rendered at the 60 fps vsync cap on this
machine, and most of a frame is not vehicles. The graphics ladder still has the
last step for machines where it does bite, and now in two rungs rather than
one: a machine under 26 fps with shadows off and the resolution reduced cuts
the limit to 22 — roughly where the board sat before any of this — and only if
it is *still* under 26 does it go to 14. Forty straight down to fourteen was a
chase visibly falling apart on a machine that needed a nudge.

**A roster that never let go.** Underneath all of that was a one-line bug of my
own making: `retire` destroyed the car but never removed the officer from the
roster. The unit stayed on the books forever with no car under it — counted
against the budget so no replacement was sent, drawn on the minimap, and still
talking on the radio. It read exactly as reported: *"there were like 50
supposedly chasing me. I couldn't actually see them."* Over a 90-second
five-star chase, before and after the line went back in:

| | before | after |
|---|---|---|
| units on the board, peak | 19 | **12** |
| vehicles, peak (the limit is 18) | 18 | **13** |
| average over the nine-car budget | 10 | **0.1** |
| units with a destroyed car still listed | many | **0** |

**Callsigns are a pool, not a counter.** They used to count up forever, so a
chase that had been running a while was dispatching U47 and U51 — *"it will
start saying, unit fifty-one, going for a PIT"*. A number now goes back in the
pool when its car is retired, so the board reads U1 to U12 all night and a
callsign means "one of the cars out there" rather than "how many have ever
been out there".

Measured: five units at three stars, heat clear 68 s after they lose contact,
every remaining unit on patrol, and the roster back to the ambient count within
50 s — with the car still under your control throughout.

### Gearbox

Six ratios that change at roughly **55 / 83 / 109 / 137 / 153 km/h**, so no single
gear dominates the run up to speed.

Above half throttle the box selects by *tractive force* rather than by an rpm
threshold: it evaluates every ratio at the current wheel speed, discards any that
would hit the limiter, and takes whichever puts the most torque at the wheel. So
if you crash in sixth and floor it, the car drops straight to the right gear
instead of crawling back down one at a time:

| Stuck in 6th at | Gear after flooring it | Engine |
|---|---|---|
| 8 km/h | 1st | 1 440 rpm |
| 20 km/h | 1st | 3 360 rpm |
| 45 km/h | 1st | 6 420 rpm |
| 80 km/h | 3rd | 5 150 rpm |
| 120 km/h | 4th | 5 860 rpm |

Downshifts are judged against a lower rev ceiling than upshifts. That gap is the
hysteresis which stops the box hunting where two ratios score equally.

## How the police work

The interesting part is `src/ai/dispatcher.js`. It holds the only shared model of
where you are, and hands each unit a job:

* **Perception** — units need range *and* line of sight, and buildings block
  the line. Range is deliberately asymmetric: holding a car you are already
  following is easy (up to ~230 m), picking a specific car back out of a city
  you have lost it in is not (~105 m, and less again if you have slowed right
  down and are keeping your head down). A unit that is *searching* has no
  forward cone at all — it is scanning every direction, not staring out of the
  windscreen — and 20% more range than a plain reacquire. Break contact and the
  dispatcher dead-reckons for a couple of seconds, drives at your last known
  position for five, then searches for the rest of a **60 second** window —
  which is exactly the countdown on the HUD, and exactly how long you must stay
  hidden before the heat starts to fall.
* **Routing starts where the car is.** A route returns a path beginning at a
  graph *node*, which on a long curving A-road can be seventy metres away; a car
  handed that path drives straight at its first waypoint, and therefore straight
  across whatever lies between. Every path is prefixed with the remainder of the
  carriageway the car is actually on — and inside a junction, the car may also
  turn there. See [Missing the turn](#missing-the-turn).
* **Intercepts** — rather than driving at your current position, the dispatcher
  follows the road graph forward from you to the junctions you are *likely* to
  reach in the next ~25 seconds — at your speed, and learning your habits —
  then asks each free unit whether it can get there first. A unit that can is
  sent there and ignores you completely until it arrives. This is why the police
  appear *in front* of you. See [Guessing where you are going](#guessing-where-you-are-going).
* **PIT manoeuvre** — a real car steered into your rear quarter, only authorised
  between roughly 25 and 155 km/h. Tested in isolation: no spin at 58 km/h,
  reliable spins at 79 and 101 km/h, officer wrecks himself at 122.
* **Rolling box** — three units take lead / flank / trail slots and squeeze.
* **Rolling block** — from two stars, a car put down on the road in front of you
  and driven deliberately slowly. See [The rolling block](#the-rolling-block).
* **Roadblocks** — from three stars, cars parked across a road you are heading
  for. See [Roadblocks](#roadblocks).
* **Escalation** — five heat tiers change how many units respond, what cars they
  bring (patrol → interceptor → unmarked) and which tactics they may attempt.
  It is earned by being watched, and **the climb gets slower the higher it
  goes**, because one flat rate meant the top of the range arrived at the same
  pace as the bottom and five stars turned up while you were still working out
  what three meant (`tests/wanted.js`):

  | seconds in sight | 1→2 | 2→3 | 3→4 | 4→5 | total |
  |---|---|---|---|---|---|
  | steady | 80 | 105 | 135 | 170 | **8:10** |
  | over 137 km/h and drifting | 40 | 52.5 | 67.5 | 85 | **4:05** |

  Driving like the reason they are chasing you is a multiplier now rather than
  a flat addition — half again for the speed, a quarter again for a drift — so
  it shortens the top of the range in the same proportion as the bottom.
* **Contact counts once, and no longer counts against you.** Hitting a police
  car starts a chase if there is not one already (heat 1) and nudges the
  dispatcher's PIT cooldown, but it does **not** move the wanted level of a
  chase in progress. It used to add 0.28, a quarter of a tier a time — and a
  hit is not something only the driver being chased does. A police car ramming
  you put *your* wanted level up, and with a person driving that car, leaning
  on you is the whole game: *"it's a bit of a nightmare."* An impact also stays
  "recent" for 60 ms, and `Game._checkProvocation` used to count it on every
  frame inside that window — hundreds of times in headless tests, where
  `performance.now()` barely moves — so it remembers the last one it handled.

Police cars are **2.4–2.8× tougher** than yours, so they survive being shunted.
Once a unit is genuinely damaged it drops off the minimap, and it is removed from
the world as soon as it is more than 200 m away — far enough that you never see
one vanish.

Radio traffic names real streets, so you can hear the plan forming: *"U6,
cutting them off at Fifteenth Street and Meridian Avenue."*

### Evening it up

*"The Land Rover is a bit too fast. I think same with the really fast car ...
it's already relatively easy to lose the police just by going in between two
houses. Police cars still struggle to keep up, even on one to five. Just
increase their speed and grip a bit."* The levers are at the top of
`vehicles.js`, applied to whole groups of cars:

| | 0–100 before → after | top speed before → after |
|---|---|---|
| Stiletto (power ×0.85, shorter final drive) | 4.4 → **5.1 s** | 257 → **240 km/h** |
| Badger (power ×0.86) | 8.6 → **10.0 s** | 204 → **190 km/h** |
| Patrol | 7.0 → **6.4 s** | 215 → **230 km/h** |
| Interceptor | 6.5 → **5.9 s** | 222 → **241 km/h** |
| Unmarked | 6.0 → **5.5 s** | 222 → **247 km/h** |
| Police SUV | 8.2 → **7.5 s** | 218 → **230 km/h** |

The fleet has 12% more power, 8% more grip, and a taller sixth gear so the
extra power becomes top speed as well — before, every police car ran into its
limiter at 222 km/h however much help it had. Two more things turned out to
matter as much as the cars:

* **The drivers now plan on their own tyres.** A unit's corner speeds came from
  the road surface and its skill, and never from the car's own grip — so a car
  given more grip took every corner at exactly the same speed as before and
  simply had more in hand. `Driver._mu` now includes `gripScale`.
* **Less holding back at low wanted levels.** A unit's pace ran from 74% of
  what its car could do at one star to 100% at five; the floor is now 84%.

Measured with `tests/harness.js` — a driven quarry that brakes for corners, at
four stars with the police allowed contact — over the same three chases, old
settings against new, switched at runtime in the same page:

| | old | new |
|---|---|---|
| nearest unit, median | 60 m | **34 m** |
| time with a unit within 40 m | 39% | **56%** |
| police well off the road | 8% | **6%** |

Better in all three, including one where the quarry was driving faster than in
any other run. The kinematic tail test (`tests/tail.js`, a car moved at a
constant 100 km/h that never slows for a corner) was too noisy to call either
way — a car that takes right angles at 100 km/h is not one the police should be
able to follow round them anyway.

### Missing the turn

"Have the police got slower and worse at routing?" They had. `tests/response.js`
puts one patrol car on a quiet map and sends it to a junction 400–650 m away,
twelve fixed trips chosen by map position so every version of the game drives
the same ones, and times it. Run against older commits, the city trips took:

| version | arrived | total time |
|---|---|---|
| before raised kerbs | 12 of 12 | 592 s |
| raised kerbs | 12 of 12 | 649 s |
| crossings stitched into the motorway, and every commit since | 11 of 12 | 648 s |

Nothing after that changed the driving at all — the numbers were identical to
the tenth of a second through every later commit. Tracing the slow trips showed
the same thing each time. A unit re-plans its route every second or so, and a
new route starts at the junction *ahead* of the car — correct everywhere except
inside a junction, where the nearest road is as often the one straight on as the
one the car came in on. So a car slowing into its turn got a fresh route that
began a block further on, and went straight across. One trip missed four turns
in a row that way and never arrived. The kerbs made it common — a car corners
slower over them and spends longer in the junction — and stitching the crossings
added junctions for it to happen at.

`RoadGraph._turnHere` now asks, when the car is inside a junction, for a route
that turns off there too, and takes it if it is at least two seconds quicker. It
only offers turns the car can make: one it is already swinging into, or any turn
short of a U-turn below 47 km/h.

| | arrived | total time | average speed | stuck |
|---|---|---|---|---|
| city, the twelve trips, before | 11 of 12 | 648 s | — | 16 s |
| city, the twelve trips, after | **12 of 12** | **579 s** | — | 26 s |
| city, twenty other trips, before | 20 of 20 | 1004 s | 59 km/h | 50 s |
| city, twenty other trips, after | 20 of 20 | **851 s** | **70 km/h** | **17 s** |
| Wexbury, sixteen trips, before | 14 of 16 | 759 s | 66 km/h | 38 s |
| Wexbury, sixteen trips, after | **15 of 16** | **713 s** | 67 km/h | 67 s |

On the twenty city trips not one got slower; the worst were 80 s → 37 s and
89 s → 55 s. They also leave the carriageway less (5.8% of the time → 1.1%): the
wide sweeps across the pavement were mostly missed turns being recovered.
Wexbury's stuck time is one trip wedged on the same spot in both versions.

Two other fixes were tried and measured worse, and are not in: refusing to plan
a U-turn at the junction ahead (going round the block is a longer route with
more turns to miss — 12 of 12 trips became 9), and stopping the path follower
jumping onto the return leg of a route that doubles back (a real bug, but every
version of the fix cost more elsewhere than it saved — 10 of 12).

What this does not change is pursuit with the car in sight, which is not routed
at all — a unit with a clear line drives straight at you across whatever ground
is there. `tests/tail.js` moves the player's car along a fixed route at a fixed
speed that nothing can slow down and measures how closely the police stay with
it; on both routes measured it came out identical before and after this change.
Across older versions it moves about with the route — on one, the first unit
reached the car ten seconds later once spawns had to be out of sight, on the
other there was no difference — and two runs are not enough to say more than
that.

### Nobody appears in view

Every police car the game creates — joining the roster, put in front of you as a
rolling block, parked across a road as a roadblock — is placed only where the
camera cannot see it. `Game.inView` asks three things of a spot: is it inside
the camera's view (with a margin that grows with distance, since half a car
coming into shot is still a car appearing), is it within 700 m (beyond that it
is lost in the fog), and is there a clear line from the camera to it (a building
in the way hides it). A spot that passes all three is rejected and the next
candidate tried.

Before this, rolling blocks and roadblocks relied on distance alone and popped
into existence 140–160 m up the road. `tests/popin.js` drives a two-minute
four-star chase through the city and checks every police car at the moment it is
created: before, 7 of 20 were created in plain view; after, 0 of 16. Rolling
blocks still get placed — a failed attempt now looks again after 3 s rather
than waiting out the 14 s cooldown, since the next corner usually hides one.

Then the road-following siting for rolling blocks (`Game._siteUpRoad`) brought
it back. When every point up the road was in view — a long straight — it used
the furthest one anyway, 110–220 m ahead, on the theory that a car that far up
the road reads as traffic. It did not: *"they seem to spawn right in front of
me, like, I can see them."* Now it returns nothing and `spawnPoliceAhead` falls
back to its own siting, which has never accepted a spot in view; the near limit
is also four seconds of the target's speed, as there. The cars added abreast of
a block (`spawnBlockMates`) are checked too. 150 random Wexbury road positions at
126 km/h, camera behind the car: a block placed in 117, 0 of them and 0 of their
183 mates in view.

### Guessing where you are going

*"Make the interceptors better at predicting where I am going to go."* The
intercept solver used to ask `RoadGraph.reachable` where the car *could* be in
the next 24 seconds, which has two blind spots for this job. Every junction was
as likely as every other, so units were spread over side streets the car was
never going to take. And every road was assumed to be driven at its limit, so
at 160 km/h the car was through a junction before the unit sent to it arrived.

`RoadGraph.predict` follows the car's likely choices instead:

* **Probability.** Each junction splits the chance between the ways on:
  straight on far more often than not, onto a road at least as big as the
  current one in preference to a smaller one, a dead end or doubling back only
  rarely. Junctions are then ranked by how likely the car is to come through
  them, times whether the timing is worth driving for.
* **The car's own speed**, where that is faster than the road's — less what a
  turn would cost it: braking to a speed the corner allows and getting back up
  again, which at motorway speed is several seconds and a large part of why a
  fast driver goes straight on.
* **Learning.** The dispatcher watches the heading going into and coming out of
  every junction it sees you take, and keeps a running share of how often you
  go straight on (`straightShare`, weighted to the last five or so). Throw the
  car down every side road and the intercepts spread across the side roads;
  stay on the main road and they wait on it.

Each unit then takes the junction with the best mix of likelihood and a
comfortable arrival margin, rather than simply the best margin.

`tests/intercept.js` measures it: the car is moved along a fixed route — the
same in every version — braking for corners the way a driver would, with four
stars held and contact forced, on three routes at 90 and at 160 km/h, two
minutes each:

| | old solver | new, 8% cut-off | **new, 3% cut-off** |
|---|---|---|---|
| junctions where a unit was already waiting | 7.8% | 12.1% | **12.7%** |
| intercept orders the car did then drive through | 8.9% | 34% | **19%** |
| seconds of *correct* intercept, all runs | 68 | 68 | **117** |

The 8% cut-off was right most often but sent so few cars that no more
intercepts came off; 3% is still twice as accurate as the old solver and makes
most of them count. Runs vary a lot — one collision changes the rest of a chase
— so these are totals across all six rather than any single run.

The catch-up assistance was checked and left alone on request. For the record,
because it is easy to misremember: yellow on the minimap is a unit on
intercept, which is routing and nothing else; the physics help (more power,
more grip, a stability aid, no damage on the way in) applies only to a unit
*more* than 30 m away and is gone by the time it is close enough to touch you.

### A line through the corner

*"They just cannot cut corners. They literally just cannot keep on the speed."*
*"They do overshoot turn-ins a lot. They keep going off route."*

Four separate attempts to fix this by letting units carry more speed into a
corner all came out worse, and they are worth listing because together they
rule out a whole class of answer: the tightest turn the limiter believes in
(13 m to 19 and 26), the handbrake-turn window (66° and 19 m/s out to 31° and
34 m/s), crediting the braking clamp with the turn already in progress, and
letting a corner rather than distance call up the rotation assist. Every one of
them cost ground. Meanwhile the tyre sits 65–72% used *in corners* — they were
never at the limit of anything.

They were in the wrong place. A unit aimed at a car round the corner holds the
middle of the road, turns in where the corner starts and runs out of road on
the way out. Nothing was choosing a line, because the lane-keeping term pulled
toward the centre of the lane all the way round every bend.

So `Driver._raceLine` moves the target the lane term aims for: the outside of
the bend while it is still ahead, the inside at the apex. Same corner, bigger
radius, and therefore more speed at the same grip. Three things bound it:

* **The room measured, not the room on the map.** The first version used the
  road's own width and put cars into the kerbs and walls on the outside of
  Wexbury's bends — 57 contacts against 45 with it switched off. It now clamps
  to the abeam sweeps added for the dodge veto below, so it never aims at
  something that is there.
* **Bends only, not junctions.** Anything tighter than 15 m of radius is a
  right-angle turn with a kerb on the inside, and apexing that is cutting
  across the kerb. Unbounded, the line was worth nothing on the grid map and
  cost contacts; with the bend band it is a win on both.
* **A corridor gets no line at all.** Half the width, less the car — between
  two houses that is nothing, which is correct.

Measured on `tests/keepup.js`, eight routes against a 90 km/h ghost, each pair
inside one page session:

| Ashfield City (grid) | off | on |
|---|---|---|
| time with a unit in touch | 32% | **40%** |
| nearest pair, mean | 113 m | **105 m** |
| contacts | 25 | **19** |
| of those, walls | 3 | **0** |

| Wexbury (bends) | off | on |
|---|---|---|
| mean speed | 55 km/h | **59 km/h** |
| nearest pair, mean | 89 m | **69 m** |
| spins | 10 | **8** |
| off the carriageway | 31% | **29%** |

The entry half was swept separately (0, 0.4, 0.8 of the available room, with the
apex at full): all three beat no line at all, and 0.4 came out closest with no
hard hits, so that is what is in the game.

It only applies to a unit driving a route. In the last few lengths of a chase
there is no route — units aim at the car — so there is no line to take, and
that is the next thing to look at.

### The junction ahead was never rounded

*"I'll come to a junction, and they'll do 90 degrees, instead of just kind of
cutting the corner off."* Every rounding setting tried on `tests/corners.js`
drove the same, because the bug was not in the rounding. `pathFromPosition`
built a route in two pieces — the rest of the car's own road up to the junction
ahead, then the route onward from that junction — rounded only the second piece,
and joined them. The join is the junction ahead, and `roundCorners` only rounds
a point with a neighbour on each side, so that junction was a raw right angle.
Units re-plan every second or so, so the junction ahead is the join nearly
every time: every junction they arrived at. Traced, the car accelerated to
79 km/h into it with nothing on the path to slow for, braked at 9 m, turned on
full lock at an 8 m radius and ran out onto the grass. (`corners.js` plans each
leg once and never meets this, which is why it never showed.)

Two fixes in `roadgraph.js`. The whole route is rounded as one. And straight
runs of points are thinned first (Douglas-Peucker, 0.3 m) before rounding, since
each fillet is limited to under half the distance to its neighbours and the
lead-in is sampled every 8 m — a junction 8 m from its last point got a fillet
of under four. Points on a bend are kept.

Ten 90° junctions, approached at 50 km/h, re-planning every 1.4 s as units do:

| | old | new |
|---|---|---|
| made the turn | 5 of 10 | **10 of 10** |
| slowest through it | 8–37 km/h, five of them 8–12 | **22–33 km/h** |
| frames on the grass | up to 162 | 0 in eight, 4 and 50 in two |
| contacts | 0 | 0 |

They take a smooth curve now; they do not yet mount the footway to cut the
corner tighter. `window.__oldCorners = true` puts the old rounding back.

*"They need to like turn into the corners ... didn't they have a racing line?"*
Measured further on `tests/turnin.js` (fourteen right-angle junctions on
Wexbury, arriving at 58 km/h, re-planning every 1.4 s):

| | exit | slowest | grass | footway |
|---|---|---|---|---|
| corner 16, in lane (2.4 m) | 5.12 s | 29 km/h | 52 | 0 |
| corner 16, down the middle | **4.99 s** | 29 km/h | **0** | 0 |
| corner 24, middle | 4.98 s | 29 km/h | 0 | 0 |
| corner 30, middle | 4.98 s | 29 km/h | 0 | 0 |

So a unit in a hurry is now routed down the middle of the road
(`Officer._routeTo`; `window.__laneRoute` puts the lane back) and a patrol car
keeps its side. A bigger fillet changes nothing because the corner speed is not
set by the route: under 45 km/h the binding limit was `sArc` 872 frames in 1179
— the pure-pursuit chord, floored at `arcFloor`. The racing line at junctions
(`raceMinR` 15 → 7) changed nothing either (5.12 s vs 5.08), being bounded by the
room the abeam sweeps see. The floor itself, swept again now that junctions are
curves:

| arcFloor | slowest | exit | grass | footway |
|---|---|---|---|---|
| 13 | 29 km/h | 4.98 s | 0 | 0 |
| 20 | 30 km/h | 5.03 s | 28 | 5 |
| 28 | **41 km/h** | **4.86 s** | 511 | 155 |

28 m is the racing-car look the player asked for — 41 km/h through the corner,
across the footway — but it spends most of the exit on the grass and is 2%
quicker. Asked for anyway — *"test the faster racing-line setting in full chases
and turn it on if it doesn't cause crashes"* — and measured on `tests/keepup.js`,
two interceptors after a ghost on four Wexbury routes, fresh page each
(`window.__cutArc` sets it):

| | 90 km/h, floor 13 | floor 28 | 150 km/h, floor 13 | floor 28 |
|---|---|---|---|---|
| mean speed | 56 | **60** | **62** | 53 |
| behind at the end | **77 m** | 103 m | **172 m** | 191 m |
| contacts (hard) | **25 (2)** | 39 (1) | **20 (2)** | 22 (4) |
| lost it | **4** | 7 | **5** | 10 |
| worst damage | **0.28** | 0.52 | **0.74** | 0.98 |
| tyre used in corners | 72% | 74% | 76% | 96% |

Faster through the corner and worse at everything else: twice the spins, nearly
a car written off at 150, and further behind at both speeds. It causes crashes,
so it stays at 13, as the player's own condition said. Getting the racing look
without this wants a line that brakes earlier and turns wider rather than a
looser speed limit — the same lesson as every other entry in this section.

So that was built — *"build a racing line that brakes earlier and turns wider at
junctions, and test it the same way."* Two parts. The route's lead-in now starts
25 m behind the car (`RoadGraph._pathAhead`, `LEAD_BACK`): the fillet was being
capped by the distance from the car to the junction, so every re-plan on the
approach turned tighter, 4–6 m by the time the unit got there. And on a route,
the arc limit believes the route's own radius at the car (up to 60 m) instead of
the chord to the aim point, while the car is within 3 m of where its line wants
it; `planSpeed` has already braked for that radius from further back. On
`tests/turnin.js` it is what was asked for:

| | slowest | exit | contact | grass | footway |
|---|---|---|---|---|---|
| corners 16/24/30, before | 29 km/h | 4.99 s | 0 | 0 | 0 |
| corner 16, route arc | 38 km/h | 4.78 s | 0 | 0 | 0 |
| corner 24, route arc | 39 km/h | 4.54 s | 0 | 0 | 0 |
| corner 30, route arc | **40 km/h** | **4.51 s** | 0 | 0 | 0 |

In full chases (`tests/keepup.js`, as above, fresh page each) it is not:

| | 90 km/h: floor 13 | lead-in only | route arc ×2 | 150 km/h: floor 13 | lead-in only | route arc ×2 |
|---|---|---|---|---|---|---|
| mean speed | 56 | 63 | 63, 57 | 62 | 54 | 63, 55 |
| behind at the end | 77 m | 86 m | 91, 110 m | 172 m | 188 m | 183, 212 m |
| contacts (hard) | 25 (2) | 28 (2) | 25 (2), 35 (0) | 20 (2) | 14 (1) | 18 (2), 24 (2) |
| lost it | 4 | 8 | 6, 7 | 5 | 3 | 6, 3 |
| written off | 0 | 0 | 0, 0 | 0 | 0 | **1, 1** |
| worst damage | 0.28 | 0.73 | 0.68, 0.49 | 0.74 | 0.98 | 1.00, 0.62 |

Run to run the spread is as wide as the differences — the lead-in alone moved
"lost it" from 4 to 8 with nothing else changed — but the route arc wrote off a
car at 150 km/h in both of its runs and nothing else did, and it was no closer
at the end. By the player's own condition it stayed off.

**What wrote them off was the rig.** `tests/keepup.js` now keeps three seconds
of each unit's history and logs it at every hard hit (`window.__kuLog`). The
write-off at 150: the unit at 130 km/h with the ghost 166 m away and closing at
over 70 m/s — the ghost's random route had looped round a block and come back
at it head-on. Hit at 35 km/h after braking, damage 0.44 → 0.92; eight seconds
later, stopped, it was hit again from behind by the ghost at 150 and written
off. The ghost is carried along its route by teleport at a fixed speed, so
nothing stops it. The rig now counts ghost contact apart (`ghost hits`,
`wrecked (by the ghost)`). Re-run, fresh page each:

| | 90 km/h: route arc off | on | on + spin guard | 150 km/h: off | on | on + spin guard |
|---|---|---|---|---|---|---|
| mean speed | 53 | 61 | **65** | **65** | 58 | 64 |
| behind at the end | 99 m | 95 m | **76 m** | **145 m** | 220 m | 148 m |
| contacts (hard) | 25 (2) | 21 (0) | 21 (1) | 17 (2) | 24 (2) | 21 (1) |
| of which the ghost | 10 | 7 | 4 | 7 | 9 | 7 |
| lost it | 3 | 5 | **2** | **1** | 4 | 3 |
| written off (by the ghost) | 0 | 0 | 0 | 0 | 1 (1) | 0 |
| worst damage | 0.85 | **0.26** | 0.29 | 0.56 | 1.00 | **0.44** |

The route arc causes no crashes of its own, so by the player's condition it is
on (`window.__routeArc = false` for the old corners). With the spin guard below
it is the best chase this rig has measured at 90 and level at 150.

### Never spins

*"I thought they have 100% grip, and, like, unlimited speed. So how can they,
like, lose control?"* They do not: they are the same physics cars you drive, and
too fast into a corner they let go like yours. Then: *"Just make sure they never
spin out. You just like to break the laws of physics to make sure they never
spin out. It's fine. As long as it looks realistic to the player."*

So they cheat. `Vehicle._guardSpin`, police only (`assist.noSpin`, set by
`Officer._updateAssist`): past 0.3 rad (17°) of slip the direction of travel is
swung back toward the nose at the same speed, and the yaw rate is held to what
the tyres could turn the car at, with half again for room. Not in the air, not
upside down, and not for 0.8 s after a knock — a car shunted sideways that
carries on pointing the way it was going looks like a cheat, and PIT and
ramming are the player's to win. The "lost it" left in the table is that:
spins after contact. Junction speed on turnin.js is unchanged (39 km/h,
4.54 s, no contact). `window.__noSpin = 0` turns it off.


### Drifting, the grip cheat, and corners at a distance

*"Can they like drift? ... I don't slow down for corners. I don't slow down for
say a roundabout ... they seem to go slower."* Then: *"I think I figured it
out ... they don't cut corners when they're like more than 30 meters away from
the subject."*

**The grip cheat does not help.** `tests/keepup.js` with `assist.grip` held at
1.3 and 1.5 and the driver believing all of it (`bandBelief` 1), fresh pages:
mean 53–56 km/h against 59 at 90, no closer, and *less* of the tyre used in
corners (55–62% against 78%) — the extra grip was not what held them; 1.5 wrote
off a car on its own. Not kept.

**The player was right about distance.** Inside about 30 m a unit drives at the
car and nothing about a route is involved. Further out it follows a route, and
every junction on that route was taken at the 13 m arc floor — 37 km/h —
whatever fillet it was given (16, 24 and 30 all came out at 38–40 km/h on
`tests/turnin.js`). Two reasons, found in turn:

* `Driver._pathRadiusHere` measured the route's curve over points 7 m apart on
  a route drawn every 14 m, so it read the polyline's vertices instead of the
  curve: 10–16 m in a fillet whose radius was 22–26. Now 14 m
  (`ROUTE_ARC_SPAN`); 20 read it too wide and put cars on the grass.
* The route's lead-in started 25 m behind the car and a fillet is held under
  0.45 of the distance to the point before the corner, so each re-plan on the
  approach shrank it: 22–26 m from 60 m out, 12–15 m from 10 m out. Now 60 m
  (`LEAD_BACK`), and the fillet holds all the way in.

With both, the bigger fillet finally counts, and `CUT_CORNER` goes 16 → 30.
`tests/turnin.js`, fourteen right-angle junctions: exit 4.78 → **4.33 s**,
slowest 38 → **43 km/h**, no contact, grass or footway. `tests/keepup.js`, fresh
pages side by side:

| | 90 km/h, before | after | 150 km/h ×8 routes, before | after |
|---|---|---|---|---|
| mean speed | 62 | **64** | 50 | **53** |
| behind at the end | 89 m | **52 m** | 221 m | **209 m** |
| hard contacts | 2 | 2 | 7 | **5** |
| written off | 0 | 0 | 2 | **0** |
| lost it | 11 | **6** | 20 | **14** |
| worst damage | 0.58 | 0.70 | 1.00 | **0.90** |

(A first 150 km/h run of four routes went the other way — 183 m against 144,
two hard hits against none — so it was run again over eight; this is that.)
`window.__arcSpan`, `__leadBack` and `__cutCorner` set them for rigs.

**The drift, faked.** A real drift was built twice and measured slower both
times (see `BAND_DRIFT` in `ai/officer.js`): sideways is not faster on these
tyres. So the car stays gripped — the spin guard holds it — and only the
picture swings: `Game._driftLook` draws a police car in a hard corner yawed into
it by up to 0.32 rad, pivoting on the front axle so the tail is what moves,
front wheels on opposite lock, scaled by how much of the tyre the corner uses
(none below 45%, all of it at 95%) and eased in and out. In a 110 km/h chase it
was showing in 14% of frames, up to 15°. Drawing only: the physics, the camera
and the collisions never see it. `window.__driftLook = false` turns it off.

*"It keeps on like drifting, it looks really weird just on any turn ... it
should only drift when ... almost a 90 degree corner."* Using the tyre hard was
the only trigger, and a quick sweeping bend uses it as hard as a junction. Now
the turn has to be tight as well — the radius being driven, speed over yaw
rate, under 22 m, all of it by 12 — and the tyre past 60%. Same 110 km/h
chase: 14% of frames → 9% with the radius alone → **5%**, at most 10°.

And then not enough of it where it did show: *"when they kind of do the slide at
90 degrees, they need to like actually slide a bit more ... almost sideways ...
like a real car."* `DRIFT_LOOK_MAX` 0.32 → 0.6 rad, about 35° on the tightest
turns; the gentler ones still show none.

**The pavement.** *"I basically drive on the pavement half the time ... Why is
the police car staying in the centre of the road?"* Because the racing line
(`Driver._raceLine`) is allowed half the carriageway less the car — about 3 m
either side on a 9 m road — and never the footway or verge. `RACE_PAVE` adds
metres past the kerb, still kept off anything built or planted by the abeam
sweeps. Measured and left at 0:

| | turnin: exit | slowest | grass/footway frames | keepup 90: behind | 150: behind | 150: written off |
|---|---|---|---|---|---|---|
| kerb (as it is) | 4.33 s | 43 km/h | 0 / 0 | 117 m | 172 m | 0 |
| +2 m | 4.46 s | 37 km/h | 4 / 0 | — | — | — |
| +3 m | — | — | — | **75 m** | 230 m | 1, its own |
| +4 m | 4.34 s | 36 km/h | 74 / 22 | — | — | — |

Slower through junctions, closer at 90, further back and a car written off at
150. A player on the pavement is choosing where to put the car from what they
can see; the police line is a smoothed offset from the middle of the road, and
pushed wider it mostly puts the car where it then has to slow down.
`window.__raceExtra` sets it for rigs.

**So it plans through the ground instead.** *"Build a racing line that plans
through all the open ground (road, pavement, verges) like I drive."*
`src/ai/freeline.js`, applied by `Officer._routeTo` to every route a unit in a
hurry is given: stations every 4 m along the next 200 m of route; at each, the
free ground either side, walked out along the normal until a building or tree
is within the car's half-width plus 0.8 m or the ground stops being road or
pavement (grass optional — it measured the same, so off), and never past 0.6 of
the bend's own radius on the inside; then the line through those intervals that
bends least. Pinned to the car and its nose at the start and to the route at
the far end. 1.4 ms a plan. `Driver._raceLine` stands down on it.

Two things learned building it:

* Pulling each point to the midpoint of its neighbours is a string pulled taut —
  the shortest line — and it kinks hard wherever it touches the room's edge: the
  line came out at 3–8 m of radius through corners the road took at 22. The
  minimum-curvature update, `(-p[j-2] + 4p[j-1] + 4p[j+1] - p[j+2]) / 6`, spreads
  the turn over the corner: 13 → 17, 22 → 26–29, 28 → 31 m. It needs about a
  thousand passes to settle; at 200 it had not.
* At 120 m long it was pinned back to the road centre inside a 150 km/h car's
  braking distance, and the car braked for the join: 296 and 215 m behind in two
  runs. 200 m: 180, 223 and 244.

`tests/turnin.js`, fourteen right-angle junctions:

| | exit | slowest | hits | grass / footway frames |
|---|---|---|---|---|
| road line | 4.33 s | 43 km/h | 0 | 0 / 0 |
| open-ground line | **3.84 s** | **61 km/h** | 0 | 51 / 16 |

`tests/keepup.js`, fresh pages side by side:

| | 90 km/h: road | open ground | 150 km/h: road | open ground (×3 runs) |
|---|---|---|---|---|
| mean speed | 57 | **62** | 54 | 61, 53, 53 |
| with it | 49% | **60%** | 24% | 26%, 24%, 25% |
| behind at the end | 76 m | 76 m | 208 m | 180, 223, 244 m |
| hard contacts | 1 | 2 | 0 | 0, 3, 0 |
| written off | 0 | 0 | 1 | 0, 0, 0 |
| worst damage | 0.86 | 0.58 | 1.00 | 0.44, 0.87, 0.44 |

Quicker through every junction, closer at 90, a little further back on average at
150 (the road line's last seven runs there averaged about 187 m), and no more
crashes. On. `window.__freeLine = false` puts the road line back;
`__freeLen`, `__freeIter` and `__freeGrass` for rigs.

### From the driving logs

The first `log` file (kept as `tests/data/my-driving-20261025-072216.json`, and
replayed by `tests/replay.js`, which drives a ghost along the player's recorded
line and puts a unit where a recorded police car was): the player went straight
across a paved square at 115–130 km/h where the road bent away; U2, 15 m behind
at 112 km/h, braked to nothing and stopped against a shelter on the square.
Replayed, it did the same — and the trace said why. It was in direct pursuit,
aiming at the player, while `Driver._avoidScenery`'s angled sweeps (24° either
side) found the houses beside the road 25 m out and pushed it away from them
(`wallBias` −0.67). A hit 25 m out on a 24° sweep is 10 m off the line the car is
on; it was never in the way. Now those sweeps count as urgent only when what they
hit is within the car's half-width plus `WALL_CORRIDOR` (4 m) of its line; the
side with more room is still the side it steers to.

| | replay: end gap | weave.js: back | hits | keepup 90: behind | non-ghost contacts (hard) | lost it | keepup 150: behind | non-ghost (hard) |
|---|---|---|---|---|---|---|---|---|
| as it was | 172 m, stopped | 150 m | 16 | 89 m | 30 (2) | 8 | 215 m | 8 (2) |
| corridor | **50 m**, with it | 147 m | **10** | **80 m** | **16 (1)** | **2** | **204 m** | 24 (1) |

More light contacts at 150 (24 against 8, two of them trees), fewer hard ones and
fewer spins everywhere. `window.__wideWall = true` puts the old rule back.

**Across, not round.** *"There was this like break in buildings, quite a big
gap, and then it could literally have just gone across the grass to the last
known location ... but instead it just went all the way around."* `Officer._goTo`
followed the road until 22 m from the end. `Officer._crossCountry` now checks, a
few times a second, whether the straight line to the point is open — a sweep the
car's width plus 0.6 m against buildings, trees and terrain — and whether the road
is at least 1.35 times as long plus 25 m; within 250 m, it drives straight there.
`tests/across.js` finds such places (60–200 m straight, 1.5× or more by road):

| | reached (of 12) | mean time | hits |
|---|---|---|---|
| road | 10 | 10.5 s | 0 |
| across | **12** | 10.6 s | 0 |

The two the road never reached in 40 s took 8.6 and 22.8 s; 67 m that took 12.5 s
by road took 5.2. `window.__crossCountry = false` turns it off.

### Through the gaps, faster: not yet

*"The police cars can fit through really tight gaps now. That's really cool. But
they're really slow going through these tiny gaps. I know that they'll like
crash if they don't go slow, but I mean, they're computers."*

A clean gap is not slow. `tests/gapspeed.js`, a whole unit at two blocks on open
ground: through 3.6, 4.4 and 6 m gaps straight on at 82 km/h, and with the gap
8 m off to one side at 61–91, none of it under 15 km/h. What is slow is the
clutter of a real estate. On `tests/weave.js` (Wexbury, ghost at 110 km/h
through the gaps, 8 runs, fresh page each) a unit spent 21% of its time under
20 km/h, and on a local plan (ai/localplan.js — the low-speed manoeuvring mode)
its median speed was 7 km/h, stopped for a third of it. Half of that was
`sClear`: the stop-in-what-you-can-see probe, swept past the plan's next turn
into the wall the plan was turning away from. Plan requests themselves were
quick: median 6 frames, 90th percentile about 21.

Everything tried to lift it, each against the same baseline (59–60 km/h mean,
stayed with it 38–42%, 131–145 m back, 7–10 hits):

| change | mean | stayed | back | hits |
|---|---|---|---|---|
| wall clamp margin 6 m/0.75 → 3 m/0.9 | 57 | 42% | 117 m | 10 |
| corner floor 13 → 22 m (`__cutArc`) | 55 | 39% | 165 m | 14 |
| 50% more grip, cheat (`assist.grip` 1.5) | 57 | 36% | 158 m | 8 |
| all three together | 56 | 44% | 156 m | 9 |
| on a plan: trust it, no `safeSpeed`, speed from its bends | 53 | 36% | 153 m | 11 |
| on a plan: the plan's length counts as clear ahead | 52 | 39% | 147 m | 10 |

None is faster, and the two plan changes made units stop on a plan four times as
often and left one stuck for a third of its run. Every limit in there was
holding back a car that, given more speed, arrived at the next wall needing to
stop and stopped harder — the same lesson as the corner and margin sweeps above.
All reverted. The time is lost in the stops and the stuck spells, not in a speed
cap, and that is where the next attempt should look: the run where a unit sits
still for a third of it (weave.js run 5).

So the stops and the stuck spells, next: *"find out why the police stall and get
stuck between houses and fix it."* What the rigs say:

* **weave.js run 5 is not a stuck car.** Traced frame by frame, both units are
  spawned at 110 km/h fourteen metres behind the ghost and hit the wall of the
  first gap 0.3 s in (damage 0.5), then take two seconds to back off it. The rest
  of the run they drive. It is the rig's start, not the AI.
* **Direct pursuit is not throttled by its own asks.** Of the frames in `direct`
  with the target past 30 m, the asked speed was the target's plus the closing
  margin 85% of the time; the car-ahead cap 7%, the trajectory planner 7%.
  The force's time in the gaps: no line of sight 44%, local plan 26%, direct 22%.
* **Plans are thrown away whenever the target moves.** A plan is dropped when
  its goal is 10 m from where the target is now — a third of a second at
  30 m/s — and a fresh one is refused on arrival for the same reason, so in the
  weave plans lived 0.1–0.2 s and the car drove the gaps between them on its
  older reflexes.
* **`tests/estate.js` is where the stuck cars are, and it has not regressed.**
  At 35 s a case it gets 31–35 of 40 out across five fresh-page runs of the
  current code, the planner's queue on or off (`__syncPlan` 34) and every change
  since the planner off together (35); the planner commit itself recorded 33.
  Site 7 (five cases) spawns wedged and never counts. The rig now also reports
  how long the ones that got out took (`took`): 10–11 s.

Keeping a plan while the next is made, instead of dropping it when the target
moves, and accepting one whose goal is within a third of the distance:

| | weave: mean | hits | near a wall with no plan | estate: out | took | hits |
|---|---|---|---|---|---|---|
| plans dropped on a move (as it is) | 57 | 16 | 2575 frames | 33 | 10.4 s | 12 |
| kept, and accepted loosely | 60 | 9 | **712** | 32 | 11.1 s | 8 |
| kept, accepted strictly | 54 | 13 | 937 | — | — | — |

It does what it says — a fifth of the plan-less driving near walls — and the
outcomes do not move past the noise (weave means have run 52–60 for identical
code this session). On the roads (keepup.js, both at once, fresh pages) it is
worse: hard hits 3 and 3 against 1 and 0, a write-off at 150 km/h that was not
the ghost, worst damage 0.53/1.00 against 0.29/0.64; kept-strictly 35 and 32
contacts against 25 and 27. Reverted under the player's own rule. Nothing in the
rigs reproduces a unit sitting stuck among houses outside site 7; the next step
is a capture of one from a real game.

### Straight into a building, together

*"They were doing pretty well keeping up with me, but then for some reason they
all kind of decided not to turn too hard and just smashed straight into a
building. I think because they deviated. It was a thing I asked you to add about
them not needing to freak out if they slightly go off the road. Maybe you should
fix that."*

Good instinct, wrong suspect. The slack lane-keeping is still there and was not
it. What a unit had lost was not its line but its *place* on its route.

`Driver._trackPath` puts the car's index on its route each frame. It did that
twice, both bounded by a count of waypoints and neither by distance: a nearest
waypoint search over the next 24, and then a loop dropping up to 14 more that
had ended up behind the car. Fourteen waypoints is a few metres where a route
bends and a couple of hundred down a straight, and a nearest-point search is
wrong wherever a route passes near itself — a crescent, a dead end, the far side
of a roundabout.

So the index jumped. Wrapping `_trackPath` and watching it through six
whole-force chases on the town map, 805 frames moved a unit further along its
route than its own speed could possibly carry it, and the worst single frame
moved it **188 metres**. After a jump like that the aim point sits past the
corner, the car stops turning, and it drives at whatever stands between the two
halves of its own plan — which in a market town is a building. They do it
together because they are all on the same shape of route, which is exactly what
it looked like from the driver's seat.

Progress cannot outrun the car, so both searches are now bounded in metres.
Nothing changes in the ordinary case, where the next waypoint is a metre ahead:

| | unbounded | bounded |
|---|---|---|
| worst single-frame jump | 188 m | **17.9 m** |
| contacts | 50 | **19** |
| of those, hard | 8 | **0** |
| of those, trees | 6 | **0** |
| nearest unit, mean | 143 m | **121 m** |
| longest hold on the car | 17.5 s | **21.8 s** |
| someone in front of you | 45% | **61%** |

### Cutting inside, in the last few lengths

The racing line above only works on a route, and in the close part of a chase
there is no route — a unit aims at the car. Aiming at a cornering car is a
pursuit curve: the chaser turns in later than the target did, ends up outside its
arc and spends every corner exit recovering.

The arc the target is on is already known, from its speed and its yaw rate, and
it is already used by the cornering clamp. The inside of that arc is simply the
target's own left or right, so `Officer._cutInside` is one step: move the aim
point that way, so the chaser drives the chord inside their arc rather than
following them round the outside of it. Swept over eight town routes, seven
metres at a full bite came out closest — 61 m against 72 with no line, 44
contacts against 51, and nothing written off. Twelve metres is quicker in a
straight line and gives the distance back, because a chord cut that hard leaves
the road the target is on.

Deliberately not a prediction. Guessing where the car will be was built twice
and measured away both times (see "Guessing where you are going"); this aims at
a different place on the corner that is happening now.

### Dodging a car into a tree

*"When I had outrun basically all of them, somehow it crashed into a tree. It
was relatively far away from me. It was one tree. I had 100% grip. How did it
do that?"*

Grip was never in it. The scenery avoidance sweeps three boxes, down the line of
travel and 24° either side, and steers toward whichever flank has more room. A
unit dodging another car is not going where it is pointing — `avoidBias` pushes
it sideways, into ground nothing has looked at. A trunk square off the wing is
outside every cone until the car has already turned into it.

One car on its own never shows this, which is why the rigs had never caught it.
`tests/lonetree.js` drives a unit straight at an isolated tree from 110 m: it
misses, at 80 km/h and at 150, every time. Eight 400 m cross-country runs at full
stretch touched nothing. It takes the pack, which is what the player had around
them.

So the dodge now asks whether that side is empty, through two more sweeps 83° off
the line of travel, and is scaled down to nothing as the room runs out. Only the
dodge: the scenery term has looked where it is sending the car, and this has not.
Measured on `tests/force.js`, whole force, ten 40-second chases per arm:

| Wexbury | dodge unchecked | checked |
|---|---|---|
| time with a unit in touch | 35% | **41%** |
| contacts | 29 | **20** |
| of those, walls | 3 | **0** |
| nearest unit, mean | 136 m | **112 m** |
| closest approach | 58 m | **31 m** |

Honestly: no run of either arm hit a tree, so the specific crash in the report
is not what these numbers show. What they show is nine fewer contacts and six
points more pursuit, which is what you would expect from cars that have stopped
steering into things — and the mechanism is real whether or not a rig has caught
it in the act.

### It was never the dodge: a strip to stop in, off the road

*"Their distribution system is very good, but it's still not perfect"* — the
police were still going into trees.

The section above guessed at the cause without ever catching it, because no rig
put the pack among trees: the weave runs between buildings and the cut routes
are switched off, so `tests/force.js` always said "trees 0". It now has a third
route, `kind = 'trees'`, the same greedy weave steered round trunks and scored on
how much of it runs within ten metres of one. It also writes `window.__treeLog`:
for every tree contact, the second before it in samples of speed, slip, steer,
`avoidBias`, `wallBias`, the abeam room, the speed caps and whether there was
road underneath.

The log was unambiguous. In every contact `avoidBias` was **zero**. The car was
off the road at 110–170 km/h, chasing a weaving target with the nose swinging
both ways several times a second, and the straight-ahead sweep read clear to 60 m
until — a fifth of a second later — a trunk was 15–25 m in front of it. It braked
at once and as hard as the car can, 120 down to 85, and arrived anyway. Not too
slow to react: too fast to be there at all.

Looking along the turn the car was in (heading plus yaw rate × 0.6 s) was tried
first, and did not help — 15 tree contacts in 12 chases — because the nose is
not turning one way, it is sawing, and the trunk it meets is wherever the nose is
when it comes into range.

So it is a strip, not a line. Off the carriageway only, a box `TREE_STRIP` (3 m)
wider than the car each side is swept 70 m down the line of travel against props
alone, and the car is held to what can stop short of any trunk in it, on the same
pessimistic terms as the wall clamp. Props only, so the buildings either side of a
gap do not slow anyone; off the road only, because a tree beside a street is not
a reason to brake (see *A tree is not a wall*). A trunk the strip starts already
touching is beside the car, not ahead of it, and is ignored.

Each arm from a fresh page, Wexbury, whole force, 30 s at 110 km/h:

| through the trees, 12 chases | strip off | strip on |
|---|---|---|
| tree contacts | 18 | **4** |
| contacts, all | 130 | **100** |
| hard contacts | 16 | **8** |
| nearest unit, mean | 179 m | 178 m |
| time with a unit in touch | 29% | 23% |

| between the buildings, 8 chases | before | strip on |
|---|---|---|
| time with a unit in touch | 37% | **49%** |
| closest approach | 39 m | **19 m** |
| contacts | 76 | **25** |
| hard contacts | **10** | 16 |
| trees | 0 | 0 |

The pack keeps the same distance through the trees and loses a little time right
on the car, which is what slowing for trunks costs. In town the strip should do
almost nothing, and the gain there is mostly run-to-run variance — the hard
contacts going up is the same noise, not a regression anyone has a mechanism for.
`window.__noTreeStrip = true` puts the old behaviour back for measuring.

### Stuck among the houses: hijacked by the way back to the road

*"There was obvious routes out, but it seemed to just keep on choosing different
routes, and it seemed to choose the worst routes possible. It could literally
have just turned around ... or it could have just turned the wheels and gone
forwards, and then just manoeuvred itself out of, like, kind of housing
complex."* And, earlier the same day, the same thing between two trees.

The tree strip above was the first suspect and is not it: `tests/betweentrees.js`
parks a unit between two trunks with the target in six directions, and it got out
27 times in 36 with the strip and 28 without. `tests/estate.js` does the same in
the gaps behind houses (sites off the weave paths, target 80 m away in five
directions) and traced the cars that did not get out. Three things, stacked:

* **`_regainRoad` took them over.** For a unit allowed off the road it was meant
  as a rescue for one that had bogged down, and the test was "under 25 km/h, off
  the tarmac for 1.5 s" — where the 1.5 s is time off the tarmac, not time slow.
  So any unit that slowed to thread a gap was hijacked on the spot, dropped the
  chase and drove straight at the nearest road, which in an estate is through a
  tree or the corner of a house. It stopped against that, reversed, and was
  hijacked again — a different direction every time, which is exactly what was
  described. Now it has to have actually stuck — under 4 m moved in 3 s, and not
  in the middle of backing out — and the rescue steers with `_driveDirect`, which
  looks for a way, instead of a straight line.
* **Every speed clamp went to zero up close.** They keep 6–7 m in hand to stop
  short of what is ahead, so with a trunk five metres off the nose all of them
  return exactly 0 km/h, and a car that is not rolling cannot steer away either.
  The unstick logic saw room and said "drive out", to a car its own planner had
  just told to stand still. Now a car may **creep** at up to 9 km/h while there is
  1.5 m of clear road down the line it is travelling (`CREEP_SPEED`,
  `CREEP_KEEP`) — enough to turn on full lock, too slow to hurt anything.
* **The gap was right and the turn onto it was not.** `pickGap` sweeps straight
  lines from the nose; aimed 36 m down a gap at 24°, pure pursuit asked for 12° of
  steering with a trunk 2 m off the bumper. When slow with something within 10 m,
  `_driveDirect` now takes its aim from `planTrajectory`, which drives the arcs
  the car can actually make.

Fresh page each, Wexbury, 40 cases of 20 s:

| estate | before | after |
|---|---|---|
| got out | 33 | 32 |
| reverses | 25 | **10** |
| contacts | 17 | **12** |

The traced case — target straight ahead, gap open — went from stuck 47 m short
after a reverse to reaching it with none. Five of the forty cases are one site
where the unit spawns already touching something and cannot move in either arm, so
the real denominator is 35. What is left is mostly a target behind the car in a
yard too tight to turn in: that wants a proper three-point turn, which nothing
here does yet, and in one of those the old code got out by reversing three times
where the new one wanders and does not.

The whole-force town chase did not get worse: in touch 40% (the two previous
fresh-page batches of the identical town setup read 37% and 49%, which is the noise),
closest 30 m, contacts 37, hard 9 — the fewest hard knocks of the three.
`window.__eagerRegain`, `__noCreep` and `__noCloseArc` put each piece back.

### A three-point turn

*"Add a proper three-point turn for when the target is behind them in a tight
space."* A unit had two things it could do with the target behind it in a yard:
full lock forwards, which meets the wall before the nose comes round, and the stall
recovery, which reverses on a timer with whatever lock the steering happened to
have. Neither is a turn.

`Driver._turnRound` is one. When the real destination (`opts.goal`, passed by
`_driveDirect` and `_pursue` — the aim is a gap or a planned arc and always in
front) is more than 110° off the nose, the car is all but stopped, and the forward
swing on full lock would hit something (`_swingBlocked`, the bicycle-model arc swept
a metre at a time), it goes forward on full lock toward the goal side until 1.2 m is
left in front, back on the opposite lock until 1.2 m is left behind, and again —
until it is within 20° of the goal, or within 50° with the rest of the swing clear
forwards. Each leg is capped at 7 m; it gives up after 7 legs or 16 s.

Two things had to be told to leave it alone, because a turn covers almost no ground
on purpose and looks exactly like being stuck: the bogged-down rescue in
`_regainRoad` (it took over half way through and set off the other way) and the
boxed-in road fallback in `_driveDirect`. And that fallback now holds the road
until it has covered 25 m (up to 20 s) rather than a flat five seconds, which was
spent mostly on turning round to face the route — after which it went back to the
direct line, turned round again, and was boxed in again.

`tests/estate.js` at 35 s a case (20 s was too short for a car that has to turn and
go round by road), fresh page each:

| estate, 40 cases | turn-round off | on |
|---|---|---|
| got out | 34 | 34 |
| reverses | 17 | **11** |
| contacts | 19 | **16** |

So it does not get them out of anywhere new — it gets them out more cleanly. The
five failures in each arm are site 7 (spawns touching something) and one more.

What this does not fix is the thing underneath: *"do they have a proper routing
system where they find different routes and then pick the best one?"* On the roads,
yes; in the last thirty metres, an eleven-arc trajectory planner; but nothing weighs
"through that gap" against "turn round and go by road" as alternatives. Rules and
timers switch a unit between modes, and every bug in this section and the last was
two of those modes disagreeing. The real fix is one local planner over the ground
round the car — gaps, yards and reversing included — and that is the next thing
worth building.

`window.__noTurnRound` and `__shortFallback` put the old behaviour back.

### One planner for the tight places

*"Build the proper local planner that weighs the different ways out and picks
the best one."* `src/ai/localplan.js`. Three steps, each on a grid round the
car, 96 m square:

1. **Room.** Every building and tree is a box (`addStaticBox`), collected once
   at map load into a spatial index. The ones in the window are drawn onto a
   0.5 m grid and a chamfer distance transform gives each cell its clearance.
2. **The weighing.** A Dijkstra flood on a 1 m grid, in seconds, from every way
   of finishing at once: the target itself if it is in the window; every stretch
   of road in the window, priced at the road network's own time from there to
   the target (a reverse Dijkstra over the graph from the target's road, shared
   by every unit chasing the same car); and the window's edge, priced warily.
   Each cell ends up holding the time of the best way out through it, so
   "through that gap", "back out onto the road and round" and "across the grass"
   are compared as numbers instead of chosen between by rule.
3. **Hybrid A*.** A search over moves the car can make: 1.6 m arcs, forward and
   reverse, five steering settings at the car's real turning circle, footprint
   checked as four discs against the clearance. Guided by the field, reversing
   dearer, changing direction dearer still. A three-point turn is not a special
   case; it is what the cheapest sequence of moves looks like in a small yard.
   It stops when it is five seconds nearer the best way out.

`Driver.followLocal` drives the result — forward legs through `driveTo` so every
speed clamp still applies (but not the scenery push, which only shoves the car
off a line that has already been checked), reverse legs by pure pursuit run
backwards — and `Officer._localDrive` uses it in close quarters (under 32 km/h,
or something within 14 m) from both the hidden-target and the in-sight chase,
except in the last 25 m, which is for contact. A plan is held until most of it
has been driven: remaking it on a clock let two nearly equal ways out swap with
every metre the car moved.

Things learned getting it to work, in order:

* The flood's queue overflowed and quit early at 0.5 m, leaving almost every
  cell unreachable and taking 90–220 ms. On a 1 m grid with a done-flag it is
  3 ms; the footprint check still uses the 0.5 m room.
* Stopping a plan the moment it touched any road and handing the car to the road
  router made it loop — the router started from the car's heading and its own
  idea of the best road, which was not always the field's, so the car reversed
  onto a road, was sent the other way, and was reversed back: 38 plans in 35 s.
  The field already prices the road, so plans now just carry on along it.
* The blind 2.6 s stall reverse fired in the middle of a plan and backed a car
  into a wall at 20 km/h. While following a plan a stall now hands back to the
  planner.
* A plan costs 9–22 ms warm. At most one is made per frame across the whole
  force, the search has a 5 ms budget and keeps its best progress when it runs
  out, and a throwaway plan at map load pays the 57 ms the first one cost while
  the engine compiled it.

`tests/estate.js`, 35 s a case, fresh page each, scenery contacts only (ramming
the target is the job, and counting it made a planner that got more cars there
look worse):

| estate, 40 cases | planner off | on |
|---|---|---|
| got out | 34 | **35** — every case but site 7, which spawns wedged |
| stall reverses | 11 | **7** |
| scenery contacts | 12 | 12 |

The bigger difference is in how quickly. `tests/localplan.js` traces single
cars; at the five hardest spots, all five now get within 30 m of the target, in
9–28 s, where before three of them never did.

`window.__noLocalPlan` puts everything before it back.

#### Starting tight

*"It's in between these two [houses], and it can literally just turn its
wheels, and go forwards, and it could just get out of the gap, that's quite
big. It just doesn't seem able to see it."* The planner asked each footprint
disc for its radius plus half a cell of room, on top of the half-cell slack the
boxes are drawn with — about 1.3 m spare across a 1.9 m car. A car that had
drifted near a wall already stood inside that, so every move from it failed,
including straight on out of the gap, and the start cell was outside the field
altogether. With no plan it fell back to the reflexes that had put it there.

`tests/pinned.js` finds 3.2–5.5 m passages from the colliders and parks a car
0.3 m off one wall, target straight ahead: the planner found a plan from 7 of
15. Now the room needed is radius plus 0.1 m, the first 4 m of a plan may be as
tight as where the car starts (no tighter), and a start too tight for the field
borrows its neighbours' cost: 15 of 15 plan and all 15 drive out.

Estate, 35 s a case, fresh page: got out 35 → 33, stall reverses 7 → 5,
scenery contacts 12 → 2. The two lost are site 0 at −135° and site 1 at 135°,
which now loop between two exits (19 and 26 plans, no progress) — the same
two-modes-disagreeing shape as before, now between plans; the next thing to look
at. Worst frame while planning is 29–45 ms, which is a visible hitch and worth
spreading over frames.

#### Planning without the judder

A plan is about 24 ms of work (median; 31 at the 95th percentile), and it all
used to land on the frame a unit asked — a visible hitch whenever the pack went
into an estate. Now a unit *asks* (`requestPlan`) and the game spends 4 ms of
each frame working down a queue (`pumpPlanner`, called from `Game._update`), one
plan at a time because the grids are shared. The plan is a generator that pauses
between stages and inside the long ones — the clearance transform, the road
seeding, the flood, the gap filling and the search — and a new plan is not
started with under 3 ms of the frame left, because its first piece cannot be
split. A unit asks for its next plan while still driving the current one, so
there is no gap between them; while waiting for its first it is on the older
reflexes for a few frames.

Timed in the planner itself (the browser pane was hidden for all of this, which
throws single frames about, so these are distributions rather than worst cases),
24 plans across eight estate sites, six at a time:

| planning cost in a frame | whole plan in one frame | queue |
|---|---|---|
| median | 22.5 ms | **4.6 ms** |
| 95th percentile | 39.0 ms | **7–12 ms** |

Driving is unchanged within the estate rig's run-to-run spread: got out 33 of
40 either way (the five wedged site-7 starts among the failures). Splitting the
search across frames also let its budget go from 5 ms to 12 ms in all.
`window.__syncPlan = true` puts the one-frame planner back for comparison.

### Air support you are flying, seen as seen

*"When I'm the helicopter, on my friend's screen ... it keeps on saying
tracking, and it keeps on refilling the bar."* A player pilot reports the car
four times a second (`Game.applyMark`), which zeroed the tracking clock but never
said the car was seen — so the dispatcher's next perception pass found no
spotter, set `seen` false and started the clock, and the next report zeroed it
again. A report younger than `AIR_MARK_HOLD` (0.6 s, a dropped packet's worth)
now counts as eyes on. When the pilot loses the car the reports stop and the
escapee gets tracking and then the search, as with anyone else.

### Reconnecting without ending the game

Three bugs in one place, found reading the code rather than from a report,
though they fit "lose connection quite a lot, and it just ends the game":

* **One drop, two reconnects.** `session.js` wired a WebSocket's `error` and
  `close` both to `_dropped`, and a drop fires both — so two sockets opened on
  the same id, the first was never closed and kept delivering messages (an
  arrest or a restart handled twice), and the attempts ran out twice as fast.
  Now a transport is only listened to while it is the current one
  (`Session._attach`) and a drop closes it. Checked with a fake transport firing
  both: one reconnect, the dead one closed, its late message ignored.
* **The server announced a reconnected player as gone.** `Rooms.Remove` removed
  by id, so when the server finally noticed the old dead connection — after the
  player was already back — it removed the live one and broadcast `bye`. For
  the escapee that is "The escapee left the game" on every screen. Now it
  removes only that connection's own entry, and says `bye` only if it did.
* **A reconnecting escapee came back as police**, because the escapee slot
  still looked taken by their own old connection. Now the escapee's own id gets
  the escapee's slot back, and the old connection is closed when replaced.

The server half could not be compiled on the machine it was written on; CI
builds it.

### No air support for typed stars

Typing `five` to set the wanted level grounds the helicopter for the rest of the
run, and the toast says so: `NO AIR` next to `NO SCORE`. An air unit sees you
continuously, so every car is handed your position whatever the roads are doing,
and the ground routing never has to work. *"Then I actually test the routing
systems properly."* Earning five stars the ordinary way still calls it up.

## The cars you can run in

Picked on the menu, above the maps, and remembered between visits. Pressing
**M** in game goes back to change it.

**The Runner** is the car the whole game was tuned around: a quick rear-drive
saloon that is tough enough to lean on the police with. **The Stiletto** is
the other way to run — a mid-engined V12 supercar, and the trade is meant to be
real: much faster, much stickier, and the car you had better not let them touch.

`tests/supercar.js` measures both on flat tarmac out past the edge of the map,
with the surface forced to road, so neither is measured against a bend, a tree
or a verge — only against the other car. These are the figures on the menu:

| | Runner | Stiletto |
|---|---|---|
| 0–100 km/h | 7.37 s | **5.0 s** |
| 0–160 km/h | 15.3 s | **8.23 s** |
| 0–200 km/h | 28.0 s | **12.2 s** |
| top speed | 215 km/h, on the limiter in 6th | **240 km/h**, on the limiter in 7th |
| peak steady grip, 60 km/h | 1.28 g | **1.50 g** |
| peak steady grip, 120 km/h | 1.40 g | **1.58 g** |
| peak steady grip, 170 km/h | cannot hold the speed | **1.64 g** |
| braking from 100 km/h | 31.8 m | **27.0 m** |
| damage from one 50 km/h shunt | 8.5% | **20%** |
| shunts until the engine starts to fade | 4 | **2** |
| shunts to a wreck | 11 | **5** |

The shunt used to start sixty metres short of the parked car and coast in, so
engine braking decided how hard it hit — detuning the Stiletto's engine moved
its figure from five hits to four without the car being any less tough. It now
starts ten metres short and arrives at the speed it says.

**Not too fast to catch.** As first built the Stiletto did 0–200 in 9.7 s and
303 km/h. Every police car tops out at 222 km/h, rubber band or not — the
rubber band adds torque and cuts drag, but it cannot take a car past its own
limiter — and the helicopter at 223. So at five stars you could simply drive
away from everything on the first long straight: *"even on wanted level five,
I can easily escape the police, even the helicopter."* The torque curve is down
18% and the final drive shortened to match, so it still reaches seventh and
still pulls hardest at the top (`tests/outrun.js`):

| | 0–100 | 0–200 | top speed |
|---|---|---|---|
| Runner | 7.4 s | 28.0 s | 215 km/h |
| Stiletto, as built | 3.7 s | 9.8 s | 304 km/h |
| **Stiletto, now** | **4.4 s** | **12.2 s** | **257 km/h** |
| Unmarked, rubber band at full stretch | 5.2 s | 11.1 s | 222 km/h |
| Interceptor, rubber band at full stretch | 5.5 s | 12.1 s | 222 km/h |

Still far quicker than the Runner and still faster than the fleet flat out, but
a pursuit car closing on the rubber band can live with it, and the helicopter
can now outfly it (see Air support).

Grip rises with speed on the Stiletto and not on the Runner: that is 0.60 m²
of downforce against 0.42. And every police car still out-brakes both, because
they keep the anti-lock system neither player car has.

**How it gets there.** A V12 that revs to 8 800 on seven close ratios and a
twin-clutch box that changes in 0.06 s; 58% of the weight over the rear wheels
and less yaw inertia than a saloon, which is what makes it turn in; wider
tyres, more grip at both ends, and short, stiff suspension. The fragility is
one number — `durability` 1.4 against 3.2 — which also means the torque falloff
past 28% damage arrives after two hits instead of four.

**Launch control, and why it was needed.** The first build only did 0–100 in
4.3 s, and the rear tyres were never the limit — slip ratio never passed 0.06.
The engine model locks rpm to the driven wheels whenever the clutch is in, so
from a standstill it sat at 1 000 rpm making idle torque for the first second
of every start, at 0.6 g, on tyres with twice that to give. An optional
`engine.launchRpm` now lets the clutch slip and hold the engine up in first on
a big throttle, the way a twin-clutch launch does. Only the Stiletto has it:
the Runner's 0–100 is unchanged.

**It hates kerbs, and does not get hurt by them.** With 160 mm of travel, a
kerb at 26 m/s takes the suspension to the bump stop and throws the body up
71 mm (the Runner: 185 mm of its 200, and 34 mm). Still no damage and no speed
lost from the kerb itself — a bump stop is a vertical spike, and the collision
damage rule only reads a large velocity change, so it was worth measuring.

**Staying on its line.** `tests/handling.js` reads balance from yaw rate times
speed, which is the right number while a car is on its line and the wrong one
once the tail starts to come round — it reports the rotation as grip, and on
this car it produced lateral figures of over 2 g. `tests/stability.js` asks the
plainer question instead: hold a speed and a steering input, and see how far
the body ends up from the direction of travel. At half lock and 90 km/h, with
throttle holding the speed, the Runner spins and the Stiletto holds 1.3° of
body slip at 1.34 g.

### The Badger

The third way to run: a square-rigged old 4x4. Slow on the road, heavy in the
corners, and the toughest thing you can drive — four-wheel drive, long springs
that do not notice kerbs, and tyres that grip on grass nearly as well as on
tarmac (grass comes up from 0.62 to about 1.1, against the Stiletto's 0.74), so
the shortcut across the park that bogs everyone else down is yours.

| | Runner | Stiletto | **Badger** |
|---|---|---|---|
| 0–100 km/h | 7.4 s | 5.1 s | **10.2 s** |
| top speed | 215 km/h | 240 km/h | **142 km/h** |
| peak steady grip, 120 km/h | 1.40 g | 1.58 g | **1.08 g** |
| shunts to a wreck | 11 | 5 | **19** |

It used to run to 190, which made it a chase nobody could finish: the fleet
tops out around 185–222 and spends most of a pursuit well below that, so a
four-wheel drive that could sit at 190 on a dual carriageway simply left. Now
it is geared like a working off-roader — five short ratios and a brick's worth
of drag — and runs out of revs in top at **142 km/h**. Nothing else about it
changed: same grip, same armour, same 0–100 to within a tenth, and the same
advantage the moment the tarmac stops.

The body is lofted the same way as the police SUV and van (`bodies.js`): flat
panels, an upright screen, a raised waist behind the bonnet, a cream roof, wide
black arch flares over big tyres, a bull bar, round lamps, a roof rack with a
pair of spotlights, a snorkel and the spare wheel on the back door. First built
it did 9.5 s to 100 and took 23 shunts to wreck — more than twice the Runner —
so it got 10% more engine and slightly less armour. It sits high, so like the
SUV it takes cornering force in above the road, and it does not lift a wheel
at full lock at any speed.

### Grip at speed

Both cars slid too much at speed, and the cause was not what it looked like.
More downforce — two and a half times as much — barely changed anything. The
road tyre only reaches its peak cornering force at **8.6° of slip**, so a car
cornering hard at 140 km/h sits nine or ten degrees sideways even while it is
gripping perfectly well, and that reads as a slide.

So both player cars carry a `highSpeedTyre` in their spec: from 72 km/h, fully
by 150, the lateral curve stiffens (the limit arrives at a smaller slip angle,
so the car points where it is going) and grip rises a little. Below 72 km/h
nothing changes, so a handbrake turn is still yours. It had to be weighted to
the rear — on the Stiletto, with 58% of its weight at the back, stiffening or
adding grip evenly made the nose bite harder than the tail could follow, and it
spun at 140 km/h in every even configuration tried.

Full lock held for two seconds, throttle holding the speed — body slip, mean and
worst:

| | before | after |
|---|---|---|
| Runner, 140 km/h | 11.2° / 17.4° | **1.6° / 3.3°** |
| Runner, 180 km/h | 10.5° / 15.5° | **1.0° / 2.2°** |
| Stiletto, 140 km/h | 7.4° / 12.6° | **1.7° / 6.0°** |
| Stiletto, 180 km/h | 9.1° / 17.1° | **1.1° / 3.6°** |

Peak steady cornering grip (`tests/gripsweep.js`): the Runner is unchanged at
60 km/h (1.28 g) and goes from 1.29 g to 1.40 g at 120 and 1.50 g at 170; the
Stiletto is unchanged at 60 km/h (1.51 g) and goes from 1.58 g to 1.89 g at 120
and 1.62 g to 2.02 g at 170. The police cars do not have it.

#### Too much, on the Stiletto

*"The really fast car seems to have too much grip, especially at high speeds.
You can steer full lock and it will still remain stable."* It could. Its
high-speed grip had been weighted so hard to the rear — ×1.40 grip and ×2.4
stiffness at the back against ×1.16 and ×1.4 at the front — that the tail could
never let go. Held at full lock at any speed, the front tyres gave up first and
the car simply ran wide at up to 2 g with the body pointing dead straight:
under a degree of slip. A keyboard is always at full lock when it steers, so
that was every high-speed corner.

Now the fronts are only a little stiffer and grippier than the rears at speed
(×1.2 and ×1.05 stiffness, ×1.05 and ×0.97 grip), downforce is 0.60 m² instead
of 0.95, and overall grip is down a touch (`gripScale` 1.18 → 1.12). Held at
full lock above about 140 km/h the tail comes round and the car sheds speed;
let go and it is straight again within a fraction of a second. It does not spin
and it does not lift a wheel (`tests/rollover.js`), and below about 130 km/h it
is still planted — under 3° of slip at full lock.

Full lock held for two seconds, throttle holding the speed (`tests/highspeed.js`):

| Stiletto | before | after |
|---|---|---|
| 140 km/h | 0.3° / 0.9° slip, 1.61 g | **3.3° / 7.0°, 1.41 g** |
| 180 km/h | 0.4° / 0.8°, 1.80 g, down to 166 km/h | **6.9° / 14.2°, 1.43 g, down to 155** |
| 220 km/h | 0.6° / 1.2°, 1.96 g | **8.3° / 15.4°, 1.46 g** |
| 180 km/h, off the throttle | 0.6° / 0.9°, 2.03 g | **10.2° / 17.0°, 1.52 g** |
| steady grip, 60 / 120 / 170 km/h | 1.57 / 1.77 / 1.91 g | **1.50 / 1.58 / 1.64 g** |

Still the grippiest thing on the road — the Runner does 1.28 / 1.40 / 1.50 g —
and acceleration and top speed are unchanged.

### Keeping the Stiletto on its wheels

That extra grip put the Stiletto on its roof. The Stiletto figures above were
partly measured on a car already rolling: `tests/rollover.js` holds full lock
from a straight line, slaloms, and slides the car sideways into a 14 cm kerb,
and with that tuning the Stiletto went over on full lock at every speed from
100 km/h up, and in a 160 km/h slalom. The Runner never did.

The cause was where cornering force went into the car. Each tyre's sideways
force was applied at the contact patch, on the road, half a metre below the
centre of mass. On a real car the suspension links carry that force into the
body at the *roll centre*, well above the road, and only the height from there
to the centre of mass tries to roll it. Applied at the road, the Stiletto's
tipping point worked out at about 1.7 g, and at speed its tyres could do 2. Its
inside wheels were already lifting on full lock at 60 km/h, before the
high-speed grip existed; the grip only pushed it the rest of the way.

So a car's suspension now has a `rollCentre`, the height at which cornering
force enters the body. It is 0 — the road, unchanged — for every car except the
Stiletto, which has 18 cm. Longitudinal force still goes in at the road, where
dive under braking and squat under power come from.

| Stiletto | before | after |
|---|---|---|
| full lock, 100–220 km/h | **rolled over** every time | 1.7–2.2° of roll, all four wheels down |
| slalom, 80–200 km/h | rolled at 160; a wheel in the air for up to 3 s | 1.6–2.3°, all four wheels down |
| sideways into a kerb at 90 km/h | 5.0–5.4°, a wheel up for 0.15 s | 4.7–5.1°, 0.1 s |
| full lock at 130 km/h (`tests/stability.js`) | ended on its roof at 47 km/h | 1.80 g, 0.4° of slip, held |
| steady grip at 60 / 120 / 170 km/h | 1.51 / 1.89 / 2.02 g | 1.57 / 1.77 / 1.91 g |

The old 2.02 g at 170 km/h was being reached on two wheels. Full lock held at
speed (`tests/highspeed.js`) now gives 1.62–1.66 g at under 1° of slip, where
before it gave 0.7–1.0 g because the car was on its way over.

### The bodywork

The saloons are mostly flat panels, which tapered boxes suit. This car is all
curves along its length — a nose that rises into the wings, a roof that falls
away into the engine cover, haunches that swell over the rear wheels — and
stacking boxes to fake that gives a car made of steps. So it is lofted:
`MeshBuilder.addLoft` skins a series of cross-sections, mirrored about the
centreline, with a colour per edge and per run so one loft carries screen,
roof, buttresses and engine cover.

Two things were wrong in the first version and are worth recording:

* **Arches cut as notches.** Two sections a millimetre apart make a vertical
  step, which is a fine way to open an arch and a bad one to shape it: a square
  cut-out the length of the opening read as a black box round every wheel. The
  underside now follows a circle about the hub, 60 mm clear of the tyre.
* **One dark core the length of the car**, to stop you seeing through the
  arches, stood up through the bonnet near the nose where the bodywork is
  lower. One per arch, no taller than the underside over the wheel.

Winding comes from construction rather than from guessing which way is out: a
heuristic about the loft's axis gets the steeply raked faces of a nose wrong,
and a wrongly wound face on a single-sided material is simply a hole.

The body is placed on the axles, not centred on the centre of mass — with 58%
of the weight at the back, a body centred on it would have had a stubby nose
and a tail a metre and a half long — so the collider takes a matching
`colliderZ`. Wheels are instanced from one tyre and scaled per car, with wider
rears on this one. The engine note fires six times a revolution rather than
four, and the recording underneath it is pitched to match.

## Bringing in a model

Every car here is generated geometry, and does not have to be. Drop a `.glb`
into `resources/models` and it replaces the body of one kind of car —
`police-suv.glb` takes the police SUV; other kinds are a line in `CAR_MODELS`
(`src/game/carmodel.js`). With no file there, nothing changes, which is the
normal case: a missing model is not an error.

What stays the game's, whatever the file contains:

* **The collider**, always `spec.dims` for that kind of car. The model is
  fitted to it, not the other way round, so the thing you see and the thing you
  hit are the same size.
* **The wheels** — one shared instanced mesh the physics spins and steers, so
  any wheels in the file (anything named `wheel`, `tyre`, `rim`…) are dropped.
* **The flashing lights**, instanced boxes placed each frame at body-local
  offsets. The model can keep its own light bar as unlit plastic and the
  flashers sit on top of it.

**Fitting is done by the model's own wheels.** The game knows exactly where it
will put this car's wheels — the spec's wheelbase and weight split fix the
axles, and the suspension's static sag fixes the height (`wheelLayout`, which
agrees with a car parked in the game to a centimetre). So a model that comes
with four wheels is scaled until its wheelbase is the game's, slid until its
axles are the game's, and stood on its own tyres; then its wheels are thrown
away, and the game's land exactly in the arches the modeller cut.

The first fit matched the old generated body's bounding box instead, lining up
lowest points. That happened to look right on the SUV and was plainly wrong on
the patrol car, whose sills ended up two centimetres off the road with the
wheels half-buried in the flanks. By its wheels, the patrol car comes out at a
scale of exactly 1.00 and 4.92 m long — the modeller hit the brief — with the
sills 24 cm up. A model with no wheels in it still falls back to the box fit:
right size, right place, arches not guaranteed. What neither can infer is a car
modelled facing backwards — that is `yaw` in the table — or a light bar in an
unusual place, which is `lamps`.

The awkward one is livery (your SUV has its markings baked in already, which is
exactly right). Marked cars are painted from a texture atlas keyed to
UVs the geometry builder generates, and an imported model arrives with its own,
so its markings have to be baked into its own texture. There is a per-car cost
argument too: at five stars there may be thirty police cars on screen and they
are all this model, so one material and 5–15k triangles is the budget. See
`resources/models/README.md`, and `tests/carmodel.js` for the fitting test.

## Police livery

Marked cars carry a full modern British livery, and like everything else in the
project it is generated at runtime rather than shipped as an image. `livery.js`
paints one 1024 × 1024 canvas holding five panels and uploads it once:

| Panel | Where it goes |
|---|---|
| Battenburg the length of the car, with **POLICE** on a plate in the middle | both flanks, nose to tail |
| **POLICE** reversed | bonnet — so it reads in the mirror of the car in front, which is the whole reason forces do it |
| Red and yellow chevrons | tailgate |
| Unit number | roof |
| Battenburg with **POLICE** over it, door-sized | the armoured van, above the windscreen |

*"What I really want is some good-looking police cars."* The battenburg used to
cover one door, the light bar was a slim strip, and the push bar hid the
headlamps. Now the checks run the whole flank, the light bar is full-width with
seven lens modules and clear end caps, and every flashing lamp has a soft halo
round it (additive points in `LightBars`, one draw per colour however many
cars), which is what makes a lit lamp read as a light rather than a coloured
brick on the roof. The kit — bar, battenburg, chevrons, roof number, push bar
and strobes — is one function, `addPoliceKit` in `bodies.js`, laid out from a
handful of measurements of whichever body it is going on, so every police
vehicle wears it the same way and the flashers follow its bar.

The bodywork stays vertex-coloured and the decals are textured quads; both live
in one geometry with a material group each, so a police vehicle is two draw
calls rather than a separate mesh per marking.

### The fleet

| | from | 0–100 | top speed | grip | hits to wreck | |
|---|---|---|---|---|---|---|
| Patrol | 0 stars, **gone at 4** | 6.4 s | 230 km/h | — | — | the saloon everything starts with |
| **SUV** | 2 stars | 7.5 s | 230 km/h | 1.25 g | 17 | tall, heavy, four-wheel drive, best on grass |
| Interceptor | 3 stars | 5.9 s | 241 km/h | — | — | more engine than the patrol car |
| Unmarked | — | 5.5 s | 247 km/h | — | — | the quickest thing they have; not currently fielded |
| **Armoured van** | 5 stars | 10.5 s | 167 km/h | 0.96 g | 67 | one at a time, rarely, and there to be in the way |

**Four stars and up is interceptors and SUVs** — about 55/45 in pursuit and
45/55 on roadblocks, where the wider SUV makes the better wall — with the
occasional van at five. *"When it gets to wanted level four and five, can you
make it so patrol cars stop spawning... just interceptor cars and SUVs."* Patrol
cars still out when the heat rises are stood down one at a time, furthest first
and only where you cannot see it happen, and the gap each leaves is filled from
the higher tiers. Measured, a two-star chase of five patrol cars and one SUV was,
fifteen seconds after going to five stars, seven SUVs, five interceptors, a van
and two patrol cars — the two that stayed were close behind the car the whole
time, where standing them down would have been visible.

The SUV and the van are new bodies (`bodies.js`), built like the Stiletto from
lofted cross-sections with round wheel arches rather than stacked boxes, with
heights worked out above the ground: a tall vehicle on long springs sits a very
different distance above its centre of mass than a saloon does. The SUV is a
square-shouldered modern 4x4 with the band along its doors above the arches;
the van is a high-roofed panel van with mesh over the windscreen, barred
windows, a second light bar facing backwards and a blue stripe along the box.
Both take cornering force in above the road (`rollCentre`), and neither lifts a
wheel at full lock or in a slalom at any speed in `tests/rollover.js`. SUVs make
up about a quarter of the cars at two stars and more above, and stand in
roadblocks from three; the van is one car in seven at five stars, never two.

## Sound

Everything is synthesised with WebAudio except two things, which are recorded
loops: the engine, with a synthesised layer underneath it, and the helicopter
rotor.

### The rotor

A helicopter is the one thing oscillators could not fake. The drone is easy
and the *beat* is not — a blade slapping the air a few times a second over a
turbine whine — and without it the aircraft sounded like a fridge.

`resources/sounds/commons-helicopter-over-a-lake.ogg` is 28 s of a helicopter
passing overhead, **public domain**, from Wikimedia Commons. The loop point
was measured rather than chosen: walking the whole file in quarter-second
windows looking for the two seconds whose level varies least puts it at
11.75 s, and the seam there closes to within 0.008 of full scale, so it does
not click. Two other candidates were downloaded and one was dropped for being
too distant to use — a peak level a third of this one's, which is a recording
of a quiet afternoon with a helicopter somewhere in it.

Pitch and volume follow the rotor rather than the throttle, so a start winds
up and a shutdown winds down, and the whole car note — engine, gearbox, tyres,
wind — is silenced for a player who is flying. A helicopter with a V8 idling
inside it is worse than silence.

### The engine

The supplied recording (`resources/sounds/freesound_community-engine-61234.mp3`)
was analysed before being used, and it turned out to be 31.75 s of **steady
idle** — a constant 50 Hz fundamental with no rev sweep anywhere in it. That
rules out the usual approach of slicing a recording into rev bands and
crossfading between them: there are no bands to slice. So it is used the only
way a single steady loop can be, pitch-shifted, with two things done to stop
that sounding like a tape being spooled:

* **Compressed pitch mapping.** Playback rate follows `(rpm / 750) ^ 0.62`
  rather than the literal ratio, so 750–7000 rpm maps to 1.08×–3.96× instead of
  1×–9.3×. A literal mapping is correct and sounds absurd — chipmunk at the top
  end — because pitching a recording up drags its formants and its noise floor
  up with it.
* **A synthesised sub underneath**, which does run at the true firing
  frequency. The loop supplies the texture and the sub supplies the weight, so
  the note keeps its bottom end at high revs even though the sample has been
  pitched well above where it was recorded.

The loop points are chosen inside the steady middle of the file and crossfaded
— material from past the loop end is faded back over its start — so there is no
click at the seam.

Underneath, and on its own if the sample fails to load, is the synthesised
engine. Three plain oscillators through a lowpass sound like a synth drone. A real
exhaust is a train of pressure pulses pushed through a resonant pipe, so the
engine is built the same way:

* a custom `PeriodicWave` whose harmonic series is shaped like an exhaust pulse
  — gentle rolloff with the odd harmonics favoured — rather than a sawtooth,
* a **half-order sub**, the weight a big V8 gets from firing unevenly across its
  two banks,
* **two banks a few cents apart**, beating against each other so the note has a
  lump in it instead of being a dead steady tone,
* a **waveshaper** path crossfaded in with throttle, because an engine under
  load is not merely louder, it is dirtier,
* a **resonant peak tracking the firing frequency**, standing in for the pipe,
* a slow burble on the level at idle that dies away as the revs rise.

Everything is locked to the firing frequency (`rpm / 60 × cylinders / 2`), so
the whole note moves as one. Measured by rendering the graph offline and
analysing the spectrum:

| rpm | throttle | peak | centroid | energy below 160 Hz |
|---|---|---|---|---|
| 850 | idle | 29 Hz | 107 Hz | **79%** |
| 2000 | 0.5 | 269 Hz | 258 Hz | 56% |
| 3500 | 0.8 | 232 Hz | 297 Hz | 45% |
| 5200 | 1.0 | 172 Hz | 434 Hz | 12% |
| 6900 | 1.0 | 232 Hz | 833 Hz | 8% |

Deep and dominated by low frequencies at idle; the centroid climbs steadily with
revs as the filter and the waveshaper open up. Every peak lands on a real
component of the note — the sub, the firing frequency, or its second harmonic.

### Tyre scrub

The squeal layer only starts once a wheel is properly sliding -- past 0.45 of
saturation -- which is a drift or a locked brake, not a corner. A tyre
complains long before that, as soon as it is asked to carry a slip angle, so
scrub has its own voice: lower and broader than the squeal, a growl rather than
a shriek, driven by the worst lateral slip angle any grounded wheel is holding
and scaled by speed. The two layer rather than compete.

Measured through a steering sweep at a steady 60 km/h:

| steering | worst slip | scrub | slide |
|---|---|---|---|
| 0.15 | 0.8 deg | silent | silent |
| 0.35 | 2.4 deg | just audible | silent |
| 0.60 | 5.7 deg | rising | starting |
| 1.00 | 15.1 deg | full | full |

### The police radio

Every line that reaches the HUD also goes out over the net. `Game.radio` is the
single choke point for every call site, so the audio hangs off that and the two
can never drift apart.

**The voice actually speaks.** It used to be synthesised: a buzz through two
formant filters, stepped to a different vowel once a syllable, meant to read as
speech without ever saying anything. It did not read as speech — the verdict
was *"it just makes a really weird noise, it's not even speech"* — and that is
fair: nonsense syllables are uncanny in exactly the way a real voice is not.
So the line is now read out by the browser's own speech engine, rewritten
first into something a person would say (`speakable`): "U3" becomes "Unit 3",
"PIT" is a word rather than three letters, a slash between two roads is "and",
and dashes are pauses.

Voices are chosen from whatever the machine has (`pickVoices`): English only,
British first, local voices ahead of ordinary network ones — a network voice
can lag behind the HUD or not arrive at all offline. Control is a female voice
where there is one, units a male one, air support a third; on this machine that
is Hazel, George and Susan. With no English voice at all, a call is just the
key going down and coming up again.

**Picking a different voice.** Windows has one British man, George, and he is
the quiet one (see "The engine sits under the radio"): even after the mix was
ducked hard under him, *"I still can't hear them very well."* No game can make a
speech voice louder than full volume, so the menu now has a **Radio voices**
row under the maps: Control, Units and Air support each get a list of every
English voice the browser has, with a play button, and choosing one reads out a
sample line at the rate and pitch that speaker uses in a chase. The choice is
remembered, and a voice that has since gone from the machine falls back to the
automatic pick. Which voices are on the list is down to the browser: Chrome and
Vivaldi on Windows show the Windows voices, and more can be added under
*Settings › Time & language › Speech*; Edge also has Microsoft's natural
voices — Ryan and Thomas among the men — which are both louder and far clearer.
Those are now picked automatically when they are there, ahead of the local
voices, since the reason for preferring local voices was a line arriving late
and a natural voice starts quickly enough.

The speech engine plays outside Web Audio, so it cannot go through the radio
channel's filters. What makes it sound like a radio is everything around it:
the PTT click before, a faint open-carrier hiss underneath (and the rotor for
India 99), and the squelch crash after. The channel is held for as long as the
engine is actually speaking — nobody can know in advance how long a line takes
to say — with a timeout in case an engine never reports the end.

Three things had to be measured rather than guessed:

* **Speed.** At its default rate a Windows voice took 6.8 s over *"Control,
  reports of a vehicle driving dangerously, all units respond"* — about half
  the pace of real radio traffic — and every call behind it went stale
  waiting. Rate does not scale linearly on those voices either: 1.3 only took
  that line to 6.1 s, 2.1 to 4.9 s. So the rates are 1.8 to 2.1 — but only for
  the Windows desktop voices. Every other engine takes the rate at its word,
  and on a phone 2.0 really was double speed: *"the voices say the stuff way
  too fast"*. A phone's own voices report themselves as local, which is what
  used to earn the full rate, so `rateFor` now asks what the engine is — a
  local `Microsoft` voice that is not a natural one — and gives everything else
  the gentle version, about 1.25 to 1.35.
* **Staleness.** A call that has waited more than ten seconds is about
  something that has already happened — "PIT authorised" after the PIT — and is
  dropped rather than read out late.
* **Traffic.** The intercept solver re-picks junctions every second, and every
  unit announced every change: once calls took real time to say, *"U2 — cut
  them off at the roundabout, 4s"* was sixty lines a minute and more than half
  of everything on the net. A unit now says it is going to cut them off when it
  takes the job, and again only twenty seconds later.

A priority call from Control opens with a short attention beep, at most once
every 24 s. One transmission at a time: two units never talk over each other on
a real net, and it is the queueing that makes it sound like a net rather than a
soundboard. Muting cancels the speech directly, since it does not go through the
master volume, and so does leaving the page — speech otherwise carries on
through a reload, into the menu.

### What the police say

The dispatcher only ever spoke when it made a decision, so for most of a chase
the net was silent and nothing on it told you what they could see.
`game/commentary.js` watches the chase and reports it, the way a real pursuit
does — it never decides anything:

| When | Who | Says, for example |
|---|---|---|
| a unit takes the lead | the unit | *"Unit 2, primary, behind an orange sports car, southbound."* |
| a second unit is on you | the unit | *"Unit 1, backing up Unit 2."* |
| every 22–30 s while they can see you | primary | *"Unit 1, coming up to Eighth Street and Ashcroft Road, 80."* — or *motorway, northbound*, *they're slowing*, *losing ground* |
| through a red light, mid-chase | whoever saw it | *"…through a red at Sixth Street and Bright Lane."* |
| through a red light **in front of a patrol car**, no chase | the patrol car | *"U1, a blue-grey coupe just ran the red at Market Place and The Shambles. Going after it."* — and that starts the chase |
| off the road | primary | *"…they've left the road."* |
| you hit something, or ram a unit | primary, or the unit | *"…they've hit something, still mobile."* / *"…they've rammed us!"* |
| a police car is wrecked | the unit | *"…we're out, car's disabled."* |
| the wanted level rises | Control | pursuit authorised → tactical contact → authorised to box → critical incident |
| they lose sight | last primary, then Control | *"…lost visual, last seen eastbound on Sixth Street."* / *"all units, last seen on Carrick Road. Search the area."* |
| still searching | Control | *"any units, anything on that vehicle?"* |
| they find you again | the spotter | *"…eyes on! northbound on Faraday Road."* |
| air support has you in the light | India 99 | *"we have them, northbound. I'll commentate"*, then its own running commentary |
| you are pinned | nearest unit | *"they're stopped! Moving in."* → *"blocked in, going to the driver."* — or *"they've pushed free!"* |
| arrested | the unit, then Control | *"one detained"* → *"received. All units, stand down."* |

**Running a red light starts a chase** if a police car saw it. `Game._checkRedLight`
counts a red as run when the car is within nine metres of a signalised junction,
still above 30 km/h, with its own approach on red; the witness is the nearest
working police car within 120 m that has a line of sight — not the dispatcher's
shared knowledge, which at zero heat only reaches about 70 m, far less than a
patrol car sitting at a junction can see across. `tests/redlight.js` pins a
light on red and drives through it three ways: watched with no chase (heat 0 →
1, the witness line, then Control), unwatched (nothing), and mid-chase (the
primary reports it).

**Nothing says the same thing twice.** Every line on the net — commentary,
dispatcher, roadblocks, air support — comes from a set of wordings
(`game/phrases.js`), and a set will not reuse a wording until most of the
others have had a turn. On top of that `Game.radio` drops any sentence that went
out word for word in the last 45 seconds of game time. A search used to say
"still no further sighting, keep looking" three times in a row; the scripted
two-minute chase in `tests/commentary.js` now has no exact repeats at all.
Patrol cars coming on duty say so — *"U2, show me on duty"* — rather than that
they are responding to a chase that does not exist; only once there is a chase
does a new car say it is on its way.

Primary has hysteresis, so two cars trading places a length apart do not hand
it back and forth. And once you are arrested nothing else gets on the net:
before, units kept announcing intercepts after Control had stood everybody down.

**Less of it, and never late.** The net used to be talking almost all the time,
and a call could reach the speaker ten or fifteen seconds after the thing it
described — "PIT authorised" read out after the car had already spun. Nothing
could be dropped once queued, and every line took five seconds to say. Now:

* **Lines are short.** Radio traffic is clipped: *"U2, PIT authorised."*, not
  *"U2, tactical contact authorised, go when ready."* Nearly every wording was
  cut, most by half. Timed on this machine's voices, a line costs about 1.6 s
  of clicks and chirps plus one second per 16–19 characters, so length is
  airtime.
* **Routine lines only go out into a gap.** Commentary, units en route, units
  going for an intercept need two seconds of silence on the net, and at least
  12 s since the last routine line from anyone. With no gap they are not queued
  — they wait, unsaid and unspent, for the next one. The primary's running
  commentary is every 22–30 s rather than 11–15; secondary, off-road, crashes,
  air support and the search all have longer cooldowns; box calls, PIT calls
  and rolling blocks are each limited to one every 20–40 s whoever makes them.
* **A call that waits too long is dropped.** 4.5 s for a priority call, 3 s for
  anything else — about one line's worth. A newer call of the same kind replaces
  a waiting one, and the most important waiting call goes first (the arrest,
  then priority calls, then the rest).
* **Urgent calls cut routine ones off.** A priority call arriving while
  commentary is being read out stops it mid-sentence (key-up crash and all) and
  goes straight out.
* **The helicopter no longer flaps.** It launches at five stars but only goes
  home below four: heat hovering at five had it launch, stand down and launch
  again inside twenty seconds, with a call each time.

`tests/commentary.js` measures this on what would actually be *heard*: it runs
the game's real radio queue on a simulated clock, holding each line on the air
for as long as the voice takes to say it. `__runCommentary('scripted')` packs
every phase of a chase into two minutes; `__runCommentary('natural', 180)`
leaves the police to find and chase the car on their own. The same test on the
previous commit and on this one:

| | lines aired | channel busy | wait for the channel (median / worst) |
|---|---|---|---|
| scripted 130 s, before | 27 (12.8 a minute) | 97% | 7.9 s / 19.2 s |
| scripted 130 s, after | 26 (11.8 a minute) | 77% | 0.0 s / 5.9 s |
| natural 180 s, before | 33 (11.0 a minute) | 85% | 4.4 s / 14.2 s |
| natural 180 s, after | 25 (8.3 a minute) | 52% | 0.0 s / 3.6 s |

The scripted run's worst case is the closing "all units, stand down" after an
arrest, which is allowed to wait; nothing else in it waited more than 3.8 s.
The scripted run barely airs fewer lines because it is built to be saturated —
four escalations in seventy seconds — and shorter lines mean more of them fit;
what changes is that they go out when they are true. Before, the game tried to
say 73 lines in it and 118 in the natural run, and the queue read out whatever
it could hold however late it was; now it tries 33 in each and drops the ones
that miss their moment.

`tests/radio.js` measures what can be measured: the channel (white noise in,
0.1% below 300 Hz, 88% between 300 Hz and 3 kHz), the key-up crash against the
opening click (3.1×), what every line becomes when read aloud, the voice choice
on this machine and on lists it does not have, and — live, through the real
speech engine — three priority calls made at once (the first two spoken one at
a time, the third dropped for waiting too long), a routine line cut off by an
urgent one, and silence on mute.

### The signalling

A real digital net wraps every call in machine noise, and it is a lot of the
character. Around each transmission:

* **Control** opens with a short data burst — frequency-shift keying between
  1200 and 1800 Hz a few milliseconds a bit, with runs of the same bit rather
  than a steady alternation, which is what makes it a "brrrp" rather than a
  beep — and sends another as it lets go. Priority calls get the attention beep
  first, now as often as every nine seconds rather than twenty-four.
* **A unit** gets three quick talk-permit chirps before it can speak, a couple
  of pops of static while it does, and a rising roger beep as it lets go.
* **Between calls** the channel is not silent: every 14 to 32 seconds, if it is
  clear, somebody keys up and says nothing, a terminal sends a status burst, or
  a stray roger beep comes through.

All of it goes through the radio channel. Measured against the key-up crash,
which stays the loudest moment of a call: data burst 0.52×, talk-permit chirps
0.42×, roger beep 0.48×, attention beep 0.83×, crackle 0.30×.

### No recorded chatter

For a while two recordings of real police radio traffic played in the gaps
between calls, and stood in for the voice on a machine with no speech engine.
They were taken out on request, files and all. The net between calls is back to
what the game makes itself — somebody keying up and thinking better of it, a
status burst, a distant roger beep (`_pumpNetNoise`) — and with no English
voice a call is now just the key going down and up with nothing readable in
between.

### The siren

It has to be recognisable as a siren, and the first one was not. A square wave
swept slowly over a narrow interval, muffled by a fixed lowpass well below its
own harmonics, played quietly behind an engine: the report from the other side
of the screen was *"a weird sound, almost music, I don't know what it is"* —
which is exactly what it was.

What makes the real thing identifiable is a bright, harmonically rich tone
through a resonant horn sweeping a wide interval, and a *pattern* that carries
meaning. So: sawtooth for the harmonics, a second voice a fifth above and three
cents out so the pair beats the way two real horns do, and a bandpass riding an
octave above the fundamental — which stops the sweep sounding like a filter
opening and starts it sounding like a horn. Then **wail** while they are working
their way towards you, 640–1540 Hz over three seconds; **yelp** inside 55 m,
the same interval in a third of a second. The switch is information: the pattern
changing is how you know the car behind has closed without taking your eyes off
the road.

`tests/siren.js` records what the oscillators are *asked* for, rather than
reading the nodes back — `setTargetAtTime` is an exponential approach on the
audio clock, which does not advance between synchronous calls, so sampling the
node reports a sweep that never leaves its starting note:

| | |
|---|---|
| wail | 640–1540 Hz, 3.00 s cycle |
| yelp, inside 55 m | 640–1540 Hz, 0.33 s cycle |
| second voice | 1.502 × the fundamental |
| horn | 1.90 × the fundamental |
| level at 20 / 60 / 120 m | 0.060 / 0.035 / 0.010 |
| beyond 190 m | silent |

The radio's attention signal got the same treatment for the same reason. Two
sine notes a fifth apart, a fifth of a second each, is a real paging convention
and at game volume it reads as a little tune playing every time the net opens.
One short square beep through the channel's own band limiting belongs to a
radio instead. And the synthetic speech now *slides* between syllables: a 13%
stress on top of a 12% spread is three semitones held flat, and discrete
intervals held steady is the definition of a melody, which is why the radio
sounded like it was singing.

### Everything else

Intake roar that swells with revs, narrow-band tyre squeal driven by the worst
wheel's slip, wind noise from road speed, and one-shot impact thuds. A gentle
limiter sits on the output: engine at full chat, siren alongside and a collision
thud all land together often enough that without one the mix clips exactly when
it matters. Worst case measured at 0.53 peak — no clipping.

### The engine sits under the radio

The engine was the loudest thing in the mix and talked over the calls. It is
halved (`ENGINE_VOLUME`, intake roar included), and it ducks by a further 45%
while a call is being spoken — easing down over a fraction of a second and back
up over about a second. The ducking is the only way to make the voices louder
than they are: the speech engine plays outside Web Audio and is already at its
maximum volume of 1.

Measured at the master bus, Stiletto, RMS:

| | before | after |
|---|---|---|
| idle | 0.020 | 0.010 |
| cruising, 4 000 rpm | 0.042 | 0.022 |
| flat out, 7 500 rpm | 0.077 | 0.036 |
| flat out, during a call | 0.077 | **0.022** |

**The male voice needed more.** It was the one that was hard to hear, and
rendering the same sentence through the Windows speech engine Chrome uses
showed why: Hazel came out at −16.5 dBFS, Susan at −15.6, and George at
−23.5 — seven or eight dB quieter before the game touches it. Nothing can
raise a speech voice above full volume, so the duck is per speaker instead: the
mix drops 5.4 dB under Control and 11.8 dB under a unit, and the siren, tyres
and wind now go down with the engine, since the siren sweeps straight through
the band speech lives in and is loudest exactly when a nearby unit is talking.
The unit voice is also a touch slower and brighter (rate 1.8, pitch 1.08):
George is the fastest of the three at his default rate, and at 2.3 he was the
hardest to follow as well as the quietest. Measured flat out with a siren 40 m
away: 0.043 RMS with no call, 0.023 under Control, 0.011 under a unit.

The radio log that used to sit in the bottom right corner is hidden, since
everything on it is now spoken. It is still written to, so deleting one
`display: none` in `index.html` brings it back.

## Night and rain

Picked on the menu with two switches under the cars — **DAY / NIGHT** and
**DRY / RAIN** — and remembered for next time (`src/game/weather.js`).

**Night.** A dark sky and short fog, moonlight in place of the sun, and lights
that mean something. Your car throws a real headlight beam down the road ahead
(one spotlight, no shadows); every car on the road has glowing head and tail
lamps; every street lamp has a halo and a pool of light on the ground under it,
and goes out if you knock it over; the police light bars glow twice as big and
the helicopter's searchlight is much brighter — so the police are much easier
to see coming, and the light on you is much easier to see as well.

**Rain.** Rain falling round the camera — streaks fixed in the world and
wrapped into a box that follows you, so they fall straight past rather than
travelling with the car — a grey sky, closer fog, darker wet roads, the sound
of it, and **20% less grip** for every car on every surface. The police drivers
plan their braking on the same wet grip (`Vehicle.surfaceMu`), so they find it
as hard as you do.

Everything that glows is additive points or instanced quads: one draw per kind
of light however many there are. A real light per street lamp would be hundreds
of lights, and nothing — least of all a phone — would draw that.

## Score

A run lasts until you are arrested. Getting away does not end it — the town
carries on and so does the score — so the way to a big number is to keep
getting chased and keep getting away. The score sits under the wanted stars,
each bonus rises out from under it as it lands, and the arrest screen says what
the run was worth and whether it is a new best.

| | points |
|---|---|
| every second with the police after you | 5 / 10 / 20 / 35 / 60 at one to five stars |
| getting away | 400 × the most stars that chase reached |
| getting past a roadblock | 300 |
| a police car wrecked while you were close by | 250 |
| a near miss — a police car past you at speed, close enough to touch, no contact | 100 |

So surviving at five stars is worth twelve times surviving at one, and a
five-star escape is worth 2 000 on its own. The best ten runs are kept in the
browser (`localStorage`, `pc.scores`) with the car, the map, how long the run
lasted and the most stars it reached, and the top five are on the menu
(`src/game/score.js`). Checked by driving a chase by hand: 12 s at four stars
and an escape came to 2 020, five more seconds at two stars to 2 069, and the
arrest saved it as a new best and cleared the score for the next run.

## The maps

Three, chosen from the menu at startup. Press **M** in game to come back and
switch. Wexbury and Haldon Vale are 2 × 2 km, Ashfield City 3 × 3 km, all
generated from authored layout rules with a fixed seed, so each is identical
every run.

### Ashfield City — big city, river, hills

Rebuilt (world/citygen.js): "it was the first map we ever made ... it's just the
most boring map in the world." 3 km across (maps.js `half`, world/common.js
`setWorldSize`). A square downtown grid of towers up to 150 m at the middle,
the streets outside it bent and, in the hilly north-west (Ashfield Heights),
curving; two diagonal avenues across it all; a river north to south in a
channel cut below the streets, crossed by bridges, where you are busted if you
go in; suburbs of houses with drives and cul-de-sacs; docks with containers and
cranes on the east bank; a ring **motorway** with slip roads and country roads
beyond. Built on Haldon Vale's terrain (world/terrain.js).

### Wexbury — organic market town

Built the way an English town accreted rather than the way one is planned:

* a medieval core of short crooked lanes around a market square,
* concentric ring lanes at whatever radius the town happened to stop at, joined
  by only about two thirds of the possible radial links — the missing ones are
  the point, because a full spiderweb is as predictable as a grid,
* long A-roads striking out to other towns, wandering as they go,
* post-war estates of crescents and cul-de-sacs hung off them,
* a dual carriageway **bypass** round one side, joined by **roundabouts** rather
  than slip roads, because that is how a bypass joins a town here,
* B-roads between hedgerows out to a village.

Buildings are placed along road *frontages* rather than inside blocks, which is
what produces terraced streets and makes the lanes feel enclosed: shops crowd
the pavement in the centre, terraces run in unbroken rows along the Victorian
streets, detached houses sit back behind gardens further out, and farms are
scattered along the B-roads. Nothing meets at a right angle unless it happens to.

### Haldon Vale — open country, with hills

*"I want you to make the map. The new map ... with hedges, like a kind of
countryside. And with hills, and just make it as good as you can ... quite big
... Make a variety. Make it cool."* (`world/countrygen.js`, `world/terrain.js`)

* **The Ridgeway**, a lane right round the vale at about 800 m, so there is
  always a way round and never only one;
* **two A-roads** across it, crossing in the middle;
* **three villages** -- Haldon St Mary, Little Combe, Ashwell -- each a loop of
  lane round a green, with a church, a pub, cottages crowding the street, a
  street out the far side and pavements;
* **B-roads** from the villages to the Ridgeway and to each other, then
  **single-track lanes** between hedges, with turning loops at their ends;
* **farm tracks** to the farms: a paved yard, a house, a barn open at both ends
  and a Dutch barn that is a roof on posts. You can drive through both;
* **fields** in a patchwork of crops with **hedges** between them, with a
  gateway somewhere along each, and **woods** dense enough to lose someone in;
* **hills** under all of it -- Haldon Beacon (34 m), Coombe Hill, Windy Knoll,
  Long Down -- with wind turbines on the tops so they read from anywhere, and
  a few humpback **crests** on the farm tracks to leave the ground over.

**The ground is a heightfield.** A 4 m grid (`buildHeightGrid`) of the hills,
then flattened where things stand on it: village and farm pads first (first
claim wins), and the roads on a layer of their own, blended by a squared
weight across a 16 m fade so a junction is a blend of its roads rather than
whichever was laid first. Each road's profile is pinned to the level of its
two junctions, held inside a grade cone (`MAX_GRADE` 8%) and smoothed. Wheels
read `sim.heightAt`, and on a hilly map solve their contact along the
suspension ray rather than straight down -- a tilted car's ray landed metres
sideways otherwise, and cars sat on slopes with two wheels in the air. The
heightfield collider (`GROUP.HILL`) is sunk 0.35 m so the bodywork only meets
it when something has really gone wrong, and it is in none of the AI's ray
masks, or a hillside ahead would read as a wall.

**Hedges are solid, and taller to the physics than they look:** drawn about two
metres high, collided six (`HEDGE_SOLID`). The AI's sweeps run level from the
car, and from a car on a slope the line passed over a two-metre hedge further
down: police took the field as open ground and drove into the hedge. On the
first chase rig they spent 85% of their time off the road, at 36 km/h.

**Checked, all scripted** (`tests/data/_check.js`, run in the page): one
connected network, 18.2 km of road over 78 edges, no crossing that is not a
junction, no junction with two roads leaving within 25 degrees of each other,
the steepest stretch 14% (a crest), 300 random routes all found, the median
route 1.47 times the straight line and the 90th percentile 2.02. A sweep down
every road for anything solid standing on it finds nothing. A ten-minute soak
with thirty cars reports nothing. Along the way:

* **Two roads drawn on top of each other**, the thing the other maps have had:
  a new road is refused if it joins two junctions already joined, or leaves a
  junction within 25 degrees of a road already there; and
  `RoadGraph.dropDuplicateEdges` drops any edge whose middle is within 6 m of
  another's (it took 6 out of Wexbury and 1 out of the city as well).
  Splitting an edge at a crossing used to lose its tags; `CARRIED` lists them.
* **Roads up 113% slopes**, from pads blocking the road layer and from the
  grade limiter moving a road's pinned ends. Both fixed; junction patches tried
  in between made it worse and were taken out.
* **Two village greens with an A-road straight across the middle and the
  church standing on it.** The villages were placed blind. A village centre now
  keeps 80 m from any road laid before it (`VILLAGE_CLEAR`), and the church is
  put somewhere on the green clear of every road, or not at all.
* **The ground stopped 200 m short of the edge of the world.** The hills cover
  ±1000 m and the plate you can drive on ±1200; the strip between was drivable
  and not drawn, with the field hedges running on across the sky. The fields
  now carry on to the plate edge and the hedges stop at it.
* **Crests that flipped cars**: made gentler and kept to farm tracks. A crest
  now gives 0.1-0.6 s of air and no flips.

**The police on it.** Hedged country is not town, and three town rules were
wrong here. Keepup.js, 90 km/h ghost, four routes, mean / gap / off the road:

| | mean | behind | off road |
|---|---|---|---|
| first run on the map | 36 km/h | | 85% |
| hedges solid to 6 m, units start on the route | 62 | 248 m | 58% |
| target unseen in the lanes: route down its lane, not at it | 68 | 193 m | 40% |

The last row is `Officer._laneAhead`. With the target out of sight and on a
road, a unit routes to the junction at the far end of the target's own road,
the way it is heading. It used to route to the junction *nearest* the target;
a unit already at that junction got an empty route, and with under 22 m of
route left `_goTo` drives straight at the point -- which here was a car two
hundred metres down the lane, across the fields and through the hedges. The
honest numbers, first batch against first batch on fresh pages: off the road
54% -> 40% at 90 km/h and 40% -> 40% at 150; mean speed and gap about the same
(65 -> 68 km/h, 185 -> 193 m; 150 km/h: 78 -> 76, 493 -> 500 m); light hits up
(4 -> 16 at 90), with nothing wrecked. Kept because staying on the lanes is the
thing the player asked for (*"the police cars don't stick to roads"*), not
because it catches anyone faster. `window.__laneAhead = false` puts the old
routing back. The gap at 150 km/h is still five hundred metres: on single-track
lanes between hedges nobody keeps up with a car doing 150.

### Through the hedges, never on the roof, never under the ground

Four requests at once, after the first play of Haldon Vale.

**Hedges you can drive through.** *"Make it so you can go through hedges, but
it reduces the player's speed slightly. Like, just for a bit, just for a
second."* A hedge's collider no longer collides with anything that drives (its
filter leaves out `GROUP.VEHICLE`), and `Vehicle._hedgeDrag` takes 12% off the
speed over 0.6 s from going in, topped up while still in it -- every car, the
police too. It stays a wall to every sweep, ray and eye: hedges still keep the
police to the lanes and you can still hide behind one. The suspension rays ask
as a car (`RAY_WHEELS`), so they miss the hedge too and a wheel cannot climb
one. A sensor was tried first and dropped: rays here miss sensors, and the
police would have seen through every hedge on the map. Measured through one at
120 km/h coasting, three seconds on: 75 km/h without the hedge, 58 with (the
drag compounds with the coasting). keepup.js on Haldon, 90 km/h: behind
193 -> 177 m, off the road 40 -> 31%, with it 13 -> 42%, hits 16 -> 8.

**Police cars that do not roll over.** *"Make it so the police find it much
harder to flip themselves ... quite unlikely for the police to like flip
themselves."* `Vehicle._guardFlip`, the same kind of cheat as `_guardSpin`:
past 23 degrees of tilt a police car may not rotate further over and is turned
back toward upright, faster the further over it is. Under that nothing is
touched, so it still leans, banks and pitches like a car. Kicked into a roll on
the ground (six cases, roll 3-10 rad/s, pitch up to 4): three of six ended on
the roof or the side without it, none with it. `window.__noFlip = false` turns
it off.

**Less damage from landings.** *"Make sure police cars and players take less
damage from like big jumps and stuff."* A landing's vertical stop now counts at
35% (`LANDING_SHARE`) toward the impact; sideways and along count in full, so
landing into something is still a crash. The player's car dropped flat:
3 m 5.3% -> 0%, 6 m 10.6% -> 1.5%, 10 m 14.9% -> 3.0%. `window.__landingShare`
sets it for rigs. With the flip guard, keepup.js at 150 km/h: wrecked 1 -> 0,
worst damage 1.00 -> 0.53.

**The camera never goes into the ground.** *"The camera sometimes phases into
the ground when you're going to different camera views. You need to make sure
it never ever phases into the ground."* Nothing in the camera knew where the
ground was: changing view it springs from one seat to the next in a straight
line, and on a hill that line, the cinematic orbit and the chase seat behind a
car climbing all go through the hillside. `ChaseCamera._aboveGround` holds it
0.6 m above the highest ground under it and a metre round it (0.3 m from the
bonnet seat), before and after the shake, and the air camera too. Twelve of
the steepest hillsides, four headings, every view: under the ground in 1892 of
11520 frames and by as much as 8.4 m before; in none after, the lowest 0.65 m.

### Bales to knock about, police across the fields, and no more cliffs

**Bales.** *"The bales, can you make them like cones in the sense that you can
like whack them and kind of hit them around?"* Each round bale is now a loose
90 kg cylinder (`buildBales`), in `GROUP.DEBRIS` with the cones so no AI sweep
sees one, asleep until something touches it, drawn as one instanced mesh that
follows the bodies. Driven into at 80 km/h a bale goes 12-13 m and the car
keeps its speed and takes no damage.

**The police and the hedges.** *"Does their routing system know that you can
go through hedges?"* It did not: a hedge was a wall to every AI sweep, so the
police kept to the lanes while the player cut across the fields. And *"I could
easily lose 1 to level 5"* on this map. Hedges now have their own group,
`GROUP.HEDGE`, which is in the sight mask -- you still cannot be seen through
one -- and in none of the driving masks or the local planner, so the police
drive through them like the player does. The rules that kept units on the
lanes when the target was on one (`_mode 'lanes'`, the grass limit on a direct
line and on `_crossCountry`) were written for hedges nobody could get through,
and are off (`FIELD_RULES`; `window.__fieldRules` puts them back). Three
settings, fresh page each, first batch:

| | force.js near | held on | mean nearest | keepup 90 behind | keepup 150 behind |
|---|---|---|---|---|---|
| A hedges walls to the AI, lane rules on (before) | 30% | 15.0 s | 167 m | 161 m | 394 m |
| B police through hedges, lane rules on | 32% | 16.2 s | 148 m | 127 m | 326 m |
| C police through hedges, lane rules off (kept) | 64% | 26.8 s | 93 m | 120 m | 361 m |

force.js is the whole force against a weaving target at 110 km/h, four 30 s
runs; "near" is the share of the run a unit was within 80 m. C doubles it.
At 150 km/h on keepup C is a little behind B; at 90 it is ahead, and it is the
only one that holds on in the whole-force rig, so it is the one kept.
`sessionStorage 'pc.hedgeWall' = '1'` before loading puts the old hedges back
for a rig.

**Thrown off steep banks.** *"When I drive up a really steep bit ... I almost
seem to go too high ... Or sometimes when I go slowly up it."* A road held to
its 8% grade through the side of a hill cuts into it, and the fade either side
was a fixed 16 m however deep the cut: through Haldon Beacon that left banks of
120% -- fifteen metres up in twelve. Now no bank beside a road or a pad is
steeper than 45% (`BANK_GRADE`): everything that is not road surface or the
flat of a pad is held in a cone of that grade from its neighbours, cut where
too high and filled where too low, then smoothed three passes so the top of a
bank is a curve and not a lip. Steepest ground on the map 120% -> 54%; roads
untouched (`_check.js` gives the same figures). Driven into the eight worst
spots both ways, the highest the car got above its ride height and the
longest in the air:

| | 25 km/h | 60 km/h | 100 km/h |
|---|---|---|---|
| before | 8.07 m, 2.53 s | 9.37 m, 2.52 s | 12.60 m, 3.37 s |
| after | 0.31 m, 0.53 s | 4.06 m, 1.55 s | 4.96 m, 4.33 s |

At 100 km/h you still leave the top of a hill, which is what a hill does.
`sessionStorage 'pc.bankGrade' = '99'` before loading puts the old ground
back.

### Turning round, trees with crowns, and a helicopter you can hit

*"Look for any more bugs ... and imperfections in the routing system ... make
the police better ... And going through tight gaps."* Then: *"make sure that in
multiplayer people can crash into the helicopter like when it's landed. Also,
like with the trees, when I do a small jump, I seem to be able to go through
them if I'm in midair or some trees almost don't seem solid."*

**A route rig.** `tests/routecheck.js` asks `RoadGraph.pathFromPosition` for
600 routes from random places on the roads, pointing either way, exactly as a
unit does, and counts the ones a player would see go wrong: no path, a path
that does not pass the car, a teleport, a U-turn in the middle of the route, a
path that stops short, one off every road, one over 1.5x the graph's own
shortest. On all three maps: no missing paths, no teleports, nothing short or
off the road. What it did find:

**Nobody ever turned round.** A car pointing the wrong way always drove on to
the junction ahead first: to the end of a dead-end farm track and back, or
three hundred metres down the Ridgeway with what it wanted behind it. On
Haldon 44 of 600 routes were over 1.5x the shortest. `pathFromPosition` now
also prices turning round where the car is -- 5 s, plus 0.35 s per m/s to shed
and regain -- and takes it when it saves that. Detours 44 -> 8.

At any speed it cost the chase: a unit at speed turned round for a target that
was only behind it for a moment (keepup.js Haldon 90 km/h: 114 -> 163 m behind;
the whole force held on 15 -> 22 s but sat 139 -> 158 m back). So it is only
offered below 8 m/s (`UTURN_MAX`), to a car setting off or crawling, which is
where the dead ends are. tests/response.js on Haldon, a unit sent 380-650 m
across country from a standstill, twelve trips:

| | reached in 80 s | total time | stuck |
|---|---|---|---|
| on to the next junction | 8 | 757 s | 18 s |
| turning round (kept) | 11 | 581 s | 5 s |

`window.__uTurn = false` turns it off. On the city map it changes nothing: the
blocks are short enough that the junction ahead is always the way round.

*A rig bug found on the way:* response.js spawned its unit at y 0.95, which on
Haldon Vale is inside the hill. Nine trips in twelve "never arrived" -- not the
AI, the car was buried. It now stands the car on the ground.

**Tree crowns are solid.** Every tree in the game was collided as its trunk
alone, a box 1.3 m across and 5.2 m tall, under a crown drawn 5-12 m across
from 2-4 m up. A car on the ground met the trunk; a car in the air went
through the leaves. `addCanopy` gives every tree a second box for the lower
part of its crown, a little inside what is drawn, in its own group
(`GROUP.CANOPY`) that no ray or sweep looks at -- so a wheel does not land on a
tree and the AI does not brake for one -- and never lower than 3 m off the
ground, over the roof of the tallest van, so nothing on the road meets an
invisible bough. Flown at crown height past isolated trees, beside the trunk:
before, through at 67-70 km/h every time; now stopped. weave.js through
Wexbury, crowns on and off: stayed with it 58% / 59%, mean 45 / 43 km/h -- no
cost on the ground.

**Another player's landed helicopter is solid.** The pilot's own game has
always given a landed aircraft a static box (`_parkedCollider`), but everybody
else only drew it, so on their screens it was a picture you drove through.
`Game._netAirParked` gives a remote helicopter the same box once it has sat
still for 0.6 s and takes it away the moment it moves. A car driven at one
stops against it (16% damage at 54 km/h); lifted 5 m, the box is gone.

**Tight gaps.** weave.js (Wexbury, ghost at 110 km/h through the buildings,
eight runs, fresh page): stayed 58%, held on 13.3 s, 137 m back, mean 45 km/h.
One more thing tried, against that: believing itself 70% of its width when
choosing a gap instead of 80% (`squeeze`). Stayed 58%, held on 13.0 s, 165 m
back, 17 hits against 12, mean 41 km/h -- worse, not kept, the same answer the
65% trial gave before. The gaps are where they were; the long list under
"Through the gaps, faster: not yet" still says where the time goes.

### Damage from the hill itself

*"Sometimes when I go up a hill -- and my friend also experiences this -- you
suddenly take a ton of damage. There's something weird when you go up hills."*

The bodywork rests on a heightfield sunk 0.35 m under the drawn ground, as a
backstop under the suspension. Where a slope steepens, or a car comes down on
its nose, the body meets it, and that stop was charged exactly like hitting a
wall: up to 12% at a time with nothing in the way. Now, when everything the
car is touching is ground (`Vehicle._onlyGround`), the hit costs 35% of that
(`GROUND_SHARE`), the same as a landing. A tree, a wall or another car on the
hill is still charged in full.

Driven at the hillsides -- ten of the steepest places, both ways, at 40, 80 and
120 km/h, flat out and not steering -- the damage taken from the ground alone,
summed over the sixty runs: 2.46 before, 0.49 after.

The same runs found a second cause: on a slope a tree's crown hangs lower on
its uphill side, and the crown collider (above) was measured from the foot of
the trunk. A car climbing past met leaves 0.75 times over across the sixty
runs. Crowns are now measured from the highest ground under them: none.

### Trees out of buildings, hedges that bite, and spawning out of everyone's sight

**Trees inside buildings.** *"Mainly on the new map, but on the UK map as well.
Sometimes trees are like inside buildings."* Trees were only ever kept off the
roads. Every building box is now noted as it is made (`addStaticBox` ->
`noteBlock`, 32 m cells), and a tree whose drawn crown would touch one is not
planted (`nearBuilding`), on all three maps. Rapier cannot be asked instead: its
scene queries only see colliders after a step. The list is dropped once the map
is built. Haldon Vale: trunks inside a building 5 -> 0, crowns 8 -> 0.

**Hedges.** *"It doesn't slow down enough ... it should be more of a
punishment. Like, really, I can't notice it."* 12% over 0.6 s -> 40% over 0.8 s
(`HEDGE_LOSS`, `HEDGE_DRAG`), and going in thumps -- camera shake and the
impact sound, `HEDGE_THUMP` -- with no damage. Through one at 100 km/h, 1.5 s
later: 97 km/h past it, 63 through it.

**The red ring, round the subject.** *"Whenever someone is a police officer,
the red circle that appears shouldn't be round them, it should be round the
subject."* The ring is how far the force can see the car it is chasing, so for
a police player it is now drawn round that car (the suspect marker), and not at
all while the suspect is lost.

**The radio blaming the suspect for your ram.** *"If I ram a police car
accidentally, when I'm a police car, it will say 'They've just rammed us' ...
no, that was me."* Commentary read `game.player` as the suspect. It reads
`game.quarry` now, and a police car's knocks are never called as the
suspect's.

**More bales.** *"Can you add a few more bales on the new map? Because I love
them."* Two rows of six in 24 stubble fields: 78 -> 268.

**Police appearing in front of you.** *"I keep on seeing that these guys spawn
right in front of me. A lot of the time when I'm in the police ... only spawn
them when they're out of everyone's line of sight, so they're in the distance
only."* Two things were wrong. The camera test looked at a point 1.2 m above
sea level, which on Haldon Vale's hills is inside the hill: it fell outside the
view and the spot counted as hidden when it was in plain sight. And another
player only counted as watching within 170 m, by distance alone. Now
`Game.seenByAnyone`: on screen here, within 170 m of another player, or in a
clear line from any player's car -- this one's too -- out to 600 m, where
buildings, trees, hedges and the hills themselves hide a spot. Used for every
pursuit spawn, rolling block and block-mate.

**The helicopter, down.** *"When the helicopter goes down, or runs out of fuel
... have a message appear saying respawning in, and then a countdown of 30
seconds. So it's more of a punishment that they didn't return to base."* The
wait is 30 s from coming to rest (was 10), `RESPAWNING IN n` counts it down
where the start prompt goes, and an aircraft that runs dry and comes down
anywhere but the pad is now down the same as a crash -- it used to sit there
with an empty tank.

**The village road that turned grey.** *"That village there, the road's kind
of black, normal, when you're more than a few metres away. And then as you're
going down the road, it changes to grey."* The village pavement is one sheet
the full width of the street, a kerb high, under the tarmac as well as beside
it -- and the tarmac is 0.13 m lower. Depth-tested, the road only won at a
distance, where the polygon offset outweighed the gap. The pavement is now
drawn straight after the ground and writes no depth, so the hills still hide it
and the road always covers it.

**The helicopter camera off to one side.** *"When I'm flying at an angle, the
camera doesn't stay behind the helicopter ... it almost looks like I'm looking
at it slightly from the side."* The air camera followed the aircraft's
position, which is its skids, and it banks about them: rolled 30 degrees the
cabin swings a metre sideways and the rotor two. It now follows the middle of
the airframe (height still from the skids, so a bank does not bob it), and
swings round behind the nose at 7/s rather than 3.4 -- which trailed a steady
turn by a third of a second, another view from the side.

### Roads missing from the map, the car that follows your road, and patrols measured

**Roads missing from the minimap.** *"On the UK map and the new map, there
seems like there's certain roads that aren't showing up on the map."* The
minimap drew a fixed list of six road kinds, written before Wexbury's dual
carriageway bypass and Haldon Vale's single-track lanes and farm tracks -- both
left off. It now draws every kind there is, widest first.

**Following your road once you are lost.** *"When they lose you, they go to my
last known location. I want the first police car that gets there to continue
on my predicted route ... if I'm going down a straight road, just continue."*
`Dispatcher._trail`: the first unit within 40 m of the last known position is
sent on along the road you were on, straight on through junctions and round a
corner where that is the only way on (`RoadGraph.walkAhead`), 250 m at a time
and extended as it gets near, out to 1.2 km or a dead end; then it searches
with the rest. Nobody is sent if you were standing still when lost -- there is
no heading to follow. `window.__trail = false` turns it off. Tested by losing a
car doing 72 km/h on a city avenue: the first unit there carried on 250 m down
it.

**Patrol driving.** *"The police cars, when they're patrolling, they do not
drive well ... they're really bad at driving."* `tests/patrol.js` leaves the
game running with nobody wanted and watches every patrol car: speed, lane,
wrong side, off the road, knocks, harsh braking over half a second, steering
reversals, reversing. Two minutes on each map:

| | mean | lane error | wrong side | off road | harsh braking | knocks |
|---|---|---|---|---|---|---|
| city | 23 km/h | 0.89 m | 4% | 4% | 7% | 2 |
| Wexbury | 29 km/h | 0.68 m | 3% | 0% | 8% | 0 |
| Haldon Vale | 54 km/h | 0.42 m | 2% | 2% | 10% | 0 |

The city's low mean is red lights: a patrol stops at every one, and in the
grid that is every block. Three things tried, none kept, each measured on a
fresh page: braking into corners at a comfortable 3.5 m/s/s in the speed
planner, previewing the bend three aim-distances ahead, and letting a car that
took the amber carry on through the red -- harsh braking 10% -> 10% on Haldon,
7% -> 7% in the city, and a little more reversing. The rig's first two
readings were wrong and are worth knowing about: it counted one knock dozens
of times (headless, a frame is a fraction of a wall-clock millisecond), and it
counted the speed controller pulsing the brake as harsh braking. And a patrol
car queueing behind the parked test car for the whole run is
`_warnIfBlocked` doing its job, so the rig parks the player off the road.

**The getaway car vanishing at 50 m on Haldon Vale.** *"When I'm the police in
single player ... when you get like 50 metres away from it, it seems to just
vanish."* Not found yet. Nothing in the game hides a car by distance, the
model is where the car is, the drawn ground is almost never above the
drivable one (top 1% within 9 cm), and a ray from the camera to the car met
nothing. The likeliest thing is hedges: from the chase camera, a two-metre
hedge ten metres short of a car fifty metres off covers it completely, and the
getaway car now cuts through fields.

### Patrols holding their lane, and opening up on open ground

**Patrols weaving.** *"Patrol cars weave about and don't hold their lane."*
Traced on a city straight, the car tracks its own path to the centimetre; the
swinging starts at the exit of a junction, where it had come in on the full
grip of its tyres -- the same corner speed a pursuit car plans -- ran three
metres wide and swung back across. A patrol now plans a tight turn (under 25 m
radius, `TIGHT_TURN`) on 0.6 of its grip (`PATROL_CORNER`, `__patrolCorner`).
tests/patrol.js, five minutes a map, fresh page each (the rig is exactly
repeatable, so one incident -- a car stuck reversing -- moves a whole run):

| | lane error | off road | wrong side | knocks | reversing |
|---|---|---|---|---|---|
| city, before | 1.83 m | 7% | 7% | 2 | 0 s |
| city, 0.6 | **0.94 m** | **2%** | 5% | 2 | 3 s |
| Wexbury, before | 0.96 m | 3% | 6% | 0 | 0 s |
| Wexbury, 0.6 | 0.88 m | 1% | 5% | 6 | 6 s |
| Wexbury, 0.75 | 0.84 m | 1% | 4% | 0 | 0 s |
| Haldon, before | 0.78 m | 5% | 4% | 0 | 2 s |
| Haldon, 0.6 | 1.02 m | 6% | 5% | 2 | 3 s |
| Haldon, 0.75 | 1.41 m | 10% | 9% | 2 | 25 s |

Kept at 0.6 on the city and Wexbury, and not on Haldon Vale, where every
setting measured worse. Tried and not kept on the way: no steering reaction
lag (lane error 0.89 -> 1.93 m: the lag was damping it), a longer look ahead
(less weaving on straights, 28 -> 19 swings a km, but more corner-cutting into
the other lane, 4% -> 7%), and the longer look only when no bend is coming
(no better than before). Also found: `WIDE` is 20 m, so the "look only as far
as the corridor is wide" rule caps the look on every ordinary road narrower
than that. Left as it is, measured as making no difference to patrols.

**Faster on open ground.** *"When there's no obstacles near, can you let the
police go faster ... a big open area, just grass, where they can fully open up
their speed."* Driving at a parked car four hundred metres across an open
field, an interceptor held 82 km/h: a direct pursuit asks for the target's
speed plus a closing margin, and the margin stopped at 58-97 km/h whatever the
ground. Now, further off than 90 m with nothing solid within 30 m ahead, it may
close at up to 45 m/s (162 km/h) above the target's speed (`OPEN_CLOSE`), set by
the distance so it comes down as the gap shuts. The same field: top 82 -> 160
km/h, there in 16.3 s. keepup.js on Haldon: at a 150 km/h ghost the mean
68 -> 71 km/h and 309 -> 296 m behind; at 90 no change; light knocks up (23 ->
32 at 150), no damage. `window.__openClose = false` turns it off.

**How fast are they, and is it the car or the wanted level?** Both. The cars
themselves: a Patrol's planner top speed is 317 km/h (197 mph), the SUV 331
(206), the Interceptor 356 (221), the Unmarked 371 (230), the van 158 (98); the
player's Runner is 288 (179). The wanted level then decides two things: which
of those cars are sent (more interceptors, SUVs and unmarked cars at higher
stars), and how hard each one drives -- its pace runs from 84% of the car's
speed at one star to 100% at five, and the catch-up boost, which only works
when a unit is well behind, grows with the level too, up to about two and a
half times the engine at five stars and long range.

### The invisible wall up a steep hill, spawns on top of cars, and predicting from where tracking ends

**The invisible wall.** *"I was running really fast and tried to go up this
really steep hill ... it almost pushed me into the ground ... I just hit an
invisible wall."* Not the downforce -- at 200 km/h that is about 780 N against
the car's 14,000 N. The suspension has 20 cm of travel, and where a slope
steepens at that speed no spring can lift the car in time: it bottoms out, the
body's box -- which reaches past the front wheels -- meets the heightfield,
and the solver stops it. Measured driving at the steepest slopes on Haldon
Vale, one car lost 40 m/s (144 km/h) in a single frame.

Two parts. On a hilly map a car now has a **keel** (`_hillContact`): a low,
frictionless box under its middle that meets the hill and nothing else, while
the bodywork leaves the hill out for as long as the car is the right way up
(on its side or roof the whole body meets it again, or a rolled car would
fall into it). And when the keel touches the hill and nothing else, not on a
landing, the car keeps 98.5% of its speed along the ground (`_rideUpHill`,
`HILL_KEEP`): the solver still turns it up the slope, it just does not stop it
-- the same kind of cheat as the spin and flip guards. Twelve of the steepest
slopes, flat out at them, speed lost on the hill (sum over the twelve) and
runs that lost more than 60 km/h in a quarter of a second:

| | 150 km/h | 200 km/h | 250 km/h |
|---|---|---|---|
| before | 189, 0 | 473, 1 | 829, 4 |
| keel alone | 175, 0 | 551, 3 | 584, 2 |
| keel and keep speed | **86, 0** | **95, 0** | **453, 2** |

Wider rounding of the foot of the banks (12 smoothing passes instead of 3)
was tried as well and was worse at 250 km/h (1230 against 829); not kept.
`window.__keel = false` and `window.__rideUp = false` put the old car back.

**Police spawning on top of cars.** *"Sometimes they spawn on top of cop cars
or each other, when you're playing multiplayer or just in single player."*
Every way a unit was made checked the gap between car centres against a number
of its own -- 4.2, 4.5, 7, 8 or 9 m -- and the rolling block's first site
nothing at all, and a car is five metres long. `createVehicle` now tests the
new car's outline plus 0.6 m against the outline of every car in the game,
the player's and other players' included (`Game._footprintFree`), for every
spawn the game makes itself (`opts.spawn`); the player's own car and other
players' cars are never refused. Next to a parked car: overlapping by a metre,
refused; 5.6 m ahead or 2.6 m beside it, made.

**Predicting from where tracking ends.** *"When it says tracking and then it
stops saying tracking ... that's when they should look at my current
trajectory."* During the three seconds of TRACKING the force kept your
position up to date but not your heading, so the car sent on down your road
(`_trail`) was sent the way you were going when you were last *seen* -- down
the road you had already left, if you turned out of sight. The heading is now
kept up to date through the tracking window too, so the prediction starts from
where you were and which way you were going when the bar ran out.

### Traffic

*"I'm thinking of adding traffic ... I'm worried about how the police are going
to react ... my ideal thing would be add traffic on every single map."* Started
on Haldon Vale, where there is room to go round it (`TRAFFIC_MAPS` in
`game/traffic.js`; adding a map is adding its id).

**The cars.** Three models made for it -- `traffic-hatchback.glb`,
`traffic-estate.glb`, `traffic-suv.glb` in resources/models, kinds `hatchback`,
`estate` and `civsuv` -- each with a material named `paint` that the game
recolours car by car (`Game.createVehicle`, `opts.paint`) from twelve ordinary
colours. The colour follows from the car's id (`trafficPaint`), so it is the
same on every screen in a multiplayer game.

**How they drive.** A traffic car is a patrol car without the light bar: the
same Driver, its own lane, 85% of the road's limit, red lights, and a queue
behind whatever is in its way on its route (`Driver.carInWay` then
`holdBehind`). Twelve of them live in a ring 160-460 m round the people
playing, and only ever appear or go out of everyone's sight
(`Game.seenByAnyone`); one more than 640 m from everybody, or wrecked, or stuck
for twenty seconds, is taken away when nobody can see it.

**Blue lights.** Within 70 m of a unit that is not on patrol, while anyone is
wanted, a traffic car pulls over: its route moved onto the near-side verge, a
crawl until it is there, then a stop on the handbrake -- the brake held at a
standstill is reverse in this game, and the first version backed off down the
lane at 36 km/h. A fresh route when the lights have gone. Traffic is in the
escapee's way and gets out of the police's.

**The police.** They already steered round every car in the game
(`Driver.avoid`), so traffic needed nothing new to be avoided -- except one
thing: a car squarely in a unit's path and slow got a nudge of steering and no
braking, and a unit coming up a single-track lane at 90 km/h drove into one
that had stopped. Now a unit may go no faster than it could stop short of a
traffic car squarely in its way, while the steering takes it round. Measured,
a unit closing at 93 km/h on a car pulling over: closest 4.5 m, no damage.
Patrol cars queue behind traffic like traffic does, and only tell *you* off
for blocking them.

The whole force against a weaving target on Haldon (`tests/force.js`, 110 km/h,
four runs, fresh page each): without traffic, nearest unit 185 m on average
and 63 knocks; with twelve cars, 189 m and 67. Traffic costs the chase nothing
measurable on this map -- the police have room to go round it.

**What it costs the frame.** Each traffic car simulates like a police car,
about 0.6 ms a frame here. So only those within 150 m of a player are
simulated; the rest are moved along their routes without physics until
someone gets near (`SIM_RANGE`, with 40 m of slack so a car at the line does
not flip in and out of the simulation every frame -- which, before the slack,
was most of what traffic cost). Traffic bodies also skip the hill heightfield:
they stay on roads, where the wheels carry them. And traffic uses no
obstacle-dodging of its own, only the queue. Twelve cars, four awake: 4.2 ->
7.3 ms a frame on this machine. On a device that has already had to shed
police cars to hold its frame rate, it runs half as many. `window.__traffic =
false` turns it off.

**Multiplayer.** Only the machine that runs the AI runs traffic; the others
are sent the cars like the AI police (`Game._netSend`, id `#t<n>`), and a hit
on one is applied where it lives (`_netApplyHit`). Traffic does not count
against the police car limit (`Game.carCount`).

**Twenty-five police, seventeen cars, and the UK map.** *"Can we make the cap
of police cars 25, so that maybe we have five more normal cars on the road? And
put it on the UK map."* `PACK_CAP` 30 -> 25 and five stars sends 22 (was 27;
pursue 7, intercept 10); traffic 12 -> 17 (`TRAFFIC_COUNT`); Wexbury added to
`TRAFFIC_MAPS`. A sleeping traffic car now glides at its road's pace rather
than whatever it was doing when it fell asleep -- they had all been gliding at
29 km/h. Wexbury, fresh page each:

| | force.js: nearest unit | knocks | frame |
|---|---|---|---|
| no traffic | 158 m | 8 | 4.2 ms |
| 17 traffic cars | 148 m | 6 | 6.5 ms |

No cost to the chase there either, and about 2 ms a frame. The city (Ashfield)
still has none.

**Traffic, tidied.** *"Sometimes the cars seem to go way too fast ... when
they pull off the road, they don't just pull to the side very well ... I saw a
car come down the hill ... almost floating a few metres above the ground,
level instead of going down ... and one zooming across some fields."*

* **Floating.** A far-off traffic car glides along its route without physics
  (see above), and a glide used whatever height the car had when it fell
  asleep -- most fell asleep just after appearing, still dropping onto their
  wheels, so they rode 0.95 m up instead of the 0.46 a settled hatchback rides
  at, 80% of the time -- and it was always level. Now a glide uses the car's
  own ride height (0.46 m, more on the SUV's bigger wheels, kept up to date
  while it drives) and tilts with the ground: 0.46-0.51 m, within 0.2 degrees
  of the slope on average.
* **Across the fields.** A glide went in a straight line to its next route
  point, however far off that was; now a point more than 30 m away means a new
  route instead. Measured since: never more than 2 m off the road.
* **Too fast.** 85% of the limit was 80-86 km/h on Haldon's country roads
  between the hedges. Now 75%, and never over 72 km/h (`TOP_SPEED`).
* **Pulling over.** Moving the route sideways sent one car eight metres into a
  field and left others never stopping. Now a car steers for a point eight
  metres up the road just past its near-side edge -- measured from the road,
  so it cannot go further -- at a crawl, stops once it is past the edge, and
  stays pulled over at least four seconds. It only does it for police coming
  at it (a roadblock crew parked by the road no longer stops everything for
  70 m), and a gliding car waits too. Five cars with a unit coming up behind:
  three stopped 0.8-1.1 m past the edge, never more than 1.2 m out; one gave up
  as the unit turned off, one was not in its path.

**Ghosts, and more of them where you are.** *"I saw hardly any traffic. And
then there were like two, and I went straight through them."* Two faults. A
dormant car only woke when nobody could see it -- so one you drove up to in
plain view stayed asleep, with no body, and you went through it. It now wakes
within 150 m whatever, which moves nothing you can see; only falling asleep
waits for nobody to be looking. And the ring was 160-460 m, gone at 640:
seventeen cars spread that thin left under two within 150 m of you, and in
Wexbury's streets nobody sees 160 m anyway. Now 70-260 m, gone at 360, still
only ever out of sight. `tests/trafficseen.js` drives the player along the
roads at 65 km/h for 90 s, fresh page each:

| | within 150 m | within 80 m | a ghost within 100 m | cars | frame |
|---|---|---|---|---|---|
| Wexbury, before | 1.75 | 0.47 | 13% of the time | 17 | 4.3 ms |
| Wexbury, ring 70-340 / 460 | 2.87 | 0.89 | 0 | 17 | 4.3 ms |
| Wexbury, ring 70-260 / 360 | **4.21** | **1.14** | **0** | 16 | 5.2 ms |
| Haldon, before | 0.70 | 0.39 | 15.5% | 16 | 5.2 ms |
| Haldon, after | **2.12** | **0.95** | **0** | 7 | 3.8 ms |

Haldon keeps only seven of its seventeen: in open country there are few places
inside 260 m that nobody can see, so the rest wait. More would mean a wider
ring again, which is what made them sparse.

Shared terrain, surfaces, road meshes and scenery live in `world/common.js`; a
map generator only has to lay out a road graph and decide where buildings go.

Two invariants the generator enforces, because both are the kind of thing that
silently breaks a chase:

* **No building is ever placed on a road.** The block inset handles the grid,
  but country roads and village lanes are laid out afterwards with no knowledge
  of the city, so every candidate building is finally tested against the road
  graph and dropped if it overlaps one.
* **Every tree is solid.** Woodland is scenery you can crash into, not a
  backdrop you drive through.
* **Slip roads have no sharp corners.** The approach is a Bezier that arrives
  already pointing along the merge taper, and a candidate junction is rejected
  outright if the resulting road would turn more than about 72 degrees
  anywhere -- so a node too close to the anchor is passed over for one that
  leaves room.
* **No slip road cuts across the traffic.** They merge at about 23 degrees
  after running alongside the carriageway for 125 m, each junction claims its
  own stretch of ring, and a candidate junction is rejected outright if the
  ramp's approach would cut across the traffic to reach it. Country roads, laid
  out afterwards, *do* cross the ring, and those crossings are now real
  junctions rather than paint — see **Crossings the graph did not know
  about** — which is how a unit joins the motorway anywhere but a slip road.

Every road is registered in a graph with widths, speeds and junction types, which
is what the AI routes over. The minimap is heading-up: the map turns under a
fixed marker, with an `N` pointer for orientation.

**Tap it to open it.** It doubles in size and shows 1150 m across instead of
470 — six times the ground, not the same ground larger. *"It just enlarges it,
it doesn't actually enlarge the area that I can see."* Open, it turns north-up,
because dragging around a map that rotates under you is horrible, and it can be
dragged: it follows the car until you move it, then stays where you put it, and
cannot be pulled past the edge of the world. A press that does not move is still
a tap, so it closes the way it always did, and a press anywhere else closes it
too.

All of that is one angle in the drawing code. The projection turns the world so
that a given bearing points up the screen, and north is simply `PI` where the
car's heading used to go — so the markers, the police tails, the sight ring and
the `N` itself all follow a north-up map without a single special case.

### Haldon Vale: the quarry, the railway and the shortcuts

*"I'd like to do some cool on the new map ... Make it more interesting."* Of
the ideas put to them they picked three: a railway with a level crossing, farm
shortcuts with gates to smash, and a quarry -- *"just a big drop off somewhere
where you can like have a massive fall down quarry. There don't have to be
loads and loads of jumps there, but yeah, add some jumps."* Then, before it
went up: *"Make sure the quarry really drops down. A massive cliff."* And of
the train: *"we want a modern train."* All in `world/countryextras.js`.

**The quarry** is cut into the flank of a hill, 75 m across the floor, the
floor dug 10 m under the lowest ground round it (never under the world), with
a ramp in on the open side. The rim is pinned in the height grid
(`buildHeightGrid` `pins`) so it stays a cliff instead of being graded into a
bank, and a rock face of convex slices stands in front of the grid's own slope,
which on a 4 m lattice reaches a cell's diagonal either side of the edge
(that showed as pale spikes at the foot of the face until the rock was made 13
m thick). The quarry has its own 4 m terrain mesh; at 8 m the cliff was drawn as
a slope out over the floor. Deepest face 35 m, 33 m at the way off the top
(the first version, opened at its own level, was 25 and 18). On the floor a
kicker and a table, and six bales past the kicker's landing.

`tests/quarry.js`, holding speed and heading on each run-up:

| | air | lands | damage |
|---|---|---|---|
| off the top, 60 / 80 km/h | 4.3 / 3.0 s | upright | 0 / 0 |
| floor kicker, 40 / 60 / 80 | 1.6 / 2.0 / 2.3 s | upright | 0 / 0.23 / 0.30 |
| table, 40 / 60 / 80 | 0.3 / 1.4 / 1.7 s | upright | 0 / 0.22 / 0.30 |

What it took, including what did not work:

* **A kicker on the cliff top** was built and taken out. At the deepest point
  the run-up came over the top of the hill and a car at 100 km/h was on its roof
  before the edge; moved to a smooth run-up, the ground still climbs to the rim
  and a car on the grass at 40-60 km/h stalled on the kicker and rolled back.
  Driving off the edge is the jump.
* **The wheels lifted every solid object by the hill under it.** On the plate
  maps a non-ground hit is lifted by the kerb height; on Haldon that added the
  terrain height to a ramp already standing on it, and a 2.2 m kicker read 8 m
  to the springs: a car at 40 km/h went 7 m up, nose high. A hit on an object
  is now taken as found, unless the ground is nearer along the ray. (Before the
  fix, moving the ramps out of the body's way changed nothing -- the numbers
  were identical -- which is how the real cause was found.)
* **Jumps are in GROUP.HILL | GROUP.RAMP**: the upright body passes over them
  like a hill and only the keel meets them; the wheels' mask has RAMP.
* **Levelling in the air** (`Vehicle._airLevel`): off a 33 m drop a car falls
  for over two seconds and whatever pitch it left with turned it over; every
  run off the top landed on its roof. After 0.3 s in the air and 1.6 m clear of
  the ground a car turns gently back toward upright (yaw untouched). Not for a
  car lying on its roof: it has to be well clear of the ground.
* Rig traps: a test car given speed at a standstill in first gear, or left
  without steering on a cross-slope, drifted round and stalled -- the rig holds
  the heading as a driver would; and `repair()` between runs, or one run's
  damage slowed the next.

**The railway** runs edge to edge, 2.4 km, chosen from candidate curves for low
ground and three to eight square crossings (five, as built) away from junctions, never beside a
road, clear of villages, farms and the quarry. Its long section is its own (3.5%
at most) and pinned to the road's level at every crossing. A five-car train --
white, a blue stripe, raked yellow noses -- runs it at 120 km/h, waits off the
map and comes back; its clock starts from the wall clock, so every machine in a
game sees the same train. Each carriage is a kinematic box in GROUP.BUILDING,
so the AI's sweeps see it and brake. Lights flash 14 s before it reaches a
crossing and the barriers are down for the last 10; the barriers are only
drawn, but every AI driver stops for the lights like a red signal
(`TrafficLights.stopDistanceAt` asks the map). `tests/railway.js`: AI cars are
stopped 33 m short on both approaches of every crossing and nothing going away
from the line is stopped. Parked on a crossing, a car is hit for 0.32-0.44
damage and thrown clear, 80-110 m on (once, 0.97 and carried 150 m). The cab
ends are wedges: square-fronted, the train picked a car up and carried it along
the line at 120 km/h.

**The shortcuts**: eight tracks across the fields between two roads at least
1.8 times as far apart by road, a five-bar gate at each end (a loose body like
a bale -- driven through at 50 km/h it cost nothing and took 2 km/h), muddy
ruts, and the hedges open along them. Not roads: no police unit plans along
one.

**Keeping the vale as it was.** The new pieces first drew on the map's own
random stream, which re-rolled every field, wood, hedge gap and crest after
them -- the patrol rig measured lane error 0.51 -> 0.92 m before that was found.
They have a stream of their own now, and a hedge, tree or turbine left out for
them takes its draws all the same. The railway's bed is claimed as a place, not
a road, so a road over a crossing keeps its own surface; and the gateposts are
street furniture, invisible to the AI's sweeps. `tests/patrol.js`, Haldon, 90 s,
fresh page:

| | lane error | off lane | wrong side | off road | knocks |
|---|---|---|---|---|---|
| before | 0.51 m | 9% | 1% | 4% | 4 |
| with all three, first | 0.92 m | 16% | 7% | 6% | 3 |
| own random stream | 0.79 m | 16% | 2% | 6% | 11 |
| bed as a place | 0.76 m | 11% | 4% | 5% | 4 |
| posts as street furniture | 0.62 m | 11% | 3% | 3% | 3 |
| as pushed: deeper quarry, a different railway line | **0.75 m** | 13% | 4% | 4% | 3 |

With the train and the crossings switched off the numbers are identical, so
what is left is the map and the physics changes, not the railway -- and it moves
between 0.62 and 0.75 m with where the line and the quarry land, against 0.51.
Worse than before, by a quarter of a metre at most; not chased further.

**Cost.** Building the map: the railway's search 0.9 s (3.1 s before it judged
cheap refusals first, skipped roads by their bounds and stopped after six good
lines), the rest about 0.7 s, on a 10 s build. 37k more triangles, about 50
more meshes (the barriers were 100 draw calls before each was built in one
piece). Frame update unchanged (5.2 vs 5.5 ms). `tests/trafficseen.js` over
180 s met fewer traffic cars (2.1 within 150 m against 3.0); the same number
were made (87 against 88) and every one went for being left behind, but lived
16 s against 20 -- where they happened to be put, as far as could be found.

### The railway, laid again

*"Train track is really messed up. It's like lots of different levels and I
keep on going through the floor ... the train tracks need to be less raised up
on the ground because there's like a different level almost."* And *"can't see
the gates"*. Four things, all real:

* **The bed was a flight of steps.** Claimed as a place, where the strongest
  claim on a cell wins outright, each sample along the line (six metres apart)
  held its own level. The line now has a blended layer of its own under the
  roads', like a road's own, claimed every 1.5 m -- and the roads still win
  their own cells, so a lane over a crossing is unchanged.
* **The verge was one sheet 16 m wide**, flat between its two edges: on any
  slope it cut into the ground one side and stood over it on the other, and the
  ground showed through in patches. Now two-metre strips, each on the ground
  where it lies.
* **The ballast stood 0.3 m up on walls**, which the wheels never felt -- cars
  sank into it. Now the bed is flush and the rails stand 0.14 m.
* **It stood on banks and sat in cuttings**: its long section was smoothed over
  150 m and held to 3.5%. Now over about 50 m, and 7%, like a road.

`tests/railbed.js`, the ground 12 m either side of the bed, and the player
driven down the whole line at 60 km/h:

| | beside the bed: mean / worst tenth | drive | lowest the car came to the ground | frames under 0.3 m |
|---|---|---|---|---|
| before | 1.77 / 4.00 m | stuck at 1.82 of 2.03 km | **-0.07 m** (under it) | 44 |
| after | 1.05 / 2.86 m | all of it | 0.43 m (a car sitting level) | 0 |

Crossings unchanged (stopped 33 m short both ways; a car on the line thrown
clear, 0.32-0.49 damage). Patrols 90 s: lane error 0.72 m (0.75 before this).

The gates were there; nothing showed where. The minimap now draws the quarry,
the railway (dashed grey) and the shortcuts (dashed brown).

### The quarry terraced, and dug under the world

*"The quarry needs terracing. And can you have a look at a proper quarry
photo, like a nice deep quarry photo, and compare it?"* The one looked at was
Stoneycombe Quarry in Devon (Wikimedia Commons, geograph 1228727): five or six
benches of near-sheer pink-grey limestone, faces six to ten metres, the ledges
grassed and scrubby, pale scree at the foot. Ours was one grey wall and read as
a dam. Now two to five faces of about 8 m (five, as built), each set back 5 m
from the one below, the ledges green with scrub on them, wandering in and out
and up and down a little round the circle so it is not a stadium; bands of
darker bedding across each face; four scree heaps at the foot, solid, to drive
up. The top face is where the single face was, so the way off the top is the
same edge; go over slowly and you land on a ledge.

*"You can make the quarry go beneath ... the normal floor of the map. Make it
lower."* The world's floor is a plate at zero and the ground was never allowed
under it. The floor is now dug 16 m under the lowest ground round the quarry
(12 m under zero), with a hole cut in the plate (`buildGround`, `plateHole`: the
plate becomes four boxes round the hole and a deeper one under it), the
height grid allowed below zero where a place asks for it, the wheels' rays
reaching from the highest ground to the lowest (`relief`), the fallen-car check
measured from the ground (`_catchFallen`), and bales and gates drawn on the
heightfield there. A 100 m ramp leads in from the open side, and a quarry site
is only taken if the ramp crosses no road. Deepest face 48 m; the way off the
top 47 m.

The jumps had straight sides 2 m tall: a car driven into one from the side was
shoved by its keel down through the floor and stayed there, wheels fully
compressed, 0.23 m low. Their sides and the kicker's back now slope (1.6 m out
for every metre up). Into the table from the side at 60 km/h: up, over and
down, sitting at 0.47-0.53 m after.

`tests/quarry.js`: off the top at 40/60/80 km/h, 3.2/3.1/3.5 s in the air from
47 m, upright, 0.00-0.01 damage. Floor kicker and table land upright, 0-0.31.

### The quarry walled all round, a track in, and ground drawn where things sit

*"When you lower the floor of the quarry, it almost looks like there's a few
bits left over. Also, can you make maybe a dirt track go into the quarry?"*
Dug below its low side, the quarry is a drop all the way round, but the rock
was still only put up where the ground had stood high: the low side was left
as raw graded banks, which from above were the leftover bits. Now terraced all
round but for a cutting the way in comes through, and the rim's ground is no
longer coloured as rock (it showed as a pink strip along the top). The way in
is a dirt track (ruts, 5 m wide) from the floor up the ramp and on in a straight
line to the nearest road, clear of hedges and trees. Driven from the road to
the floor at 40 km/h: down 13 m, no damage, the car never under 0.43 m.

*"When I'm below a car and it's travelling on a hill, it almost looks like
it's not fully on the ground. Same with bales ... a tiny gap ... it looks fine
when you're on the same level or above."* The ground was drawn from every
other point of the height grid (8 m), so it was a coarser surface than the one
the wheels and the bales rest on -- under a convex slope, seen from below, the
gap showed. Over 200,000 random points: drawn 8 m was off by 2 cm on average
and more than 15 cm over 1.2% of the vale; drawn at the grid's own 4 m, 2 mm and
none. The cost: the ground is four times the triangles, about 986k drawn in all
against 480k. The quarry's separate fine patch is no longer needed.

The player's train models went in (`train-cab.glb`, `train-middle.glb`,
`train-bogie.glb`, made to `resources/models/TRAIN.md`): each carriage hung its
model under its body, with two bogies of its own on the track, wheels rolling,
lights white at the front and red at the back. Then they came out again: *"get
rid of that ... model. I hate it ... I want the old one back in."* The box
train (`carriageGeometry`) runs; the models and the code that hung them are in
the history (commit 2720170) if they are ever wanted.

### A bigger quarry, ledges you can drive, and a haul road

*"The terracing on the quarry, you can't actually go on individual ones. I
think the police cars can, but I can't. I seem to just kind of slide off all of
them."* The ledges were 5 m wide and wandered 30% either way: measured down
the deepest side they were 3, 5, 7 and 3 m -- under a car's length in places --
and there was no way onto one but falling. Now:

* **Bigger:** *"making the actual quarry diameter and everything bigger"*. Sizes
  tried 110, 100, 90, 80, 75 m in radius; the room kept round it from roads,
  villages and farms trimmed to what it needs (the rock and a rim), and it is
  110 -- 220 m across, from 150.
* **Ledges 10 m wide** (less where the quarry is small, keeping a 45 m floor for
  the jumps), wandering a tenth, not three.
* **A haul road**, as in a working quarry: a 7 m ramp up the foot of each face in
  turn, from the floor round to the rim, at 15% (steeper only if it would not
  otherwise fit once round), each ending in a level landing flush with the ledge
  above. The first version's landings were 10 m and a car going straight on
  went off the end and down a level; now 0.3 rad, about 20 m, to ease out
  onto the ledge.

`tests/haulroad.js`, the player driven up the road at 35 km/h: floor to rim
(32 m up on that side) in 30 s, never more than 0.2 m down in half a second, no
damage. Parked on ledges 0-2, 6-7 cm of creep in five seconds (ledge 3's spot
was on the road's slope). `tests/quarry.js`: off the top 41 m, upright.

**Things that took the ground to be at zero.** *"The helicopter spotlight is
a bit messed up because of the quarry"*: the beam's cone ran down to sea level
whatever was under it, so over the quarry it stopped in mid-air and on a hill
went into it, and the pool was a flat disc at the height of the ground under
its middle, buried under one ledge and hanging off the next. The beam now ends
on whatever it lands on -- ground, ledge or roof (`Helicopter._surfaceAt`) --
the light is aimed there, and on the hills the disc is not drawn: the spot
light lights each ledge it falls on. *"All the tyre tracks ... are at the
normal ground level, so they're basically floating in the air"*: skid marks
were laid 4.5 cm above zero -- under the hills all over the vale, in the air in
the quarry. Now at the tyre's contact.

### Haldon Vale lived in: work, a harvest, birds, and the evening

*"I just want to add a bit more life to the map."* Picked from a list: work
vehicles, a harvest, birds, and lights at night. All in `world/countrylife.js`.

* **Tractors** -- three, red, green and blue, on lanes and B-roads away from
  the villages, the railway's crossings and the quarry, at 25 km/h on their
  own side, turning round at each end.
* **Dump trucks** -- one up and down the quarry's dirt track, one up and down
  the haul road from the floor to the rim, loaded with the quarry's own stone.
* **A harvest** -- a combine working a wheat field in rows nine metres apart,
  clear of its hedges, and a green tractor and trailer stacked with round bales
  standing by a field of them.
* **Birds** -- ten flocks of fourteen in the woods, unseen until a car comes
  within 40 m or the helicopter within 80 m; then up, wheeling over the trees,
  and down again fourteen seconds after the last fright.
* **The evening** -- at night (the menu's NIGHT) about two windows in three of
  every village and farm house are lit, and the train's carriages and lamps.

*"Will this decrease the amount of traffic vehicles ... how will it affect how
many police cars there are? Because I don't want it to."* It touches neither.
None of these are cars to the game: no engine, tyres, AI or network traffic, not
counted against the police limit (`Game.carCount`) or the traffic's seventeen.
Each is a kinematic body moved along a fixed route by the wall clock, as the
train is, so every machine in a game sees the same tractor in the same place.
They are solid, and the AI's drivers queue behind them like any slow car
(`movers`, handed to `Driver.carInWay`).

Measured on Haldon, `tests/trafficseen.js` for 60 s, fresh pages: frame update
5.2 ms with them, 5.5 ms with them switched off (no measurable cost); the
traffic identical (5.6 cars, 1.43 within 150 m). `tests/patrol.js`: no knocks,
on the work vehicles or anywhere; wrong side 8% against 7% before -- going
round a tractor.

### The player's tractor, trailer and dump truck; turning round properly

The player made the models (`farm-tractor.glb`, `farm-trailer.glb`, `combine-harvester.glb`,
`quarry-dump-truck.glb`, to briefs written for another Claude). They replace the
boxes once loaded -- the three lane tractors each in its own paint (the `paint`
material recoloured), the two dump trucks, and the parked tractor (now hitched
at the trailer's drawbar eye) and trailer, its bales kept as a mesh of their own
so they stay on the new deck. Wheels found by name turn with the distance
driven, and the combine's reel turns faster than its wheels; its colliders are
the model's body and the header out in front. If a file is missing, its boxes stay.

*"Make it ... return ... instead of being weird"*: at the end of its route each
vehicle used to spin round on the spot. Now it drives a half circle (6 m for a
tractor, 10 for a dump truck, 8 for the combine), swung out to whichever side
has room -- not into the quarry's rock or off a ledge, not into a farmyard or a
village, on a lane to the right other things equal -- and eases back to its
own side over a stretch long for how far it swung. The combine turns into each
next row on a half circle on the headland. Stepping each through a whole
cycle, the fastest any turns: tractors 40 deg/s, the dump trucks 74 and 28, the
combine 85 (spinning on the spot was a half turn in four seconds; the first
ease-back, over a fixed 14 m, had a truck at 177).

*"I noticed it going through a building, like a farm building"*: the quarry
track ran straight to the nearest junction, which could be a farmyard's, and the
combine's rows were kept from roads and hedges but not farms. The track now
takes the nearest junction that is not a yard and whose line passes no farm
within 50 m, and the combine, the parked trailer and every turn keep 48 m from
a farm and clear of the villages.

### Roads in the quarry, the police off the edge, the helicopters over it

*"The police helicopter acts weird on the terracing of the quarry. Also, the
routing system by the quarry is messed up in the quarry. So make sure it has a
routing system in there. And also, when the police tries to get stuff on the
terraces, just tell them to basically just drive off the edge and get down to
the quarry."*

* **Roads.** The quarry had none in the road graph: a car in it was nowhere to
  the planner, whose nearest junction was up on the lanes. Now the dirt track
  (which runs to the nearest junction, not just the nearest bit of road), a
  link across the floor, and the haul road with a junction where each rise
  comes out on its ledge are roads, laid on the graph after the map is built
  (`addQuarryRoads`, `RoadGraph.reindex`) so they are neither drawn as tarmac
  nor levelled into the ground. They are on the minimap. Their junctions are
  kept out of `randomNode`, so traffic and patrols are not sent down them.
* **Heights.** A quarry junction knows its height, and `nearestNode` given a
  height counts a metre up or down as five across: a car on a ledge is nearest
  that ledge's junction, not the floor under it.
* **Off the edge.** Already the police's rule: a pursuing unit drives straight
  at the car when the line is open and the road round is much longer (`_cross
  Country`). From the rim or a ledge the line runs out over the drop, so with
  the haul road the long way round, a unit above a car on the floor drives off.

`tests/quarrychase.js`, you parked in the quarry, three stars, the force told
where you are (as by the helicopter), 60 s, distances in three dimensions:

| | nearest | within 25 m | ended on the floor | stuck 10 s+ |
|---|---|---|---|---|
| you on the floor, before | 4 m at 42 s | 3 | 3, all off the top | 0 |
| you on the floor, after | 4 m at 28-33 s | 3 | 3, all off the top | 0 |
| you on a ledge 15 m up, before | 16 m | 2 | 3 | 1 |
| you on a ledge, roads only | 17 m | 2 | 3 | 1 |
| you on a ledge, roads and heights | **2 m** at 30 s | **3** | 1 | **0** |

* **The AI helicopter** flew at a height over the ground directly under it,
  and over the quarry that fell fifty metres in a few: it dropped into the pit
  and climbed out over the rim. It now takes the highest ground in two rings
  round it, 45 and 130 m out, and so crosses the quarry at the rim's height.
  (Not measured in flight: in a staged test the helicopter's update returns
  before its height is set unless a chase has launched it.)
* **The flyable helicopter** landed by asking the height grid, which under the
  rock is the floor: over a ledge it read forty metres of air and could not set
  down. It now also asks the quarry's rock (`map.solidTopAt`): over three ledges
  at 65, 85 and 105 m from the middle it lands at 10, 24 and 43 m up (was 0).

### The judder, a grippier fast car, the quarry trucks, barriers that break, softer tractors

*"On the fast car, increase the grip particuarly at the rear because it has a
rear spoiler. Also there is quite a bad judder on the player's car just driving
along, even on single player, possibly when there are a lot of police cars. The
quarry vehicles seem to drive up an invisible ramp inside the quarry. Make the
level crossing barriers clippable and make them break into multiple pieces when
you hit them."* Then: *"the tractor ... it's more like a the resistance and how
it acts when you hit it is more like a police van"*, *"when ... a police car
... has its front against your side ... you can't actually go forwards ...
there needs to be slightly less [friction]. Same with the combine harvester"*,
and *"when I kept on coming to the edge of the quarry, I kept on hitting an
invisible barrier ... you know when you jump off a large cliff? I don't want it
to self-right in midair."*

* **The judder was the camera.** It followed the car on a spring, and a spring
  chasing a moving point trails it by about speed / rate -- but one step of it
  trails by less when the step is longer, so every uneven frame moved the gap
  between camera and car, by about a foot at 130 km/h between a 17 ms frame and
  a 33 ms one. A big chase makes the frames uneven: at five stars on Haldon
  `_update` took 15 ms a frame at the median and 28 ms at the 95th percentile
  (car physics `prepare` 7 ms, the dispatcher 3-4 ms with spikes to 15, the
  solver itself only 3). Now the spring works on the camera's *offset* from
  the car, with the old trail put in by hand. `tests/camjudder.js`, the car
  straight at speed, its movement on screen frame to frame in thousandths of
  the screen height, mean / 95th percentile:

  | frames | before | after |
  |---|---|---|
  | steady 60 Hz | 0.04 / 0.12 | 0.04 / 0.12 |
  | uneven (17-33 ms) | 0.18 / 0.62 | **0.05 / 0.14** |
  | slow (22-36 ms) | 0.24 / 0.74 | **0.08 / 0.17** |

  The frame cost itself was not cut (`tests/judder.js` measures it; it needs
  the browser pane visible, the frame clock stops in a hidden one).
* **The supercar's rear grip** at speed went from 0.97 to 1.06 and its rear
  bias from 1.13 to 1.20. `tests/highspeed.js`, full lock held at 180 km/h:
  2.7 degrees of slip on average, 5.9 at worst (was 6.9 and 14.2), 1.54 g (was
  1.43). At 140 km/h, 1.8 / 4.0 (3.3 / 7.0). The tail still moves; the first
  rear-heavy setting, 0.4 degrees, is not back.
* **The quarry trucks.** The haul road started climbing the moment it began,
  so a truck that had turned round at the bottom -- swung twenty metres out --
  followed the road's height up while still out over the floor: 4.5 m into
  thin air. At the top it turned out over the drop. The other truck's track
  ended half way in, so it turned with the cutting's walls either side and
  drove back out through the foot of the haul road, 4.3 m inside it. The haul
  truck now comes in from the floor and turns off the top onto the field
  (`haulRun`), the track runs on past the middle of the floor (`acrossFloor`),
  a turn's swing and the way back from it are kept off the haul road
  (`onHaulRoad`), and a turn out on the field follows the ground. `tests/movers.js`,
  worst height above / below what is under it over a whole cycle: haul truck
  +5.4 / -2.8 m, now +0.2 / -0.07; track truck -4.3, now 0.
* **The invisible barrier** round the quarry: the rock's top was level with the
  drawn ground, but the hills' collider, which a car's body rests on, is sunk
  0.35 m under it -- so the rock's outer edge stood up out of it as a kerb all
  the way round. Along 36 lines in to the edge, the biggest step up: median
  0.36 m, now 0.02 (the top rock's outer edge let down under the collider).
  One line still shows 0.7 m: the graded cutting, ground not rock.
* **Level-crossing arms break.** An arm was only drawn and cars went through
  it. A car that meets a lowered one at more than a walk snaps it into four
  pieces that fly on with its speed (two kilos each: kicked about, not felt).
  A new arm is up 20 s after the crossing clears; the pieces go after 25 s.
* **Tractors, trucks and the combine are heavy, not walls.** They were
  kinematic: infinite mass. Now they are bodies with a weight -- the police
  van's 3,400 kg for a tractor, 9 t a dump truck, 7 t the combine -- steered
  along their routes by their velocity, no more change across the ground than
  1 g of tyre grip, getting back on line at 3 m/s. Setting the velocity
  outright was tried first and was still a wall (shoved 3 cm by a car at
  50 km/h). They meet only cars and loose things. `tests/workhit.js`, a car
  into a tractor's flank, three runs each:

  | | damage | speed 0.5 s after | tractor shoved |
  |---|---|---|---|
  | 50 km/h, before | 14.3-14.7% | 21-22 km/h | 0 |
  | 50 km/h, after | **9.4-9.9%** | 23-24 km/h | 0.7-2.2 m |
  | 80 km/h, before | 27-33% | 8-15 km/h | 0 |
  | 80 km/h, after | **18-25%** | **17-28 km/h** | 3.2-4.0 m |

* **Less friction, bodywork on bodywork**: 0.35 to 0.2 (work vehicles 0.5 to
  0.25). `tests/pinfree.js`, a patrol car's nose pushing on the player's door,
  full throttle from a standstill for 2 s: the Runner gets 2.9 m (was 2.4;
  3.6 with nobody there); 0.1 would give 3.3. The supercar, 7.3 m (6.9; 7.9).
  A patrol car parked against the door does not hold either car back at all,
  before or after. Over whole chases (`tests/arrests.js`: the getaway AI
  driving the player's car at four stars, the chase restarted after each
  arrest, eight minutes each way on fresh pages): 5 arrests at 0.35, 4 at 0.2
  -- within the noise of so few -- and 53 s spent pinned against 31. The
  force still gets its arrests; the car gets out of more of the boxes.
* **No righting in the air.** Off the ground long enough, a car used to turn
  back toward upright. Now its pitch and roll spin is only damped, so it holds
  the angle it left at. `tests/quarry.js` off the top at 60/90/120 km/h:
  righted, all landed upright; left entirely alone, the 90 km/h run landed on
  its roof; damped, all six runs (60-140 km/h) landed upright. Two runs over
  the floor table at 120-140 km/h ended on their roofs some seconds after
  landing upright, having driven on into something.

### The parked tractor, steering wheels, and the quarry's bales

* **The tractor parked with the bale trailer** was two static boxes, still a
  wall after the working ones were given weight. Now tractor and trailer are
  one loose body on its brakes (3.4 t and 3 t, friction 0.9, turning about the
  upright only, asleep until hit). `tests/workhit.js` with `which = 'parked'`,
  into the tractor's side at 30/50/80 km/h: damage 8.6/16.2/28.3% before,
  5.0/11.0/20.4% after; the car went from a dead stop (0-1 km/h half a second
  on) to 6-7 km/h at 30-50; the rig shoved 1-1.9 m.
* **Steered wheels.** *"On the quarry vehicle, the wheels don't actually turn,
  so it turns really weird."* The working vehicles' front wheels (a combine's
  rears, the other way, as on a real one) now turn by the angle the wheelbase
  needs for the rate it is turning: up to 34 degrees on a dump truck's U-turn.
* **The quarry's bales.** *"It goes straight through the bales of hay, so just
  move the bales of hay somewhere else."* Any bale on the floor within 8 m of
  anywhere a truck drives, turns and swings included, is moved to the nearest
  clear spot on the floor (`clearQuarryBales`). Nearest truck path to each of
  the six: 4.4, 2.9, 1.4, 2.8, 1.3, 0.2 m before; 8.1-9.8 m after.

### Traffic that never turns round, tractors on loops, the dirt track's banks

* **Traffic never turns round.** *"The traffic cars still seem to go off-road a
  bit. Maybe it's mainly when they turn around ... They should just be going
  in loops and around the map and stuff. They should really never be turning
  around."* Near the end of each route a car was given a new goal anywhere,
  and the router turned it round for one behind it: where it stood (slow
  enough to), or at the next junction and straight back down the same road,
  or at the end of a dead end -- off onto the verge each time. Now its routes
  are asked for with `noUTurn` (no turning where it stands; `route` refuses
  the road it is leaving, `noBack`), dead ends are not goals, and a goal that
  still needs a turn within 60 m is passed over for another
  (`tests/trafficturn.js`, 180 s, Haldon): 0.19 turns a car-minute -> 0.08-0.11,
  and those left are all one hairpin bend in a road, which the rig counts;
  moving off the tarmac 5.1% -> 0.8-1.0%.
* **Tractors go round loops.** *"They turn really weirdly. They need to turn
  more like proper vehicles."* Each drove one lane back and forth and swung a
  half circle at each end, through the hedges. Now each drives a loop: its
  lane, then the quickest way round by road back to its start (villages and
  A-roads allowed -- barred, 22 of 29 lanes had no way round), on the left,
  junctions rounded, and slowing for the corners -- no more than 1.5 m/s^2 of
  sideways pull, braking and pulling away at 1 m/s^2 -- so a sharp junction is
  taken at 5-9 km/h. Three loops, 1.6-3.1 km; off the tarmac 0-0.3% of the
  lap (2.3 m at worst); turning at 41-69 deg/s at most. Smoothing the loop's
  points as well was tried: it cut corners up to 4.3 m onto the verge.
* **The dump truck round the jumps.** *"It goes through the ramp now, so it
  needs to go round the ramp."* Its track ran on across the floor through the
  table; it now ends in the middle and swings to the side that misses the
  kicker (the jumps are rectangles, `q.jumps`; `onJump`). 9 m clear of both.
  The haul truck's way in starts 34 m out, past where the other one swings.
* **The haul truck at the top.** *"It tilts like 90 degrees forward and then
  uprights itself."* Off the road's own heights it was pitched to the height
  grid under its nose and tail, and by the rim that is the quarry floor: 78
  degrees. Now it is pitched to the ground it drives on and never past 23.
* **The dirt track's banks.** *"Where if I go on the edge of that ... a really
  steep edge, so you start having weird stuff in my car."* Two things:
  - `heightAt`, which the wheels ride, blended each 4 m cell's corners
    smoothly, while the ground is drawn -- and the hills' collider built --
    as two triangles a cell. On gentle ground the same; on the bank, 59
    degrees, up to **4 m** apart. Now `heightAt` is the triangles: 0.001 m.
  - The banks were a fixed 10 m wide whatever the depth. Now 2.2 m of bank a
    metre of depth, up to 45 m; the rim's rock slices beside the cutting,
    whose straight tops could not follow the bank, are left out (built into
    nothing, so the map's random stream is untouched -- the gates and
    shortcuts checked identical).
  `tests/trackbank.js`, a car along the bank either side at 40 km/h, worst of
  twelve: spin 413 -> 260 deg/s, thrown up at 5.6 -> 3.4 m/s, tipped 2.0
  (upside down) -> 0.36. The `heightAt` change alone: 7.1 -> 5.6 m/s, still
  rolling over. Round the rim, the biggest step up onto the rock: 0.29 m.
  Off the top in `tests/quarry.js` at 70-120 km/h, upright as before; at
  45-55 km/h, which tumbles down the ledges, the end varies run to run on the
  same build (upright 0.85, on its side -0.01) and was 0.96-0.99 in two runs
  before. The haul road rig: climb unchanged, 0.12 damage (none recorded
  before); the car parked on ledge 3 slides, as it did.

### A clutch that slips: stuck at full throttle on a grass bank

From the player's driving log (`log`, `my-driving-20261031-133558.json`):
across the fields at 100 km/h, down onto the quarry's ledges, 83 to 10 km/h in
under a second against something, and then thirty seconds on the banks beside
the dirt track at full throttle doing 5-35 km/h -- *"either side of the dirt
track ... when you get to the normal ground level ... weird stuff starts
happening"*. Put back there, a car on full throttle at the top of the bank
sat at 1-2 km/h: no contact with anything, four wheels down, and the engine at
850 rpm. Idle. Only the Stiletto had a clutch that slipped (`launchRpm`); in
every other car the engine was locked to the wheels from a standstill and made
idle torque until they caught it up -- a second lost on the flat, everything
up a grass bank. Now every car's clutch holds the engine at `CLUTCH_SLIP`
(35%) of the way from idle to the redline in first while pulling away, or at
its launch revs where it has them.

`tests/hillstart.js`, from a standstill on grass, full throttle, km/h after
4 s, before -> after:

| | flat | 0.21 (12 deg) | 0.36 (20 deg) |
|---|---|---|---|
| Runner | 47 -> 49 | 24 -> 23 | 10 -> 8 |
| Badger | 43 -> 52 | 26 -> **40** | 11 -> **25** |
| Patrol | 50 -> 50 | 27 -> 26 | 12 -> 10 |
| Stiletto | 68 | 43 | 0 |

The two-wheel-drive cars up a grass slope are held by their grip, not their
revs; the Stiletto cannot climb 0.36 at all (wheelspin), as before. Up the
bank beside the dirt track from the middle of the track: the Badger is at 52
km/h over the top (it stopped there before), the Runner 30-39.

On the flat it is quicker off the line, so the cards moved
(`tests/supercar.js`, and the same 0-60 run on the drivable police specs,
which reproduces the old cards exactly): Runner 0-60 7.1 -> 6.3 s, Badger
9.8 -> 9.1, Stiletto 4.8 -> 4.9 (its grip 1.58 -> 1.59 from the rear-grip
change), Interceptor 5.8 -> 5.6, Police SUV 7.1 -> 6.5. `tests/accel.js`
0-100: Runner 7.28 -> 6.57 s, patrol 6.53 -> 6.37, interceptor 6.10 -> 5.93,
unmarked 5.67 -> 5.50 -- the player's car gains most.

Not looked at yet: *"just going up hills, it's a little bit too bouncy
sometimes"*.

### Thrown off the bank by a wheel finding ground above it

*"When I was at the quarry and the car was like flying in midair doing weird
stuff because I went up that mound. Tyre tracks still appear. Like above
me."* The log (`tests/data/my-driving-20261031-174012.json`): the Badger out
along the dirt track at 70 km/h, then left up the bank beside it just past
the rim -- and its position all but stops while the speed reads 50 km/h:
going straight up. Steered after the logged line in a rig, it leant 50 deg on
the bank, then went up at 14 m/s, ten metres, onto its roof, with wheels'
contacts 1.25 m *above* their own mounts.

A wheel on the hills finds the ground by stepping along its ray: "how far
down is the ground under where I would be", three times. That converges only
while the slope times the ray's lean is under one. Leaning 50 deg on a 50 deg
bank it is 1.4: the steps flew apart and came back with the ground above the
mount, the suspension went to full compression on nothing, and the car was
launched -- with its skid mark drawn where the "contact" was, in the air. Now
`groundAlong` brackets the crossing between the mount and the suspension's
reach and closes in on it (regula falsi, Illinois), which cannot leave the
bracket.

`tests/bankroll.js` (new: the logged line, the same line off the other side,
and square-ish up either bank at 65 km/h), before -> after, fresh pages:
highest contact above its mount 6.31 m -> 0.00 (0 is a mount genuinely in the
ground). The log line itself is chaotic run to run (vy 14.5 then 3.4 before,
10.1 after) so it is the contacts that are the measure. Up the north bank
30 deg off square, 65 km/h: vy 17.1 -> 14.8, and one of six runs still ends
on its roof (two did) -- that is a 50 deg bank met sideways at 65 km/h, a
roll, not the fault. `tests/trackbank.js`: longest airborne 1.8 -> 0.9 s,
worst jump 10.2 -> 9.6 m/s, roll-overs (upset over 1) 2 -> 1, but the one left
is new (`up 0/-1`, 0.53 -> 1.22) while two went (1.05 -> 0.46, 1.08 -> 0.39).
`tests/hillstart.js` identical to the km/h, so an ordinary slope is untouched.

### No traffic out of farm lanes; no reset in mid-air

*"Suddenly there were like a line of cars, civilian cars, seemingly all come
from this farm building ... it's fine if there's a big line of cars on a
normal road, but ... if it's a tiny road, and the only place that road leads
it to was a farm building, like, that's not very realistic."* A traffic car
was made at any road node out of sight -- a farm lane's end as soon as any --
and while the farm stayed out of sight, the next one there too. Now
`spurNodes` (game/traffic.js) prunes the road graph's leaves over and over
until none are left: whatever goes is spur (lanes to farms, drives, closes),
the rest is through road, and traffic is made only on through road and only
sent to it. `tests/trafficspur.js` (5 minutes headless, player parked, fresh
pages), before -> after: cars made on a spur 23 of 101 -> 0 of 99, share of
traffic time on spur road 9.8% -> 0%. Spur road is 1.4 km of Haldon's 18.2.

*"Make it so you can't reset your car in midair."* R rights the car only
when it is resting on something: a wheel down or the body touching anything
(`Vehicle.resting`) -- on its roof still counts, at the top of a jump does not.

### A patrol waiting for good behind a car that never moves

*"The police routing system, however, in the quarry is awful ... I literally
left it running for like 30 minutes ... when it was just trying to patrol,
literally one is just stuck against the wall and it just cannot move."*
`tests/quarrypatrol.js` (the player parked on the quarry floor, no wanted
level, ten minutes headless) found it, and not in the quarry: 175 m off, a
patrol at the end of the dead-end farm track west of the quarry, which its
route ran down to turn round in, nose to a traffic car stopped at the turning
place. The car was dormant (traffic.js `_sleep`: out of range, no body, moved
along its route without physics) with no route on from a dead end, so it
stood there for good -- still reading its cruising speed, 10.5 m/s, so the
patrol "followed" it at a standstill. The patrol was inside 200 m of the
player, so never retired as stranded; the car was asleep, so never counted as
stuck and removed either.

Now a patrol held behind traffic that has not moved 2 m in `PATROL_GIVE_UP`
(20 s) -- by where it is, not its speed -- turns round onto a new beat
(`Officer._turnAway`), and patrols no longer pick a dead end's last node to
drive to. `__runDeadEndHold` sets the case up on purpose (car asleep at the
turning place, player 171 m off, suspects off so it is not made one for
blocking): before, still there at 60 s; after, clear at 37 s. Ten minutes on
the floor, fresh pages, on the traffic of the commit before (no traffic on
spurs any more): stuck spells 3 (longest 16 s) -> 0. Before that commit the
first run had 3, longest 65 s -- that one this case.

Then patrol goals were kept off spurs altogether (traffic.js `spurNodes`, as
traffic's are), not only off the last node of one. `__runDeadEndHold` again:
it turned at 30 s, was held by the same car again in the turn, and went on
the second give-up at about 55 s -- 8 m from the end at 55 s, so the rig's
60 s window closed before it was 65 m clear. Not stuck for good, but one
turn-round is not always enough in a track that narrow.

### Ten seconds on the quarry's ledges, then ten more, then busted

*"If you stay on any of those ledges for like 10 seconds, then a warning
starts appearing. And even if you're on any other ledge, right, it'll be to
the countdown will still be going, and it'll be 10, 9, until you just get
busted ... I want that to reset, so if the person ... goes ... off all the
ledges resets every ... one minute. Just otherwise, police cars actually
can't get onto the ledges, really."* `Heat._checkLedges`: while wanted, time
on any ledge adds up (haul road ramps included -- they are on the ledges; the
floor, the rim and the cutting are not, since a unit can drive to all three).
At `LEDGE_GRACE` (10 s) a line in the middle of the screen counts down from
10 each second, and at 0 it is an arrest. Off every ledge the clock holds;
`LEDGE_RESET` (60 s) off them and it starts again from nothing.
`tests/ledgebust.js`, the player parked, one star, the ordinary arrest off,
fresh page: each of the four ledges warns at 10.0-10.1 s and busts at 20.0;
floor, rim and cutting nothing in 25 s; 5 s on ledge 0 then ledge 2 busts at
20.0; 8 s on, 30 s on the floor, back on warns at 40.0 and busts at 50.0;
8 s on, 61 s off, back on warns at 79.1 -- from nothing.

*"There's lots of like, little bushes or trees like on the ledges, so remove
all of them. Maybe that'll fix the roofing [routing] system."* The ledges had
no trees; the "bushes" were the scrub drawn on them, one in about every other
slice. Gone -- but they were drawn only, with no collider, so nothing a car or
the routing met has changed. Their random draws are still taken: everything
placed after the quarry measured identical (2765 instances, same positions;
the road graph the same).

### No haul road up the ledges

*"Can you remove the root given zigzag and up the quarry bit? Because that
kind of, yeah, can't do that. And obviously then you have to think of a new
route ... you could make another dirt track, the other end, of the quarry.
For the other vehicle to go up and down ... The only thing is, it might look a
bit too symmetrical ... Also, it might have the same issue as we did have for
ages with the weird like movements."* The haul road is gone -- its ramps,
their colliders, its three police roads with a junction on each ledge, and
`tests/haulroad.js`. A ledge is reached only by falling onto it now, which
the ledge arrest is for. The police's quarry roads are the track and on
across the floor to its middle.

A second dirt track was not built, for both of the player's reasons: the
first track's cutting took weeks of rim pins, bank fades and finer rock
slices to stop throwing cars about, and every one of those would have to be
done again at a second cutting. Instead the two dump trucks split the work:
the one that ran the track still runs it, up and down from the road to the
middle of the floor, and the haul road's truck works along the foot of the
back wall (`alongBackWall`, 18 m in from the faces, 0.8 rad either way of the
back, about 74 m), on the far side of the floor from the track, so they
never meet. Its offset still takes its random draw, and the haul road's first
rise is still worked out so the scree heaps take theirs: everything placed
after the quarry is as it was but the bales, which are cleared off the
trucks' paths and so moved with the new one (instance sum -28460.5 ->
-28395.8, bales only). `tests/movers.js`: the old haul truck floated 0.41 m
over the ground at its worst; the back-wall truck 0.00, sinks 0.00. Driven
150 s headless: the track truck 867 m, the back-wall one 566 m, both upright
(worst tilt 0.02), the back-wall one 26-46 m from the middle at its turns and
along its run -- the rock starts at 61.

### Traffic that gets itself chased

*"If they hit a police car, or if a traffic runs a red light, or if they block
a police car's way ... I want then ... a proper wanted level to start on that
car ... the same properties ... of the first runaway car we've ever made ... it
still looks like a civilian car, but it wants to start running away and use
the same routing system ... And have independent heat levels that you can
slowly go up."* (`game/suspects.js`)

* **What starts one.** A traffic car hits a patrol car; sits stopped in front
  of one for 12 s with no red light to explain it; runs a red light with one
  within 80 m to see (game/traffic.js, a 1-in-10 chance at each light when
  watched -- Haldon Vale has no lights, so this is for a map that does); or,
  the country's version, floors it in front of one: once a second each
  traffic car a patrol car can see within 45 m has a 3% chance, and is not
  asked again for 40 s. At most two at once. In `tests/suspects.js`, five
  minutes with nobody forcing anything: one, a car bolting, caught and parked.
* **The chase.** The car stops being traffic and the getaway driver
  (`ai/runner.js`) has it, running from the start -- same routing, same
  driving as the burglar's car. The patrol car that saw it goes after it. Its
  wanted level is its own: 1 to start, +1 every 45 s it is in sight, +0.4 for
  a hit, down 1 every 18 s once nobody has seen it for 8 s. Its cars --
  2/3/4/5/6 by that level -- are taken off the dispatcher's board (patrols
  first, while the player is not wanted; new ones otherwise), so the player's
  chase neither counts them nor steers them, and they have their lights on.
  Forced, on Haldon: the suspect ran at 50-94 km/h with the first unit 3-48 m
  behind it for a minute.
* **If the player gets wanted as well.** *"I'd only want like two police cars
  to break off pursuit and actually follow, chase me ... I don't want suddenly
  like 50 police cars chasing me ... pull police cars slowly away from the
  other car."* The player's chase is the dispatcher's as always, at its own
  level -- one star is two cars -- and the suspect keeps its own. When the
  dispatcher is short it takes the suspects' cars first, one every 4 s,
  nearest to the player first, never a suspect's last, and waits for that
  rather than sending new ones. Forced: suspect at 4.5 with 6 cars, player at
  one star -- the player's chase was the board's 3 cars, the suspect kept 6.
* **Caught.** *"A full busted thing. But nothing needs to appear on the
  screen ... that car to then kind of not move for the rest of the map ...
  off the road."* Stopped (under 1.5 m/s) with a unit's bodywork within 3.2 m
  for 5 s -- the units stop pushing a car that is all but stopped, which they
  did, shoving it along at 3-20 km/h so the arrest never came -- and it pulls
  onto the verge and stays there, handbrake on, for good: 3 m off the road,
  moved 2 cm in the next 15 s. Its cars go back on patrol. A radio line, no
  screen.
* **Lost.** Its level run down to nothing: the cars go back on patrol, and it
  drives on and is taken off the map once nobody can see it, 320 m away.

Not done: a guest in a multiplayer game sees the car, but the suspect's state
lives on the host only.

### Hit the police player, or crash in front of one

*"If I'm the police car, okay, in a single player world, if a normal traffic
car hits me, the pursuit starts, right? Also, if two civilian cars hit each
other, I would like one to stay where they are, or come off the road a bit ...
and I want the other one to speed off, and then the police to begin pursuit of
that vehicle. But only if the police car is in ... relatively close visual
range."*

The player's own police car (solo police side) was never on
`dispatcher.units`, so nothing it saw or was hit by counted. Now:

* **Into you.** A traffic car touching your car at an impact over 2.6 m/s
  becomes a suspect ('hit', +0.4 heat) -- but only one that drove into you
  nose first (its heading within ~70 degrees of the line to you). Rear-ending
  one yourself is your doing: staged at 45 km/h into the back of a parked one
  (4.7 m/s impact), nothing happened, as wanted.
* **Two into each other.** A traffic-on-traffic impact over 2.6 m/s, within
  60 m of a police car -- yours or any AI unit -- with a clear line to the
  crash: a coin decides which runs ('crash'); the other pulls onto the verge,
  stops, and is taken away once nobody can see it 320 m off. A patrol-role AI
  unit that saw it gives chase; otherwise Control sends one.
* **Your car counts as police** for the suspect's sight and the arrest gap.

`tests/crashwitness.js` (solo police side), staged on the straight road
nearest the start:

| case | after 2-3 s | after 20 s |
|---|---|---|
| traffic car into you at 40 km/h | running, 1 unit | running, 2 units |
| you into the back of one | nothing | -- |
| two crash 25 m in front of you | one running (1 unit), other pulling over | running (2 units), other parked |
| two crash 250 m away | nothing | nothing |

Traffic brakes for a police car in its road, so the rig holds the first car
on full throttle until it hits -- left to itself it stopped 12 m short.

*"If a civilian car hits me, it still doesn't work."* Two faults. It looked
once, the frame after the knock, for a traffic car still **touching** --
usually they had bounced apart by then and the hit was dropped for good
(staged hits at 15, 25 and 40 km/h into a stopped police car, 4-8 m/s
knocks, none counted). And blaming only a car pointed nose-at-you left out
side hits. Now a fresh knock over 2.6 m/s on either car, with the traffic
car's bodywork within 1.2 m of yours, is a hit; it is yours, not its, only if
it was coming at you under 1.5 m/s and you were closing faster, by the
velocities kept from just before the knock. A first try at that blamed
whoever closed faster, and a head-on at 40 km/h each (you 9.9 m/s, it 5.4)
came out as your fault -- hence the 1.5 m/s floor. At 60 Hz, 3 s each:

| case | result |
|---|---|
| head-on, both 40 km/h | running |
| into your side at 30 km/h | running, 1 unit |
| you scrape past a parked one at 40 km/h | nothing |
| you into the back of one at 45 km/h | nothing |

Still *"no, still does not work"* -- on the live site, and asked what had
happened the player was not sure, and may have hit the car themselves. So the
blame went: **any** knock between you and a traffic car over 2.6 m/s starts
it, whoever drove into whom. The back of one at 45 km/h now runs (1 unit at
3 s); the scrape past a parked one at 40 km/h is still nothing, under the
2.6 m/s.

Runner mode, `tests/suspects.js` 180 s, fresh page each: one suspect before
(a hit on a patrol), one after (a bolt) -- no crash-witnessed suspects in
that run, nothing changed.

### Over a hedge is not through it

*"With hedges, you know they slow me down. Well, if I even jump over the
hedge, not even touching it, it still slows me down."* A hedge's collider
stands 6 m high (HEDGE_SOLID, for the AI's sight lines) over a drawn hedge of
1.6-2.3 m, and `_hedgeDrag` charged for any overlap with it. Each hedge now
keeps the height of its drawn top (`sim.hedges` is a Map), and the drag needs
the car's underside below it. `tests/hedgejump.js`, the player's car sent
across one hedge (drawn top 2.2 m) at 60 km/h, coasting, 2 s:

| | before | after |
|---|---|---|
| through it on the ground | drag, 33 km/h | drag, 22 km/h |
| jumped clear, underside 5.4 m up | drag, **25 km/h** | none at that hedge |
| skimming it, underside 1.8-2.2 m | drag, 25 km/h | drag, 27 km/h |

The jump still ended at 49 km/h: it landed in the next hedge along, 14 m on,
underside 1.8 m up -- that one it went through. The "through" figures are
two batches in one page and not comparable with each other.

### Police on your own: an open world, no getaway car

*"If I'm the police car, right, in single player, can you make it so it
removes the runner, so you almost just act like a patrol car, and then ...
if a civilian car hits you ... it will like pop up as a pursuit. ... it's more
open world, less set challenges."* Solo police (`Game.openWorld`) spawns no
getaway car. Without one the quarry falls back to the player, a police car,
so their heat is held at 0 and the provocation and red-light checks are not
run: nothing makes you wanted and nothing ends the game. The pursuits are the
traffic suspects -- hitting you, crashing in front of police, bolting or
blocking -- each announced on screen ("PURSUIT: vehicle failed to stop after
a collision with a police vehicle") and marked on the minimap where the
getaway car was: live while police can see it, its last place for the search
window after. No score in this mode.

Measured, open world, Haldon Vale: 30 s flat out past patrols, heat 0 and no
outcome. `tests/suspects.js` 180 s: two suspects (a hit, a bolt), one caught
and parked, one still running. `tests/crashwitness.js` unchanged from the
runs above. A forced suspect: marker on at once (last place), two units on
it at 40 s.

*"There's no red circle that appears around the fleeing car. Also ... the
[line] that says what kind of [thing] a car's trying to [do] appears a bit
too quickly, and also kind of in the middle of the screen too much ... keep
it up for a little bit longer. Also, the helicopter doesn't have a target ...
it says no target."* Three things that hung off the wanted level, which in
the open world is always nothing:

* **The red ring** on the minimap was drawn only at a wanted level with the
  force in contact. The open world hands the HUD the suspect's own range
  (`hud.suspectRange`, its 170 m SIGHT) while it is seen.
* **The notice** moved off the centre-screen line (3 s, snapping in) to its
  own box up top (`#notice`, red-edged): 0.9 s fade, 7 s up. The status
  line top left now says `PURSUIT — 2 UNITS ON IT` / `SEARCHING FOR THE
  VEHICLE` rather than NO ACTIVE PURSUIT.
* **The helicopter** asked only for a multiplayer suspect or the `?air=1`
  practice car. It now takes the nearest suspect being chased
  (`Game._airSuspect`), and its eyes count as a unit's for that suspect
  (`airSeenAt`). Staged 94 m behind and 70 m up one: EYES ON, the suspect
  seen with its only unit 453 m away, status PURSUIT, ring drawn.

*"In single player, when ... a normal car hits you, there's no wanted
levels ... Spawn is normal ... start chasing that vehicle ... And then if a
normal other patrolling car that isn't in a pursuit goes past the pursuit, it
joins in."* The stars and bar on the open world's HUD are now the hottest
suspect's own level (`Suspects.wanted`) -- the player's stays 0, so nobody
turns on you. Units are still sent by that level as before, and on top of
them any patrol within 90 m with a clear line to the car joins, once a second,
up to 8 on it (`JOIN_NEAR`, `JOIN_MAX`), only while the player is not wanted.
Staged: a forced 'hit' (1 unit sent, one star), a patrol put 40 m behind it
-- on it within 1.5 s; at 20 s, 2 units, its level 1.48, the player's 0.

*"When the police are in pursuit, can you make it so their dots on the map
flash red and blue? Also, I want the police to still be on the map when
they're in pursuit of another AI traffic vehicle. ... another player [who's]
the police car, from the criminal point of view, I want them to be on the
map ... the same kind of round circle as how it looks for the criminal ...
blue."* Three minimap changes (`Hud._drawMinimap`):

* **Units on a traffic suspect are drawn.** `Suspects` takes them off
  `dispatcher.units`, which was the list the map drew from, so they vanished
  the moment they started chasing. The map now also draws
  `Suspects.units()`.
* **Chasing units flash** red/blue, swapping every 260 ms. Chasing is: on a
  suspect, or an AI unit in any role but patrol/hold, or a remote unit while
  the force is after you (a remote unit's role is always PURSUE, so it says
  nothing). Patrols stay the plain blue. The tail keeps the role colour
  (orange intercept, red PIT/box), which the dot no longer shows.
* **Another player in a police car** (a remote unit whose id is not an AI
  `#` id) is the escapee marker's ringed 8 px dot, in blue, white edge.

Checked by drawing the map by hand (the pane's frame loop is throttled in the
background): Haldon Vale, a forced suspect with its unit 130 m off -- 135 px
of the dot red one frame, blue the next; the five patrols unchanged. A
stand-in remote unit with a player id drew the white ring; with a `#` id, not.
Not tried in a real two-player game.

*"On a phone ... a tiny button at the side named sirens, and it can turn off
and on the sirens ... when you're a police car. And also on keyboard ... Is Q
a good key?"* Q: bound to nothing, beside WASD, and in none of the typed
shortcuts (apple, five, st, log). The phone gets a small SIRENS button at the
right edge above the pedals, shown only in a police car you are driving, lit
while on; it presses Q (`core/touch.js`). `Vehicle.sirenOn` on your own car
now decides three things that hung off the wanted level before:

* **Its lights.** Your car is lit when the siren is on and only then. It is
  switched on for you when somebody becomes wanted (as the lights always were
  in a multiplayer chase) and Q has the last word from there.
* **The sound**, heard as a car 60 m off (the wail) -- right on top of you
  it would drown the engine and the radio.
* **Traffic pulling over.** `Traffic._sirenNear` returned nothing at heat 0,
  so the open world's traffic never gave way to you. Your car now counts
  whenever its siren is on, whatever the heat; AI units still need a chase.

Staged on Haldon Vale, the player 30 m behind a traffic car at 22 m/s for
0.7 s: siren on, it pulled over (`pullFor` 4); off, nothing. Over the net the
state rides as `FLAG.SIREN`, so another player's car is lit and heard when
they switch it on. That part is not tried with two machines.

*"When you're the police, it doesn't show a busting symbol when anyone's
busting, either the police cars or you ... multiple cars can start running
from the cops at the same time ... two dots ... on the map ... more police
cars will spawn ... If there's a few patrol cars really far away from me, I
just despawn them ... we only need 3 ... when you have a collision with a
traffic vehicle, I don't want every single traffic vehicle to run away ...
maybe like 25% ... [the rest] turn on the hazards ... stop where they are,
pull over ... I don't want them to like run."*

* **The busted meter** read the player's own heat, which the open world pins
  at 0. It now shows the arrest nearest done on any suspect, yours or a
  unit's (`Suspects.bust`, fed in `Game._openWorldMarker`). Staged, the
  player stopped against a held suspect: meter and `pinFor` in step, 0.5 s
  per 0.5 s, draining when it slid away.
* **Two at once** was already allowed (`MAX_SUSPECTS` 2), but the map showed
  only the nearest. Every running suspect now has its marker
  (`hud.moreSuspects`); the red ring stays on the nearest. Staged two: units
  2 and 3 on them for 40 s, both on the map; a third was refused.
* **Patrols thinning back to three** already happens: tier 0's budget is 3
  and `Dispatcher._manageRoster` retires the furthest, never in sight. After
  the two chases ended, 8 police (3 patrol + 5 on suspects) were back to 3
  within 15 s. Not changed.
* **Hit by (or hitting) a traffic car**: `HIT_RUN_CHANCE` 0.25 run; the rest,
  and any past the two that can run at once, pull onto the verge and stop
  with **hazard lights** on (`Suspects._pullOver`, `HazardLights` in
  `game/effects.js`: four amber lamps at the body's measured corners, ~1.5
  flashes a second), and go once nobody can see them. The car that stops
  after a crash between two traffic cars gets hazards too. Staged, 24 hits
  that registered: 3 ran, 21 pulled over, every one with hazards.

### Arrests without you, the gap between cars, and held aim in the woods

*"It just seems to go down really slowly ... a police cars can't bust normal cars.
Like I have to be there for them to bust it ... wanted level 5, and there were like
4 cops ... it goes through the floor and you can't bust it ... I'm supposed to be
like hitting a police car, and there's like still a visible gap ... when I go on my
side, my wheels fade through the floor."*

* **The busting bar** ran back at a quarter of the player's own rate. Now the same
  (`BUST_DRAIN` 2.2).
* **Arrests.** `tests/aibust.js`, the player parked far away: 1 of 3 caught in 100 s.
  In one, units were on it for 100 s, 0.63 damage, and it kept going: a unit can only
  arrest a stopped car and a fleeing one never stopped, unless it hit the player.
  Now a driver has nerve (`NERVE_*`): tailed within 25 m it goes in 40 s, a knock
  takes 0.15, 0.6 damage ends it. It stops and waits, and cannot then be lost. And a
  unit braked for the arrest 5.2 m off, outside the 3.2 m that counts; now inside it.
  After: 3 of 4 caught, at 32-55 s; the fourth got away at 100 m with 2 units, fairly.
* **Five stars, four cops.** The open world has its own table (`OPEN_WORLD_UNITS`
  2/4/7/10/14, was 2/3/4/5/6), asked for every 1.5 s, `JOIN_MAX` 16. Forced to five
  with the player away: 14 units in 20 s, 40 cars on the board. Runner games keep the
  old table so a suspect does not take the player's chase.
* **Through the floor.** Traffic's bodywork ignores the hills (Vehicle); a car let out
  of traffic kept that, so off the road or on its side nothing held it up.
  `Suspects._groundIt` puts it back. `_rescue` is the backstop: over 1.2 m under, back
  on the nearest road; staged 4 m under, on the road within a second. Not reproduced
  as it happened in play. And a car still for 10 s can be arrested from 22 m, for one
  stuck somewhere nobody can drive to.
* **The gap.** The collision box was centred on the origin, the centre of mass, and
  the bodywork is not. Past the nose and short of the tail: patrol 0.19/0.20, van
  0.22/0.19, hatchback 0.26/0.26, estate 0.30/0.30. `colliderZ` per car (`BODY_MIDDLE`,
  off the fitted models), ends now within 0.04 m but the Interceptor, Unmarked and
  Badger, whose models are 0.15-0.39 m longer than their boxes and overhang.
  Two patrols driven nose to nose: drawn gap -0.03 m, about 0.38 m before. Width not
  changed: the measure includes mirrors, so it cannot say. Keepup with it, below.
* **On its side.** Bodywork rests on a heightfield sunk `HILL_SINK` under what is
  drawn, and the wheels stand beyond the box. `Game._tippedLift` draws a car tipped past
  up.y 0.8 clear of the ground, eased in, at most 0.8 m; on its side on Haldon, 0.52 m.
  Drawn only. The slight sink upright that was mentioned earlier is not measured here.
* **Held aim in the woods** (the player's design, `_holdWoodsAim`): off the road after
  a target off the road with trunks about, aim 1.4 s ahead of it (at most 40 m) and
  hold that point until the car or the target reaches it or passes it, it drifts 45 m
  off the target, or 3 s. `tests/force.js` kind `trees`, 4 runs, fresh pages:

  | | near | closest | hits (hard) | trees |
  |---|---|---|---|---|
  | off (`__noWoodAim`) | 30% | 52 m | 25 (7) | 12 |
  | **on** | **38%** | **45 m** | **28 (4)** | **12** |

  Closer and fewer hard ones, tree touches no fewer: a gain, not the cure hoped for.

`tests/keepup.js` on all of it, Haldon Vale, 4 routes: at 120 mean 100, with it 21%,
8 hits, 0 hard; at 150 mean 99, with it 8%, 4 hits, 1 hard; no trees, no wrecks. Against
97 and 103 before this section, so no worse in the noise.

### A bug hunt, and the judder

*"Just fix any bugs you can find ... Try to stop it juddering so much. Try to make the
helicopter better. Just make stuff better. But don't actually change anything like core."*

Found by reading, each confirmed staged:

* Units on a civilian were **silent**, and **traffic did not pull over** for them: both asked
  `dispatcher.units`, and those units are off it. Staged, nobody wanted: `sirenSounding` two,
  `_sirenNear` true.
* In multiplayer a police player's **hit on one of those units was dropped** (`_netApplyHit`
  looked in the same list). Fixed by reading; not staged.
* **Caught civilians stayed for ever and counted against `Game.carCount`**, so a long game ran
  out of room to send police. `MAX_PARKED` 4: 7 staged at 700 m thinned to 4 once unseen.
* A runner caught while on a long-range line kept its `planned` flags. Cleared.

`tests/soak.js`: Haldon Vale 300 s, Wexbury 150 s, Ashfield 90 s, "nothing to report" on all:
no NaNs, no cars under the world, no thrown frames, bodies level.

**The helicopter's judder was a real bug.** Cars step on the 120 Hz physics clock and are drawn
between steps by the fraction left over (`alpha`). The aircraft steps once a frame but was drawn
with the same `alpha`, a meaningless number for it, and its camera with it, so each frame landed at
an arbitrary point along its travel and the world shook. `tests/helijudder.js`, 200 km/h dead
straight, half a millisecond of wobble in the frame time: camera movement a frame 0.05-1.01 m where
0.93 is right, mean error 3.0%. Drawn at its position: 0.895-0.95 m, which is the wobble itself,
mean error 0.4%. At an exactly steady 60 Hz there was never any error, which is why it hid.

**Time per frame.** `tests/hitches.js` times each part of `_update`. Per frame on Haldon Vale:
suspension and tyres about 6 ms, physics 3, the force 3, traffic 2. Things cut, none changing what
happens:

* `RoadGraph.nearestEdge` was half of traffic's cost. Written without a `Set` a call or an object a
  segment: identical on 2,382 random points, 7 times quicker (65 to 10 microseconds). A first go
  with a helper closure came out 30% **slower** than the original: the engine had already been
  optimising the objects away, so check before believing "no allocation" is quicker.
* Traffic over 90 m from anybody thinks every third frame (`DRIVE_NEAR`); traffic asks about hedges
  no more.
* The long-range planner warmed at map load: its first plan cost 33 ms against 2.4 ms after.

The spikes of 100-200 ms in the first profile were compiling and collection, not steady cost: in a
warmed page no function in the force exceeded 10 ms. p50 on Wexbury 8.7 ms, p99 32.

Not measured: anything in the renderer. The Browser pane is hidden and draws about once a second,
so judder from the graphics side cannot be seen from here, nor a frame rate on the player's own
machine. Nor was a hands-off sink in the helicopter changed: `tests/flyheli.js` has it at 2.8 m/s,
which is what the player asked for ("without pressing W it should just start losing power"). A
comment still saying otherwise was corrected.

### Civilians you cannot wreck with one knock, on the police's planners

*"The civilian cars, like when I hit them once, they seem to suddenly get 100% damage. And they
basically can't move ... Can you also give them the same routing system as the police? And ...
lots and lots and lots more health ... it doesn't slow them down anywhere near as much as it
would a player."* A police car is heavy, so a knock was a big change of speed for a light car:
30 m/s of it came to 0.82 damage at a durability of 1.4, and 0.92 disables. Every traffic car
now has `durability` 11 (that knock 0.10), `wreckPower` 0.7 (a player's car keeps 0.10 of its
engine at full damage), and `neverDisabled`. A fleeing one uses the police's planners
(`Runner._planners`): stopped 0.8 s, a local plan out; off the road at speed, a long-range line
to the junction it wants.

`tests/fleeing.js`, 6 runs, then `tests/aibust.js`, 4: damage reached 0.55-0.66, now 0.00-0.05;
longest stall 5.3-5.7 s, now 3.2 s; time stopped 3% to 1%; mean 72 to 70 km/h, the same in the
noise, so the planners have not made them measurably quicker, only less stuck. Caught with the
player away, 2 of 4 to 4 of 4, at 31-75 s: small numbers, and it is now nerve that stops them
(`NERVE_DAMAGE` no longer comes into it), so a level of toughness did not make them escape.

### Night glow

A real bloom is a post-processing pass, with add-ons the game does not have (another download) and a full-screen cost. The game
already draws its night lights as soft additive halos, so the glow is made the same way: every street lamp gets a second, wide,
faint halo (12 m, 0.22; 0.34 in the rain), and every lit window (world/windows.js) a soft warm one a little out from the wall. GPU
time at night on Wexbury, paused, glows on and off in turns: 9.3 ms against 8.9 on average -- about 0.4, inside the noise.

### Sharper shadows, further out

The sun's shadow map is 2048 pixels over 200 m round the car, from 1024 over 170: a texel 10 cm across, not 17. GPU time at Haldon's
start, the game paused and the camera held, three turns each: medians 6.5 ms for the old, 6.4 for 1536 over 200 m, 6.6 for 2048 over
170, 6.2 for 2048 over 220 -- inside the noise. Not paused, with the game moving between readings, 2048 over 220 m read 2 ms dearer
(10.0 against 7.9), so it may cost up to that on this laptop; the game drops shadows by itself when the frame rate falls
(`_trackPerformance`). Readings with the game running here twice collapsed under 1 ms partway, the car having gone off the map and
the camera to the sky: measure paused (`SHADOW_MAP`, `SHADOW_HALF`).

### Long grass and flowers on the verges

Where a road met a field the grass stopped at a hard edge, flat. `game/verges.js`: a band of tufts along both verges of every road,
1-5 m out from the edge, one every 1.1 m less a quarter for gaps, a sixth of them with white, yellow or purple flowers; two crossed
cut-out panels each (4 triangles), shade, size and turn from a hash of the place; only on grass, not against buildings. 23,276 on
Haldon Vale. One batch a 100 m cell, hidden past 150 m; nothing collides with them. The first green was vivid and stood out of the
fields like plastic; now muted to them. GPU time on Haldon, shown and hidden in turns: 11.1 ms against 10.8 on average, the last
pair 9.3 / 8.2 -- somewhere between a third of a millisecond and one. `window.__noVerges`.

### Parked cars

*Street clutter.* Wexbury's streets had nothing standing in them but lamp posts and bins. The town generator now picks a drive
beside about a third of the houses (by where the house is, no random draws; not shops, not farms), off the road and the pavement
(1.2 m margin), clear of every other building and of each other, and makes each one solid as a building is, so trees, spawns and
the police keep off them: 170 on Wexbury. Not in the road: a car parked in a lane would change every chase down it.
`game/parked.js` draws them once the car models are in: a traffic model each, its paint from the traffic's colours, sat on its
springs, with the game's wheel; one batch per part of each model, in 120 m cells hidden past 230 m (a model is about 5,500
triangles). GPU time, shown and hidden in turns at Wexbury's start: 4.3 ms against 4.2 on average. `window.__noParked`.

*"On some houses, can you put driveways where the cars are?"* Every parked car now has a drive under it: 3 m of concrete with the
pavements' grain, from the house end of the car out toward the street until it meets the pavement (buildPavements' own widths), one
flat quad each, in the town's mesh. Drawn only: the grip under it is the grass's, as before.

### Windows on every wall, lit at night

A Wexbury house had a door and two windows on its front and nothing else: from a side street or behind, a blank box.
`world/windows.js`: a row of windows a floor on every wall (two floors over 5.5 m), flat panels a few centimetres proud, drawn into
the houses' own meshes (so they are in the buildings' cells); ground-floor ones either side of the door; a shop's floor above its
glazed front. About a third of them (by where they are), and of the old front ones, are copied a hair further out in warm unlit
glass into a `windows-lit` mesh shown only at night (`userData.setNight`, called from `Weather._apply`). Haldon's villages already
had theirs (world/countrylife.js). No random draws, so the town is the town it was. GPU time at Wexbury's start, day: 5.2 / 6.3 ms,
against 3.9 / 5.1 before this and the shiny cars -- a millisecond at most, after the cells took off about five.

### Shiny cars

The cars' materials could always reflect; there was nothing to reflect. `Sky.reflect` catches the sky (dome, clouds, sun glow) over a
ground of grass colour into a blurred environment map once, at the first frame, and sets it on the scene: only the cars' standard
materials read it, the world's Lambert ones do not. Paint (materials named paint/police/van_body) is now no rougher than 0.2
(`PAINT_ROUGH`; it was 0.3-0.45), so the sky reads as a gloss, not a tint. Night: the environment at 0.35. GPU time, Wexbury, on and
off in turns: settled at 5.6 / 4.4 ms on against 5.7 / 3.6 off; the first turns ran 12-17 ms both ways, the shaders recompiling as
the environment is switched. `window.__noReflections` before load to leave it out.

### Buildings in cells

The trees showed it: a map's worth of something in one mesh is drawn whole, twice a frame, wherever you look. The buildings were a
mesh a quarter of the map. `world/chunks.js` (`chunkMesh`) splits them into 150 m cells, keeping the walls-and-roofs material groups,
so off-screen buildings are not drawn and only those near the car go into the shadows. GPU time (`tests/gputime.js`), start of the
map, 40 frames a reading, same position:

| | before | after |
|---|---|---|
| Wexbury | 9.7, 8.9 ms | 3.9, 5.1 ms |
| Ashfield City | 9.7, 10.5 ms | 10.7, 8.0, 6.8 ms |

Draw calls went up, 79 to 124 in Wexbury; the main thread's share of the render call stayed about 2-6 ms either way. The first
reading after a load ran high once (18.9 ms in the city) and is not counted: the first frames after a load are not the game.
`sessionStorage['pc.nochunks'] = '1'` and a reload to compare.

### Trees

*"Trees next."* Every tree on every map was a box under one squashed pyramid. `world/trees.js`: broadleaf trees are a tapering
trunk and two or three lumpy clumps (low icosahedra, flat-shaded), each its own shade, the top one lightest; conifers (a quarter,
a third in Haldon's woods) a thin trunk and three stacked cones, darker and bluer; a leafy clumped grain over them all. Which kind,
the lean and the shades come from a hash of where the tree stands, not from the map's random numbers, so every map and every daily
route is the one it was; the trunk collider and the canopy box are unchanged. A first set of conifer boughs hung to a fifth of the
height, lower than the old crown, and looked like leaves a car would drive through: now no lower than the old crown (0.3 h).

What it cost, and what that led to. Haldon Vale's trees went from 75,360 triangles to 197,080. Timed round the render (the old way),
a view over a wood went from a median of 16.0 ms to 24.6 -- but that timing swung 14-98 ms from turn to turn on this laptop, so
`tests/gputime.js` now reads the graphics chip's own timer (`EXT_disjoint_timer_query_webgl2`), steady to about a millisecond. And
the trees were one mesh a map: every tree drawn twice a frame, for the picture and the shadows, wherever you looked. Now they are
cells of 120 m, each a level of detail: the new trees near, the old 24-triangle ones past 200 m (`chunkTrees`, `lowTrees`). Same
view, GPU time: **old trees 19.8-20.9 ms, new 8.3-9.1.** Better looking and cheaper. `sessionStorage['pc.oldtrees'] = '1'` and a
reload for the old trees; `window.__oneTreeMesh`, `__plainTrees` to switch parts off.

*"When I'm far away from the trees, I can see them, like the normal trees, and then they change when they get closer ... very
obvious in fact."* The far version was the old pyramid. Now it is the same tree in one piece: the same kind, colour and outline
(one clump over a trunk, or one cone), 18-32 triangles; swapped at 260 m, not 200. Same wood view, GPU time 6.2 ms.

### Wear on the roads

*"Road detail next."* `world/roadwear.js`: one more layer over every road between its junction mouths, mapped across it (edge to
edge) and along it, with a see-through texture: paler tyre tracks polished into each half of the road, dust along the kerbs, a few
patches of newer tarmac with a sealed seam, fine cracks, a drain by each kerb every 24 m. Faded in and out over 6 m at each end.
Each road starts at its own point in the texture.

What did not work: darkening, first (grime, dark tracks, dark cracks) -- on tarmac this dark it did not show at all. Then too much:
26 cracks a repeat at up to 0.45 looked like lightning, the patches like holes, and on the wide roads the texture twice across put a
kerb's drain down the middle. Now 9 cracks at about 0.15, patches half as dark, once across every road. Stopping square at a
junction drew a hard line across the road, hence the fade.

Cost, Ashfield City (1,924 triangles of it), ten turns shown and hidden: 10.7 ms a frame against 10.3 (medians 10.7 / 10.1). About
half a millisecond: a see-through layer over every road on screen is drawn twice where it is, unlike the textures before it.
`window.__noRoadWear = true` before load leaves it out.

### Lone Unit backup, the minimap in it, a civilian's ring, bricks that do not repeat

*"The daily challenge today is like very, very hard ... just ramming if you're a police car ... maybe it should be like it gives
you only two police cars backup."* Lone Unit now sends two units at GO, the first two the day's plan puts round the start, the same
for everyone, never replaced (`STOP_BACKUP`, `backupPlan`). Checked, 23 November on Wexbury with nobody in your car: both on the
getaway car within 20 s and 6-50 m off it for the whole 2:30, and no arrest without you: out of time. So they help; you still have
to make it.

*"On the daily challenge ... I could see on the mini map ... the little blue dot like you can see it in multiplayer."* Your own car
is on the force's board in Lone Unit (`Game.selfUnit`, so it can make the arrest), and the map drew that unit as another player's
ringed dot under your arrow. It skips your own car now.

*"In multiplayer ... when a civilian car started running away, they had a larger radius, even though they were on wanted level 1."*
A fleeing civilian's ring, and how far the police could see it, was 170 m at every level; yours at one star is 102. Both are now
70 m plus 32 a star, as for you (`suspectSight`), and the level goes over the network with the car (18th number of `packCar`), so
the other machines draw it the same size. Not tested on two machines.

*"I can see the repeating pattern on the houses. So can you like randomize it?"* The brick now repeats every 3.2 m, not 1.6 (a
1024 texture), carries broad weathering patches, and every wall takes its own offset into it, every other one mirrored (from the
plane it lies in, so a wall's two triangles agree). Roofs take the same offsets.

### The sky and the light

*"Sky and lighting next."* The sky was one flat colour, the same as the fog, so the world ended in a grey-blue wall. `game/sky.js`:
a dome round the camera, deep blue overhead fading to a pale haze at the horizon that is the fog's own colour, so the distance melts
into it; a disc of cloud high up, textured by position so the clouds shrink toward the horizon, faded at its rim, drifting; a glow
where the sun is. Rain: a low grey overcast. Night: a dark sky, dim clouds and 900 stars. The light takes its colours from the
same table (`Sky.lighting`, applied in `Weather._apply`): a warmer sun (0xfff0d6, 1.9 against 0xfff4e2, 1.75), a bluer fill from
the sky, a grassier bounce from the ground, and the fog the horizon's colour. Unlit, unfogged meshes drawn behind everything: a few
hundred triangles and one texture. Cost, Haldon Vale, ten turns with the sky shown and hidden: 33.1 ms a frame against 33.9 (medians
30.5, 31.8) -- nothing, inside a spread of 21-55 ms on a laptop that had been running rigs for an hour. `window.__flatSky = true`
before load for the old flat colour. The bright patch on a car's rear window facing the sun is the glass's own highlight, there
before; hiding the sun glow does not change it.

### Texture on the buildings

*"Amazing job with the textures"* (a friend, of the ground), and then *"Building textures."* The same idea as the ground
(`world/buildtex.js`): textures drawn in code, mapped by world position, multiplied over the colours the buildings already had.
Each face is sorted by which way it faces -- walls brick in Wexbury, Haldon's villages and farms, concrete panels in Ashfield City;
roofs and tops tiled, or gravel in the city -- into two material groups on the one mesh. The first brick (bricks 0.7-0.9 of white,
3 px mortar) did not show past a few metres; 0.6-0.82 with 4 px mortar does. City panels at 1.5 by 0.75 m read as bathroom tiles
on a tower; 3 by 1.5 m read as a facade. Cost, Ashfield City, 1024x768, Intel graphics, six turns: 13.9 ms a frame with, 13.7
without -- inside the noise. `window.__flatBuildings = true` before load for the old look.

### WebGPU, measured and not switched to

*"Please can you switch over to WebGPU because I suppose that is just upsides, right? Yeah, I'm assuming the graphics will look a
bit better."* Tried first, not switched (`tests/webgpu.js`, `vendor/three.webgpu.min.js`, three.js r185 like the rest): the same
scene drawn by the game's WebGL renderer and by a WebGPURenderer beside it, each frame timed to the end of the GPU's work, turns
alternating, on this laptop's Intel graphics at 1024x768:

| map | WebGL | WebGPU |
|---|---|---|
| Ashfield City | 11.6 ms | 9.9 ms |
| Haldon Vale | 20.1 | 18.6 |
| Wexbury | 8.9 | 9.1 |

Single turns vary by 20-40%, so 1-2 ms at best. The two pictures are the same but for slight differences in the shadows: a renderer
does not make anything look better by itself. Why so little: the game already draws a whole town in about 41 batches, and the cost
per batch is what WebGPU saves. Against that, switching means the one custom shader (`game/effects.js`) rewritten for it, an
asynchronous start, and browsers without WebGPU falling back to its WebGL2 path, which is not quicker than what is here now.

### The invisible wall in multiplayer: other players' cars and the guest's police

*"There's still ... an issue with ... hitting an invisible wall on the ground. Happened a lot in multiplayer today when I was with
my friend ... I saw police cars do it quite a lot ... different spots of the map, but it's mainly really steep, pretty steep hills
when you're going very fast."* Every car another machine owns -- the other player's, and on a guest every police car -- is a body
here pulled after what its owner sends (`Game._netDriveRemote`). It is never stepped like a car of our own, so `_hillContact`,
which keeps the bodywork off the hill, never ran for it: up a steep slope at speed its nose hit the heightfield and it stopped
dead for a step before the pull dragged it on. Each player was watching the other's car, and the guest the whole force, hit the
wall. Now such a car meets the hill with neither body nor keel (`Vehicle.remoteHill`): where it is is its owner's to say, and the
pull holds it to the height it is sent. `window.__remoteHill = 'old'` / `'body'` to compare.

`tests/remotehill.js`: the player's car flat out up the 30 steepest slopes on Haldon Vale at 150 km/h, recorded every frame and
replayed into a remote car as if it came over the network. Physics steps in which the remote car lost over 60 km/h: **24, up to
150 (dead stop), before; 0 after.** Frames losing over 30 km/h when the car it copies did not: 23 as it was, 13 with only the
bodywork kept off (as `_hillContact`), 5 with no hill at all, and none of those 5 is a collision. It still keeps within 0.27 m of
where it is sent on average (0.52 before).

**Your own car, measured too, not found.** `tests/hillwall.js` watches every physics step and, for the big losses, what the car was
touching. `tests/hillcharge.js` counted 10-16 of 40 slopes "thrown back" at 150-250 km/h, and looking at them one by one, the
largest -- 196 to 36 km/h in a fifth of a second -- was the bodywork hitting a tree trunk in a wood the rig's clear-way check does not
see. Counted after the car's own corrections (`_rideUpHill` puts back what the keel takes), the Runner had 0 walls in 40 slopes at
150, 200 and 250 km/h; police 0 at 150 and 1 at 180, the Stiletto 2 at 250, all of those with the car already over on its side
(up 0.46, 0.44, -0.35). Before the correction the keel does take 60-133 km/h in a step on 6 of 40 slopes at 150, and it is put back
the same step. So if your own car still hits it, it is somewhere these straight runs up the slope do not go (at an angle, over a
crest): say where.

### Respray, and the police knowing your car

*"Spray paint your car any colour ... purple, red, green, blue, pink ... when you're getting a pursuit, the police ... recognise your
car ... even after they've fully lost you ... if a police car then sees you ... and you're still in the same car ... they kind of flash
their lights ... try to make you pull over. If you ... zoom away ... they would get you in pursuit. But if they do recognise you, then
I want it that it regains the earlier wanted level ... if you spray paint your car a different colour, they won't recognise you ... I
don't want any bar on screen, but ... if they get relatively close to me to almost have a good look at my car, then it bumps up to the
earlier wanted level ... don't bump it down ever."* Asked: from 2 stars up, sprayed at the garage, a car icon by the stars.

* **Respray** in the garage bay, stopped, not wanted: E for the next colour or click one (original, purple, red, green, blue, pink,
  yellow, black, white). The Runner has a paint material; the Stiletto and the Badger are coloured from a swatch strip whose first
  square is the bodywork, so that square is painted over in a copy. Other players see it (the paint index goes in the car packet).
* **On file** (`game/known.js`): a chase that reaches 2 stars records the car and colour and the top level. The icon by the stars,
  in the car's colour, shows while you are in it.
* **Seen again, not wanted**: a patrol car that sees it within 70 m comes after you, blipping lights and siren ("Vehicle that matches
  one from earlier. Going to have a look."). A good look -- 2.5 s within 22 m, in sight -- and the level on file is back. 80 m away
  from it first, and it is a 1-star pursuit for failing to stop, called in with the direction.
* **Seen again, wanted lower than on file**: any unit's good look raises it to the level on file. It never lowers it.
* Single player only: in multiplayer the heat is one machine's.

*"I went behind a hedge and I was quite far away from it, and then it regained pursuit of me. Like you need to be much closer to the
police car, and also within line of sight of it because I was behind a hedge."* That was the failing-to-stop rule: 80 m from the car
looking at you, seen or not. Now it is 60 m and only while it can still see you (hedges block sight); out of its sight 4 s and it
has lost you, back to its beat with no pursuit ("Lost sight of that vehicle"). It comes to look from 40 m, not 70, and only in
sight; the good look is within 10 m, not 22. Checked: hidden 70-130 m away, lost at 4.0 s, still no stars; 70-100 m away in its
sight, one star for failing to stop at once; parked, it drove up and the look started at 10 m, two stars at 7.7 s.

*"It needs to be almost a little button at the side, not in anyone's way, that you then press, and then it expands ... whatever
damage you're at, if you're repairing, you can still change the colours."* The respray is a small RESPRAY button at the right-hand
edge with a dot of the current colour; pressed, the nine colours open beside it in a grid, and it closes again when you leave the
bay. It never depended on the damage; checked at 57% while REPAIRING, resprayed green.

Checked headless on Wexbury: 2.4 stars, escaped, a patrol car put 30 m off with the car parked: it set off at once, blipped, and
the 2 stars were back at 6.1 s. Again, driving off at town speeds: it kept up and recognised the car at about 8 s. With the car
taken 130 m away once it set off: 1 star, "failing to stop"; then a unit 25 m off raised it to the 3 on file in 8.5 s. Respray: the
paint lands on all three cars (pixel read back: 232,86,155 for pink).

### Texture on the ground

*"It'd be nice to have a bit more texture on the ground."* Grass, fields and Haldon's hills get a grass grain, and roads and
pavements a tarmac one (`world/groundtex.js`): textures drawn in code, tiled by world position, multiplied over the colours already
there. The first tarmac was a 1 cm speckle and showed nothing: mipmapping averages anything that fine to flat a few metres away.
Coarser patching and stones of a few centimetres show. Cost, Haldon Vale, 1024x768 on this laptop's Intel graphics, four turns each
in the same scene: 23.2 ms a frame with it, 23.0 ms without -- inside the noise. (And 23 ms is the GPU alone: on this machine the
graphics chip is a good part of why it lags.)

### The daily: more different routes

*"It's basically the same route every single time on each map. It wasn't exactly the same route, but it was very similar."* The route
was the quickest way between two random places, and the quickest way is mostly down the same main roads. For days after 20 November
(earlier tables keep their routes) every road costs 1 to 5 times its time, its own figure for the day (`pickRoute`, `ROUTE_JITTER`,
`RoadGraph.route`'s new `weight`), so the day's quickest way is not always the bypass. Measured with `tests/dailyroutes.js`, the next 30
days that land on each map, every pair compared: share of road in common, and pairs sharing more than half.

| map | before | after |
|---|---|---|
| Wexbury | 17.8%, 68/435 | 10.4%, 25/435 |
| Ashfield City | 7.9%, 16/435 | 5.5%, 6/435 |
| Haldon Vale | 21.6%, 77/435 | 25.6%, 83/435 |

Jitter 3 and 8 measured too: Wexbury 11.4% / 9.0%, Haldon 26% / 24%. **Haldon is not helped**: it has 81 roads, 58 of them wide enough
for the route (11 km), and 1.1-1.5 km across a network that small mostly has to share. Tried and dropped: letting it use the 6 m dirt
tracks (7 km more): 22-23%, over-half pairs 77 to 53, not worth a Stiletto on gravel. Also dropped: each day steering off the last six
days' roads on its map and choosing the least shared of six routes: Wexbury day-to-day share 17.7% against 10.1% for jitter alone,
because the days it remembered were worked out without that memory and were not the routes they actually got.

### The daily: Lone Unit and Eyes in the Sky

*"Loads more different daily challenges ... where you're the police and you have to stop a criminal but you have no police help ...
a helicopter, where you have to ... stay on them for a certain amount of time."* The date now also picks one of three types
(`dailyPlan`, from its own seed so the day's map and car are what they always were; every day up to 20 November stays Escape, so
those tables mean what they did). The next 30 days: 11 Escape, 7 Lone Unit, 12 Eyes in the Sky. A first draw clustered (four helicopter
days running); the type seed is mixed and its first six numbers thrown away.

* **Escape**: as before.
* **Lone Unit** (interceptor or police SUV): the getaway car starts 140 m up the day's route, held through the countdown, and runs at GO
  with three stars on it. Nobody else is sent. Your car goes on the force's board as a human unit (`Game.selfUnit`, the same stand-in as
  a police player in someone else's game), because the arrest is `Heat._checkBust` measuring the gap to the nearest unit and without it
  you could never make one. Arrested is the finish; the wanted level running out ("They got away"), 100% damage or 2:30 is a fail.
* **Eyes in the Sky** (helicopter): it starts on the ground at the route's start. Every moment the crew can make the car out
  (`FlyingHelicopter.canSee`) counts; 30 s of it in all is the finish, by 2:30. The car is kept at three stars so it keeps running.

No gates, blocks, route line or ghost in the two new ones; the preset traffic stays. Checked headless: Lone Unit, the car fled at
113 km/h and was 187 m off 6 s after GO; parked against it, held still, the arrest came at 5.0 s and the day was won; left alone, it got
away at 70 s. Eyes in the Sky, the car fled, the helicopter on the ground saw it for 0 of 20 s; held 60 m over it, 30 s in sight took
29.5 s and the day was won. R put both back to the countdown. **Not measured: whether a person can catch the car alone in 2:30, or keep
it in sight for 30 s.** That is a play-test.

### The daily: every police car and every traffic car preset

*"I just need you to make the ... traffic and the police spawns the same. That's all."* Seeding was not enough: the force spawns on
timers and from where you are, so a different drive still met different cars. In the challenge now the force spawns nothing of its own
(`spawnPoliceNear`, `spawnPoliceAhead` and `spawnRhino` refuse), and `DailyChallenge._planSpawns` decides it all from the day's numbers
when the route is built: four police round the start; then one for each 110 m of route you reach, put down about 140 m off the route
160 m further on, on a side road (`Game.spawnUnitAt`); and 14 traffic cars down the route on alternate sides, laid out at every start,
with the traffic's own spawning off (`Traffic.preset`, `Traffic.place`). The roadblocks were already preset. What each car does once it is
there still follows you. Checked, two different drives (one off at once, one waiting 4 s with the camera swung round): the same 14 traffic
cars at the start, and the police met in the same order at the same places, 7 of 7.

*"Can you actually add traffic on the first map ... the American map ... it has no traffic."* Ashfield City is in `TRAFFIC_MAPS` now.
Measured first, as HANDOVER asked (`tests/keepup.js`, ghost at 120 km/h, three routes): the police without traffic 72 km/h, with it 6%
of the time, 25 hits; with traffic 71 km/h, 17%, 10 hits. No worse for it.

### The daily: the same police every attempt, as near as it goes

*"He basically just got insanely lucky ... about the police spawns. So I want you to make the traffic and police spawns ... exactly the
same every single time you run."* Every start of the daily now: every police car taken off, the traffic cleared, the suspects reset, a
new dispatcher (its timers outlived a reset), and the game's random numbers started again from the day's seed. And "in view", which
decides where a car may be put, is judged from your car (55 degrees either side of the nose, a clear line from the seat) rather than
from the camera, which you can swing round. Measured with the game's driver taking the same line three times, 20 s each, with the camera
swung on the second: before, no car met the same as the other attempt; now the second and third attempts met the same police in the
same places for 14 of 17 cars, and ended 2 m apart. Not exact: small differences in the physics grow over a run (cones and debris left
by the last attempt, for one), and the first attempt after the page loads differs more (7 of 14 the same). Officer's one Math.random is
the game's numbers now.

### No more wanted-level shortcuts

*"Can you remove the quick [way] to get to any wanted level and remove wanted level?"* The number keys 0-5, typing `zero` to `five`,
and `five` then H for the helicopter no longer do anything, and are gone from the controls card. The code is still there for testing:
`window.__wantedKeys = true` in the console turns them back on. Checked: 5 left the level at 0; with the switch on, 3 set it to 3.

Then back, up only: *"I don't want to be able to change it to 0 ... my friend turned it down ... because he was about to die ... I
don't want to be able to change the wanted level down in any way. So I can go up 1, 2, 3, but I can't go back to 2."* The keys 1-5 and
`one` to `five` (and `five` then H) work again, but only for a level above the one you are at; 0 and `zero` are gone, and a request
from another player in the game to lower it is ignored by the host. Not in the daily challenge. Checked: 3 set 3, then 2 and 0 left
it at 3, then 5 set 5. *"The controls should only tell you the things that normal people who go into the game ... need to know."* The
controls card no longer mentions the debug overlay, `st` or `log`; it gained V (replay) and the right mouse button (look around).

### Stuck up on a building

*"You can basically wedge yourself in there, and you can just keep on pressing R to go up because you're ... touching the building ...
make sure it ... kills them or puts a warning up on screen ... with a 10-second countdown. But ... it doesn't actually affect if
someone's doing something actually legit."* `Heat._checkStranded`, for the getaway car whoever drives it: on top of a building (a
building collider under the car, more than 0.8 m above the ground; not a quarry rock or a hedge, which are driven on), or up off the
ground with no wheel down and touching one. Two seconds of it, then "You can't be up there. Get back on the road: 10" counting down;
still there at the end, busted if anyone is chasing, and put back on the nearest road if not. No road or bridge in the game stands on a
building collider. Checked: put on a city roof, the countdown ran 10 to 1 and the car was back on the road; `tests/stranded.js`, the
game's own driver down random routes with three stars after it, flagged nothing at all -- city 90 s, Wexbury 90 s, Haldon Vale 120 s,
26 routes.

*"I can't see my own personal best ... when my friend became the best, then I could see his ghost."* The ghost was fetched once a page,
so a best set in that page did not show until a reload. It is fetched at every start now, and a new best of your own is the ghost from
the next go at once.

### Attempts on the daily table

*"How many attempts it took? So their time and then how many attempts? Because it took me like 20 attempts today."* Each GO of the
day's challenge counts a go on this machine (`pc.dailytries`); the finish screen says which attempt it was, it is sent with the time,
and the table shows it beside each time ("20 tries"). Times posted before this show none. Checked locally: GO, R, GO counted 1 and 2,
the finish said attempt 2, the table "2 tries".

### The daily ghost

*"A ghost of the car of the best run on the daily challenge ... if no one's done it, obviously don't show anything ... an option to turn
it off and on in the pause menu."* Your line is kept five times a second of a run (time, position, heading) and sent with your time;
the server keeps the day's fastest run's line beside the table (`{day}.ghost.json`, replaced when beaten, at most 5,000 samples) and
hands it out at `/api/daily/ghost`. A run fetches it once, and draws a see-through copy of the day's car where that run was at the same
moment on the clock. Nothing when nobody has posted. DAILY GHOST ON/OFF in the pause menu. *"I can see the option to turn on the
ghost, but I can't see the ghost."* It was kept only for a run that went to the top of the table, and the top of 15 November's was a
time posted before runs sent their line, which nobody beat: no ghost at all. Now the ghost is the fastest run that came with its line,
whatever is above it (`{day}.ghost.time` beside it). Checked locally: under a best with no line, a 50 s run with one became the ghost, a
60 s one did not replace it, a 45 s one did. Checked locally: 43 samples sent with a
posted time, stored; on the next run the ghost was where the line said at 1, 2 and 3 s, and hidden with the option off.

### The menu, simpler

*"The menu now is super confusing and has way too much writing on it ... say like multiplayer or single player ... if you choose single
player ... be the police or ... run from the police ... if you choose multiplayer ... be the criminal (host game) or be the police (join
game) ... also have daily challenge there, so it's very obvious ... a nice fresh new look."* Two questions, one after the other: three big
tiles (SINGLE PLAYER, MULTIPLAYER, DAILY CHALLENGE in gold), then, for the first two, a row of two: RUN FROM THE POLICE / BE THE POLICE,
or BE THE CRIMINAL (host game) / BE THE POLICE (join game). Each row remembers the side last picked. The small lines under every button,
the paragraph about joining and chasing, the hint line for the offline modes and the map cards' descriptions are gone; the daily panel's
rules are one line. The title is bigger, with a red and blue light bar flashing under it, the background has a red and blue glow, and
START is a solid blue button. Checked every path (start label, car list, what is shown) and on a phone-sized screen.

### PITs at speed

*"Why aren't they like constantly trying to pit maneuver me and like ram me? ... it seems like [it's] only when I'm slow, but when I'm
going pretty fast they don't seem to."* `tests/fastpit.js`: on the city's longest near-straight run (3.2 km), your car held at 60 km/h
until a police car is on its tail, then at the speed asked for, five stars, the force always knowing where you are. (Cars put down
behind you were taken off the board within 2 s, so it uses the force's own; past the map edge the force drives oddly, so it stays on the
map; the game's own driver lost the road at 140, so the rig steers by a plain look-ahead.)

Two reasons, measured. A PIT was only ever ordered under 158 km/h (`PIT.MAX_SPEED` 44 m/s): at 170 a unit sat 15 m behind with nothing
ordered. That limit is now 62 m/s, past every car's top speed. But ordering is not arriving: at 170, the unit setting a PIT up fell from
147 km/h to 121 while you went from 150 to 161, and timed out 50-70 m back. Its own speed planner holds it -- the arc to an aim off your
rear quarter read as a corner (65-140 km/h), the road bending 100-200 m ahead (92-140), and how far it may see (160). Three things were
tried and measured no better, and are not in: extra engine power while setting up (1.45 times; it is not the engine), the course read as
straight as yours (took the arc limit away; the bend ahead then held it), and looking 380 m ahead instead of 220 (no change to the travel
limit). Letting police drive faster than their planner allows is a change to all their driving, with the crashes this README has
measured whenever it was loosened.

*"Let police drive faster on fast roads, at the risk of more crashes? Yes, try it."* Tried, and taken out again: a "commitment" on the
planner's safe speed for any chasing unit, nothing below 90 km/h and all of it from 150. `tests/keepup.js`, city, three routes behind a
ghost car, 40 s each:

| ghost | | mean | with it (within 60 m) | behind at the end | hits (hard) | lost the back end |
|---|---|---|---|---|---|---|
| 150 km/h | as it is | 86 km/h | 17% | 186 m | 20 (1) | 1x |
| | commitment 1.2 | 88 | 15% | 140 | 17 (1) | 2x |
| | commitment 1.4 | 85 | 9% | 141 | 14 (1) | 2x |
| 180 km/h | as it is | 85 | 16% | 166 | 24 (3) | 4x |
| | commitment 1.2 | 74 | 12% | 247 | 21 (3), 2 wrecked | 3x |
| | commitment 1.4 | 81 | 11% | 177 | 26 (3), 2 wrecked | 9x |

No pace for it, less time with you, and more cars losing it: the city's police are held by what is round the next corner (the
"capped by" columns: clear road ahead 28-41%, line of travel 25-32%), and driving past that only crashes them.

### Wanted level 1 slower, level 2 a ramp

*"Make the wanted level 1 police a bit slower because they're kind of insane. And like wanted level 2, make it more progressive."* A
chasing unit pressed at 96% of its car at one star and 97% at two, and could go at three times the posted limit at any level. Now both
follow the wanted level itself, not its whole stars, so two stars climbs as the heat does (`TIER_PACE` 0.80 / 0.86 / 0.94 / 0.98 / 1.0,
`TIER_LIMIT` 1.7 / 2.2 / 3 / 3 / 3 at one to five). `tests/keepup.js`, ghost at 110 km/h, three routes (`window.__kuHeat` sets the level,
`window.__oldPace` puts the old numbers back):

| | mean | with it | behind | hits |
|---|---|---|---|---|
| one star, as it was | 84 km/h | 29% | 98 m | 4 |
| one star, now | 73 | 22% | 121 | 4 |
| two stars, now | 83 | 19% | 87 | 4 |

### Level crossings: barriers down longer, traffic waits for them

*"The barriers lift up instantly ... make it so it's like longer until the barriers lift up. And also the actual civilian cars actually
busted down the barriers, because you need to make them wait a bit longer until the barriers are fully up."* The lights went off the
moment the last carriage cleared, the arms took 3 s to rise, and traffic, which stopped only while the lights flashed, drove into them.
Now the barriers stay down `BARRIER_HOLD` (4 s) after the train, and `Railway.stopDistanceAt` holds traffic until the arms are fully up.
Checked on Haldon Vale's first crossing: a 4.3 s pass, lights off 4.0 s after it, arms up at 6.75 s, traffic let go at 6.75 s.

### The daily challenge

*"Daily challenges ... everyone is on the same thing ... It would have to be hard though ... level 5 with the helicopter ... you can't
hit anything almost ... you can hit streetlights and stuff, but if you hit a building, tree, any other car [it's over] ... a route system
... a little blue line on the mini-map of which way to go ... rolling roadblocks and spike strips quite often along that route. And ...
give me like a minute almost to get across the map."* Asked: a shared table of everyone's times, and the same car for everyone.

**Same for everyone, without the server.** `game/daily.js` works the whole day out from the date (UTC) on each machine: the map, the car
(Runner, Stiletto or Badger), a start and a finish 1.1-1.5 km of road apart on the road graph, and where the obstacles go. The maps are
built from fixed seeds, so the same date picks the same nodes everywhere. The next week, as checked: Wexbury/Badger, Haldon/Runner,
Wexbury/Stiletto, city/Badger, Haldon/Badger, city/Runner, city/Badger. Always clear daylight.

**The rules.** Five stars and the helicopter from the start, held at five. The run ends on touching anything in `GROUP.BUILDING` or
`GROUP.PROP` (houses, walls, the train, trees, barriers, posts) or any other car, police or not, read off the car's contact pairs
(`DailyChallenge._hitWhat`). Lamp posts, bollards, bins and signs (`GROUP.STREET`), hedges, cones and the ground do not end it. Nor does
being busted, or running out of clock, which starts on your first touch of the throttle or brake. Checked by driving the car into each
at 9 m/s: a building and a tree ended it, a lamp post did not.

*"Make it so ... the police cars, when you get to 100% damage, you fail the challenge ... make police cars do the same amount of
damage [as] at the moment."* Police cars no longer end it on touch: they cost damage as in any chase, and 100% ends it ("Wrecked").
Traffic cars still end it. Checked: a police car driven into your side at 15 m/s cost 6% and the run went on; damage at 100% failed it.

*"Even if I hit a building, I don't want you to instantly end it ... make it so the [crash camera] is disabled."* Nothing ends the run
on touch now: every hit costs damage as in any chase, and 100% ends it. The crash camera is off in the challenge. Checked: into a building
at 14 m/s cost 14% and the run went on; a police car closing head on at 30 m/s started the crash camera in an ordinary game and not in
the challenge.

*"I managed to escape the helicopter before it could even lock onto me, and I just did the entire run ... make sure the helicopter is
already there and it's locked onto me as I started."* It came in from 420 m off, as it does in a chase, so a quick start was clear of it
before it arrived. Now the run starts with it 25 m behind you at its height, full of fuel, light on the car (`Helicopter.overhead`), and
the force told where you are. *"If I go really far away ... then I intentionally get myself busted ... respawn quickly, and the
helicopter ... is still the other side of the map."* R teleports the car, but its position does not read back until the next physics
step, so the helicopter was put over where you had been busted. It goes over the route's start now. Checked: busted 1.36 km from the
start, R, the helicopter 25 m from the start, and 8 m from the car with the light on it 2 s later. Seen from the first frame, and the game's driver taking the car down the route for 12 s, up to
76 km/h, was never out of its light; the same after R.

*"The time limit seems a little bit too easy ... big visuals so you know which way to go ... things that you can go through. And if you
deviate too much from the path ... I want it to like pop up ... otherwise ... it seems less about driving skill, more about just luck and
finding the best route."* The clock is 85% of what it was (`DAILY_SLACK`): today's 79 s is 67. Blue arches stand across the road every
90 m of the route, the next three at once, the nearest brightest (`_placeGates`: three meshes moved along, nothing that collides). More
than 55 m from the line and OFF ROUTE comes up in the middle of the screen until you are back near it (`OFF_ROUTE`); it is a warning
and nothing more. Checked: 15 gates on today's 1.41 km, three standing; 117 m off the line brought up the warning, back at the start
it went. Looked at: the arches across the road ahead, the next bending with the route.

*"I want it that you have to go through each one like a checkpoint, and if you fail to go through one, you have to like go back and
go through it. It doesn't matter which direction ... you have to go through them all. To be able to then actually finish ... it'll say
on the screen once you like miss one, go back."* Every arch is a checkpoint (`_throughGates`: the car's path over the frame crossing the
gate's line within the arch, either way). The arches reach 2.5 m past each kerb (`GATE_SPARE`; "make sure they fully go over the road").
The first one not yet through and the next two stand; one 35 m behind you along the route is missed, turns orange, shows bigger on the
minimap (every gate still to go is a dot there), and MISSED A GATE / go back through the orange arch comes up. The finish does not count
until every gate is through. Checked: going round the fourth of today's 15 gates brought up the warning and the orange arch, the end of
the route did not finish it, and going back through cleared both; the game's own driver down today's route went through all 15; R
puts them all back.

*"I tried to type in one of the usernames that I'd used, and it said already taken ... but it's a new day, so it's still me."* A name is
now claimed for the day only, in a file per day beside the times (`{day}.names.json`), so yesterday's names are free again today, like
the table. Checked locally: a name claimed yesterday by one key was taken today by another, and refused to the first today.

*"When I completed the daily challenge or I ran out of time, I wanted to stop all the police ... they keep moving and keep pushing
me."* At the end, won or failed, every police car is put on the brakes and the handbrake every frame, and the force is not run
(`DailyChallenge._halt`, `over`). Every frame because the police chasing the day's other suspect cars are driven by `game/suspects.js`,
not the force: set once, five of them went on at full throttle. Checked: 16 police, 11 of them over 3 m/s at the end; still moving
after 1-6 s: 2, 2, 2, 1, 0, 0, none on the throttle.

*"Records the entire thing instead of just the last 10 seconds ... have a look at your entire run."* In the daily challenge the replay
keeps the whole run (up to 15 minutes), and finds its place in it from the last frame rather than from the start. Checked: a 30 s run
recorded 29.9 s. *"When you're in replay ... fully look around ... keep it on cinematic ... but allow me to switch between any camera
view."* It starts on its own camera going round the car; C goes on through chase, close, bonnet and cinematic, each following the car
as the replay has it (`Replay._carNow`, a stand-in car for the game's camera); the look-around swings every one, the replay's own as
well. The REPLAY tag says which view. Checked: all five, each pointed at the car (within 2-13 degrees, 7-16 m; the bonnet from inside it).

*"If I'm going fast, I can't actually see the front of my car ... it needs to just be able to orbit 360 degrees completely ... completely
symmetrically, in all directions."* Swung, the chase camera kept trailing the car by its speed and looking 3.5 m plus a sixth of the
speed ahead of it: swung to the front at 150 km/h it sat ahead of the car looking away from it. Both fade out as the view is swung
(fully by 0.5 rad, `ORBIT_FROM`), so it orbits the car itself. Checked at 133-151 km/h: swung 90, 178 and -90 degrees, the car within
5.8-6.0 degrees of the middle, 10.7-11.1 m away, the same each way.

*"As long as you clip the edge with your car, that's fine. But if you actually don't even touch [them] ... it doesn't count and it ...
pops up on screen."* A gate now counts to its reach plus half the car's width. Checked on a 13 m arch with a 1.9 m car: through the
middle, just inside and clipping the edge counted; 0.6 m clear of it did not.

*"Add like 10 more seconds onto the timer because it is really hard now."* Ten seconds on top of the clock (`DAILY_EXTRA`): today's
56 s on Haldon Vale in the Runner is 66.

*"Now you know the exact route ... set up roadblocks and stuff along that route ... don't set up spike strips like right next to a marker
... lots of rolling roadblocks and lots of roadblocks ... a fair amount of head-on vehicles ... disable the train."* An obstacle every
150 m or so instead of 230, three in five of them half-road blocks; any that falls within 30 m of a gate moves to halfway between it and
the next (`OBSTACLE_GATE_GAP`). Rolling blocks every 4 s instead of 7, head-on vans every 12 s instead of 30 and without waiting for a
straight, and 3 s between any two things that come at you instead of 9 (`DAILY_CONTACT_GAP`, which also lets PITs come oftener). No train
in the challenge (`Railway.off`). Checked on today's route: 8 obstacles where there were 5, the nearest 33 m from a gate; no carriages.

*"When you first load into the daily challenge ... 3, 2, 1 ... on phone you have to press full screen, it takes a bit of time, and
obviously otherwise you lose out time."* Every run, and every R, starts with 3, 2, 1, GO in the middle of the screen: your car held on the
brakes whatever you press, the police held too, the clock starting at GO. Checked with the throttle held down from the start: still at
3, 2, 1, the car at rest, the clock at 0; moving and the clock running from GO.

*"Some of the police were still not spawning ... on the route. They were like spawning in random places."* Rolling blocks and head-on
vans were put on whatever road the force's forward search found. In the challenge they go on the route itself (`siteAhead`): rolling
blocks 160-270 m ahead in your lane going your way, vans 220-340 m ahead coming the other way. Checked: the two rolling blocks of a run
down today's route went in 4 m from the line (the lane), 146 and 162 m ahead.

*"There are some spike strips ... way too hard. I keep on forgetting they're there ... make sure they're on a straight road so you
actually see them. And make sure they're next to police cars ... more like normal roadblocks with spike strips fully blocking the road
... not on very tight 90-degree corners, and also not right next to those ... hoops."* The challenge's obstacles are now the force's own
roadblocks (`RoadblockManager._build`): cars across the road, cones, a stinger kerb to kerb 19 m in front. One every 240 m or so, each
moved to the nearest place within 90 m where the route has run within 20 degrees of straight for 70 m before it (`_straight`; Haldon
Vale's lanes wind -- 110 m within 10 degrees was one spot in 115). The gates are laid after, and any that would stand within 30 m of a
stinger or the cars is left out. The half-road blocks and lone stingers are gone. Checked on 14 November's route: three roadblocks, each
two cars, seven cones and a 9.6 m stinger on a 10 m road, straight before them, the nearest gate 51-60 m off; seen from 50 m back,
the cars and cones across the road in plain view.

*"Can you remove the spike strips on a daily challenge?"* Its roadblocks are now cars and cones only (`buildDaily` takes the stinger
off what `_build` made); the roadblocks of an ordinary chase keep theirs. Checked: today's three, two cars and seven cones each, no
stinger.

**The route.** A blue line on the minimap (and the big map) from where you are to a ring at the finish, and a pale blue column standing
over the finish in the world. The clock and the distance left are at the top of the screen.

**Obstacles.** Every 200-260 m along the route, by the day's numbers: a stinger over 60% of the road from one kerb, with cones before
it, or two police cars parked across one half with cones. Never the whole road, since touching a car ends the run; a narrow road gets one
car. They go in 330 m ahead and come out 70 m behind (`RoadblockManager.buildDaily`). Today's route: block, stinger, block, stinger,
stinger. The ordinary roadblocks are off, and rolling roadblocks come every 7 s instead of 14, without waiting to see which road you are
on (`DAILY_BLOCK_EVERY`).

**The clock.** The route's length over 21 m/s (Runner), 24 (Stiletto) or 18 (Badger). The game's own driver, with no police and no
traffic, kept 16.7 / 17.1 / 17.4 m/s down 1.62 km of Wexbury in the three (`tests/daily.js`), so the clock asks for a run 8-38% quicker
than that, with five stars after you. Today: 1.41 km, 79 s, in the Badger. Not yet tried by a person; it may need loosening.

**The table.** Finished, you type a name (letters, digits, up to 16) and post the time. `server/Program.cs`, `/api/daily`: one JSON
file a day under `HOME` (the App Service site's own persistent storage: no database, nothing that costs), each name's best kept, the
fastest 20 sent back. Only today's or yesterday's day is accepted, and times from 15 s to 15 min. Nothing stops someone posting a
made-up time with a script.

*"How do you know it's you though? Because we don't have accounts ... We don't want to have accounts."* Locked names: each device makes
a random key once and keeps it (`pc.key`); the first post with a name keeps a SHA-256 of that key against it (`names.json` beside the
day files), and after that only that key can post under that name -- anyone else gets NAME TAKEN and can pick another. Only the hash is
stored. Clearing the browser's data, or another device, loses the name. Checked against the local server: no key refused, first key
claimed LOCKTEST, a second key refused (409), the first posted again; in the game, LOCKTEST came back NAME TAKEN and a new name
posted. The menu's DAILY CHALLENGE shows the day's map, car, rules, your best on this machine and the table.
`serve.ps1` has the same endpoint for trying it locally (in the temp folder). The server side could not be compiled here (no .NET):
checked by the deploy build.

### Interceptor 5; a bit weaker and quicker; every card re-measured

*"I've put a new interceptor car in, remeasure the stuff, and just double check it all stacks up still ... it's called ... interceptor
5."* `police-interceptor-5.glb` (renamed, no space): 9,756 triangles, one material, one PNG, no animation or compression, wheels named
and placed exactly as the last one (wheelbase 2.92, track 1.62, radius 0.34), fitted by its wheels at scale 1, 4.75 x 2.08 m, nose +Z.
Its bar is again the highest thing, 1.04 m across and 0.28 long, and the flashers land in it as before. Looked at on its menu photo:
wheels in the arches, POLICE INTERCEPTOR on the door, bar on the roof. Photos retaken everywhere (`VERSION` 3). The two earlier files are
still in the folder, unused.

*"At the moment it says like 20 hits ... That's as powerful as the SUV ... make it weaker ... make the interceptor slightly faster."*
Health back to what it was before the last change (`INTERCEPTOR_TOUGH` 1.0), pull up from 1.2 to 1.3, and its top gear 4% taller
(`INTERCEPTOR_TOP`): 30% more pull alone left it at 251 km/h on the limiter; 8% taller gave 273 km/h (169 mph), more than "slightly",
so 4%. Now 262 km/h (162 mph), 0-60 in 4.45 s, 14 shunts to wreck against the SUV's 22.

The cards, all five measured again on the same day (`tests/supercar.js`, `tests/policecars.js`; grip at 120 km/h):

| car | top speed, card was / is | 0-60 | grip | toughness |
|---|---|---|---|---|
| Runner | 134 / **125** mph | 6.3 / 6.4 s | 1.41 / 1.49 g | 11 |
| Stiletto | 149 / 148 | 4.9 | 1.59 | 5 |
| Badger | 88 | 9.1 | 1.08 | 19 / 18 |
| Interceptor | 156 / 162 | 4.8 / 4.5 | 1.55 | 22 / 14 |
| Police SUV | 145 / 148 | 6.5 / 6.1 | 1.53 | 22 |

The Runner's card had drifted furthest: 9 mph more top speed than it has.

### The new interceptor; A for the sirens; as quick as the Stiletto

**The model.** *"I've put it in ... remeasure everything because it might have done some funny stuff. Because I told it just make it look
good instead of like doing what you said."* `police-interceptor-new.glb` (renamed from `police-interceptor new.glb`; the old
`police-interceptor.glb` is still in the folder, unused). Measured from the file: 8,794 triangles, one material, one PNG texture, no
animation, cameras or compression; four wheels named as asked, wheelbase 2.92 m, track 1.62, tyre radius 0.34 -- the brief's numbers
exactly, so it fits by its wheels at scale 1. Body 4.77 m long, 2.08 wide (the collider is 1.96, so it is 6 cm wider each side than it
collides), nose along +Z. Its own light bar is the highest thing on it, 1.04 m across and 0.28 long, and `findLightBar` puts the
flashers in it; 51-52% of each flasher shows above it, against 33-35% on the others, because the bar is thin and sits on a roof that
falls away to the sides. Looked at: low, wedge-nosed, black with white flanks, POLICE INTERCEPTOR on the doors, red and blue lenses on its
bar. The menu photos are retaken everywhere (`VERSION` 2 in `game/cards.js`). The AI's interceptors wear it too.

**Controller.** *"Make it to turn on sirens on control ... press A and then A again to turn them off ... [it clashes] with the handbrake,
so move the handbrake to X."* A presses the siren key (Q) once a press; X is the handbrake; the clutch kick, which was X, is B. Checked
with a fake pad: A pressed Q once and not again while held, X gave handbrake 1 and no kick, B the kick and no handbrake.

**Speed.** *"Make the new interceptor as fast as the criminal [Stiletto], the one that's really weak. But give it ... quite a lot more
health."* The one you drive (`drivablePoliceSpec`); the AI's are as they were. `tests/fastcop.js`, flat plate:

| | 0-60 mph | 0-200 km/h | top | shunts at 50 km/h to wreck |
|---|---|---|---|---|
| Stiletto | 4.87 s | 14.63 s | 238 km/h | 5 |
| your interceptor, was | 5.53 | 17.73 | 248 | 36 |
| 30% more pull | 5.27 | 13.80 | 250 | 54 (with health +50%) |
| 20% more pull, four-wheel drive | 4.78 | 14.55 | 251 | 53 |

It was already faster at the top and already seven times as hard to break; it lost getting going, carrying 1.94 t to 1.39. More
pull alone only spun the rears off the line, so it went four-wheel drive, as the car it now looks like is. Health is half as much again
(`INTERCEPTOR_TOUGH`).

How four-wheel drive corners, against the same car with rear drive (both with the extra pull and health; "yes, check it").
`tests/policeturn.js` set `'drive'`, full lock at a held speed:

| km/h | radius, awd | radius, rwd | slip, awd | slip, rwd |
|---|---|---|---|---|
| 30 | 5.9 m | 6.6 | 12.2 | 11.0 |
| 50 | 14.9 | 17.0 | 3.8 | 3.4 |
| 70 | 27.1 | 27.5 | 1.5 | 10.8, and down to 61 km/h |
| 90 | 42.5 | 45.2 | 0.6 | 0.6 |
| 110 | 61.1 | 63.1 | 0.3 | 0.2 |

and `tests/drivable.js`, a person's three ways of losing it: floored at full lock, the worst slip at 40 / 60 / 80 km/h was 4.0 / 2.3 /
1.2 degrees with four-wheel drive against 9.9 / 5.1 / 5.7 with rear, coming out at 75 / 92 / 106 km/h against 54 / 76 / 93; lifting
off and turning in were within half a degree of each other; nothing spun and everything came back. Tighter everywhere and calmer under
power, so it stays. The rig used to set the car's spec after building it, so the drive (built in once) never changed: it measured the
two identical. It now hands the spec to `createVehicle`.

### The police cards show the real cars

*"On the ... Badger and Fast Car and Runner ... it shows what they actually look like. Can you do that for the police cars as well?
Because when you say be the police, it just looks like an old sort of version."* `takeCarCards` photographed only the three getaway
cars, so the police cards fell back to the drawn schematic. The interceptor and the SUV are photographed now too, in their police
livery, the same way: 8 and 9 KB, framed to the same width as the others (pixels 148-471 and 146-473 of 620, against 136-487 for the
runner). Looked at: black-and-white liveries, POLICE on the doors, the SUV's light bar. Taken once, on the first load after this goes
up. The helicopter keeps its drawing: it is not a car.

### A crash that sounds like a crash

*"It sounds like a taser ... when you hit stuff. It's kind of bad, but I'm worried that if you add something else that sounds more
realistic, it will kind of also sound bad ... Maybe try."* It was one burst of white noise under a falling lowpass: a hiss, nothing
under it, nothing after it. `GameAudio._crash` now has four parts: a low thump falling from about 100 Hz to 38 (the weight stopping);
three to seven short knocks of noise through a resonant band, a few milliseconds apart (a panel folding); five partials that are not
one note, ringing off (the shell); and, on a hard one, a scatter of bright pings (glass). Rendered offline against the old one, the same
peak at each strength (0.11 / 0.17 / 0.24 against 0.09 / 0.17 / 0.26 at 0.2 / 0.5 / 0.9), most of its energy now under 200 Hz (63-75%
against 8-11%), and it lasts 160-430 ms instead of about 130. The first try was two to four times louder than the old at its peak,
nearly all thump, and was turned down. Not heard by a person yet. `window.__oldCrash = true` in the console puts the old one back, to
compare.

### Dents knocked out in the garage; birds a little longer

*"When I'm repairing, I want it to slowly, like, undent."* The garage never called `Vehicle.repair` -- it takes the damage down 0.05 a
second -- so dents stayed until a restart. Now, while it works, every moved point goes back to where it was made over the time the
damage takes (at least 3 s), eased into the end, and the shared shape is put back when it is done (`Dents._undent`). Driven out half
done, it stays half done. Checked by calling it with the bay forced on, two dents, damage 0.3: deepest 32 cm, 23 at 1 s, 15 at 2, 8 at
3, 4 at 4, 1 at 5, none at 6, then the shared shape back. 0.5 ms a frame (median), 3.6 when the light on it is redone (every 0.2 s), 9
at the start.

*"Make the birds sound slightly longer. Like, just very slightly."* 15-26 wing beats instead of 10-19, fading a little slower, starts
spread over 0.5 s not 0.35, and two to four calls instead of one to three. *"The train thing sounds amazing."*

### Dents you can see on real hits; the train, crossings, birds and crows

*"I still can't [see] suitable damage if I hit a police car. Or a tree or anything."* The dents were scaled for knocks of 7-30 m/s,
and a real crash is not that hard. Measured in the step, police car and runner on Haldon Vale:

| crash | your car, m/s | police car, m/s | dent then, yours | now, yours / theirs |
|---|---|---|---|---|
| into the back of a parked one at 60 km/h | 8.5 | 6.8 | 3 cm | 13 / 8 cm |
| side of a parked one at 80 | 14.1 | 11.9 | 15 cm | 33 / 20 cm |
| a police car rams you at 70 | 10.9 | 9.1 | 8 cm | 22 / 16 cm |
| a police car rams you at 50 | 9.7 | 8.0 | 6 cm | 18 / 13 cm |
| a tree at 60 | 19.5 | | | 46 cm |

Now from 4.5 m/s (`HIT_KEEP` 4 in vehicle.js) with the full 0.34 m at 15. Both cars denting on the same frame took 55 ms, so it is one
car a frame. Warm, a crash costs 6-13 ms; the first of a page still about 50.

*"Can you add any sounds ... train sounds, maybe a few bird sounds when they take off ... crows."* `game/ambience.js`, all made from
oscillators and noise like the rest:

* The train, heard from 650 m (half at 90): a low rumble, a roar of steel, a clack pair at each rail joint, and its two-tone horn twice
  when its front is within 320 m and coming your way, once in 30 s at most (`Railway.hear`).
* A level crossing's two-tone warble while its lights flash, within 220 m.
* Birds bursting out of cover, by day on Haldon Vale: drive through a hedge, hit something, or pass within 7 m of a tree or hedge over
  17 m/s (a one-in-three chance, looked at twice a second). Three to six birds, wing beats slowing as they go, alarm calls, and sometimes
  crows going up complaining. Once in 7 s at most.
* Crows calling from across the fields every 14-38 s by day, a third as often in town, never in the city. A tawny owl at night.

Levels set by rendering each offline against a middling crash (peak 0.13): the horn was 0.39 at 140 m at first, now about 0.14; the
crows 0.045 peak, raised; the train at 60 m 0.10. Not heard by anyone yet: the browser here has no ears. `__amb('crows')`, `'flush'`,
`'owl'` and `'horn'` in the console play them.

### Bigger dents, crash cam over 50 mph, flashers in the light bar

*"It's not a big enough ... you can't tell. It needs to be a bigger dent."* Twice as deep (0.34 m at 30 m/s, at most 0.55 m from how it
was made), 1.0 m across, and crumpled: each point goes in by 60-140% of the dent's depth, varying smoothly every 30 cm or so, worked out from
where the point was made so a seam never splits. Tried first: the roughness in 10 cm steps. It tore the whole runner into spikes, roof
and all, and took 168 ms for three hits. With the smooth ripple, 34 then 19 ms for the first two hits on a fresh page. Measured: the
side pushed in 0.32 m.

*"Crash cam only ... when I'm going over ~50 mph. Otherwise, don't do it."* Your car must be over 22.35 m/s (`SLOW_SPEED`) for it to
start.

*"The flashing bits ... need to be moved very slightly backwards on basically every single police car ... because they don't actually go
over the actual sirens. It'd be kind of nice if they were kind of sank slightly into the siren ... take screenshots of each car."* Each
police model has its own light bar, and `findLightBar` found the roof instead and put the flashers behind the windscreen: 0.40 m ahead of
the bar's middle on the patrol car, 0.47 on the interceptor, 0.60 on the SUV and 0.58 on the van, sitting just above it. Now it finds the
bar (the highest thing, over 0.8 m across and under 0.7 m long) and, by a ray straight down every centimetre at each lamp, how long and
how high it is there. The lamps go in its middle with their centres 2 cm under its top. Checked by rendering each car from either side
with the lamps in flat green, with and without the car. Patrol, SUV and van show 33-35% of each lamp above the bar, as meant (4 cm of
12), with no part out past its ends. The interceptor shows 38%: its bar is 0.20 m long and a lamp 0.22, so 1 cm overhangs at each end.
Two tries that measured wrong, on the way: the highest point (an end cap on three of the four, the interceptor's 3.5 cm proud) and the
corner points (a box has none across its middle; it found the patrol car's roof 16 cm below, and buried the lamps). The screenshots asked
for could not be taken: the browser pane was hidden and showed stale frames, so pixels were counted instead.

### Crash dents; the crash camera

*"Do the crash dents, single player only."* Asked with a worry about lag, so it is made at the moment of a hit and costs nothing between
hits. `Vehicle.postStep` keeps any knock over 6 m/s as `lastHit`, with its direction; `game/dents.js` takes a knock of 7 m/s or more,
not off the ground alone, on your car or one within 70 m of it, and pushes the body in where the line from the middle against the knock
leaves the car's box: 0.95 m across, in by up to 0.16 m at 30 m/s, never more than 0.3 m from how it was made however often it is hit
there. A car's shape is shared by every car of its kind, so a dented one is given its own copy first; repaired (`Vehicle.repair`, the
garage and a restart) it has the shared one back. Never in a game with other people in it, nor on an aircraft.

Cost on the runner (26,641 points in three parts), measured by calling it:

| | ms |
|---|---|
| a dent, whole-body `computeVertexNormals` | 63, 36 |
| a dent, normals worked out again only round the moved points | 35, 22, 4 |
| the same, flat arrays | first 18-48, then 4 every time |
| a fresh dent after a repair (copying the body again) | 8-26 |
| a repair | 0.6 |

The whole-body normals were also wrong for a bought-in model: they smooth every hard edge it was made with, so `shadeAgain` redoes only
the points that moved. Tried and taken out: denting the player's car once out of sight at the start, to have the first real one cheap.
The first real one still took 48 ms. So the first crash of a run can drop two or three frames. Seen: rear lights crushed in and the side
pushed in after three 24-30 m/s knocks, and back as it was on repair. Not yet seen in a real crash; the GPU's cost of taking the new
shape is not measured.

*"Instead of slow-mo, call it ... Crash camera."* The pause menu says CRASH CAM.

### Busted with the replay behind it, a helicopter that flies like Battlefield, slow motion, looking round

*"When you get busted, it kind of just shows you a replay of the last 10 seconds ... in the background, so it still has a busted
symbol."* On an arrest the replay goes round and round under the BUSTED screen, which is see-through while it does. WATCH REPLAY or V
brings it to the front from the start; when that ends it goes back underneath. Checked: 142 frames, playing behind, the screen at 0.38.

*"When you move the mouse really fast and you stop the mouse, it keeps on trying to get to that position that the mouse almost was."*
Turning the helicopter by the mouse directly was tried first, and was wrong: *"OMG, you've destroyed the helicopter ... on the touchpad it
needs to be so much less sensitive ... it was great how it was on touchpad before ... if it's a mouse, then just make it that when you
stop moving the mouse it says it's at current position."* So the stick is a position stick again, as it was, and the one change is that
after a flick (over 1500 px/s, which a touchpad does not do) the stick is put where the aircraft has got to once the mouse has been still
for 70 ms, and its turn stopped (`Input.settleCyclic`, `FlyingHelicopter.settle`). Checked by feeding it moves: a flick then stop, the
aircraft stayed level and the stick read 0; the same move slowly, as a touchpad would, leant it 4 degrees as before.

*"You shouldn't have to tilt ... 90 degrees ... to actually go fast. You should be able to tilt it quite a lot to go really fast, but
not that much. And you should start to fall out of the sky much quicker if you're going at that angle."* Its push along the ground counts
`FWD_GAIN` 1.6 times, and past 49 degrees of lean it sinks, up to 0.7 g more at 90. *"When you start pressing S to go down, and you're
still going forwards, I still want it to propel you forwards ... not quite as fast."* Along the ground it keeps 0.8 of a hover's push
with S down. 12 s at each lean, collective 0.3, from 250 m:

| lean | was | now |
|---|---|---|
| 20 degrees | 94 km/h | 134 |
| 35 | 139 | 190 |
| 50 | 169, 39 m down | 227, 42 m down |
| 70 | 192, 121 m down | 256, 198 m down |
| 35 with S, 6 s | 1 km/h | 109 |

*"The slow-motion thing would actually be insane. When you are maybe about to hit a police car, it kind of goes into cinematic camera,
close up, side view."* Your car closing on a police car at 12 m/s or more, under 0.45 s from it: 1.6 s eased down to a quarter speed,
with a camera low and side on to the two of them, once every 12 s at most (`Game._slowMoCheck`). Not in a game with other people in it,
whose cars would carry on at full speed, and not in a police car or the helicopter. The trigger checked by calling it; not seen in a real
crash yet.

*"Can you make this slow motion ... a little bit longer? Especially if I'm about to hit more vehicles. It doesn't always have to be from the
same angle, and make it an option in settings so I can turn it off."* 2.6 s now, and while it runs another police car about to meet yours
keeps it going, up to 6 s in all. Four ways of looking, taken in turn with a skip now and then: low and side on, out ahead of your car with
the other coming at the lens, from above, and swinging round them. SLOW-MO ON/OFF in the pause menu, remembered. Checked by calling it: on,
then a second car coming in put it on for longer (hits 2, 1.6 s more at 1.7 s in); off in the menu, it did not start.

*"On controller, the non-steering joystick ... I want that to control it ... the whole camera swivels around ... and you can go up,
down ... when you press down on that same joystick, snap back to normal position ... and figure out a way for keyboard and mouse. Don't
do it for phone."* The right stick swings the chase camera round the car and up and down, and clicking it in puts it back
(`Input.sampleLook`, `ChaseCamera.swing`). In the helicopter the right stick is the cyclic, so there the stick click still snaps back but
the stick does not look. On the mouse, hold the right button and move; click it without moving to put the view back. Checked by setting a
swing: the camera went 48 degrees round toward the 69 asked for in 0.8 s, and back. Not tried on a real pad.

### The replay

*"Do the replay one"*, from a list of ideas that would not cost performance. `game/replay.js`: 20 times a second, the place and
turn of every car within 220 m of yours, the last 10 s of them in a ring. BUSTED has a WATCH REPLAY button, and V starts it any
time (the escape banner says so) and stops it. While it plays the game holds still, the drawn cars are put where they were, any
car that was not there is hidden, a camera circles your car, and a REPLAY tag is at the top. At the end the BUSTED screen comes
back, or the game carries on. Checked on Haldon Vale: 12 s of driving, 138 frames over 9.9 s with 10 cars, played through, the
screen back after it, every car shown again. Not measured for cost, which is small by construction. Not in the helicopter. The
dials and the map show the moment you are in, not the replay's.

### A civilian that got away, 50 seconds on; police launched off hills

*"Once it escapes, like properly, I think then the 50-second timer should start. You can see it, and after that 50 seconds, it just
goes back to normal car movements. It can despawn as long as it's nowhere near you after it escapes."* `Suspects._free`: for `FREE_FOR`
(50 s) after its chase ends it goes on as a getaway car, flashing on the map, the status line counting down, VEHICLE GOT AWAY; then
`Traffic.adopt` makes it a traffic car again, its own spec back, routed on. Gone sooner if far off and unseen, as before. It is no
longer flagged fleeing to other machines once free. Staged on the police side: free at once, the line read 50 s, at 52 s a hatchback
on grip 0.92 in traffic doing 46 km/h.

*"I still see police cars going really, really fast, and they go up a hill and they just hit something invisible, and they just go
flying."* Found by watching every police car in real chases rather than staging slopes: `tests/launch.js`, 16 chases at 150 and 180 km/h
on Haldon Vale, every physics step. A police car was kicked upward 10-17 m/s within a 120th of a second 63 times, 57 of them touching
nothing but the hill with its keel, often with the springs through: the solver pushing the keel out of the slope in one go. A first try,
holding the kick to what the slope asks, was far too loose (a 57% slope at 176 km/h "asks" 28 m/s) and changed nothing. `Vehicle._keelKick`
now lets the ground alone add at most 1.2 m/s upward in one step: the car still rises out of the slope, over a few steps.

| `launch.js` + `keepup.js`, 16 chases each | before | after |
|---|---|---|
| kicked upward over 4 m/s in a step | 63 (57 on the keel alone) | 9 (5) |
| mean at 150 / 180 km/h | 93 / 100 km/h | 96 / 113 |
| `hillcharge.js` police, 80 runs at 150 and 180: rolled | 5 | 3 |

The computer's police only. On the player's car it made things worse: 40 slopes at 130 km/h, rolled 2 and stopped dead by the ground 2,
against none, so `spec.keelKick` is on the AI police alone. One run at 180 km/h pitched a police car 74 degrees nose up, past anything
before. Not yet watched in a chase with people playing.

### The invisible wall on a hill, at last; every civilian ringed; the train in step

*"The main biggest thing is hitting that invisible wall when you go up a really steep hill really fast. Only happens when it's that.
... definitely make sure that you fix that."* Found by watching it frame by frame on one slope (39%, from 70 km/h): the springs
went through, the keel met the slope, and the car went from 57 km/h to under 1 in a single physics step. `_rideUpHill`, which is
there for exactly this, then did nothing, because it only ever put the speed back along the way the car was still going, and a car
under 0.5 m/s was not going anywhere. It now puts it back along the way it was going a step before.

`tests/hillcharge.js` now counts only stops with nothing but the ground touching: the wall. 40 slopes at 70, 110 and 150 km/h in the
player's car and 150 in a police car, old and new on one page:

| | before | after |
|---|---|---|
| stopped by nothing but the ground, player's car, 120 runs | 1 (58 to 1 km/h) | 0 |
| police car, 40 runs | 0 | 1 (130 to 25), not a dead stop, not reproduced when run again |
| on the roof or side, all 160 | 1 | 3 |

Two of the three rollovers are police at 150 km/h, where the runs differ by chance as well as by this. Two other tries made it worse
and are not in: holding the climb to what the slope asks (cars thrown, 3 police rolled in 120), and a bump stop that went on
pushing once the springs were through (more stops, and one car over on its back, 74 degrees).

*"Every single civilian car needs to have a red circle around it, just like normal."* Every chased civilian that is seen now has its
own ring, alone or in multiplayer, not only the nearest.

*"It sometimes is out of sync on different machines, and it judders a lot ... sometimes it looks like my friend is going through
the train."* Each machine ran the train's timetable from its own computer's clock, which no two agree on. The host now sends its train
clock with the world, and the others ease to it, or jump if more than 2 s out (`Game._netTrain`); checked in one page by feeding it
a clock. And the train is drawn from its timetable at the moment the cars are drawn, not from where the last physics step left it,
which was up to a step out of time with them. Not tested on two machines.

### Multiplayer: civilian chases, a wrecked helicopter, a car stuck reversing, the hills

*"There's a lot of bugs generally with the traffic. When you're pursuing them ... in multiplayer. Just like with no red circles around
them ... and on my screen showing no active pursuit."* Only the police side's game alone drew a fleeing civilian's marker, ring and
status. `Game._netCivilians`: on any police player's map, the nearest fleeing civilian gets the marker and red ring, others a dot,
and the status line says PURSUIT — VEHICLE FLEEING; the host from its own suspects, everybody else from the cars it sends flagged
fleeing. With the player's own chase on, that keeps the marker. Not tested with two machines.

*"When the helicopter crashes and breaks into pieces, I want it to show the same on their screen. It doesn't have to show the same
position of pieces."* A new packet flag, `WRECK`, from `partsOff`; `Game._netAirWreck` runs the pilot's own break-up on a stand-in
there. Checked in one page with made-up packets: rotor and four skid pieces off and flying, all back on when the flag clears.

*"Sometimes when we're in pursuit of a civilian car, they just start going backwards, and they just stay going backwards."*
`tests/backwards.js`, 6 chases of 90 s, solo: one stretch of 4.5 s, reversing out of a tight spot on a local plan, as it should. Not
caught, so a guard: 5 s of going backwards and a getaway driver drops what it was doing and is routed again (`BACK_MAX`).

*"The suspension goes down so far that the actual base of the body of the car hits the hill, and it just makes us flip backwards."*
`tests/hillcharge.js`, now with the player's own car (which has none of the police's guards against tipping): 40 slopes at 40, 70 and 110 km/h,
nose up past the slope at most 16-29 degrees, never over 50; no flip either way. Found instead: on a 39% slope with the springs through,
the keel stopped a car from 63 km/h to 6 in a frame. Pushing it up the slope instead threw cars and rolled 3 police cars in 120 runs, so
it is not in. Neither the flip nor a fix for that stop.

### A police player disguised, a police car that was a civilian, and the nose view

*"So you can't normally ... when the criminal player is not in a pursuit, then I want it so they can't actually see who is the
other police player on the map ... But when they're in a pursuit, I want them to be able to see it."* On the escapee's map, out of a
chase, a police player is drawn as one more patrol car: no ring, no flashing for their siren. In a chase, as before.

*"I saw a civilian car for some reason just like running away on its own, and there were no police near it, but I could still see it
on the map as a police car."* On the wire, an AI police car was `#` and its callsign number, and a traffic car `#` and its own number:
the same series, so one id could be both, and the other machine drew the police car wherever the civilian went. Now `#p` and `#t`.
And a car that comes back under its id as another kind is replaced rather than moved. Found by reading the code; not reproduced, and
not tested with two machines.

*"Can you make it look very, very slightly up? And it's also glitched through the actual nose."* The helicopter's nose view: 0.4 m
higher and further back, looking 3 degrees down instead of 6. It was 0.14 m above the hull with the near plane 0.4 m out. Checked on
the pad by screenshot.

### Wedged between houses: officers on foot

*"You can wedge yourself in between two houses in certain spots on the map, on each map, and obviously then the police
actually can't bust you ... if a player is in between two houses for 1 minute and a helicopter is on them, something pops up
... helicopter is launching airstrike ... probably don't put that because that's not realistic ... by petrol stations ... you can
kind of fit in between ... the petrol pumps and stuff, and the police can't actually get to you."*

Measured with the rule reaching only 40 m, since no clean run without it was made. `tests/wedge.js` parks a car, at five stars, in the gaps
between buildings on Ashfield and Wexbury, narrowest first. Of 11: 6 arrested the normal way, 1 by the rule, and 4 not arrested in 50 s, the
nearest unit getting no closer than 159, 100, 41 and 20 m. They do not refuse to come in; they cannot route there, and give up some way off.

The gaps were left alone: there are many, and a car can always find another. `Heat._checkBoxedIn`, as the ledges have: within 10 m
of one spot, something solid within 4 m on two opposite sides, and a police car within 300 m. 20 s, then a line counting down from
10: *Officers on foot. Drive out or you're arrested.* Drive out and it starts again. No star level or helicopter asked for: a car could
wedge itself at one star and wait.

| | reaching 40 m | reaching 200 m |
|---|---|---|
| 11 gaps: not arrested in 50 s | 4 | 0 |
| arrested the normal way / by the rule | 6 / 1 | 2 / 9, by 39 s |
| parked on the road, 20 places: warned at all | 0 of 16 at 40 m | 0 |

Not tested: multiplayer, and a car moving about inside 10 m rather than parked. Pumps not reproduced: of the two tightest forecourt spots, 2.9 m at
Wexbury was arrested the normal way at 24 s, and 5.6 m at Ashfield had no unit within 200 m in 45 s, which is why the range went from 200 to 300,
not run again since.

### Where the quarry's stone meets the fields

*"Where it joins from stone to grass ... some of it is really weird, almost points going in ... it doesn't nicely flow into the
stone ... I think the suspension went too low, and the model just literally hit a bit, and it just went flying."*

Seen from above, the join was a saw edge. The rock's top was drawn sloping down 0.5 m to its outer edge, and the 4 m grid's triangles
crossed that slope in teeth. The ground just outside was raw hill between the pinned rim and the graded ground beyond it, up to 0.65 m
in a metre, 5 m out: at 90 km/h that threw a car upward at up to 7.7 m/s.

`terrain.js smoothCollar`: round the ring, a height that changes slowly with the angle, held from the rock out to 2.5 m and easing back
into the hill by 16; not across the cutting. The rock is read from that (`RIM_READ`) and drawn level, the ground drawn just under it
(`underRock`), so the edge you see is the rock's own: a thin, clean line of stone. The rock's collider keeps its lip.

Tried: lowering the real ground under the rock as well as a smaller lip, 0.2: the wheels ride whichever is nearer and fell into
it, and at 90 km/h the nose hit the rock's edge at up to 29 m/s, 8 places in 54. The drawing alone is lowered now.

`tests/quarryrim.js`, a car driven at the rim, head on, at 54 places. Kicked upward over 3 m/s in a moment:

| | before | after |
|---|---|---|
| 50 km/h | 1 | 0 |
| 90 km/h | 3 | 0 |
| 130 km/h | not run | 0 |
| worst knock at 90 | 7.5 m/s | 8.5, 14 m out, on a hill, not the rim |

`tests/quarry.js`: off the rim at 60, 90 and 120, off the kicker and table, all landed upright, as before. Not tested: meeting the rim
at an angle or along it, which may be how the player met it. A few small notches remain near the cutting, where the collar fades out.

### A landing somebody can see

*"Say a police car does a jump, and then it lands next to me, and it's like sideways, and it just basically stops where it
is. And then continues on ... give it slightly less like make it look a bit more realistic so it slides a bit more ...
especially if ... I can see it or another player can see it. Otherwise keep it the same."*

After 0.5 s in the air, on touching down, `spec.landGrip` 0.6 of its grip and back over 1.2 s, with the spin guard off for that
long, if `Officer._canBeSeen`: within 25 m of this machine's camera, in its picture out to 400 m, or within 200 m of another
person's car, whose camera this machine does not know. Otherwise as it was. The tyres were half of it. The driver read a nose
off the way it was going as a corner far too tight and braked, so while this lasts `slideLift` does not apply and the brake
is held to 0.2 unless something solid is under a second away.

`tests/landslide.js`, in a live chase, 8 landings twice each, nose 60 degrees off at 110 km/h:

| | unseen, as it was | seen |
|---|---|---|
| on the brakes in the 1.5 s after | 0.58-1.06 s | 0.27-0.33 s |
| more than 10 degrees sideways | 0.33-0.48 s | 0.50-0.59 s |
| speed gone at the slowest | 45-49% | 45-53% |

So it slides longer and brakes far less; it does not keep more speed by the end, the car still having to turn round to its
target. With nobody at the wheel, the way it was going swung 16 degrees in the first half second, 5 with this.

`tests/force.js` trees, 8 runs: knocks 34, hard 5, trees 15, walls 2. With `landGrip` off, the same day's code: 34, 5, 12, 5.
So the slide is not costing that, and the 5 trees and no hard hits in the next section were a good run: read the forest as 5-15 trees.
`tests/keepup.js`: at 120 99 km/h, 220 m behind, with it 13%, 25 knocks, 3 hard, lost it 9x; at 150 101, 379 m, 5%, 33, 4, 10x.

### Sliding when hit, no fake tail, the invisible wall, and a chance for the Runner

**The back of the car.** *"It was almost the back of the police cars ... it still looks so weird."* `Game._driftLook`,
from an old request for drifting, drew the body swung about its front axle by up to 34 degrees in a tight corner, with
nothing in the simulation doing so. Off (`window.__driftLook = true` for a comparison). Its measure of how hard a corner
was used road grip, so today's grip very likely set it off more, though that was not measured. In its place `Game._leanLook`:
3 degrees of lean and 2 of dive, drawn only, since the last section left them flat. Judged by no rig; by the player: *"Looks
right now."*

**Hit, they slide.** *"They basically just seem to stick to the ground ... if they're in contact with another vehicle, that
gives them normal levels of grip ... and if it predicts you're a millisecond away from hitting a police car, make it less
grippy."* `spec.bumpGrip` 0.45, no high-speed stiffness and no stability assist, touching another car or within 0.2 s of a
car not on their side (`Officer._aboutToHit`), and back over 1 s. `tests/ramslide.js`, side-on at 100 km/h: pushed 9.5 to
12.5 m, turned 25 to about 65 degrees, over 2 m/s sideways for 0.11 to about 0.4 s. A setting of 0.6 pushed no further than
none. Worse: on `tests/keepup.js` at 120 "lost it" went up, see below.

**The invisible wall.** *"One almost hit an invisible wall when it was going up a hill and just bounced back."* Found, with
`tests/hillcharge.js`: nobody steering, flat out up 40 slopes of 12-48%. 125 km/h to 8 in a fifth of a second. `_rideUpHill`,
written for exactly this when a person complained, gives up if the body is touching anything, and the flat plate under the
map counted as something. It does not now, for any car. Keeping the speed then threw cars 33 m/s into the air, so upward speed
is held to what the slope asks. And a short hop coming down on a slope now counts as a landing for `_keepLanding`.

| thrown back / on its roof or side, of 40 | before | after |
|---|---|---|
| at 90 km/h | 16 / 1 | 3 / 0 |
| at 150 km/h | 10 / 1 | 8 / 0 |

Not gone at 150. One of those is a real quarry wall the rig drove into.

**Between buildings.** *"If I just go in between some buildings, they almost do seem worse."* Half right, `tests/weave.js`
on Ashfield, 8 runs, one unit following through gaps:

| | before all of today's police changes | with them | and now |
|---|---|---|---|
| stayed with it | 46% | 61% | 64% |
| mean | 44 km/h | 47 | 53 |
| hits | 11 | 17 | 16 |

So they do hit more, and they go faster and stay closer. Tried: the brakes back up, the whole force 2 runs: no difference
past noise (mean nearest 238 against 236 m on the same code, 161 m on an earlier run of it). No steering easing: 19 hits,
so `EASE_FROM` moved up to 16 m/s, above gap speeds, jolts 4 to 6 a minute. Planning stops on less than the brake has
(`STOP_PLAN` 0.9 to 0.78): 14 hits at first reading. And since half health was never meant for them to wreck themselves, a wall or tree
with no car in it costs `sceneryShare` 0.5: 6 shunts' worth, with 3 from a car. The force rig on Ashfield still wrecked 1 in 8 runs.

**The whole thing**, against the last section:

| | was | now |
|---|---|---|
| `force.js` trees, 8 runs: knocks, hard | 43, 1 | 40, 0 |
| trees, walls | 14, 1 | 5, 2 |
| worst damage | 0 | 0.26 |
| mean nearest | 145 m | 141 m |
| `keepup.js` at 120: mean, behind, with it | 96, 224 m, 14% | 92, 227 m, 17% |
| at 120: knocks, hard, lost it, wrecked | 22, 2, 4x, 0 | **39, 5, 16x, 1** |
| at 150: mean, behind, with it | 110, 273 m, 5% | 104, 337 m, 6% |
| at 150: knocks, hard, lost it | 31, 2, 9x | 25, 4, 10x |

Negatives. Losing grip near the ghost at 120 costs knocks and control, and that is the price of the slide. All four wheels off the
ground at speed went 1% to 10% on the forest rig. Keeping their speed over crests is the likeliest reason, not shown. And time
within 60 m of the target (14-17%, 5-6%) was left alone: the same player has just said the police are too good.

**The Runner.** *"The first car we ever made ... a bit more grip off-road and handles a little bit better, because otherwise the
police are just so good now. It has no chance."* `offRoadGrip` 1.55 to 1.8, new `offRoadRear` 1.4, `gripScale` 0.92 to 0.98.
Extra grip at the front alone made it worse: at 2.0, 35 degrees sideways at 110. 1.35 behind, 25; 1.45, 1.5. `tests/runnergrip.js`, on grass, 0.8 lock:

| | was | now |
|---|---|---|
| held at 50 / 80 / 110 km/h | 0.80 / 0.80 / 0.74 g | 0.98 / 1.02 / 0.99 |
| sideways at those | 8 / 19 / 25 deg | 2 / 2 / 2 |
| stop from 100 | 38 m | 22 m |

(Those last figures are with `gripScale` 0.98.) The road was not measured on tarmac by itself: the rig's car runs off it inside
the turn. Not tested with a person driving, nor `tests/kerbs.js`, which the extra `gripScale` could affect. A computer's getaway Runner gets all this.

### A second helicopter camera, and the SUV's

*"Create a second camera on a helicopter ... almost like a bonnet view. Also, with the SUV, the camera needs to be
adjusted because I'm using a new model now."*

C (or the pause menu) now switches an aircraft between `chase` and `nose`: on top of the nose, bolted on, so it pitches
and rolls with the aircraft, with the hull along the bottom of the picture and the main rotor going round overhead. Only the
new view rolls; the chase view is as it was. Checked by looking, on the pad, not yet in flight.

The new SUV is 5.1 m and its roof is 1.3 up. The bonnet seat is worked out from `dims`, which put it above the windscreen, and
the search then climbed to 1.94, well over the roof, with the bonnet barely in shot. `hoodSeat` {0.55, 1.25}: bonnet from 20
degrees down, like the interceptor. In the chase views its back bumper was at the very bottom of the picture; `chaseFit`
puts it 1.3 m further back and 0.35 up, and aims lower. Only the SUV has either.

### Grip for corners, not for stopping

*"I saw a police car do a massive jump ... it hit the ground and because it has so much grip, it stops. I want them
to have loads of grip, but I want it to take a bit longer to stop than almost instant ... so the braking looks a
little bit more realistic ... it can be like how it was before."*

Two things. The brakes: `AI_POLICE_BRAKE_G` 1.25, set by the brake's torque so the load of a landing cannot buy any
more, and `Driver._stopAccel` plans on it, or the cars would brake late. Cornering grip untouched. And the landing, which
was not the brakes at all: 28 km/h went in a tenth of a second on the throttle. `Vehicle._keepLanding`: while settling,
the ground may take no more speed than the brake could; a tree or another car takes what it takes.

`tests/stoppie.js`, 140 km/h, flat, and dropped from 7 m. A person's car is untouched, and is the standard:

| | was | now | a person's car |
|---|---|---|---|
| full brake, mean over 0.5 s | 2.2 g (3.2 before the last section) | 1.3 g | 1.4 g |
| lands on the throttle, next 0.1 s | 142 to 114 km/h | 142 to 133 | not run |
| lands on full brake, to half its speed | 0.50 s, 13 m | 1.35 s, 38 m | 0.60 s, 15 m |

At 1.5 in the setting it measured 1.8 g, so 1.25.

Longer stops ought to cost crashes, and did not:

| | was | 1.5 | **1.25, with the landing** |
|---|---|---|---|
| `force.js` trees, 8 runs: knocks, hard | 47, 9 | 40, 2 | 43, 1 |
| trees, walls | 24, 2 | 8, 4 | 14, 1 |
| worst damage | 0.60 | 0 | 0 |
| jolts a minute | 5 | 3 | 4 |
| mean nearest | 143 m | 143 m | 145 m |
| `keepup.js` at 120: mean, behind | 91 km/h, 252 m | 84, 252 | 96, 224 |
| at 150: mean, behind | 101 km/h, 364 m | 105, 303 | 110, 273 |

Negatives. With it, at 120: 27% to 14%; at 150: 7% to 5%. All wheels off the ground at speed 1% to 6%, not looked into.
Tree hits between the last two columns are noise as much as anything, and the 8 and 14 against 24 may be too. A brake
this much weaker should lengthen a stop in front of a trunk: I can only say it did not show here.

### The jolt in a turn

*"It almost just looks like they almost just jolt ... it's not like they do a whole jolt 90 degrees. It's just
like a couple of degrees ... It looks very obvious that they have something weird about them."*

`tests/jolt.js` reads every frame of a chase. A car at speed was on two wheels 17-22% of the time, and most jolts
were on two or three. `tests/stoppie.js`, on the flat from 140 km/h: full brake was 3.2 g with the rear wheels off the
ground by 88 km/h, a person's car 1.4 g on all four. So the grip was tipping the car, mostly onto its nose, and it
kicked round when the wheels landed. Sometimes the body touched the ground too.

The grip is still all there. `pitchCentre` (new) and `rollCentre` 0.45 for the computer's police apply the tyres'
forces higher up, so they no longer tip the car; `steering.ease` 0.12 s smooths a command that steps half its lock in
a frame, above 20 km/h or so and not while catching a slide. The steering, alone, did little (11 to 10 jolts a minute),
which is why the rest was looked for. The roll centre alone was no better either: on two wheels 22% against 17%.

| `tests/force.js` trees, 8 runs | before | after |
|---|---|---|
| jolts a minute at speed | 11 | 5 |
| yaw rate kick, p99, rad/s | 0.38 | 0.28 |
| all four wheels down | 69% (4 runs) | 96% |
| all knocks, hard | 58, 16 | 47, 9 |
| trees | 20 | 24 |
| worst damage | 0.24 | **0.60** |
| mean nearest | 153 m | 143 m |

Jolts are not gone: half what they were, and most of the rest follow a jump in the steering or a new line.
Full brake from 140 km/h came down from 3.2 g to 2.2 g, an effect of the same change.

`tests/keepup.js`, 8 routes, against the last shipped: at 120 104 to 91 km/h, behind 160 to 252 m; at 150 101 to 101, behind 327 to
364 m. Old code has read 92-106 and 87-110 on this rig, so this is within what it does by itself, but it is the wrong way.

*"Like one almost hit an invisible wall when it was going up a hill and just bounced back."* Not found. Most of what
my detector called thrown back was the car on full brake, and at about 6 g in a chase that may be what was seen,
but that is a guess; the body touching anything is down from 2% of the time to 1%.

### Easier to wreck, and nothing lost until they are

*"Can you make it so police cars have less health, so it's easier to wreck them ... when you wreck them, I want
the police lights to turn off ... even at 99, I want them to be moving just as fast and have no negative effects
on their speed or acceleration in any way ... just stop where they are and turn off their lights."*

The cars the computer drives: `durability` halved, `wreckPower` 1 and `wreckAt` 1 (all other cars lose power from
28% and are finished at 92%). A person's police car is as it was. At 100 it brakes at half to 4 m/s, then locks,
and stays there (flipped, it used to be righted with 45% of its health back). Lights and siren off, off the map,
no part in an arrest, the radio call and the 250 points already there. The board clears it once 200 m off; that was
any car over 55%, and the map hid any over 85%, both of which would have taken a working car away.

`tests/wreckcop.js`, the interceptor: 3 shunts at 50 km/h, was 6 by the formula (not run on the old code). Full
throttle from the same spot at 0, 50 and 99 damage: 91 km/h at 4 s and 154 at 8 s, all three. Wrecked at 54 km/h: stopped
in 0.9 s and 5 m, and stayed stopped. 12 cars lit, one wrecked, 11 lit.

`tests/force.js` trees, 8 runs: wrecked 0, worst 0, because units are shielded until within 30 m, so this says
nothing about a close fight, and I have not measured how often they now wreck each other or themselves in one.
It does say something else: within 80 m came out 13% where the last section's shipped code gave 19%, with damage
playing no part in it. So that rig's figure moves that much by itself, and the fall from 33% below may be mostly that.

### Lines that actually miss the trees

*"The police cars still do seem to crash quite a lot when you go through dense forests. Can you run some
tests going through dense forests? ... They did keep on crashing, but yeah, they are insane now."* Speed was
not to be lost.

`tests/forestline.js` reads every line (`ai/fastplan.js`) as it is handed out, and what the car was doing at
each knock. 30% of lines came within 3 m of something solid and 4% within 1 m, and the car ran 2.5 m off its
line on average. Both were the planner's. Clear on the 4 m grid means the middle of a cell is 3 m off, so a line
across that cell can pass a trunk at 0.2 m; the rounded corners were never checked at all; and a line started
from where the car was, so its first bend was one it had no room for and `planSpeed` could not see.

Now every metre of a line is checked against the boxes themselves, 2.6 m clear (`fineClear`); a curve that hits
something is tightened (`curveClear`); and a line starts where the car will be in 0.35 s, the way it is going.

Each old against new on fresh pages at once, Haldon Vale, except the last column, the shipped code alone:

| `tests/force.js`, trees, 120 km/h, 8 runs | old | first version | shipped |
|---|---|---|---|
| trees hit | 22 | 8 | 10 |
| hard hits | 16 | 9 | 6 |
| walls hit | 7 | 3 | 2 |
| worst damage | 0.36 | 0 | 0 |
| all knocks over 4 m/s | 49 | 29 | **68** |
| mean nearest unit | 140 m | 151 m | 144 m |
| within 80 m | 33% | 20% | **19%** |
| held on for | 17.8 s | 13.7 s | 19.4 s |
| lines within 1 m / 3 m of something | 4% / 31% | 2% / 33% | 2% / 35% |
| mean off the line | 1.81 m | 1.17 m | 1.65 m |

| `tests/keepup.js`, 8 routes | old | first version | shipped |
|---|---|---|---|
| at 120: mean, behind | 102 km/h, 194 m | 95, 225 | 104, 160 |
| at 120: hits, hard, trees | 34, 8, 6 | 30, 3, 7 | 27, 2, 0 |
| at 150: mean, behind | 87 km/h, 404 m | 108, 320 | 101, 327 |
| at 150: hits, hard, trees | 28, 4, 5 | 17, 1, 2 | 30, 4, 5 |

Negatives. Being within 80 m in the forest fell from 33% to 19-20%, in both new columns, while the mean distance
hardly moved; I do not know why. Small knocks went up in the shipped run, with the worst damage 0, and I did not
sort them by what they hit. The share of lines passing within 3 m barely changed: the 2.6 m rule allows it.
At 150 on the keep-up rig the hits and trees are back where they were, and 4 routes of the old code gave 92 and
110 km/h where 8 gave 102 and 87, so read these for size only. `tests/woods.js`, one unit through the densest copse:
hits 1 old, 4 new (first version), mean 45 and 48 km/h; that rig barely uses a line, and I would not read
anything into it. Not all the crashes have gone: 10 trees in 8 runs is still trees.

The first version drew a 1 m grid for each plan: 7 ms against 1.3, one plan every other frame in a chase, for a
game with hiccups. The lookup is built once a world; 0.6 ms a plan, though timed at a different spot from those.

### The police as good as they can be

*"The police were really lagging behind. I was in the helicopter, so I had to actually step in, and
otherwise they would have lost it ... I want the police as good as they possibly can without completely
cheating. Give them more grip than the civilian car ... unlimited speed ... I just want them to follow
the quickest route. If they decide to stay on roads because they think it's quicker, that's fine."*

**The real fault.** `Officer.aggression`, the closing speed and the catch-up all read `game.heat.tier`, the
*player's* wanted level. On the police side's open world that is always 0, so a unit after a five-star
civilian drove at 84% of its pace, closing as little as it ever does, with no catch-up band at all. It now reads
`chaseTier`: the level of the civilian it is on (`suspectTier`), else the player's.

**The cars.** AI police (`SPECS`, `AI_POLICE_*`): grip 0.93 to 1.39 against a fleeing civilian's 1.2, the
high-speed tyres, power 1.35 times, drag 0.8 times, a taller top gear. `pace` floor 0.84 to 0.96. A person driving
one is untouched (`HUMAN_POLICE`, `drivablePoliceSpec`): 0.93 as before. A runner gets chased by all this too.

**The route.** Both on a road, a unit stayed on it. Now `_shortcutThere` asks about once a second how long the
road is, and takes a long-range line across if that is over 1.25 times the straight way and the target is 70 m+
off. Otherwise the road, as asked.

`tests/aibust.js`, player away, 100 s a run, nearest unit to the fleeing car:

| | mean nearest | within 60 m | outcome |
|---|---|---|---|
| chasing at the player's level (the fault) | not measured | not measured | 2 of 6 caught, 3 lost |
| chasing at the car's own level | 48-63 m | 56-74% | 6 of 6 still on it at 100 s |
| **and the cars and the route** | **23-39 m** | **92-100%** | 1 caught, 3 still on it, 1 lost, never having got near |

`tests/keepup.js`, Haldon Vale, 4 routes, at 150: mean 106 to 117 km/h, behind 283 to 233 m, with it 5% to 16%, trees
3 to 0, hard 1 to 0, no wrecks; spins 1 to 4. At 120: mean 108 to 106, behind 118 to 162 m, with it 25% to 28%, trees 0
to 1, spins 0 to 6, the ghost not being what they most need to outrun.
Wexbury, at 90 and 120: mean 62/67 to 68/69 km/h, with it 52%/34% to 80%/48%, behind 80/81 to 87/101 m. Hits up, 18/13 to
32/28, many on the target itself (18/14), no wrecks, worst damage 0.93 in one run.

*"The busting thing and the tracking takes really long to run out compared with multiplayer."* Tracking was mine, 6 s
from the round before; `SUSPECT_TRACK` 3, as the player's. The arrest's conditions now match `Heat._checkBust`:
under 3 km/h within 3.0 m. Its drain was already the same rate, 2.2 a second, so 2.3 s from full; if it still feels
slow that is not the number.

### Police who can lose a car, and civilians worth chasing

*"Do the other police cars definitely not know where it is, even when they're searching for it? ...
it never really escapes."* They did know. Units on a suspect were handed the car itself every frame
(`u.update(dt, v)`), seen or not, and new ones spawned round where it really was. Now they have what
the force has: the car while seen and for `SUSPECT_TRACK` (6 s) after, then where it was last seen,
then one road junction after another within 280 m of that (`Suspects._searchPoint`); new cars come to
what is known. Staged with sight forced off: at 6.3 s a unit's aim stopped being the car, and was 200 m
behind it by 9.3 s.

*"Do they like intentionally give up sometimes? I think the police are too good ... you need to give
them like 100% grip ... as good as the police cars, or better ... a full police routing system, so
they don't follow the road."* They did give up: that was the nerve rule, and it was too quick, tailed
for 40 s; now 100 s, and a knock 0.07 not 0.15. `fleeingSpec`: the Runner's engine and a fifth more, `gripScale`
1.2, the getaway car's kind of tyres, `offRoadGrip` 2.3. `Runner._planners` leaves the road when the way
across country to the junction it wants is 1.25 times shorter (not on Ashfield's grid).

`tests/fleeing.js`: mean 70 to 81 km/h. `tests/aibust.js`, player away, 100 s each:

| | caught | got away | still running |
|---|---|---|---|
| before, police with the true position | 4 of 4 | 0 | 0 |
| police not told, heat falling at 1/18 | 0 of 5 | 5, about 26 s each | 0 |
| and heat 1/40, 3 cars to start, 6 s tracking | 2 of 6 | 3 | 1 |

*"When the police lose sight of them, I want the tracking thing to appear on my screen ... I can still
see it on the mini map ... when the tracking thing ends ... it vanishes from the minimap ... there are
like two mini circles showing where it last was. Why are there two?"* In the open world the tracking bar
reads `Suspects.tracking()`; the marker stays live while it runs and goes when it ends, with no last-seen
ring at all. Staged: bar and marker both up to 5.3 s, both gone at 6.3 s. The two circles: one was each of
two suspects in the open world, gone with the rings; for a police player in multiplayer, the orange
last-known circle and the suspect's flashing marker in the same place, so the orange one is now the
escapee's own map only. A multiplayer police player keeps the flashing last-seen marker: only the solo side
was asked about.

*"When I go over large jumps with the police SUV, it just seems to flip a little bit too much. It's just
because it's so bouncy when it hits the ground."* Dropped on the flat (`tests/landing.js`) nothing is wrong:
20 m at 160 km/h bounced 0.08 m, 12 degrees, the SUV much like the others. The real jumps do it,
`tests/quarry.js`: 2 runs in 9 upside down, one off the table at 120 km/h after 6.1 s in the air.
`Vehicle._landingSettle`, on every car: after 0.5 s in the air, for 0.7 s from touching, upward speed and
pitch and roll rates are damped (7/s); yaw and speed along the ground left alone. Then: none in 9 upside
down, 2.0 s in the air for that case. One run ended on its side, wedged. Its slowing is not charged as a
hit (it was at first: 0.11 to 0.42 damage on a kicker). These runs are chaotic and it is 9 of them, so
fewer flips, not none.

*"When I'm the helicopter ... there's literally like no traffic spawns."* A car may only appear unseen, and
from 200 m up that is the map. In the air it now only has to be 160 m off (`SKY_CLEAR`): 17 cars by 8 s.

### Landing it, crashing it, and the camera at strange angles

*"I can like smash into the ground at like 300 miles an hour, almost at a nosedive, and I'll be
fine. So make sure you have to be relatively flat ... if you're going too fast, aircraft down ...
if you're going still a bit fast, I want it almost to slide along the ground, and if it hits a
building it just kills itself."* Only the speed straight down was asked about, and a shallow dive
has little of it: it then stopped dead, level, on its skids. `FlyingHelicopter._meetGround` on first
touch: tilted over 25 degrees and moving over 3 m/s, down. Flat, over 33 m/s (119 km/h) across the
ground, down. Flat, over 4 m/s, a slide at 8 m/s^2, held to the ground over crests unless the pilot
pulls up, and anything it meets ends it. `tests/helicrash.js`:

| | |
|---|---|
| straight down gently; flat at 3 m/s | landed |
| flat at 15 / 30 m/s | slid 18 / 55 m, landed |
| flat at 45 m/s; straight down 20 m/s | down |
| nose down 70 at 300 mph; nose down 40 at 70 m/s | down |
| tilted 40 at 10 m/s | down |
| tilted 40 barely moving; tilted 20 at 15 m/s | landed |
| sliding at 30 m/s at a real wall 20 m off | down at 0.7 s, 20 m on |

*"When it's aircraft down, it kind of just flips upright ... the two rail landers and the main rotor
blade almost fall off and be on the ground, lying flat, with a nice animation."* `_shed`: the rotor
goes up and away, thrown clear, still turning. The two rails and two cross tubes come off: they are
not named in the model, but are separate islands of the body mesh, found by shape (`splitSkids`, 5,984
of 24,656 triangles), and fall tumbling with most of its speed. All bounce and settle flat, 0 degrees
in the rig. The hull drops 0.62 m and lies 24 degrees over, nose 8 down, and scrapes to a stop. A
wreck's stick is dead now, which it was not in the air, and its nose turns on the way down. Everything
goes back on the respawn. A generated body has no such islands, so only its rotor would come off.
Another player's screen does not see the parts come off: not sent, the aircraft there just goes down.

*"If you do some strange angles ... the camera ends up being to the side, the left or the right ...
stay in a fixed position with the tilt ... when it's strafing to the side, I kind of want it to
follow."* `tests/helicam.js` found no sudden jumps, and both sides the same, but rolled the aircraft
went up to 0.21 of a half-screen off the middle: the picture banked by up to 0.3 rad about its own
middle with the aircraft sitting below that. Bank now at most 0.08 rad. Pitched, the centring offset went fore
and aft; now it follows the roll only, so pitching is 0.00 off centre. And the camera comes round
toward a sideways line of travel, up to 0.6 rad (`AIR_SLIP`). Rolled, 0.21 down to 0.15, part of which
is the rig measuring the skids and not the cabin it now centres on. The word "hiccups" was not
reproduced as a jump: say if they are still there, and doing what.

**All of that camera change was taken back out**, the next message: *"You've made the camera
position worse on the helicopter."* So the bank, the fore-and-aft offset and the swing toward a
sideways line of travel are as they were. Which of the three was the trouble was not established;
try them one at a time if this comes back. The numbers above are real but off centre on a rig is
evidently not what the player is judging it by.

### Real sirens, close up, and an engine you can hear them over

*"Can you find a proper siren sound on the web? I like different siren sounds ... Cars."* A German
two-tone came first and went: *"I would kind of like an American one, because they're American
police cars."* Then sirens in Washington DC through an apartment window, about 1% level and
brought up 21 times: *"you can tell the recording is like from far away. Try and get a closer up
one."* Now `resources/sounds/commons-whelen-siren.ogg`:
[Whelen.ogg](https://commons.wikimedia.org/wiki/File:Whelen.ogg) by Heggyhomolit, CC0, a Whelen
siren on an American fire engine, 14 s of wail, yelp and piercer. Level 6-62%, against that 1%.

Its wail (9.3-14.0 s, 850-1650 Hz) with a car working towards you; its yelp (six cycles of 0.331 s
from 5.2 s, seam correlating at 0.97) within 55 m. No filter on it, there being no street to take
out. Pitch by car: patrol 1, interceptor 1.06, SUV 0.94, van 0.87; unmarked, or a failed load, the
synth. Only the nearest car is heard, as ever.

*"The engine noise is so loud compared with sirens ... it's kind of horrible ... just make it much
quieter. I'd rather hear sirens than engine."* `ENGINE_VOLUME` down to 0.4 of what it was; the same
recording. `SIREN_LEVEL` 0.28 to 0.55, and it falls off with distance as prox^1.5 rather than
prox^2, so one 100 m off is half as loud again. Not heard by anyone here: the player's ear decides.

### A police car chasing a civilian can still chase you; no work vehicles in multiplayer

*"If the police cars are in pursuit of a traffic vehicle, they cannot get in a pursuit with
you, with the actual player."* A unit on a suspect is off `dispatcher.units`, and that list
was the only thing the sight pass and the rammed rule asked. `tests/busycop.js`, nobody else
about: past one at 110 km/h, never wanted, and it carried on. Now both ask the suspects'
units too, and with the player wanted, `Suspects._peel` sends one within 170 m with a clear
view at once, the last on a civilian or not (`PEEL_NEAR`). Past it, or ramming it: wanted at
once, that unit on the player.

*"In multiplayer, it's really laggy. So I would like you to remove tractor and quarry
vehicles ... only in multiplayer."* `buildLife` makes none of them with a session on: the
three tractors, two dump trucks, the combine and the parked tractor and trailer. Six movers
and the rig in single player, none on a `?net=local` host. Whether that cures the lag is not
measured: two tabs in a hidden pane cannot say, and most of a game's cost may well be
elsewhere. Say so if it is still laggy.

The police SUV is now the player's third model, as `police-suv.glb`; the two before it are
deleted (git has them). `BODY_MIDDLE` 0.02 for it, ends 0.09 past the box each way.

### Multiplayer: the red ring, and civilians who flee on everyone's screen

*"In multiplayer mode, there's no like red circle round my friend. When I'm the police,
also, can we make it so civilian cars can still flee in multiplayer?"*

* **The ring.** Its size was `dispatcher.sightRange`, and the dispatcher only runs on the
  host, so on a police player's machine it was nothing and no ring was drawn. It comes
  over with the world (`r`) and sets `hud.suspectRange`.
* **Civilians.** They were fleeing, on the host, and were gone from everyone else's
  screen: `_netSend` sent traffic and the dispatcher's units, and a suspect and its units
  are neither. They go now under their traffic id so they do not pop, with `FLAG.SUSPECT`
  for a map dot, `FLAG.HAZARD` for the lights, and `FLAG.SIREN` on the units. A running one
  is sent wherever it is. The police players count as police on the host
  (`Suspects._policePlayers`): seeing, arresting, setting one off (the same 1 in 4),
  witnessing a crash. The PURSUIT notice goes as an event, the arrest in the world (`sb`).

Tested with two tabs on `?net=local`, stepped by hand. Police player 25 m from the escapee:
range 166 m, marker live. One civilian forced and traffic cars driven into the police
player's car on the host: police player's map 3 dots, 4 sets of hazards, 2 units lit.
Caught ones stayed dots at first; fixed (`v.fleeing` follows the state). Not played by
two people, and over a real server only as far as the messages are the same ones.

### A line planned across open country at speed

*"Is there any way you can just make the police better? At doing stuff. And going
fast ... when I asked you to make them fast ... you said, oh, I could make a really
good route plan ... and that really fixed it. Is there anything else?"* The same idea
again. `ai/localplan.js` hands over at 50 km/h; above that, off the road, a unit aimed
at its target on reflexes, and the tree log below says what those are worth at speed.
`ai/fastplan.js` asks 170 m out: a 4 m grid over the ground to the target, every tree
and building from the local planner's own list, 3 m clear and a cost nearer than 7,
searched with heading in the state so a turn costs more the faster the car is going;
corners pulled tight and rounded. `Officer._fastLine` hands the line to
`Driver.followPath`, so `planSpeed` brakes for its bends in advance as for a road's,
and `_pathClear` looks along it rather than straight past the bend. Every 0.8 s, sooner
if the car is 8 m off it or near its end. Maps with hills, with a car or target off the
road, over 35 m from the target; Wexbury as well, below. Each row a fresh page:

| | near | closest | hits (hard) | trees |
|---|---|---|---|---|
| `tests/force.js` kind `trees`, before | 38% | 45 m | 28 (4) | 12 |
| **with the line** | **42%** | **37 m** | **23 (1)** | **1** |

| `tests/keepup.js`, 4 routes | at 120: mean, behind, hits (hard) | at 150: mean, behind, hits (hard) |
|---|---|---|
| before | 100 km/h, 192 m, 8 (0) | 99 km/h, 343 m, 4 (1) |
| **with the line** | **108, 118 m, 5 (0)** | **106, 283 m, 9 (1)** |

No wrecks in either. `Arc`, the bends in its own line, is now the top limit, `wall` down
from a quarter to 11-15%; a straighter line is the next thing to try. Three walls in the
tree rig where there were none before, and 3 trees in the keepup run at 150 against 0-2:
not looked into. `route skips` reads 86-201 in the rig, which is the plan being replaced,
not the fault it was built to find. `tests/parkedtractor.js`: 7 of 8, most 2-5 s sooner; the
eighth touched it at 16 km/h and stopped 25 m short of the target.

Cost: 2.4 ms a plan warm in the thickest place on the map, 33 ms for the first (the JIT),
and no more than 30 plans a second across the force. `Game._update` at five stars, 22
units, off/on/off/on: 6.9, 7.2, 6.8, 6.2 ms, so lost in the noise. `window.__noFastPlan`
turns it off.

*"In the UK map, when I'm just going through a few corners ... the police seem really
slow, like slower than they were."* Wexbury, measured against the code from before any of
this session's police changes (0dcd8ef), same page method: not slower than they were --
63 and 57 km/h then, 65 and 57 now -- but slow, and next to Haldon's 106 it reads as worse.
`tests/keepup.js`, 4 routes:

| | at 90: mean, behind, hits, spins | at 120: mean, behind, hits, spins |
|---|---|---|
| Wexbury, no line | 65 km/h, 72 m, 18, 2 | 57 km/h, 169 m, 19, 6 |
| **Wexbury, the line off the road (kept)** | **62, 80 m, 18, 3** | **67, 81 m, 13, 1** |
| Wexbury, on the road as well | 64, 92 m, 13, 2 | 65, 115 m, 26, 1; damage 0.84 |
| Ashfield, no line (kept) | 67, 79 m, 10, 1 | 60, 148 m, 19, 6 |
| Ashfield, the line | 66, 82 m, 12, 0 | 62, 185 m, 20, 2 |

So on Wexbury off the road; not on the road, and not on Ashfield. Better against a fast
car, level against a slower one, and still a long way under Haldon: `Arc` (27-30%) and
`wall` (22%) are what hold them, the corners themselves, in a town of tight ones.

### Civilians who can actually run, and four tries at the trees

*"The civilian ... cars seem really bad ... sometimes they don't even move, or they
just crash into another police car ... They're really bad at driving, and just like
can't seem to get out of busting situations fast enough."* `tests/fleeing.js`, six
suspects, 40 s, player away: mean 54 km/h (37-73 for those not caught). They were still
on traffic's 62% engine and small brakes, and `Runner._pinned` put the brakes on for
good with any police car within 7 m at a crawl: from a standstill beside one, it never
moved again. Now: `fleeingSpec` (the Runner's engine, stronger brakes, `gripScale`
1.02, its own mass and size), `neverPinned` (stopping is decided by nerve or by not
being able to move), and with a unit within 250 m it drives as if seen rather than
easing off when a line of sight drops. Mean 72 km/h; 84 leaving out the one caught.
It costs the police: `tests/aibust.js` went 3 of 4 caught to 2 of 4 in 100 s, one still
running, one lost. A chase now, which is what was asked for.

*"They still seem to crash ... through trees."* Not fixed, and four tries measured.
`tests/force.js` kind `trees`, 4 runs at 90 km/h, fresh pages, `__treeLog`:

| | near | held on | hits (hard) | trees | at 150 in keepup |
|---|---|---|---|---|---|
| kept: held aim only | 38% | 22.5 s | 28 (4) | 12 | 99 km/h |
| old margins in a wood (5+ trunks in 28 m) | 29% | 21.2 s | 21 (5) | 11 | not run |
| and 79 km/h limit in one | 31% | 14.4 s | 28 (6) | 11 | not run |
| look 20 degrees both sides at speed | 22% | 29.5 s | 25 (7) | 9 | 85 km/h |
| the same, only to the side it is turning | 24% | 21.2 s | 28 (8) | 12 | 104 km/h |

The log says why the wood rules did nothing: the hard ones are at 100-190 km/h with
the strip clear until the trunk is 14-18 m off, mostly lone trees outside anything
that counts as a wood. All four were taken out. The both-sides look moved the number but cost what the
open-ground margins gained, and asked, the player said *"No, keep them fast."* The answer
was to see the trees sooner: the section above this one.

### Faster on the rolling hills, the parked tractor, the trees and the posts

*"Can you try and make just the police cars just faster in general? ... do
police cars get slowed down by hedges? ... They should be really fast on the
rolling hills. There's nothing for them to avoid, really."* Measured with
`tests/keepup.js`, Haldon Vale, two interceptors after a ghost, two routes, 30 s,
each row a fresh page. Two routes is noisy; read it as a direction.

| | at 120: mean, with it, hits (hard) | at 150: mean, behind, hits (hard), spins |
|---|---|---|
| was | 82 km/h, 13%, 8 (0) | 85 km/h, 482 m, 14 (0), 0 |
| no hedge drag | 87, 25%, 2 (0) | 86, 476 m, 2 (0), 0 |
| and tree strip 1 m (was 3) | 90, 20%, 3 (0) | 96, 435 m, 5 (2), 1 |
| strip 1.5, power 1.25, off-road grip x1.25 | 94, 18%, 10 (0) | 88, 483 m, 5 (1), 2 |
| and staying on the lane past trees, power 1.25 | 85, 26%, 9 (2) | 93, 508 m, 8 (2), 3 |
| **same, power 1.18 (kept)** | **88, 26%, 11 (1)** | **92, 458 m, 5 (0), 0** |

* **Hedges.** The computer's police no longer pay the hedge's 40% (`_hedgeDrag`);
  a police car a person drives still does (`humanDriven`). A fair part of what
  "hits" counted was the hedge's own thump.
* **`POLICE_POWER` 1.12 -> 1.18, `POLICE_OFFROAD` 1.25.** 1.25 of power spun them
  3 times in a run. Every police spec has these, so a police car you drive gets
  them too.
* **`TREE_STRIP` 3 -> 1.5 m.** Off the road a unit holds to what can stop for any
  trunk in a strip that far either side of its line, and on tree-lined Haldon that
  worked out to about the 85 km/h it was doing. Half a strip is a nearer miss, and
  the rigs show it: tree contacts 0-2 became 2-3, none of them a wreck.
* **It is not a speed limit on the grass.** `tests/openfield.js`, 450 m of clear
  grass at a parked car: 160 km/h by 12 s, with the throttle down, and "asked 162"
  is the closing margin (`OPEN_CLOSE`) against a target that is not moving -- a
  moving one adds its own speed. What holds the chase mean down is still real
  obstacles (`Clear`, `wall`), the same clamps the README has tried and failed to
  loosen before. Ashfield at 120 on the final settings: 67 km/h, 3 hits, none hard, no wrecks (no
  before-figure in the same run). So that step: better, about 8%, and not "really fast".
* **The clamps themselves, on open country only** (`Driver._openGround`: a map with
  hills, no road under the wheels). 3 m in hand instead of 7 and 6 (`OPEN_KEEP`), all
  of the tyre instead of 75% in the wall and tree clamps (`OPEN_GRIP`), and 15% more
  braking believed in by the look-ahead (`OPEN_BRAKE`). Cutting these in town doubled
  the contacts and wrote cars off, so towns and carriageways keep theirs. Four routes,
  fresh page each, `window.__openLoose = false` for the first:

  | | at 120: mean, with it, behind, hits (hard), spins | at 150: mean, with it, behind, hits (hard), spins |
  |---|---|---|
  | margins as they were | 95 km/h, 16%, 226 m, 7 (1), 0 | 94 km/h, 5%, 361 m, 6 (0), 3 |
  | **loosened (kept)** | **97, 21%, 192 m, 4 (2), 3** | **103, 6%, 319 m, 3 (1), 1** |

  No wrecks either way and worst damage the same, tree contacts 3 -> 2. Fewer knocks in
  all but harder ones, 1 -> 3, so it does cost something. "Route skips" went 2 -> 27 in
  the 120 run, not looked into. `Arc` is now the top limit, the turn being held, which
  is no longer the obstacles. `tests/parkedtractor.js` unchanged: 7 of 8 arrive, the
  one touch at 13 km/h.

*"There's a tractor with a trailer ... it never moves ... the police cars don't
know it's there ... the police cars just hit it."* It is meant not to move (the
parked one in the bale field). They did see it -- sweeps read it at 33 m -- but
`tests/parkedtractor.js`, one car from eight directions at a stopped target 60 m
beyond it, 4 of 8 never arrived. Traced: nose within the wall clamp's margin the
speed comes out at 0, so a car with a plan and lock on sat with no throttle for
good; or it backed away for 15 s. Three changes:

* The collider had a 1.65 m notch between trailer and tractor. Closed.
* The creep floor applies on a swept local plan (`_pureSteer`) whatever is off the
  nose. Alone: 5 of 8 arrive, 3 shove it.
* `Driver._roundParked`: told the thing's shape, a line to the aim that crosses it
  goes by the nearest corner instead, from 90 m; and `_localDrive` hands over while
  it does. Final settings: 7 of 8 arrive, one touch at 3 km/h that still arrives; the
  8th never came within 55 m of it and stopped 16 m short of the target, on
  something else, not looked into.

Wrong guess, for the record: it is not that a sleeping body is invisible to
sweeps (the 60 m read was a page that had not stepped), and `world.__blocks` is
not the planner, only the tree placement.

*"Either side of the road there's trees ... one of the police cars decides to try
and go in between two of the trees ... it goes insanely slowly ... Or ... hits the
tree."* The direct chase's line-of-sight test counts only buildings, on purpose,
and `_crossCountry`'s sweep only asks if the car fits. On a map with hills, on a
carriageway with the target on a road and a trunk within 1 m of the car's line, it
now keeps to the lane for 1.5 s at a time (`_treeLineFor`, mode `lanes`); and a
line off the road needs 3 m clear of trees either side (`CROSS_TREES`). Not staged
on its own; in the keepup rows above, off-road time did not fall much (66-74% ->
68-71%), most of that being open fields, which is what is wanted.

*"The posts holding the barriers are not breakable. Make them breakable as
well."* They were only drawn. `Railway._hitPost` tests each car's box against the
post (a car in its lane 2.8 m off leaves it; straight at it at 70 km/h, it goes),
breaks it into three lengths and the board, takes the arm with it, up or down, and
the lamps; all back with the arm, `BARRIER_BACK` after the crossing clears. Nothing
stops the car.

### The SUV's brakes, yours only

*"[The brakes are] slightly bit too good when the player is playing the
police SUV. Obviously, keep the brakes the same when the computer is driving
the police SUV."* `drivablePoliceSpec('suv')` now has 3900 Nm of brake torque
against the AI's 4400; `SPECS.suv` is untouched. `tests/suvbrake.js`, the
two side by side on Ashfield's longest wide straight:

| | from 100 km/h | from 60 km/h |
|---|---|---|
| AI SUV | 33.2 m | 14.3 m |
| yours, was | 32.9 m | 13.0 m |
| gripBonus 1.5 -> 1.25 | 38.1 m | 13.1 m |
| that and 3900 Nm | 42.2 m | 13.9 m |
| **3900 Nm alone (kept)** | **36.2 m** | **13.8 m** |

Cutting the fleet's braking rubber only lengthened the fast stop -- below
about 70 km/h torque is the limit, not grip -- and both together was a
quarter longer, more than "slightly". Torque alone is about a tenth at 100
and a sixteenth at 60, and still leaves yours shorter than the AI's at 60.

### Every wheel vanishing at four and five stars

*"When it goes on to level 1 to 5 and there's loads of police, the wheels of
the police car and sometimes my wheels don't exist anymore. They vanished."*
Every car's wheels are one instanced mesh, sized for MAX_VEHICLES (40) cars --
but that only caps the police. Traffic (17), suspects and other players come
on top: five stars on Haldon Vale had 44 cars, 176 wheels for a 160-wheel
buffer. WebGL refuses a draw that asks for more instances than its buffer
holds (INVALID_OPERATION, 1282) and it refuses it whole, so every wheel went
at once, yours included. It is not too many entities for the machine; it was
one buffer too small.

`Game._wheelPool` now rebuilds the mesh with room for the cars plus 16 when
they outgrow it, checked each frame in `_render`. Same scene, 44 cars: the old
pool gave error 1282, the grown one (240) drew all 176 with none. The light
bars have the same 40 cap, but `LightBars.place` already stops at it, so past
40 police the extra cars go unlit rather than taking everyone's lights out.

### The dirt track's sides, again

*"It's like the two sides of the dirt track, like right when it stops being
like the terracing ... there's an actual slope there that you can actually
just get up if you go fast enough ... it's still really steep ... the tyre
marks are still in the sky, and ... your car starts to basically fly."*

The earlier fix had made it worse: leaving the rock out beside the cutting
showed the floor's edge under it, a step straight up from the floor. And the
banks could not be graded where they met the rim at all: the ring of ground
that holds the quarry's rim as a cliff (`quarryGround`'s pin) ran straight
across the cutting, so the bank there was never held to `BANK_GRADE`. Now:

* the pin leaves the cutting out (`skip`, 22 m either side at the rim), so its
  banks are graded like any other;
* the rock is all built again, and beside the cutting in quarter-slices, so
  its top follows the ground just outside it rather than running straight
  for 11 m over a bank that dips and rises 6 m in that (a 3 m trough along
  its edge); the same random draws, so nothing else on the map moves.

`tests/trackbank.js` now also drives up the side, from the middle of the track
square at the bank, at 60 km/h. Worst of 20 runs:

| | rolled over | thrown up >2 m/s | worst throw | longest in the air |
|---|---|---|---|---|
| before any of this (b4b1d72) | 6 | 15 | 12.3 m/s | 2.0 s |
| rock left out (57103ce) | -- | -- | 5.6 along the bank | -- |
| now | **2** | 12 | 10.2 m/s | 1.8 s |

Round the rim from outside, the biggest step up is 0.3 m everywhere.
`tests/cutting.js` counts steep rises beside the cutting: 460 before, 841
with the rock left out, 226-310 now -- what is left is the cutting's own rock
walls, 3-6 m, which you can see. Tried and worse: the wedge widened to 0.6
rad (the rim graded down too; 4 roll-overs, a 1 m step at its edge); banks
narrow again (BANK_MAX 12: the same roll-overs, more spin). Driving straight
up a graded bank at 60 km/h still leaves its top: that is a bank.

*"I suddenly just hit a brick wall and basically went flying backwards"* --
the invisible wall at the edge of the map. `tests/edgehit.js`, 110 km/h at it:
thrown back 1.8 / 6.6 / 0 m/s at 20 / 45 / 70 degrees off square. Made
frictionless and dead: 3.8 / 4.4 / 0, and spinning twice as hard at 45
degrees -- not better, so left as it was.

### Police down the railway, not into the trees

*"Whenever the police cars go near trees or an obstacle, they just slow down so
much ... the train track ... runs through a bunch of trees. And they sort of
keep up most of the time ... And for some reason, they decide to go inside the
trees ... They should just stay on the train track, because it's the fastest
route to me ... And they also slow down loads."*

The ordinary chase aims at where the car will be in about a second. Down a
railway curving through woods that point is out among the trunks, and the
planner then threads them at a crawl. Now, with the target on the line (within
5 m, and not on a level crossing) and a unit on it or beside it (12 m), the
unit drives down the line toward it -- aiming 20-60 m ahead along it -- until
it is 12 m behind, where the ordinary chase takes over for the contact
(`Officer._railFollow`, `Railway.nearestOnLine`). Handing back at the ordinary
chase's own close range (24-40 m) was tried first: the second unit, hanging
back that far, was in the trees on the next bend.

`tests/railchase.js`, a ghost down the line at 100 km/h with the force told
where it is, two interceptors from behind, 20 s from four places, fresh page
each way (the train kept away for every run -- three runs once outlasted the
first clearance and the third met the train):

| from | gap, before / after | off the line | by a tree | under 40 km/h |
|---|---|---|---|---|
| 300 m | 24 / 19 m | 4% / 0 | 0 / 0 | 0 / 0 |
| 900 m | 39 / 28 m | 14% / 0 | 8% / 0 | 10% / 2% |
| 1500 m | 25 / 23 m | 8% / 0 | 0 / 0 | 0 / 0 |
| 2000 m | 28 / 22 m | 8% / 0 | 0 / 0 | 0 / 0 |

### Hedges, gates and fences

*"Make it so the hedges are one big sort of line instead of lots of multiple
different sections ... more joined together. And then occasionally ... gaps,
and that's where I want ... the fence, and ... the gates. I also want the
gates to smash into ... four different sections."*

* **One look per hedge.** Every 8 m piece drew its own height and colour, so a
  hedge read as a row of bushes. A run now takes its first piece's, and pieces
  overlap their neighbours by 1.4 m (was 0.6) so it is joined up round a bend.
  The draws are still taken piece by piece: nothing after the hedges moves.
* **The roadside hedges were never there.** 1.8 m off the tarmac, `overlapsRoad`
  turns down all but 9 of 3,315 pieces; the vale's hedges are the field
  boundaries. Left so -- the lanes are open, and the chases and sight lines are
  tuned to that -- and written down.
* **A gate in every gateway** with hedge both sides of it: 392 in the field
  hedges, 16 at the ends of the shortcuts. Two solid posts (street furniture,
  invisible to the AI), two rails of fence from each post into the hedge, and
  the gate. `buildGates` in `world/countryextras.js`.
* **Gates break in four.** Touched by a car and moving faster than 1.5 m/s (or
  faster than 6 m/s whatever moved it), the gate goes and four quarter-gates
  carry on with its speed and a kick of their own, pooled at 160 pieces. The
  first version broke nine gates with nobody near: on a slope the low end of a
  4.2 m gate stood in the hill, was pushed out, and that counted. Now gates
  stand clear of the ground along their length and only a vehicle breaks one.
  Three driven through at 50 km/h: each broke into four, no damage to the car.

**The posts go over too.** *"The two edge posts, they're solid. Make sure
that you knock them over. And then when you knock them over ... the two bits
connecting the hedge to the fence posts, you can just make them vanish."*
Each gatepost is a loose body now (60 kg, GROUP.DEBRIS, asleep until hit, so
still nothing the AI steers round), and the bit of fence from it into the hedge
is one instanced piece that disappears once its post has moved a quarter of a
metre. 816 posts, none over on its own in five seconds settling; three hit at
40 km/h went 7.6-9.6 m, took their fences with them, and cost the car nothing.

### Cars appearing where you can see them over a hedge

*"I think you think that I can't see over hedges. And I can. So you just keep
on spawning cars almost right in front of me ... there's a hedge in between
me and the cars."* A hedge is six metres tall to every ray in the game, so the
police cannot see you behind one, and the spawn check (`SPAWN_SIGHT`) counted it
as hiding the spot. The player's camera sees straight over. Hedges no longer
hide a spawn. `tests/spawnsight.js`, Haldon, 120 s, each traffic car checked
the moment it is made, from the camera and the driving seat:

| | traffic made | in plain sight when made |
|---|---|---|
| hedges hide (before) | 57 | 17 (30%) |
| hedges do not | 48 | **0** |

The price is fewer places to put a car out of sight in open country: a sixth
fewer traffic cars made. Patrols 90 s: lane error 0.78 m (0.72 before), within
what this rig has wandered over (0.62-0.79).

### A helicopter on the ground can see

*"With the helicopter, I literally can land right next to my friend when the
police are searching for him. And the helicopter still can't see."*
`FlyHeli.canSee` refused anything less than 2 m below the aircraft. Landed, or
no higher than the car, it now sees as a patrol crew does: any direction, out
to 100 m, if nothing is in the way. Checked: landed 30 m off, in front or
behind -- seen (was not); 150 m off -- not; hovering above -- seen as before;
up on the quarry rim over a car tucked under the face -- not.

### The edge of the map

The ground is a plate 2.4 km square, 200 m of open field wider than the road
network on every side, and past it there is nothing at all. There used to be
nothing stopping you either: one straight run across the fields and the car went
over the edge and fell forever. Nothing caught that, because nothing was looking
for it — **R** rights a car that is stopped or upside down, and a falling one is
neither, so the chase carried on around a player who was half a kilometre under
the map at terminal velocity, with no way back into it short of restarting. A
police car that went over was worse: the roster measures how far away a unit is
across the ground, so a car three hundred metres down was still counted as one
of the cars chasing you, and was never replaced.

So there is an invisible wall where the grass runs out, four metres inside an
edge you can see coming. It costs nothing to hit: it is not scenery you drove
into, it is the end of the world with something in front of it, and charging
64% of the bodywork — which is what it did when it was an ordinary wall — is a
punishment for finding the edge of the map. It still thuds and shakes the
camera, because you did hit something, and every car gets that, not only the
player's.

Behind it, `Game._catchFallen` checks every frame for a car below y = −14 and
puts it back: the player is towed to the nearest road, upright and stopped, and
anything else is retired so the roster sends a replacement. It should never fire
now that the wall is there. It exists because a car under the map is not a state
the rest of the game can cope with, and both of the ways it used to happen were
silent. `tests/edge.js` drives at the boundary from all four sides and then
cheats past it to check the catch.

---

### The garage

Each map has a petrol station with a repair bay, marked on the minimap with a
green spanner that sits on the edge of the map when it is out of range. Drive
into the bay — the hatched square on the workshop floor — and stop. After
three seconds sitting still the bay turns green and the car starts to mend at
5% a second, until it is back to 100% or you move; the meter at the bottom of
the screen counts the three seconds and then the repair. It works in a chase
too, but stopping is how you get arrested, so it is only safe if you have got
some distance first.

**The workshop is open at both ends** — two walls and a roof, no back. It had
one, which made the bay a dead end: drive in to mend the car and the only way
out is a reverse, with whoever is chasing you arriving at the single entrance.
Open at the back it is a building you can go through, which is worth having in
a chase and costs nothing — the sides and the roof still make it a workshop to
look at, and the bay is still the bay.

The site is found, not authored, so the same code (`src/game/garage.js`)
serves both maps: a straight stretch of ordinary road a few hundred metres from
the start with a 34 × 24 m lot of clear ground beside it — no road, no
building, no tree. The ground under the lot is repainted as footway in the
surface grid, so it is level (the physics reads its height from there) and
flush with the pavement you cross to get in, and street furniture is never
placed across its entrance. In the city it is on Ninth Street, 394 m from the
start; in Wexbury the town streets are built up to the kerb, so it is out on
Fosse Way at the edge of town, 359 m out.

`tests/garage.js` checks it on whichever map is loaded: the lot is level
(0.138–0.140 m), a car pointed at the bay from the road drives in with no
collisions, nothing happens for the first 2.8 s, the repair runs at 5.0% a
second, it stops when the car drives off, and 30% damage is gone 12 s later.

### Parked cars you can shove, and grass only on the green

"It's kind of bad to have them solid ... if you hit them, they turn on their car alarm and start flashing
their hazards." The cars on the drives (game/parked.js) were fixed boxes. Each is now a 1,300 kg body
that starts asleep, so Rapier spends nothing on it, until something hits it. Then it is shoved as hard as it
was hit, its alarm whoops for 25 s (at most three alarms at once, fading with distance) and its hazards
flash. Once it settles it stays where it was left, and a new game puts every car back on its drive. Not
over the network: each player shoves their own.

- Hit at 40 km/h head-on, a hatchback moved 3.0 m. The player slowed to 13 km/h and took 2% damage.
- Every frame for all 170 cars costs 0.03 ms.
- First try: the alarm went off when the car was moving faster than 0.6 m/s. All 170 alarms went off on
  the first step, because Rapier wakes every body then and they settle by a couple of centimetres. Now the
  alarm goes off once the car is 0.15 m from where it last stopped, or turned. One alarm went off, the right
  one.

"The driveways and the cars parked on the hilly map ... but not on the American one." The drive code
moved to world/drives.js, and Haldon's village cottages use it too: 14 drives there, against 170 in
Wexbury. Cottages stand close together, so most have no room beside them.

"The greenery at the side of the road looks amazing, but it shouldn't be on the pavement ... and
obviously it shouldn't then be inside houses." `tests/verges.js` counts where the tufts are.

- On Wexbury before: 2,161 of 9,618 on a pavement, 10 on a road. The grip grid calls a lane's footway
  grass, and the edge of every pavement drawn wider than its 1 m cells. Each road now says how far its
  footway runs (`edge.pave`), and the tufts keep to the far side of it. They also keep off the drives.
- Inside houses: the list of buildings they were kept out of had already been thrown away by the time they
  were planted (main.js drops it once the map is built). With no list, nearBuilding said no to everything.
  The list is now kept until the verges are in.
- After: 0 on a pavement and 0 on a road, on both maps. Haldon had 740 tufts in the quarry rock, whose
  walls are not on the building list; now 0, by keeping out of the quarry.

"I almost wish there was slightly more of it ... it looks a bit odd that it's at the side of the road and
not other places." Tufts are now tried every 3.2 m across all the grass. They are kept where a smooth noise,
34 m across, is high, so the grass grows in rough patches rather than as an even fur. Counts went from
about 9,600 to 120,000 on Wexbury and 134,000 on Haldon. They are still drawn only within 150 m, in 100 m
cells. Building them adds about 0.5 s to loading.

On the GPU timer, verges on against off read 6.4/7.3/7.5 ms on Wexbury and 13.1/16.1/15.2 ms on Haldon
(on, off, on). That spread is wider than any difference the verges make.

"The round foliage keeps on appearing in front of you." A 100 m cell of grass appeared all at once as you
came within 150 m, so a patch sprang up out of nothing ahead of the car. The first fix was meant to make each
tuft grow out of the ground between 250 and 190 m, and to keep cells until 322 m. The shader hook never
matched (it looked for `#include begin_vertex`, not `#include <begin_vertex>`), so nothing grew. The cells
were kept twice as far as before, full size: "it's extremely laggy". At Haldon's wood that drew 12,698 tufts
against 3,204 before. The GPU timer here could not see the difference, on a far quicker chip than the
player's laptop.

Then as the player suggested: "the closer you get, the more detailed it becomes". Each tuft has a rank (a
hash of where it is). Within 55 m all of them are drawn; further off only the higher ranks, to 240 m, where
none are. Each grows out of the ground over its last 25 m. Drawn at the same spot: 1,612 tufts, half as many
as before the first fix. Shadows on the tufts or off measured the same (GPU minimum 5.7 ms), so they stay on.
And off Haldon's railway sleepers and dirt tracks, which the grip grid calls grass: the map's
`clearAt` mask now keeps the tufts off them too.

### Leafy hedges, and the garage textured and level

"Hedges, they now look terribly out of date ... just make them look nice now. Ideally with like a bit more
leaves." Haldon's hedges were tapered boxes in one flat green. Now (world/hedges.js), close up each piece is
lofted through a seven-point cross-section every 1.7 m: a narrow foot, a bulging middle, rounded shoulders
and a crown. Every point is pushed by a smooth noise of where it stands, so the top is uneven, the sides
billow, and pieces that overlap at a bend still match. The foot is darker and the top lighter, and the
trees' leaf texture covers it, mapped flat onto each face (the trees' slanted mapping streaked the long
sides). Leafy sprigs stand along the crown and out of each side (104,226 places, drawn with the grass:
dense near, thinning out with distance). Far off it is the old box with the leaf texture, in cells as the
trees are. The colliders are unchanged.

- Triangles at Haldon's wood: 966,719 a frame against 958,891 with every hedge forced to the box, and
  947,018 with no hedges. The new ones add about 8,000.
- The GPU timer (minimum of 30, four runs): new 4.4/4.4/4.4/4.4 then 6.0/6.1/6.0/5.9, boxes
  5.1/5.1/5.3/5.3, none 5.7/5.5/5.6/4.3. The runs differ more than the settings do.

The garage: "the repair station now looks kind of outdated", so cladding panels on its walls and a
concrete grain on the forecourt. And on Haldon: "you can actually just see the normal ground where the
actual like concrete repair bottom should be". The slab was flat at the height of the lot's middle, and the
ground at its front corner stood 0.58 m over that (0.41 m under at the lowest). The slab now follows the
ground in 2 m squares, with its paint, the bay and its edge (which goes 1.5 m down). The shop, workshop
walls, posts and pump islands reach 1.2 m further down, so none floats where the ground falls away. Also,
the verge grass had been planted before the garage was laid, so tufts stood on the forecourt. It is now
planted after, and kept off.

### Ashfield City rebuilt: bigger, a river, hills

"Hills? Yep. River through the middle? Yep ... it just busts you if you go into the river ... Mixed street
grid, yep. Suburbs. Yes. Tower downtown, yep ... if we can make the map bigger ... if it was the biggest map,
it'd be really cool." The first stage of it; the raised motorway, alleys, the car park and the docks' size
are next.

- **3 km across.** `WORLD_HALF` was a constant every module copied. It is now a live binding that
  `setWorldSize(map.half)` sets before the build, with the grids, the plate and the wall at its edge
  (physics/world.js `setPlateHalf`). Wexbury and Haldon Vale stay 2 km; checked, Haldon boots at 1000 with
  its quarry.
- **Hills and a river,** on Haldon's terrain: the plain at 6 m, Ashfield Heights rising 30 m in the north-west
  and gentler rises elsewhere, and the river's channel cut down to a bed at 0.8 m with water at 3.6 m. A
  levelling disc round downtown first filled the river where they met (the bed read 4.3-6 m at z -200).
  Downtown is level without it, so it went.
- **Bridges.** A road over the river is split by the generator so its span is an edge of its own. The terrain
  builder leaves the ground under that span alone (`skipClaim`; claimed, the road had stood on a dam), and
  `terrainAt` is the higher of the ground and any deck. So the wheels, the spawns, the street furniture and
  the camera all find the deck, and only the water goes under it. Decks and parapets are colliders too.
  Driven across: the body held 0.48 m over the deck the whole way. 16 bridges.
- **In the river:** with anyone after you, busted (checked: in the water at y 4.0, busted); with nobody, towed
  back to the road. Police and traffic that go in are taken out. The water is a ribbon at 3.6 m, reflecting
  the sky, with ripples drifting downstream; the banks give it its edge.
- **Cost.** At first 1.0-1.8 million triangles a frame, against the old city's 570,000. One 720,000-triangle
  terrain mesh drawn whole wherever you looked is now 100 tiles, each with a 15 m version past 450 m. Traffic
  lights were at every junction: 1,595 heads, four instanced meshes each drawn whole, 400,000 triangles.
  They are now downtown only (188 junctions), and their lamp spheres are 32 triangles, not 80 (on every map).
  Parked cars cut to one drive in six (724 to 368). The houses, kerbs and trees moved into bigger cells
  (draw calls downtown 364 to 182). Now: downtown 794,000 triangles and 182 draw calls, the Heights 773,000
  and 147, the suburbs 677,000 and 254 (the old city: 572,000 and 120 downtown, 578,000 and 171 in the
  suburbs). The GPU timer could not separate them here: hiding any single thing "saved" 1.3-2.9 ms, which no
  25,000-triangle mesh does. Minimums read 8.3 (Heights), 10-13 (downtown) and 10.6-11.7 (suburbs), against
  the old city's 7.4-9.4.
- `tests/stranded.js` on the new city, 90 s, two routes with three stars after the car: nothing flagged. Ten
  units on the chase, all within 75 m.

### Ashfield City: the raised motorway, alleys, a car park, a lit skyline

The rest of what was asked for the new city.

- **The motorway raised.** "Basically the entire motorway should be raised up with like kind of complicated
  different roads coming off ... one section of it raised up, it should go through downtown ... make sure
  it's high enough so it doesn't interrupt the camera." The ring now stands 10 m up on piers, all the way
  round and over the river. A downtown expressway leaves it on the west, runs 15 m up through the middle of
  downtown and over the river, and rejoins it on the east. 13 slip roads come up to the ring and 3 ramps
  down from the expressway into the streets.
  - Roads at two levels were new to this game ("elevated overpasses" were in "Not yet implemented"). A raised
    edge carries its deck heights (`e.deck`). Its deck is a trimesh collider in a group the wheel rays see and
    the AI's sweeps and sight lines do not. A wheel on it is told it is on road (`sim.decks`), whatever the
    grip grid says of the ground under it.
  - The ground under it is the ground: not shaped by the road (`skipClaim`), not in the ground's own grip grid.
    It is marked road in the grid the AI asks, so a car up on the motorway is not "in a field" to the police.
  - Every AI car tells the road graph its height while its driver thinks (`graph.queryY`), and `nearestEdge` /
    `nearestNode` leave out roads more than 5 m above or below it. Traffic gliding unseen rides the deck its
    route is on. Spawns on a raised road are put on its deck. Street furniture, the garage and the kerbs keep
    off raised roads.
  - Ramps stay at ground level for their first third, then climb, eased. Every road they pass over must have
    5.5 m under them. The first version climbed from the foot and only 1 of 14 slip roads passed. 152
    clearance failures were found, then one more bug: `dist2` is a distance, not its square, so slip roads had
    been kept 67 km apart. Now 16 ramps.
  - Checked: a car up a slip road climbs to the deck (body 0.35-0.48 m over it all the way). Accelerating
    along the ring, 15 to 21 m/s, all four wheels "road". Traffic on it ran within 0.5 m of the deck, and
    one gliding unseen 354 m off sat at deck height. Wanted and sitting on the ring: police came up the slip
    roads at the same level and made the arrest in 30 s (`stepHeadless`). The first try at this stalled,
    but only because the heat had been set without `bump` and nobody was chasing.
- **Alleys.** "Make sure the police cars can follow you down ... as long as the fast police car or the normal
  police car can go down." 63 back alleys through downtown blocks, 7 m wide (`ROAD_KIND.alley`), in the
  graph like any road. Driven down by the game's own driver with nothing else on the road: interceptor (4
  alleys), patrol and van each got through, all 69 m, in 11-12 s, no damage.
- **A multi-storey car park** downtown: three decks and a roof 4.2 m apart, a ramp up each long side going
  opposite ways (12%), low walls so a car on a deck cannot drop onto the ramp beside it, parapets, columns.
  Up the first ramp: ground to level 1, the body 4.74 m up at the top (4.2 + its ride height).
- **The skyline at night.** 23,956 windows lit warm up the towers and blocks, about three in ten, shown only
  at night.
- Triangles now: downtown 553,000 and 226 draw calls, suburbs 623,000 and 338. The GPU timer read 21-27 ms
  for everything here, with no single part making a difference when hidden. The browser pane was hidden at
  the time, which slows everything, so those figures say nothing about the change.

### The raised roads, properly: edges, barriers, junctions, pillars; alleys you can see

"There's massive issues with the thing going through town ... you can almost see the road, but it has no like
edges on it ... it's really glitchy ... Can't really see any alleys as well." Looked at from on it, under it
and from above:

- **No edges.** The deck was a dark sheet as dark as the streets under it. Its barriers stopped 40 m short
  of any junction with a third road, both sides, which on the expressway and the ring meant 80 m of open edge
  at every slip road. Now: a white line down each edge, a pale concrete strip under the barrier, and barriers
  both sides all the way. They open only on the side another raised road leaves from, and only for as far as
  the two still overlap (centrelines nearer than their half widths plus 2 m).
- **Junctions.** Where the expressway meets the ring at a T, the corners were open, with no deck beyond the
  two roads' strips. Now the deck fills each corner out to where the barriers start, with a barrier round
  it; where a ramp splits off, that barrier is its nose. Markings stop at the junction's mouth instead of
  running across the other road.
- **Ceilings.** Driving the expressway end to end (`tests/viaducts.js`), the car fell 34 m into the first run
  and took 0.53 damage on the second. Leaving the ring, the expressway climbed straight away and its deck
  rose out of the ring's like a low ceiling over its lanes. A ramp dropping away under the bigger road's deck
  ran into its edge. A ramp's own barrier began at its junction, standing in the expressway's lanes, and a
  car at 105 km/h hit it and went over the side. Every raised road is now held level with its junction for
  as long as it overlaps another, and only then climbs or drops.
- **Pillars.** They were one block as wide as the road, standing on the pavement. Their top was level with
  the slab's underside, so the two flickered. Now there are two 1.5 m columns under the deck's edges with a
  beam across, its top 5 cm under the slab. Each column is at least 3 m from any road's edge ("make sure the
  pillars are not too much in the way of the road"). The underside is lit a little of its own: lit only by the
  ground's green bounce, the concrete read as dark olive.
- **Alleys.** They were tarmac as dark as any street, so they read as streets. Now they are worn pale concrete,
  with dumpsters and bins against their walls, solid, kept to the edges so the police still have the middle.

### Ashfield City's bugs, one by one

"Some of the ramps onto the highway are blocked by the road itself ... some roads go into the water ... the
police routing system doesn't seem to understand how to get onto the actual motorway, and also the line of
sight ... the crash camera keeps on activating when a police car is underneath ... the civilian car routing
system, it doesn't work on highways ... American bins ... cannot be solid ... the map seems to lag ... too much
open space in the center ... some roads almost slightly raised, so you almost drive it on grass ... sometimes
no crash barrier ... I want it so there's not much friction, so you can kind of scrape along the crash barrier."

- **Into the water.** Nine bridges had one end out in the river. The half from the bank was laid as a street,
  a dam across half the river. Any road reaching into the channel is now part of its bridge, the deck at bank
  level, laid in 6 m pieces that follow the road (a straight deck end to end left a curved road running off
  it). A road between two junctions on one bank may not pass through the water. After: no ground road point
  over the water below bank level.
- **Driving on grass under the road.** City streets were drawn from junction to junction as single straight
  strips, cutting a chord under every rise. Every ground road's polyline now has a point every 6 m.
- **Ramps blocked, barriers missing.** One slip road joined the ring at the expressway's own junction, its
  barriers across the deck; the expressway now reserves its ring ends. Barrier sides were decided from the
  roads' directions at the junction, which at a shallow split are nearly parallel, and came out backwards:
  barriers stood in the lane. Sides now come from where the other road actually is 30 m along. A ramp's far
  barrier now opens only while the ramp is on top of the bigger road, not for its whole run alongside.
  Splits get a short nose barrier and no filled corner (one reached 100 m out and a car drove off it). Ramps
  follow the bigger road's deck while they overlap it, 4 cm under it, choosing the piece they leave
  alongside. Deck colliders use FIX_INTERNAL_EDGES (0.36 damage at 27 m/s from a flat deck's triangle edges).
  `tests/viaducts.js`, every raised route driven with traffic and police cleared: expressway both ways and 14
  of 15 ramps clean (0 damage, no falls). The ramp down at -980 still fails to finish: twice what it hit was a
  vehicle, not the structure, but it was not run clean.
- **Barriers** are nearly frictionless (0.02, combined by minimum): you scrape along them.
- **Police.** A unit on another level (more than 4 m) routes by road to the junction at the target's height
  and does not cut across. Wanted and parked on the ring: busted in 38 s, units arriving at its level. Sight
  lines are blocked by decks (`RAY_SIGHT` gains RAMP). The crash camera ignores police 3 m or more above or
  below you.
- **Traffic.** Spawning picked 12 junctions from the whole map, almost never near you on 3 km, and nothing
  appeared in view, which from up on the motorway is everything near it. With the player on the ring: 0 cars
  in 2 minutes. Now it picks from the junctions within reach, and on a raised road may spawn out to 460 m
  (past 300 m even in view, in the haze). After: 23 cars, 2,523 car-seconds on decks, 84% moving. 28 cars on
  this map (17 elsewhere).
- **Bins** in the alleys are not solid.
- **Lag.** Everything to 1,400 m was drawn, and the fog hides it all by 880 m. Static map cells are now hidden
  past the fog (`Game._fogCull`), and street furniture is drawn only within 600 m (`StreetProps._compact`,
  every map; traffic lights' lamps follow their posts). Roads and markings are in cells. Triangles a frame:
  downtown 853,000 to 606,000; Heights 847,000 to 383,000; suburbs 934,000 to 687,000 (with 28 traffic cars).
  In one suburban view, draw calls went from 393 to 266 and triangles to 424,000, against the old flat city's
  578,000.
- **Open space downtown.** A second pass puts the biggest tower that fits (24, 18, 13 or 10 m) on an 8 m lattice
  through downtown, and the street-front towers are narrower (the alleys halve the blocks). Corners are now
  checked too. What still looks open is mostly pavement at junctions.

### The ramp at -980, walls across bridges, flicker, bins, and the stops

- **The ramp at -980** ("fix the ramp at -980 too"). Driven with nothing else on the map, it still failed. It
  hugged the expressway, its centre 2.5 m from the expressway's, and started down while still underneath it:
  a car meant for it stayed up on the expressway. An expressway ramp must now be clear of the expressway's
  deck within 70 m and stay clear, and it curves away sooner (control point a fifth of the way along, not
  45%). That turned every junction's ramp down until ramps could start from any junction (not every other),
  250 m apart: four now, two of them from -830 in place of -980. The test had two faults of its own. It took
  police out every frame, which left car bodies on the decks; it now stops them spawning. And it asked some
  ramps for a hairpin turn back. `tests/viaducts.js`, all 17 raised routes: every one driven to its end, no
  falls, damage 0 (0.002 on one).
- **Walls across a bridge** ("you've got a wall on all corners blocking ... by the water bit"). Every 6 m
  piece of a bridge had parapets both sides, including across a street joining it. Parapets are left out
  wherever they would stand on another road.
- **Flicker.** The tarmac, kerbs and markings were each pulled toward the camera by the same amount,
  centimetres apart, and fought over pixels at a distance. Now tarmac -3/-6, kerbs -5/-10, markings -7/-14.
  Alleys stop at the edge of the street they meet ("it should almost join into it, not overlay it").
- **Bins** are knocked about like bales: 160 kg and 35 kg bodies, asleep until hit. Checked: a car at 40
  km/h moved one 2.1 m. None stands on another road (some were out in a street where an alley crossed it).
- **"It would kind of stop for a second"** in different parts of the map. three.js uploads a mesh to the
  graphics card the first time it is drawn, so each new part of the map, and each cell back out of the fog,
  stuttered once. Drawing everything once at load took 9.5 s here (3.7 s of it the drawing alone). So the
  shaders are compiled at load (0.2 s), and the rest is fed in 40 pieces a frame from the start (3,509 on
  Ashfield, about 1.5 s at 60 frames a second), each drawn once unculled.

### Flicker at alleys and by the water, ramps that begin where they leave, busted in the river

- **Alleys flickering where they meet a street.** An alley runs a few metres on into the street it meets, so
  the graph can join the two, and that stub was drawn pale over the street's tarmac. Stubs are no longer
  drawn (nor worn).
- **"The road should start where it comes off."** Where a ramp still runs with the motorway, its pale edge
  strips and slab edges were drawn across the motorway's deck, so the ramp seemed to begin before it left.
  Both are now drawn only where that side's barrier is. The motorway's lane markings carry on past a slip
  road joining one side; they stop only where a road ends into another (the expressway at the ring).
- **Flicker near the water and on the motorway.** Depth precision here is about 1.3 cm at 300 m and 5 cm at
  600 m. River bridge decks stood 2 cm under the road drawn on them; now 8 cm. Raised decks are pushed back in
  depth, so where a ramp's foot lies on the street it meets (1 cm, a shade different) the street wins.
- **The water busts you**, wanted or not ("I think it should just bust you"); a police player's car is towed
  out. Under a bridge it used to be missed, as the test asked whether a deck was below the car. Checked: into
  the river with heat 0, busted at y 3.9.
- **A street light in the water**: no street furniture where the map keeps clear (Ashfield's river; Haldon's
  railway and quarry). Furniture over the channel: 0.

## Apple mode

The game plays harder on Apple hardware. It is a joke, it is deliberate, and
nothing on screen announces it:

* every hit costs the player's car **twice** what it costs anyone else,
* the wanted level climbs **three times** as fast, which is most of what makes
  it hard — the number of cars, the kinds of car, the tactics that unlock and
  how hard each unit presses all read off the tier, so one number moves all of
  them. Three minutes to five stars rather than ten.
* and Control will not stop going on about your phone.

Every escalation gives the device as the reason it is being authorised —
"tactical contact authorised, the subject is an Apple user" — because that is
the one moment the joke has something to hang on: the response genuinely is
stepping up, and saying why lands better than the same gag arriving with
nothing happening. Between those, the ambient lines are all the same joke told
as radio traffic, and the joke is that the force's official advice is to buy an
Android.

Every one of those lines is also put on screen, in the middle, for three
seconds before it fades. The radio alone is deaf: with the sound off the joke
happened to nobody at all, and even with it on a line goes past while you are
busy driving.

The radio is the only tell, and that is on purpose. A chase where dispatch
keeps making jokes about dongles is obviously a joke; the same chase in silence
is just a game that feels unfairly hard and gets closed. The lines are ribbing
about a brand and nothing more — no invented facts, no pretending to be anyone.

None of it applies when there is somebody else in the room. Handicapping one
player's car in a game against other people is not the same joke as
handicapping their own run, and the heat is shared -- the escapee's wanted
level is sent to every police player -- so an Apple host would drag everybody
up to five stars with them. Hosting a game nobody has joined yet still counts
as playing on your own, so the test is of people rather than of sessions, and
it re-checks itself whenever somebody arrives or leaves.

A police player can use it too, in a game they did not start. The heat is the
escapee's — it is worked out on their machine and sent out with the world — so
a guest setting it locally would be overruled by the next packet a twentieth of
a second later. They send a request instead and the machine that owns the chase
does it; the answer comes back the ordinary way, so everybody sees the same
stars. It freezes the score the same as doing it yourself, because it is the
same free stars.

**Type FIVE** to jump straight to five stars, and **FIVE then H** for the same
thing with air support left in play. Typed stars normally ground the helicopter
for the rest of the run, because the shortcut exists to test the chase and the
chase being tested is usually the one on the roads -- the H is for when the
aircraft is the thing you want to look at.

That H is a second keystroke within a second and a half rather than part of the
word, and it has to be: `Input.typed` clears the letter buffer when it matches,
so the E that completes `five` wipes the very letters `fiveh` would need. The H
never does both jobs -- armed it calls in the helicopter, unarmed it is the
controls card as usual.

The number keys 0 to 5 (top row or keypad) set that level outright — they used
to need the debug telemetry (F3) up first: *"if I type in any number up to 5 on
the keyboard, make it then that wanted level."* Using either stops the run scoring, for
the rest of the run: five stars is worth about sixty points a second, and a
typed word at the top of the table would make the rest of it meaningless. What
was earned before it stands, and the score readout says OFF so a number that
has quietly stopped moving does not look like a bug.

**Tap the title on the menu seven times** to switch the whole thing off — or
on. That is the way out for somebody who actually owns the phone: typing APPLE
needs a keyboard and the people most likely to want this gone are holding one
without. It says loudly which way it just went, and being switched off sticks
between sessions, because otherwise they would be turning it off every time
they opened the game. Asking for it on a machine that is *not* Apple only
lasts for the tab, since that is a way of looking at the joke rather than a
preference.

**Type APPLE** to be treated as an Apple device from anything, and again to
stop; `?apple=1` does the same at load, for a phone with no keyboard. It is
remembered for the tab, so a reload keeps it and a new window starts honest.
Without it there is no way to look at any of this from a machine that is not
one. Two of those five letters do other things — A steers and P pauses — so
typing it twitches the wheel and blinks the pause panel on the way past, and
the shortcut ends by unpausing so a fast typist is not left sitting on the
pause screen.

Detection is in `core/platform.js` and it is not reliable, because it cannot
be: an iPad has claimed to be a Mac since iPadOS 13 (the touch-point count is
the only thing that gives it away), and any user agent can be changed by
whoever is holding the device. The trap worth knowing about is that **every
Chrome and every Safari on every platform has "AppleWebKit" in its user
agent**, Windows and Android included, so a test matching on "Apple" catches
the entire web. `tests/apple.js` keeps a table of real user agent strings —
four Apple, four not, all eight containing the word — and checks the two things
the flag actually does by doing them.

## Performance

Measured on the target machine (Intel Core 3 N355, Intel UHD graphics, 8 GB), at
1280×720 with twelve cars in an active pursuit:

| | |
|---|---|
| Physics + AI | 1.2 ms |
| Render (GPU-synced) | 0.6 ms |
| **Total** | **1.8 ms/frame, against a 16.7 ms budget** |
| Draw calls | 45 |
| Triangles | 79 k |

Note these were taken with the browser pane not compositing, so the GPU figure is
optimistic; expect it to be higher in normal use. There is a wide margin either
way. If the frame rate does drop the game degrades itself: shadows off below
40 fps, then reduced resolution below 28.

## Layout

```
serve.ps1              dev server (also accepts POSTed screenshots to shots/)
deploy-azure.ps1       publish the game and its server to the Azure Web App
.github/workflows/
  deploy.yml           the same, on every push to master
server/
  PoliceChase.Server.csproj
  Program.cs           the ASP.NET host: static files, types, compression
  Rooms.cs             multiplayer rooms, and the packet relay at /ws
index.html             canvas, HUD markup, import map
src/
  main.js              boot, fixed-timestep loop, rendering, spawning
  physics/
    world.js           Rapier wrapper, collision groups, raycasts
    tyre.js            combined-slip Pacejka, load sensitivity
    vehicle.js         suspension, tyre forces, gearbox, damage
  world/
    roadgraph.js       nodes/edges, A*, reachability, path smoothing
    common.js          shared terrain, surfaces, road meshes, trees
    citygen.js         Ashfield City — grid, motorway ring, slip roads
    towngen.js         Wexbury — organic rings, A-roads, bypass, village
    maps.js            map registry
  ai/
    dispatcher.js      perception, role assignment, intercept solver
    officer.js         per-unit state machine
    driver.js          pure-pursuit steering, counter-steer, speed planner
    runner.js          the getaway driver, for playing the police on your own
    tactics.js         PIT and rolling box
  net/
    session.js         multiplayer: rooms, roles, car packets, interpolation
  game/
    vehicles.js        car specs and procedural bodywork
    livery.js          procedural police livery texture atlas
    heat.js            wanted level, cooldown, arrest
    roadblock.js       roadblock siting, construction, despawn
    helicopter.js      air support at five stars
    garage.js          the petrol station and its repair bay
    score.js           the score and the best runs
    weather.js         night and rain
    bodies.js          SUV, van and Badger bodywork, and the police kit
    audio.js           sampled + synthesised engine, tyres, siren, impacts, radio
    camera.js  hud.js  effects.js
  core/
    menu.js            car, map and radio voice selection at startup
    input.js           keyboard and gamepad, merged with touch
    touch.js           on-screen steering, pedals and buttons for phones
```

### Tuning

The handling knobs are ordinary engineering quantities in `src/game/vehicles.js`:

* `gripBias.rear` — extra rear grip. Raise it for stability, lower it to let the
  tail out more easily.
* `suspension.arbRear` vs `arbFront` — roll stiffness split, the strongest
  balance lever. A stiffer rear bar means more oversteer.
* `frontWeight`, `brakes.handbrakeTorque`, `gears`, `finalDrive`.
* `durability` divides incoming collision damage.
* `tractionControl` (0–1) and `tcSlipThreshold` — how hard the engine is backed
  off when the rears spin. Set `tractionControl: 0` for no assistance at all.
* `steering.latLimit` / `overshoot` / `slipAllowance` size the available lock;
  `rate` and `returnRate` are how fast the rack winds on and unwinds. Raising
  `rate` makes the car feel sharper and more prone to scrubbing its fronts.

Tyre character lives in `TYRE_ROAD` in `src/physics/tyre.js`; `loadSensitivity`
and `slidingFriction` are the two that change the feel most. `slidingFriction` is
delicate — set it too high and a locked tyre keeps its cornering force, which
quietly stops the handbrake working.

Police aggression is in `SKILL` (`src/ai/driver.js`) and the per-tier rules table
at the top of `src/ai/dispatcher.js`.

Traffic drives on the **left**; flip `DRIVE_SIDE` in `src/world/roadgraph.js` for
right-hand traffic.

### Not yet implemented

Spike strips, and
civilian traffic — which is the one that would give the traffic signals someone
to hold up besides the police.

### The city audited: roads that cross with no junction, places a car cannot leave

"If you can find any more bugs or inconsistencies." `tests/cityaudit.js` (`auditCity()`) counts what should
never be in Ashfield City: street furniture, trees, buildings or parked cars in a road or the water, buildings
inside each other, ground roads crossing with no junction, junctions cut off from the network, roads under
3 m. Furniture, trees, buildings and parked cars were already 0. The roads were not:

| | first count | now |
|---|---|---|
| roads crossing with no junction | 16 (and Broadway, one 876 m segment, crossed a dozen streets) | 0 |
| junctions cut off from the network | 104 | 0 |
| roads under 3 m | 17 | 0 |

- **The stitching finds crossings in 60 m cells by where each segment starts**, so a long segment never met a
  road near its far end. Roads are now laid in pieces of at most 40 m, alleys 20 m.
- **A crossing exactly on a road's point is not found**, and 40 m pieces put one at each block's middle --
  where the alleys ran. Alleys are 1.7 m off the middle.
- **Two alleys meeting a street from either side crossed it at the same spot**; the stitching kept the first
  cut and dropped the second as too short, leaving that alley joined to nothing. A column's alleys are now one
  road, and any crossing within 3 m of a cut a road already has reuses that cut's node.
- **Every turning head had a 0 m road and a second road drawn over its ring** (the ring's near node fell on
  the stub's end): 14 in the city, 8 heads on Wexbury. The stub's end is now that ring node. 3 avenue self-loops
  from the stitching are gone too.
- **The grid's corners stood out past the ring's rounded corners** and crossed the country roads beyond it.
- **River bridges** now find each bank along the whole road, not the one segment that crosses (in 40 m pieces
  that never reached the bank). 0 ground bridge ends in the water.

Raised roads driven again (`tests/viaducts.js`): 18 routes, all finished, 0 damage. The drive test now checks
the car only against its own route's decks: one ramp sweeps 8 m over another's foot, and driving under it read
as a fall. Wexbury and Haldon Vale still build as one network each, no 0 m roads.

### Long runs on the city: a fallen traffic car, stuck police and traffic

- **A traffic car falling out of the world was removed behind traffic's back** (`Game._catchFallen`), the same
  thing that once stopped the game in the river ("unreachable" from the physics engine) and was fixed only
  there. Both now go through `Game._takeOut`. Checked: a traffic car dropped to y -40 beside the player is gone
  from the game's list and traffic's within 2 s; before, traffic still held it.
- **`tests/soak.js` on Ashfield City**, 600 s at three stars: nothing to report (no NaN, no car under the world,
  cars up to 62, units up to 23, bodies 12,405 -> 12,391). It now lets the page breathe every 10 s of game:
  in one go it held the page for over ten minutes with no way to tell slow from hung.
- **`tests/citychase.js`**, new: the game's driver takes your car down long routes, three stars after it, and
  every second asks which police cars and traffic have stopped and not got going again (with each police car's
  flight recorder). 300 s, 38 routes: 0 traffic stuck, 0 fallen, 1 police car held about 10 s by a house corner
  it hit cutting across a suburban block, which reversed out by itself. A first version flagged interceptors
  waiting at their junction (on purpose), and everything round a player boxed in with busting off; the rig now
  skips the first and moves the player on when pinned (10 times in the run).
- **Raised roads: no building comes up through a deck** (`auditCity`, new check): 0.

### Police planning through parked cars

`tests/citychase.js` on Wexbury and Haldon Vale found police cars held 12-15 s at a time beside parked cars:
one at full throttle at 1 km/h on Haldon, one dithering forwards and back on the grass beside one on Wexbury.
The parked cars were fixed boxes until they could be shoved ("make it so they're like any of the other cars"),
and the local planner's obstacle map (`ai/localplan.js` `obstacleIndex`) holds only fixed bodies -- so a unit
planned its way straight through one, stalled against it (with a house behind, it does not shove), planned the
same way again, and sat there. Parked cars are now in that map at the spot they were parked (one shoved out
of the way stays there, as a knocked-down tree does).

Not like-for-like runs (the chases are not deterministic), 300 s each, police held 15 s or more away from you:

| | before | after |
|---|---|---|
| Wexbury (170 parked cars) | 2, and 1 traffic car | 0 (1 flagged was a wreck, now skipped) |
| Haldon Vale (14) | 3 | 1, ramming you just before the rig moved you |

The rig now also skips wrecks and lists the cars round a flagged unit.

### Two garages on Ashfield City

"I can't see the repair station. Can you make it so there's maybe like 2 repair stations, kind of at opposite
ends of the map ... otherwise it's pretty hard to repair such a big map." There was none: the garage looks for
a lot's worth of clear ground beside a straight road 110-700 m from the start, and Ashfield City's start is
downtown with nothing that clear within 700 m, so `_findSite` came back empty. It now widens to 1,400 m and then
anywhere when nothing is near. And a map can ask for two (`garages: 2` in maps.js, the city): the second goes as
far from the first as it can while staying within 70% of the way out from the middle (in the town, not out past
the ring). `Garages` (game/garage.js) stands in for the one garage everywhere -- the bay you are in, any pad a
helicopter is over, any forecourt the street furniture and verges keep off, a spanner for each on the minimap.

On the city: south-west on Halloway (-674, -925), 932 m from the start, and north-east on Twenty-Fourth Street
(716, 1023), 2,393 m apart. Checked: car at 60% damage in the second one's bay, 37% eight seconds later. Sites
also keep out of the map's clear mask now (the river). Wexbury and Haldon Vale: same site as before.

### Ramps that came down across a junction

"The bridge is kind of like cutting it into the road there ... there's a junction. You can't actually get
through one of the sides." A ramp's check against the streets under it (`rampClear`) left out the 30 m at its
foot and every street meeting there -- but a ramp landing on a junction from across its corner is still a
metre or four up as it passes over the junction's other streets, and its slab and barriers wall them off.
`tests/cityaudit.js` now checks every 2 m of every raised road for a deck 0.3-5.5 m over another road:
73 samples, on four ramps (two expressway off-ramps, two ring slip roads).

- A ramp may now cross a street only flush with it (no barrier is drawn there, buildDecks) or with CLEAR
  under it, anywhere but the mouth of the junction at its foot.
- That alone left 5 ramps of 16 (no expressway off-ramp could be laid). So each ramp now chooses where it
  starts to climb (`RAMP_FLATS`: level for the usual third of what it climbs over, or anything from 9% to 57%),
  so the stretch where it is too low to drive under and too high to drive over falls between streets; the
  deck follows the choice.
- Its level stretch lies on the ground, not at its foot's height: where the ground fell away it stood 0.4 m
  proud of a street it crossed. It climbs from where it leaves the ground (following the ground all the way
  up, it dipped with each sunken street under it: 39% for 3 m).
- The foot is the end on the ground, not the lower end: on Ashfield Heights a slip road comes down from the
  hill to the ring, and a first try ended that one in a 9 m step.
- The planner allows for the stretch at the top held at the bigger road's height (computeDecks holdAt), as the
  deck does; measured from the whole length instead, the climb was squeezed into what was left (39%).
- Roads laid after the ramps went under them: the country roads are now laid before the grid's slip roads,
  and no turning head is put under a ramp.
- Slip roads are rounded off (corner cutting) and must bend no tighter than 40 m: ten points long, they had a
  19-degree corner where the curve off the street met the taper beside the ring, and five bent at 12-20 m.
  Driven at speed, two of those put the car into the barrier and it never got up.

After: 0 samples low over another road; 13 ramps (2 expressway off-ramps, was 4; 11 slip roads, was 12);
tightest slip road 45 m (was 12); steepest 3 m of any ramp 16%, on the Heights where the ground itself is.
`tests/viaducts.js`: 15 routes, all finished, none fell; one scraped a barrier (0.024, the off-ramp at 520, 47).
Loading: the new ramp check compared every ramp tried with every street (roads 5.1 s -> 13.8 s); only those near
it, 2.5 s. The city in all 27.4 s against 28.3 s, both on this machine with the window hidden.

### Raised roads: missing barriers, phasing through ramps, green in the distance, civilians off the edge

Traffic up on the motorway ended under the ground (3 cars in 90 s as live, y 0.9 where the ground is 5.4). New
`tests/deckgaps.js` walks every deck's edge looking for a barrier. Its first answer for the live version, 0, was
false: on a page whose physics had not stepped every ray misses. Stepped first: **2,716 gap cells live**.

- **Every joint in the motorway was open for 27 m on one side, and the whole inside of every corner.** A barrier
  opens where another raised road leaves; the next piece of the *same* road counted as one. The car driven at the
  corner went off. It no longer counts; the wedge on the outside of each joint is filled, deck and barrier; at a
  ramp the bigger road's edge is closed until the ramp gets out to it; and a barrier is cut wherever another deck
  really covers it (round the corners, in 26 m pieces, a slip road runs alongside several). 2,686 -> 9, single
  cells, all of which hold the car.
- **Decks drawn from their ends.** The motorway's straights had two points 189 m apart while their height curved:
  505 of 3,993 samples more than 25 cm out, 2.48 m at worst, barriers down inside the deck. A point every 5 m: 0,
  worst 5 cm. (A slice starting exactly on one of those points has two there, and its barrier stood square across
  the ramp: four slip roads walled off until that was found.)
- **"My car kind of phased through ... if I try to go underneath it, I can just phase straight through."** A ramp was
  a surface and two barriers. Walls now down both sides while there is no room to drive under, and one across
  where there begins to be (3.8 m). `solidTest`: 63 of 90 sides and 5 of 13 undersides let the car through, now 0
  and 0. Its barrier starts 0.35 m up, not 0.8.
- **"It shows green grass ... as I get closer it then turns to tarmac."** My own doing: decks were pushed back in
  depth to stop a ramp's foot flickering on its street, so at a shallow angle the ground a few cm under won.
  Pulled forward now, less than the streets are. The ground drawn is let down under ramps as under streets, and
  further in the distant mesh (`tests/farground.js`: 18 places over a road past 450 m, now 8, worst 0.27 m).
- Edge strips and white lines no longer run across streets a ramp lies flush with.
- **Civilians.** "It basically just kind of drove off the edge and then couldn't get back on." Making way for a
  siren aimed past the road's edge everywhere; on a raised road or a bridge it stops inside it.
  `tests/pullover.js`: 15 of 100 off the ramps before, 1 of 202 now (a ramp still on the ground: no drop).
- A traffic car under the ground is taken away: its bodywork ignores the hills, so one off an edge went through.

`tests/deckTraffic.js`, 90 s: 85% moving (76% live), 5 stuck (6), 0 under the ground (3).

### Walls you can slide along, an invisible wall at Broadway Bridge, blocks on the motorway, police in the river

"Can you just see the inconsistency with like the wall there? ... I really wish it would be a smooth wall. Also, I
was riding along a wall once ... I just hit almost an invisible little, a tiny almost joint, and then I just like
went 100% damage."

- **Snags.** `tests/scrape.js` leans the car into every wall at 180 km/h and slides: **418 of 502 slides wrecked it**.
  Traced: 5 mm off a flat wall the next 5 m triangle's edge gave a contact straight back along the road, 47 m/s to
  9. FIX_INTERNAL_EDGES does not stop it, on triangles sharing their vertices either (314 of 380). What cars hit is
  now blocks, each as long as the wall is straight to 3 cm, run on past its ends with its faces tapered in, so no
  edge is met: 32 of 502; then, an overlap's face brought in along its neighbour's where the wall turns away (its
  blunt end met a car at 30 degrees on a straight), **33 of 502, and those that cost over 5% 484 -> 117**. Of the 33
  about two thirds are where they should be: the points slip roads split off at, the expressway's corners, and where
  a slip road's wall meets the motorway's at 25 degrees (easing that by 3 m on to the road left three slip roads
  undriveable). The rest do not repeat from run to run. Not on ramps' side walls: with the engine's flag 24 of 90
  let the car through again.
- **One line.** The wall was pieced together from what each road knew of those at its own ends. It is now the outside
  edge of all the raised decks together (`freeRuns`: a deck's edge lying on another deck has none), its pieces
  joined end to end into 30 walls, rounded by up to 30 cm. `deckGaps`: 9 -> 0.
- **The invisible wall.** Broadway's bridge crossed Twentieth Street's over the river with no junction (bridges are
  left alone by the stitching), their decks up to 30 cm apart: one's slab stood 14-16 cm out of the other's tarmac,
  hidden under it. `joinBridges`; and a bridge's slab slopes as the bridge does (level, it stood 17 cm out at its low
  end). `tests/steps.js`, 61,543 places on and by the bridges: 0.
- **Blocks on the motorway.** Every roadblock, rolling block, stinger, cone and van for a chase up there was put on the
  ground underneath: **207 of 207** (`tests/deckspawn.js`), now 2, on a slope. `Game.roadY`; `nearestEdgeTo` for
  "which road is this" asked by something that knows its height; "in view" asked of the deck, not the ground under
  it; the daily challenge's gates, traffic and units likewise. A stinger no longer punctures a car on the road below.
- **Police in the river.** Straight at you across it at 82-93 km/h: 7 in three minutes by the bank
  (`tests/riverchase.js`), now 2. They go round by a bridge; water is an obstacle to the close planner.
- **Roads near here** (`edgesNear`): its cells shared keys (4,225 cells, 3,541 keys), so 8,853 of 27,390 answers were
  nowhere near, up to 3 km. Ashfield has a key a cell now; Wexbury and Haldon keep theirs until a day's challenge
  there cannot be changed by it.
- **A road folded over itself** at the roundabout (186 m in 92 m): mine, from laying roads in 40 m pieces.
- The helicopter flew through the motorway; it lands on it now. The road sign named a street 100 m off in the docks.

Every road driven, both ways (`tests/everyroad.js`): 2,386 ground drives, 0 stuck, hurt or off; 264 raised, 2, the
driver wide into a barrier. `tests/snags.js`: 110,076 places in the lanes, nothing in the way.

### Air Rescue: the daily challenge's helicopter day

"With the helicopter, like today, it's kind of really easy ... you can see on the map ... the direction ... You have to
go there, and you'll see like this relatively large box, and you have to land there gently and without like breaking
yourself. If you break the helicopter, you instantly have to restart again ... go to like 3 different places ... but
maybe make more of a reason." (game/airrescue.js)

A crash: pick up the doctor, then the casualty, then land them at the hospital. An 18 m box with a beam over it at
each, an orange H on the mini map that stays at its edge pointing the way, as the repair station does. Down inside it,
touching at 3 m/s or less, for 3 s; harder does not count until it has lifted off again. Wreck it and 1.6 s later it is
the whole challenge from the pad, with the countdown. The clock allows 27 m/s over the ground, 22 s a landing and 18 s
to start. Today (24 November) stays Eyes in the Sky, so its table is all one challenge; from the 25th a helicopter day
is this. The first is 27 November, on Ashfield.

`tests/airrescue.js`: 60 days on each map, 540 places: 0 with a building, tree or road too near, water, or ground
rising over 1 m; 1.5-3.1 km in all, legs 450-1,100 m. `fly()`, the rules in order: 4.5 m/s refused; held 1.5 s and lifted
off, begins again; beside the box, nothing; wrecked on the last leg, back on the pad at 0/3; three landings, won.

### Solid against drawn, slip roads across streets, kerbs that met their corners

*"Can you look for more bugs like the road ones, where there's invisible walls, or there's like inconsistencies, how
they kind of look weird."* Ashfield City. Not looked for by driving about: everything **solid** and everything **drawn**
at a car's height (0.35-1.1 m) marked into the same 0.5 m grid, over the whole map, and compared (`tests/ghosts.js`).
Shown to work both ways first: a hidden box put in is found, and a tower with its collider off is found. (The first
try at the second said nothing: a disabled collider is still listed by `forEachCollider`.)

| | before | after |
|---|---|---|
| invisible: solid, nothing drawn within 1 m, ground | 0 | 0 |
| the same on the raised roads (89,011 solid cells) | 0 | 0 |
| drawn, nothing solid: crossbeams under raised roads | 2 places | solid now |
| ground roads, whole width: steps / solid things in 1.34 million points (`tests/steps.js`) | 0 / 149 | 0 / 97 |
| slip roads crossing a street flush, with no junction | 5 (three slip roads) | 0 |
| slip roads leaving their street at under 13 degrees | 4 | 0 (least 33) |

* **Crossbeams.** The concrete beam between a raised road's two legs had no collider, and where the ground slopes its low
  end is at a car's height. Solid, as the legs are.
* **Slip roads across streets.** Three ran on the ground over five streets before they climbed -- allowed, as flush --
  with the kerbs and markings carried on across and no turning either way. Each now starts from the last street it
  would have crossed (`lastFlushCrossing`): its junction if there is one within 30 m, or a new one there. The test
  must reach 40 m past the level stretch: First Street was crossed just after it had begun to rise, 5 cm up.
* **Slip roads along streets.** Four left theirs at 9-12 degrees, two roads lying over each other for 60 m. They leave
  at 45 degrees or more where they can. Refusing those that did not, instead, was tried: 11 slip roads of 13, one of
  them 963 m long. Off the end of a street they go straight on along it; one left a corner with a notch of grass in
  it, and one turned back beside the street it came from. None over 760 m. Still 13 in all. The first two laid from a
  new junction came out 216 and 257 m with bends of 66-80 m, and the AI braked to a stop at their feet (`everyroad`
  found it; `viaducts` passed): those are now at least 300 m with no bend under 110 m, and it takes them at 7 m/s or more.
* **Kerbs (every map).** A road's two kerbs both stopped where its stop line goes, which is as far back as the widest of
  its corners, and capped. At a slanting junction that left the straight kerb running on past its rounded corner
  into the road on one side, and short of it on the other, and a gap along the straight side of a T. Each side now stops
  where its own corner begins (`planKerbTrims`), or runs on to the node. Drawing only.

**Left.** The 97 points are the mouths of two slip roads, where the deck's edge lies 13-25 cm over the slope of the street
it leaves. Driven across at 22 m/s, both ways on three lines (`tests/lips.js`): the worst change in the car's rise
in a frame is 0.55 m/s, against 0.04-0.17 on plain streets, and no damage. (The first try at that said 0.25 damage
everywhere: the velocity had been set on the body, not by `setVelocity`.)

Rechecked: `viaducts` 15 of 15 (0.043 damage on one, as before), `deckgaps` 0, `deckError` 0, `solidTest` 0 of 90 sides and 0
undersides, `deckspawn` 3 wrong of 547, all vans (2 of 207 as last noted), audit clean.
`scrape`, before the two short slip roads were laid again: 37 wrecked of 502 on a fresh page and 41 on a used one, against
33. Two runs of one build differ by that much, and the ones traced again did not repeat, so no change is claimed either
way. Every road both ways (`everyroad`, 2,670 drives, also before that): the two slip roads above, and 11 in alleys,
brushing the bins (10 on the final build alone; the build before this has 10 too, so the "0 hurt" noted above was not true of
alleys). On the final build: slip roads 26 of 26, country roads 62 of 62; the crossbeams and new feet by `ghosts`, nothing.

### Police: flat out on the motorway, and round the corner you turned into; more traffic on Ashfield

*"Sometimes the police cars try to turn, but they almost can't turn far enough, and they end up crashing. And they're kind of
sometimes slow on like on the motorway when it's a bit of straight. They should just be able to absolutely send it."*

**The motorway** (`ai/motorway.js`, Ashfield's is the only one). Every limit in `Driver.safeSpeed` asks how far a straight
sweep goes before it meets something, and on a road that bends, however gently, that is the crash barrier a hundred
metres on. Now a unit on it walks the road's own line ahead, sweeps down its own lane, and lets the bends set their own
limit; its chase aims down the road at your lane, not at you across the bend; the scenery push is a fifth of itself
(it pushed for the roomier side, which at a slip road is the mouth of it, and into the nose); and a knock there, other
than alongside you, does not hurt it. `tests/motorpace.js`: two interceptors 60 m behind a car carried at a steady
speed, 40 s, mean km/h (slowest), and how far behind they ended:

| | 200: before | after | 240: before | after |
|---|---|---|---|---|
| ring, one way | 172 (102), 297-418 m | 206 (89), 13-65 | 191 (105), 566-623 | 246 (186), 42-59 |
| ring, the other | 170 (104), 357-515 | 209 (109), 6-44 | 174 (92), 644-708 | 244 (167), 67-117 |
| expressway east | 177 (113), 308-406 | 193 (0), 27 and 315 | 183 (125), 501-710 | 248 (198), 18-63 |
| expressway west | 163 (78), 343-649 | 205 (60), 31-69 | 171 (79), 618-767 | 244 (203), 53-91 |

The one at 315 m had hit the car ahead (it is carried, so nothing gives) and then the wall; before, none of them ever
got near enough to. Knocks on walls in the eight runs: 16 (30 with the scenery push as it was; 0 before, at 30-70 km/h less).

**The corner.** A unit 25 m behind at five stars charges to ram: it wants your speed and 58 km/h more, whatever you are
about to do. Traced, it reached the corner you were taking at 50 doing 109, went to full lock -- six degrees, at that speed
-- and went straight on. And the arc limit that should then have slowed it was lifted up to three times on account of
you going straight (`COURSE_LIFT`), at right angles as much as dead ahead: at 94 km/h with a 12 m turn to make it was
asked for 88. Three changes: the lift fades as the target comes off the nose (gone by 46 degrees); braking hard with a
junction just ahead of you is read as turning off, and it closes at no more than 4 m/s (`_brakingToTurn`); and once you have
turned, its speed is what still makes the turn to your line (`_turnCap`). `tests/wideturn.js`, 24 right-angle corners, one
unit 25 m behind a car that slows to 50 for it (`window.__oldTurn = true` for before; fresh page each):

| | made it | time to the side street | crashes | frames at full lock and wanting more |
|---|---|---|---|---|
| Ashfield, 80 km/h | 9 -> 24 of 24 | 5.8 -> 4.3 s | 5 -> 0 | 27% -> 0.4% |
| Ashfield, 110 | 18 -> 24 | 5.1 -> 4.2 | 9 -> 0 | 17% -> 2% |
| Wexbury, 80 | 16 -> 24 | 5.4 -> 4.3 | 1 -> 0 | 33% -> 0.8% |
| Wexbury, 110 | 17 -> 24 | 5.2 -> 4.2 | 2 -> 0 | 20% -> 2% |

The cost, `tests/keepup.js` on Ashfield, 12 routes, dispatcher off, fresh page each (its car does not brake for corners): at
90 km/h knocks 50 -> 24, walls 12 -> 4, lost it 8 -> 1, but mean 63 -> 60 km/h, with it 60 -> 55%, 100 -> 119 m behind.
At 120, knocks 17 and 17, mean 64 -> 62, 177 -> 182 m. (A first reading said it had cost far more: that run had the dispatcher
on and the one it was held against did not.)

**Traffic.** *"Maybe we should have denser traffic, like especially on ... the America map. Is that why it just looks so
empty, or did you test that already and does it like lag?"* It was 28 cars for 3 km. `tests/busyroads.js`, driven about for a
minute: 4.1 within 150 m. Two things cost: simulating those near (so 50, simulated within 100 m, not 150), and drawing --
car bodies have three's culling off, so every traffic car was drawn every frame, and again for its shadow, wherever it
was. Now not behind you, past the fog or, for its shadow, past 120 m (`_cullTraffic`).

| cars, simulated within | within 150 m | in front, 250 m | simulated | triangles | draw calls |
|---|---|---|---|---|---|
| 28, 150 m, as it was | 4.1-7.4 | 3.1-3.8 | 7-10.5 | 769,000 | 385 |
| 28, 150 m, culled | 4.1 | 3.1 | 7.2 | 508,000 | 283 |
| **50, 100 m, culled** | **9.5** | **6.1** | 8.1 | **547,000** | 298 |
| 60, 100 m | 9.7 | 5.1 | 7.0 | 539,000 | 295 |
| 75, 100 m | 11.2 | 5.6 | 9.6 | 547,000 | 297 |

Past 50 there is nowhere out of sight to put them. Simulation, ms a frame, is only good within one run: 28 at 150 m
6.5 (its first minute, warming up), 28 at 100 m 2.3, 50 at 150 m 3.9, 50 at 100 m 2.8; in a slower second run 28 at 150 m 9.5, 50 at
100 m 11.6, 75 13.7. Fewer triangles than before; the simulation about a fifth dearer than 28 in the one run and no dearer in
the other. Not measured on a screen: the pane here draws about once a second. `citychase` 150 s: no unit or car stuck,
none fallen.

### Cars on the ground, not in it; gaps in the motorway's barrier, and police who jump off them

*"Some cars kind of look like they're slightly in the ground on different kind of sections ... It really shouldn't look like any
part of the car is in the ground ever, really. Apart from obviously if they do a massive jump."* `tests/ridecheck.js`: every
car as drawn against the ground as drawn, from the meshes' own triangles. Four causes.

* **Every car on the ground was 9 cm in the road**, on Ashfield and Haldon, and 5 cm in the pavement: roads are drawn over
  the ground they lie on (`LIFT`), and the wheels were on the ground. The wheels ride what is drawn now (`makeHeightAt`,
  `ROAD_OVER`, `PAVE_OVER`); 3 cm on Wexbury. Mean gap -0.165 m (pavement's sheet under the road counted) to 0.000; of 921
  Ashfield samples 21 have a wheel over 4 cm in, at junction corners, and one its bodywork; Haldon 362, one and none.
  On the raised roads it was 0.00 to begin with.
* **The road drawn over the bottoms of tyres at a distance.** Pulled forward in depth to stay over the ground, by three
  slopes: at a grazing angle that is metres, and 0.4 m of a car 100 m off. On Ashfield's streets the cars 60 m ahead had no wheels.
  Now the depth first, unpulled, then the colour, pulled, writing none (`trueDepth`); markings and wear are before what stands on
  them. (The first go lost every lane line on the motorway: a group's `renderOrder` is not its meshes'.)
* **The police's lean** turned the wheels with the body, the outside ones into the road. The body's only.
* **Landings.** Off a 10 m drop the bodywork went up to 0.71 m into the grass, over 5 cm of it for 23 frames on average. Drawn
  up by as much as the lowest corner or wheel is under (`_landedLift`, at most 0.71 m seen): 51 landings, one frame, 7 cm.

*"If you're looking from below the motorway, it almost looks like some cars are almost floating slightly. I know they're not."*
0.00 m, above. What shows over a 1.05 m barrier from below is a strip of roof; the barrier was left as it is.

**Gaps.** *"You could add some more sections with no crash barrier if you want."* 14 on the ring, 46 m each, eleven towards the
city, with a red and white edge and the barrier's ends turned out (`JUMPS`, citygen.js). Picked with `tests/jumpsites.js`: 18
ways off each (both directions, 24-48 m/s, 12-28 degrees) with nothing in the way of the fall or 45 m after it: 186 places on the
ring had at least 17; the expressway through downtown none with even 13. `tests/jumpoff.js` `flights()`, hands off the wheel
after: 168 of 168 came down, 48 hurt over 5% (most by what they ran into after), 4 over on the roof or side. `deckgaps`, but for
these, 0.

**Police.** *"Double check the routing system doesn't know that they can jump off the edge."* It did not know: only slip roads.
Each gap, each way, is a one-way edge of the road graph (world/jumps.js), only for a police car in a hurry, only when it is
already going that way. Four things found getting it to work: leaving its lane 34 m out it had not the lock and sailed past,
so 84 m, braking to 37 m/s for it; it U-turned on the motorway to use one facing the other way and stood across it;
it was told to land under the motorway, among the legs; and "on another level" was a difference of 4 m in height, so on Ashfield's
hills a unit on a street below yours drove round by the roads. 11 of the 14 have somewhere for it to land and go on.
`chases()`, a unit 260 m before the run-up, you by where it lands, seconds to within 25 m: 11.4-24.7 with, against 44-62, or
not inside 70 (three), without.

From a long way off it weighs the motorway against straight at you (`_byMotorway`). The first figures (17 m/s across town) sent
units 900-1,500 m off round by it and they were 5-15 s later; 28 m/s is what straight at you makes. On those ten runs it is now
within a few seconds either way, as the city is quick to cross: the gain is for a unit already up there, or near a slip road.

Rechecked: `viaducts` 15 of 15, `solidTest` 0 of 90, `deckError` 0, `wideturn` 24 of 24 twice, `motorpace` 185-248 (one unit of 16 left
behind by a knock at the river; the wall there slid along eight times at 180-235 km/h, 7% at worst), traffic on the decks 97% moving and
none stuck, `citychase` 120 s none stuck or fallen.

### The river floods the car, traffic seen from far off, and three lanes each way

*"When you go in the water, you just start taking huge amounts of damage. But only ... when like most of your car is submerged.
It obviously depends on the car."* Ashfield's river busted you at the first touch. Now (`Game._checkWater`) how much of the
car's own body is under the surface, as it lies: past 60% it takes damage, 0.15 of the car a second there to 0.9 right under,
whatever its bodywork is worth. Sunk, you are busted; a police player's car is fished out and mended; anyone else's is
taken out once out of sight or after 4 s. `tests/drown.js`, stood in it, floods at: supercar 0.8 m of water, Runner, patrol and
interceptor 0.9, hatchback and estate 1.1, SUVs 1.2, off-roader 1.3, van 1.5. Driven in off the bank at 12 m/s, 1.1-1.6 s from
the first damage to wrecked. On 130 places on the bridges, none.

*"When driving fast it's hard to see the civilian cars until the last moment. They fade into existence too close."* Traffic on
the motorway was made from 300 m off, in plain view. Now only past nine tenths of the fog (790 m) in view, up to 940; oftener the
faster you go, three in four ahead, those behind you gone at 340 m. On the streets out to 560 m, but past 260 only up the way you
are going (all round, it thinned those within 150 m from 9.5 to 4.1). 70 cars, not 50. And running lights on those over 60 m off
(`game/runninglights.js`): a dark car at 300 m is six pixels of road. `tests/seenahead.js`, how far off each car met was first there:

| | median | nearer than 350 m | made in front, nearest | met per km |
|---|---|---|---|---|
| motorway, 240 km/h | 382 -> 845 m | 39% -> 0 | 276 -> 788 m | 7.7 -> 21.6 |
| expressway, 180 | none met -> 855 | 0 | 314 -> 780 | 0 -> 7.3 |
| streets, 119 (not measured before) | 252 | 64% | 142, all out of sight | 8.5 |

`tests/busyroads.js`, 70 cars: 7.6 within 150 m (9.5), 10.1 in front within 250 (6.1), 665,000 triangles (547,000 with 50; 769,000 two
changes ago).

*"The motorway has 3 lanes but the cars appear to use two and it's bidirectional ... there should be three lanes on each
direction."* Both ways' traffic was 2.4 m either side of the middle of three lanes painted across the whole road. Six lanes
of 3.7 m now fit the same 26 m, three each way with two yellow lines between (`LANES`, roadgraph.js), and two each way on the
expressway. Each traffic car has a lane (`Traffic._inLane`), moving across over 90 m from a slip road, at 30, 27 or 23 m/s by the lane
(all did 20), and on there does not stop for a siren. Where they are, off the middle: 3, 6 and 10 m, 547 of 616; the rest
changing lane, and five knocked sideways by the rig's car. They were made all going one way, too (335 of 350 samples oncoming):
out along any of a junction's roads now, not the first. Not a barrier between: a slip road serves both directions from one side.

Rechecked: traffic on the decks 80 s, 70 cars, 99% moving, none stuck or off; `citychase` 90 s none stuck or fallen.

### Wexbury's High Street joined at its crossings

`RoadGraph.stitchCrossings` filed each segment only in the 60 m cell its start corner was in, so a segment longer than a cell never met a road near its far end. Wexbury's 507 m High Street avenue crossed lanes and streets with no junction. Now each segment is filed in every cell it covers. `tests/cityaudit.js` `auditCity()`: 9 -> 1 roads crossing with no junction (the last a 4 m stub grazing a roundabout ring). Graph 286/367 -> 300/396 nodes/edges. Ashfield City and Haldon Vale unchanged.

*"If you can find any more bugs or inconsistencies."*

### Far traffic as simple shapes by day, its lights by night; no flick on the helicopter

*"It looks really dense, and then when you get close, it is dense ... the lights are good in the dark, but not good in the day ...
maybe just like almost just an outline of the car. Would it lag out the game?"* The running lights are at night only. By day and
night, past 112 m, the real body (5,600 triangles) is swapped for a car of 92, in its own paint, all of them one draw
(`game/farcars.js`): a body, a cabin, dark glass and sills, lifted a little and up to a third larger the further off, which is what
makes a dark car show on dark tarmac. `tests/busyroads.js`, streets: 70 cars 665,000 triangles and 353 calls to 401,000 and 280;
150 cars 401,000 and 280. So 110 cars, not 70. Simulation in one run, ms a frame: 70 cars 6.6 and 7.2, 110 9.1, 150 9.8 (the order
they were run in; the same 70 twice differed by 0.6). `tests/seenahead.js`, motorway, 35 s, cars met a km: 70 11.5, 110 17.9, 150 24.3;
first there at a median 855, 866 and 828 m. Checked: by day 43 shapes and no lights, at night 43 and 86 lights.

*"If you move the cursor really quickly, it thinks you're a mouse ... just remove that bit because I'm never gonna fly on a mouse."* The
flick (1500 px/s, then still for 70 ms: the stick put where the aircraft had got to) is gone: `Input.settleCyclic`,
`FlyingHelicopter.settle`. Checked by ten 170 px moves in a burst and 200 ms still: the stick stays at 0.5.

### Lag on the laptop, and far cars that fade into the real ones

*"It's very obvious to the human eye that it's suddenly becoming really detailed. The good thing about the lights was ... it faded so
well"* and *"it is still laggy. Like on my laptop."* (Intel N355, its own graphics.)

**The blend.** The one made-up shape for every far car is gone. Each traffic model is simplified from itself at load
(`game/carlod.js`): its points gathered into cells of 11, 19 and 34 cm, used to 125 m, 230 m and beyond, a cell to about a pixel, its
colours, gloss and metal baked in (2,350-2,700, 1,350-1,550 and 730-750 triangles). From 60 to 84 m it comes up over the real car a pixel
at a time; past that it is all there is. Larger and lighter far off, as before, but from nothing at 150 m. `tests/carblend.js`,
real against stand-in, 0-255 a channel over the pixels of the car: 2.8-5.0 at 61 m, 2.7-4.6 at 84, 3.5-5.4 at 126. Getting
0.3 m nearer is 0.2-1.8 at 84 m and further. At 231 m 10-16, which is the enlarging (5 per cent) and not a step.

**What the lag was.** Ashfield, 1280x720, `tests/drawcost.js` and `tests/simcost.js` (new), medians:

| | before | after |
|---|---|---|
| height of the ground, one question | 9.3 us | 0.24 us |
| one car's springs and tyres, a substep | 220 us | 67 us |
| `scene.updateMatrixWorld` | 3.5-4.4 ms | 0.09 ms |
| the render call, main thread | 20-29 ms | 10-14 ms |
| graphics chip | 8-18 ms | 6-11 ms |
| shadows, graphics chip / triangles | 5-8 ms / 191-289k | 2.4-3.8 ms / 50-112k |
| simulation, motorway / street | 11.5 / 13.3 ms | 7.4 / 7.8 ms |
| simulation, five stars, half rate off and on in turn, 22 units | 33.4 ms | 25.6 ms |

The render figures before and after are from different page sessions. Each question about the ground checked every piece of every bridge
in the city (`deckAt`, now a grid of 32 m cells; 60,000 random points and every bridge the same as before, hash -336370297). Grass and parked
cars' cells were 6,200 objects walked over every frame that never move (`game/still.js`); 0 of 2,892 on Wexbury and 0 of 4,214 on
Haldon were out of place after 10-15 s of play. Every car's shadow came from its whole model, the Runner's 48,000 triangles: now from
simplified ones, one draw a kind, for the shadow map alone. Parked cars were whole models and shadows in 120 m cells, 126-256k triangles; now as
traffic is, and faded out 250-320 m instead of gone at 230. Kerbs past 300 m are not drawn (210,000 triangles from 120 m up).
`Driver.remaining` added up a 200-point route to ask if 40 m were left, 13.7 of the 23.8 us a gliding car cost: stops at what is asked.
The computer's cars past 45 m from any person and the camera have their wheels worked out every other substep (`Game._pickHalf`), and police
past 100 m from you, the suspect and the camera think every other frame. `tests/citychase.js` 120 s: one traffic car stuck, none of the police;
with both off (`__noHalf`) three and two, so the same or better.

The picture's resolution now steps down to 0.86 and 0.74 under 50 frames a second, and is put back if that did not buy 4 per cent
more frames, or after 20 s over 57 (`_trackResolution`); it was 0.75 for good at under 28. Not tried on a real screen: the window the rigs
run in is hidden. `tests/fpslive.js`, frame after frame: motorway median 16.9 ms, street 16.3. Its p95 was 37 and 34, and it had one frame of 1.5 s on the motorway.

Not worth it: fog at 560 m saved 0.3-0.6 ms on the ground, 2.8 from 120 m up, and would take away the far traffic. Gliding cars' height every fourth frame:
0.2 ms, taken out again. One frame of 27 s in a wrapped run was the whole page stopped, not the function it fell in.

*"Make the flooding take slightly longer."* Damage a second 0.1 to 0.58 (0.15 to 0.9). `tests/drown.js`, driven in off the bank, first damage to wrecked: Runner,
supercar and hatchback 1.7 s, patrol 1.9, van 2.2; they were 1.1-1.6. None on 130 places on the bridges.

### Police straight through the traffic, where nobody is looking; sinking takes twice as long

*"The police cars are really struggling with the high density of traffic, and I love the high density of traffic ... if they're chasing
me and I'm going pretty fast and I'm not looking behind me ... the police cars can literally just go straight through civilian cars.
Don't let me see."* `Officer._ghosting`: a unit after a person's car going 54 km/h or more, out of the picture (asked ten times a second, where
it is and where it will be by the next but one) and not near or in clear sight of anybody else playing, neither meets civilian cars nor steers or brakes for
them. Solid again as soon as it may be seen or the chase slows, unless it is inside one. Every car but the civilian ones is also in a group of its
own (FORCE), which a ghost still meets: the player, other police, walls and everything else are as solid as ever.

`tests/ghosttraffic.js`, Ashfield, four stars, the car carried along the roads at 86 km/h, 90 s, 14.6 units, 15-16 civilian cars within 150 m (driven, it was
pinned in one run of two and nothing compared):

| | off | on | on, looking back all the time (60 s) |
|---|---|---|---|
| police into civilian cars, a minute | 24.7 | 2.0 | 9.0 |
| their speed, km/h | 64 | 69 | 73 |
| one within 60 m | 75% | 81% | 68% |
| ghosts, of the time they chase | 0 | 92% | 62% |
| inside one in sight, steps | - | 0 | 0 |
| thrown apart | - | 0 | 0 |

*"It takes double as long to sink."* Damage a second 0.05 to 0.29 (0.1 to 0.58). `tests/drown.js`: Runner, supercar and hatchback 3.3 s, patrol 3.6, van 3.9; none on
130 places on the bridges.

### An optional voice pack: the police radio recorded, and through the radio

*"Is it possible to find like a really cool like police speak text to speech engine thing?"* and *"I play it through a link on the server ... can you
make it possible that I can? ... a thing at the very bottom saying optional like voice pack."* At the bottom of the menu, off until it is
turned on, and remembered; then fetched from the server (7.9 MB with Ashfield's road names, 6.9 Wexbury's, 7.1 Haldon's, and kept a week). Off, or
with a voice of the browser's picked, the radio is as it was.

Every line the game can say was said once by Kokoro-82M (Apache 2.0; `tools/voice`, which reads the lines out of the source), in 2,185 pieces: Control a
woman (`bf_emma`), the units two men by callsign (`bm_george`, `bm_fable`, each callsign a little higher or lower), the helicopter another woman
(`bf_isabella`). 8 kHz, IMA ADPCM. `game/radiovoice.js` puts as few pieces end to end as will say the line and plays it into the radio channel -- its band, its
limiter -- which the browser's speech cannot be put through. Not a speech model in the browser: it took 2-4 s of this laptop's processor a clip, and
that is what a chase has none of.

`tests/radiovoice.js`: 717 lines, every wording in the source filled in at random for each map: 717 said, 2.1 pieces each, the words all there and
in order, 0.10 ms to work out. Out of the radio channel -15.3 to -16.6 dB, all four voices (the men were 2.5 dB under before they were turned up; a
louder drive, 0.5, was clipped flat at -13.3). In the game: "U4, northbound on Mercer Street, 70." from the first man in four pieces, then Control. Nobody has listened to
it yet. Clip lengths were looked through for any that came out wrong; none did. Recording took 54 minutes at low priority.

A new wording in the game: `C:/Code/kokoro-voice/venv/Scripts/python tools/voice/build.py`, which says only what it has not said before; a
new road name goes in `tools/voice/names.json` first. A line with a piece missing is said by the browser's voice.

### The engine floods, on a bar of its own

*"When you go into the river and say you already have 100% damage, you instant die ... a little bar ... just below the damage [bar] appears. Is like engine
flooding, and once that gets to 100%, then you die ... instead of busted ... you drowned ... don't make that appear until you actually go into any water."* Water does no damage now. Past
60% under, `Vehicle.flood` fills (0.054 to 0.315 a second: as long as it took before) and out of it empties in 8 s. The bar is under DAMAGE from the first
wheel in the water until it is out and dry. Full: ENGINE FLOODED, "You drowned", no arrest on the radio ("vehicle has gone under", recorded too); SUSPECT DROWNED for
police players; "Engine flooded" in the daily challenge, which would have said wrecked. Mended in the garage or by a restart.

`tests/drown.js`: every car 3.3-3.6 s, damage 0 (was all of it); the Runner at 90% damage 3.3 s, the same as at none; half flooded and out, dry in 4.2 s; 130 places on
the bridges, no bar and no flooding. Played through: the bar hidden on the bank, shown at the first wheel, 100% at the ending. At full throttle the Runner drives on across the
bed at 70 km/h and has been seen to come out of the far side at 95%, which double the time allows.

### Hedges let cars through again

*"In the Hidden Valley map, like hedges are solid."* Since police go through the traffic (5db30cc) every car but the civilian ones is in FORCE as well as VEHICLE, and a hedge let
only VEHICLE by. Both now. Haldon: 5,943 hedges, and of every collider on the three maps (14,464, 3,680, 14,833) none lets one by and not the other.
`tests/hedgejump.js`: through at 60 km/h to 23 and dragged, as it was; a patrol car, SUV, van and hatchback sent at one at 60 come out 10-14 m the other side, undamaged.

*"I still can't hear the voices ... they sound the same."* A voice of the browser's picked on the menu, however long before, won over the voice pack. With the pack on it is the pack,
and the pickers are put away until it is off. Checked with Hazel and George picked and the pack on: a whole chase, nine calls, all nine recorded, in both men's voices and
Control's. On the link the recordings were there and served (206, octet-stream). And the helicopter's flick (*"I did tell you that, didn't I?"*) is gone, as of 76fd9a2: nothing of it is left in the source.

### The daily off Ashfield until Saturday

*"The daily challenge at the moment doesn't do the American map ... you will start using the map for the daily challenge on Saturday. So, Friday evening ... for the UK."* 26 and 27 November had
fallen on Ashfield: Haldon (Escape) and Wexbury (Air Rescue) now. Saturday the 28th, from midnight UK, is Ashfield (Air Rescue; it had fallen on Wexbury), and after that as the numbers fall. Of 460 days round it
only those three differ. All three load, with their route or their three landing places. The map is still on the menu.

### No Apple mode, five brings the helicopter, far cars turn and stay on the road

*"Remove Apple mode. I don't like it anymore. I'll just remove it completely."* Gone: double damage, the faster wanted level, Control's lines, typing APPLE, seven taps on the title, `?apple=1`, `tests/apple.js`.
What is left of `core/platform.js` picks the wording of the full-screen hint on an iPhone.

*"When I press the number 5, make it so it summons the helicopter as well, like a proper number 5."* 5, or FIVE, is five stars with the helicopter; 5 again brings it if 4 was pressed first and kept it
down. The H after FIVE is gone with it. Pressed: 4 no helicopter, then 5, up within 2 s.

*"Sometimes when civilian cars are far away, like when they turn, they suddenly snap turn."* A gliding car faced down its route's next piece, all at once at a corner. Now it faces where it will be 5 m on and comes round no quicker
than 7 m radius (0.9 rad/s at the least). `tests/skycars.js`: 292,000 car-frames, the most in one 4.1 degrees, none over 8 (not measured before).

*"I've seen some civilian cars still in the sky, certain positions when they're on the highway and I'm beneath."* A route is simplified to its corners (`simplify`, roadgraph.js), and everything after one is said to be on that one's road: 1,441 of 7,973
route points were on a road they were not near, 439 m off at the worst, and gliding cars took their height from it. `Traffic._onItsRoads` puts each on the road it is on, at the height of the point before.
`tests/skycars.js`, eight places under the raised roads, 20 s each: in the air (over 1.2 m) 352 of 6,502 car-looks on the decks, up to 8.9 m, to 0 of 6,723. `tests/deckTraffic.js` 60 s: 99% moving, none stuck, 1 sample of 2,835 under a
deck. Police routes have the same labels, not touched.

### The player's own voices

*"I don't really like the voices. Is there a way ... so I can pick them?"* A page of the 28 English voices Kokoro has (`C:/Code/kokoro-voice/pick.html`), one question at a time (the first, all on one screen, was *"super complicated"*), and the picks:
Control `af_sarah`, police `am_liam` and `bm_daniel`, helicopter `af_sky`. American voices are given American sounds (`tts.py`). Recorded again, 2,100 pieces, 40 minutes at low priority; 7.0 MB with Ashfield's names (7.9), the Apple lines not among them.
`tests/radiovoice.js`: 660 of 660 lines said, 2.2 pieces each, -15.3 to -16.7 dB out of the radio (the police had come out 2.5 dB over Control and the helicopter 1 under). The packs are fetched by version (`?v=2`): the server lets a browser keep one a week.

### One and two stars keep off you; three and up come alongside; fewer of them, doing more

*"I don't want the police to do any ramming ... until wanted level 3 ... make them quite a lot slower ... more tame"*, *"they don't really come alongside you. It'd be nice if they ...
came alongside you and then like tried to ram you to the side, but not just pit maneuver"*, *"no point trying to make it into a box"* and *"feel more intentional instead of ... just chuck more
units at them"*. After a person, in an ordinary chase (not the computer's getaway car, not the daily):
- One and two stars: they follow (`Officer._follow`), a gap growing with speed, never more speed than they could lose before your bumper; stopped, they stop short, near enough to arrest you.
  They steer round you, and get no rubber band. Pace 0.58 and 0.7 of the car (0.8, 0.86), the road limit 1.2 and 1.5 times (1.7, 2.2), corners on 60% and 75% of the grip they reckon on. No rolling blocks, no one
  lying in wait, and no going through traffic at one star.
- Three stars up: a swipe (`swipeUpdate`, tactics.js): up level with you on the side with room, a beat, then over into your side, and off; twice at four and five. A PIT as well, when slow. Wanting to hit
  you 0.12, 0.5, 0.9 (0.65, 0.83, 1). Units 6, 10, 15 (7, 14, 22); something at you every 10, 6, 3.5 s (9). No box.

`tests/stars.js`, Ashfield, the player driven at 100 km/h on the streets (130 on the motorway), units put back on its trail when lost, 60 s a level:

| stars | police into you, a minute (hard) | their speed | within 40 m | one level with you |
|---|---|---|---|---|
| 1 | 5 (2) to 1 (0) | 53 to 46 km/h | 59% to 51% | 0 |
| 2 | 19 (7) to 0 | 70 to 80 | 74% to 100% | 0.3% to 0 |
| 3 | 12 (4) to 16-18 (4-6) | 70 to 48-62 | 97% to 76-98% | 0 to 3-13% |
| 4 | 16 (5) to 15 (3) | 69 to 55 | 67% to 69% | 0.7% to 16% |
| 5 | 31 (7) to 12 (2) | 47 to 57 | 42% to 53% | 1.6% to 0 |

On the motorway at three and five stars, 8% of the time level with you; swipes hit, spun the car, or timed out. The rig's own driver crawls at three stars and up (38-63 km/h for 100 asked), so those rows are of
a slow car; not tried in a real chase.

*"I went in between this like really tight wall ... I moved out ... and I moved back into it, and it reset the timer."* Out of the spot it runs back down at a fifth of the speed, and back within 45 m it carries on.

Multiplayer, a police player: *"I could see them on the map, even though there were no police cars near ... a live feed"* -- the host sends whether the force knows where a fleeing civilian is, and when it does not,
the map shows where it was last known, flashing. *"It said like 0 vehicles in pursuit. But it had red and had no stars"*: their stars are shown, and IN PURSUIT for a count there is no way to know there.
Not looked at: traffic laggy on the host's machine.

### Remote cars timed by when they were so, not when they arrived

*"Fix the laggy civilian cars for the host."* On one machine, with a second player 500 m off as a guest is to the host (`tests/hostjudder.js`, 20 s at 60 km/h): no civilian car within 120 m
jumped more than 15 cm in a frame (0 of 6,270 looks; median frame 6.1 ms against 4.9 alone), so it was not there. What a machine draws of another's cars was placed on its timeline by when each packet
arrived (`Session.receive`), so whatever the network or the relay held one up by, and the sender's own uneven frames, were drawn as the car standing and then jumping. Now by the sender's clock
(`ts` in every packet), against the least any of its last 120 packets took to come (`SenderClock`). `tests/netjitter.js`, a car at 20 m/s on a 60 m circle, the sender at 14-30 ms a frame, frames
here where it moved more than 5 cm off its line, of 1,080:

| connection | drawn 30 m off, by arrival | by the sender's clock | 4 m off (carried on), by arrival | sender's |
|---|---|---|---|---|
| 40 ms, give or take 4 | 108 | 0 | 410 | 48 |
| 60 ms, give or take 35 | 448 | 21 | 557 | 64 |
| 90 ms, give or take 70 | 484 | 43 | 515 | 489 |

Not tried between two machines. Older pages (no `ts`) are timed as before.

*"They seem to be able to go like 110 miles an hour ... the max speed they should be able to go is like 70 at wanted level one, and then maybe at wanted level two, 90."* A top speed through everything they drive by
(`Driver.topCap`): 31.3 and 40.2 m/s. `tests/stars.js` on the motorway, the car at up to 200 km/h, 45 s: the fastest any went, 69 and 89 mph (120 for both before, though that was the rig putting them down at your speed);
at three stars 129.

### The daily challenge, short: about half a minute, no clock, five police

*"Can we make the daily challenge much shorter? ... remove the time limit because you're basically racing against the clock. I want no police roadblocks ... max 5 police cars ... every single daily challenge
should only be 1 minute ... to make it more appealing to the wider public ... my dad had a go and he was like, 'Whoa, that's way too hard.'"* From 26 November (`SHORT_FROM`, daily.js): a route of 600-850 m
(1,100-1,500), about 30-40 s at the pace the clock used to be set by (21-24 m/s); no clock to beat, the panel counting up, the table still the quickest; no roadblocks, the day's or the chase's, no rolling blocks
and no head-on van; five police at most, two at the start and three along the route, and something at you every 7 s (3). Still five stars, with the helicopter. Today's table had runs on the long route before this went in.
`tests/dailyshort.js`, Haldon: routes of 843, 835, 662, 836 m for the next days on it; today's, 710 m, no obstacles, at most 2 police at once, still running at 150 s without failing (the rig's driver stuck on the lanes, so no time for it).

### No tractors on the lanes; police come up behind you in the daily

*"Can you remove tractors that move on the road? ... on every single mode ... you can keep them in the fields and the combine in the fields."* Haldon's lane tractors are chosen as before and not put out
(`TRACTORS_ON_LANES`), so everything placed after them is where it was. Left: the two dump trucks, the combine, and the tractor and trailer standing in the bale field. The lanes are the same roads: the daily's route is not moved.

*"On the daily challenge, there seems to be only one police car who spawns in ... spawn in behind me ... a little way behind me ... the current spawn one is good for today."* From 27 November (`_behindDue`): every 6 s, while fewer
than three are within 220 m of you and fewer than five out, one on the route 70 m behind you going your way at nine tenths of your speed. Where you are on the route says when, so the same drive meets the same cars.
`tests/dailyshort.js`, 30 November's (Haldon, 835 m): police within 220 m by the second, 2 1 1 1 0 0 0 0 1 1 1 1 1 1 2 2 2 2 3 3 ... to 5; the rig's driver wrecked at 43 s, 140 m from the end.

*"I can't even see the car symbol"* (the police knowing your car, from two stars). It is an `<svg>`, which has no `hidden` property: setting one did nothing, and the attribute it started with kept it hidden for good. By the
attribute now. Checked: hidden at no stars; at two stars on file and shown, 34 by 20 px at the top right of the stars panel.

### Cut off from side roads, the radio saying where, stingers thrown from cars

*"1 2 8"*: a car out of a side road ahead into your way; the radio saying where they are cutting you off, and that being where they go; and a stinger thrown out behind a police car ahead. After a person, from three stars:
- `Game.spawnCutOff`: a junction 55-170 m up the road (about three seconds' worth at least), a side road off it that is not the way on, the car 22, 34 or 48 m down that, facing the junction, out of everyone's sight. It drives
  to the junction and stands facing you (ROLE.INTERCEPT), left to it for 14 s. Every 16, 11, 8 s at three, four, five stars. Control or the unit says it: "Control, U22 to cut them off at Victoria Street / Albion Road."
- `RoadblockManager.throwStinger`, from four stars, every 18 s: kerb to kerb behind a unit 20-120 m ahead going your way; with nobody ahead, one put on the road in front as a rolling block is, to throw it. "U15, stinger out behind me."

`tests/cutoffs.js`, Wexbury, the car carried along the streets at 70 km/h: at five stars 90 s, 7 cut-offs (5 at the junction before you, 3 within 4-7 m of you as you passed); at four, 40 s, 2 stingers thrown and called. 14 of 25 tries found no place, 11 of
them because every spot was in sight. The new lines recorded (common, and each map's names for Control); `tests/radiovoice.js` 690 of 690.

### Civilians off the ramps and taking turns at junctions; 1-star police through traffic; the known-car symbol head on

*"The civilian cars seem to spawn a lot on the on ramps ... Some of them were on top of each other ... suddenly there's like loads of civilian cars coming from all directions. It almost feels intentional."* `tests/crowds.js`, Ashfield, the car carried
along the streets and up the ramps at 60 km/h for 90 s, traffic held at full count. Ramps were 4% of the road and had 21% of the cars, ten times as thick as the streets.
- Routes count a ramp 2.5 times its length; no car is made on a ramp; a car up on the motorway goes somewhere else up there four times in five. Gliding cars (far off, no physics) queue behind the one ahead instead of running through it,
  the older one going first where two meet. At junctions with no lights (three in four), a car waits for one crossing that is in the middle or nearer to it. On Ashfield, new cars only 130 m or more from you, not 70.
- Before / after: overlapping cars 140 / 21 a minute; most on one ramp 4.8 / 2.5 on average, 14 / 8 at worst; cars crossing into each other in a junction 49 / 3 samples; new cars appearing within 120 m of you 21 / 0; cars within 60 m of you
  5.1 / 5.1 (as busy); stopped cars near you 1.8 / 1.4.

*"They were underneath me"*, on a ramp: a unit on the street goes to the foot of the ramp you went up (seen up to 25 s), not on along the streets to the deck nearest you, and never drives straight at you from under the deck.
`tests/rampchase.js`: units put on your trail follow you up (5 of 6 up within 2.5 s); put beside the ramp, under you 1-8% of the time before, 0% in two runs after. Getting them up there is still hit and miss when they had not seen you.

*"The ... level one police ... seem to be getting stuck by traffic quite a lot"*: they go through traffic out of sight from one star now, not two. *"A little bit better at cornering ... at level 1"*: the grip they plan corners on at one and two stars
0.6 / 0.75 to 0.85 / 0.9. `tests/lowstars.js` (one star, carried at 100 km/h): 30 to 31 m back, corners 65 to 67 km/h -- next to no change; the corners are held by following you, not by grip.

The known-car symbol: *"It should be a front. It shouldn't be side on ... a little red symbol"*. A red car seen head on, 24 by 20 px.

### Police that rock against a wall are taken off

A bug hunt, `tests/citychase.js` 180 s on each map at three stars. A unit is taken off out of sight when it has been stuck 14 s more than 200 m from anyone; stuck was under 1 m/s, so one rocking to and fro against a wall (3 km/h
each way, Wexbury, 461 m off) never counted. Now by how far it has got: under 6 m in 14 s. Found and not fixed: on Ashfield, units crawling at 0-2 km/h on the local planner in tight spots, 150-250 m from you (4 in 180 s);
on Haldon one looping round a field by a stopped civilian car. No traffic stuck on Wexbury or Ashfield, one on Haldon; nothing fell through the ground on any map.

### Wexbury rebuilt: 3 km, hills, a canal, a railway with level crossings, roundabouts, a ford, the Beacon

*"Almost a full remake, just like the American map of the UK map ... maybe put water in it, maybe train ... make it a bit hilly. Just make it really good ... Try to make sure it doesn't lag."* `world/wexbury.js`, in place of `towngen.js`.
- As big as Ashfield (half 1500, two garages). Haldon's ground (terrain.js), damped to half in the town; four named hills.
- The old plan grown out: six ring streets, seven A-roads, the bypass with roundabouts and laybys, estates of loops and closes, lanes, two villages. The High Street stops at the market square from either side.
- The railway and the canal are laid over the town's bones and every road they meet at a slant, near a junction or alongside is taken out, then anything cut off. Kept out of the old core (ring 2): laid
  through it, the middle of town was left half built. Seed 51807: 6 level crossings (Haldon's Railway: barriers, lights, the train), 6 canal bridges, 6 locks.
- Canal: pounds of about 420 m at the ground's mean, towpath beside it, cut into the ground after it is made; busted in it as in Ashfield's river; the police route round by the bridges. Bridges are humps on
  the small roads (measured 2.7-5.7 m over 30 m) and lifted over the water where the canal is on an embankment (it spilled out beside them at first). Water drawn both sides: one way round it faced down and was never seen.
- Ford: a lane dips 1.4 m through a stream (asked 3.6, the road's ground is averaged across its width: 1.5 came out 0.3). Wading pushes back on the body (`WADE_DRAG`, main.js): 65 km/h in, about 37 out;
  37 in, 23. Set as a speed it also set the wheels and a slow car stopped dead at the bottom. No flooding bar for a ford.
- Market square with the market cross and the church; stalls on Wednesdays and Saturdays. 28 back alleys behind the terraces (kind `alley`, routed by the police). The Magic Roundabout (a ring with a mini at each way in),
  7 minis and a double. 92 speed bumps (in the wheels' height, drawn), 8 width restrictions (a 7.4 m gap), bus lanes on the town's A-roads. Beacon Hill climbs in zigzags to a car park, toposcope and benches.
- One-way streets were not done: the road graph has no direction.
- `tests/mapcost.js`, 1280x720, three stars, against Ashfield: sim 4.0 / 4.3 / 4.1 ms (town, suburb, 140 m up) against 5.7 / 4.9 / 4.4; drawing 5.2 / 7.2 / 5.4 against 5.1 / 6.7 / 5.1; 0.47-0.59 M triangles against 0.51-0.69 M.
- `tests/citychase.js` 180 s: one unit circling 450 m off, one far traffic car, nothing fell. All maps, today's daily, 27 November's (Air Rescue: every place reachable for 30 days) and an escape day on it ran.

27 November's daily is on Haldon whatever it fell on: *"It can't appear on either the two new maps. The only map it can appear on is the countryside map tomorrow."* It had fallen on Wexbury.

### Wexbury after a first drive: the canal level, solid locks, knock-over bollards and benches, fuller streets

- Canal: *"the towpath's really bumpy, and the actual canal's also really uneven ... if it's over a road, I think it would look very weird"*. Cut into the 4 m grid it had zigzag edges a cell wide and a towpath half on
  the bank's lip. Now an exact shape over the grid (`canalHeight`): bed, stone walls, coping and banks level to the centimetre, drawn as such (`buildCanalStone`); at each bridge a stone face with the dark of the arch.
- Locks: *"the actual locks themselves need to be solid"*. Gates wall to wall and bed to over the coping, solid, balance beams on the banks; the water steps at the upper gate (the chamber is the lower pound's), not half way along.
- Bollards at the width restrictions, and benches (a new street prop: slats, back, iron ends) round the market cross, on the square and on the Beacon, all knock over (game/streetprops.js, `map.props`). The square:
  36 benches, 18 bins, 16 lamps, 16 trees. *"the square in the centre needs like loads of benches and bins"*.
- Fuller streets: 1,480 buildings to 1,926. Three causes, each counted (`stats.whyNot`): houses laid along each road piece, and the bends are pieces of 2-5 m (now along straight runs, `runsOf`); each house kept the
  next in a terrace out, by its diagonal (now by its width); the back alleys ran through the backs of the terraces at 34 m (now half way between the rings). Back gardens behind the houses, fenced, a shed in a third.
- Grass through the pavement on the hills: the ground drawn is let down under pavements as under roads.
- The railway's verges, on Haldon too, have the grass's grain: *"the bit of green either side ... hasn't been textured at all"*.
- The Beacon: *"some very weird movement ... I did hit an invisible wall ... going down"*. Sides 36% (r 270, h 46, relief x1.15); now r 330, h 40, relief x1.0. `tests/hillcharge.js`, the player's car at 110 km/h, 37 slopes:
  stopped by the ground 0, thrown back 2 (the police car at 150 before: 0 and 8 of 40).
- Judder: `tests/shake.js`, the game's driver at 60 km/h, vertical acceleration rms: Wexbury's streets 1.01 m/s2 with the speed bumps, 0.46 without; Ashfield's 0.06, Haldon's lanes 0.79. A 3x3 smoothing of the
  ground changed nothing (0.46) and is not in. The bumps lower and longer (0.08 m over 4 m) and 39 not 92.

### The canal a clean dip, bridges over it, real shopfronts, no garden fences

*"The canal is awful ... you don't even need the edges of the canal. All you need is a very clean dip ... no ridges ... with a train line, just make a bridge ... make sure the roads go high"* (with a screenshot of
the railway over it). The walls, coping and stone banks are gone. The canal is a cosine dip, 20 m across and 2.6 m deep, the water 1 m down (about 11 m wide), the banks level out to the towpath, all one smooth
grass-grained sheet (`buildCanalBanks`) laid over the ground, which is let down 12 m out of sight under it. That sheet runs on under every road and the railway. Each has a stone face down each side to its
deck, over a dark underside, and the water goes under it. The ground the cars ride is the road's or the railway's there. Beside a bridge the road's own 0.45 m let-down was asked first and its fill stood up
through the dip, so the canal's comes first now. Locks: gates across the whole dip.

Shopfronts: *"it's just like a black strip ... put like the actual ... Mr. Buffy's chicken"*. Glazing in a painted frame, a door, a stall riser, and a fascia with the shop's name from a canvas of 16
made-up shops. Garden fences gone, *"just get rid of them"*; the lawns too, which were stripes of colour across each block. The sheds and trees in them stay.

The ledge along one side of the canal: *"on one of the sides ... there's almost a drop off"*. The towpath was painted as road in the grip grid, and the ground drawn within 5 m of road is let down 0.45 m
(0.8 in the far tiles), so beyond the canal's bank sheet on the towpath's side the ground stood a step lower the whole length of it. The towpath is no longer road; the gravel is still drawn. Garden sheds gone too.

### Wexbury: a river with proper bridges instead of the canal, a lake, police that stay on you between houses

*"Just remove canals ... Can you put a lake or a river in? ... put a river where the canal was, going all the way along ... with a nice bridge, a nice textured proper bridge going over it, and same with the
train line ... with no mistakes."* The canal is out. Along its line, the whole way across the map, a river: a 52 m valley (cosine banks, 4.5 m deep, the water 1.5 m down and about 32 m across), its level the
ground's averaged over 160 m either side and falling all the way at no more than 0.4%, no locks. At that width the 4 m height grid draws it smoothly; nothing is laid over it. As Ashfield's bridges: no road
or railway claims the ground over the valley (`skipClaim`, and `skipLine` new in terrain.js for the railway), and each crosses on a deck from bank to bank, arched to clear the water by 4.2 m (the railway
3.2), whose height is the ground's there (`riverDecks`). Drawn: stone deck and parapets with piers in the water for roads; steel girders for the railway (`buildBridges`), textured; parapets solid.
Seed 51807: 4 road bridges and the railway's. Driven over each by the game's driver at 55-70 km/h: on the deck all the way, never wet, no damage; the lane's arches 7 m. The far terrain tiles (12 m a step)
stood up through the water in green patches: let down 1.5 m wherever the ground is under water.

A lake: *"in the countryside, but like kind of not near any houses"*. At least 220 m out from the town's edge, nothing but country lanes within 200 m, in the lowest ground there is, away from the railway,
the river and the hills; 135 m across give or take, its shore in and out with the angle; any road it would meet is taken out.

Police between houses: *"they do seem to ... stop a lot and then have to back out their situation and then go again"*. `tests/gapchase.js`, the car carried at 22 km/h across the blocks through gaps
between houses, three stars: a quarter of the chasing units' time was `reset` -- dropping back for a run-up after a hit, which from a car doing 20 km/h is stopping dead and backing out. No drop-back now
under 9 m/s (`RESET_MIN`): reset 25% to 0, stopped 6.3% to 4.6%, reversing 9.1% to 7.7% (most of what is left is bouncing off the rig's car, which is held to its speed and cannot be pushed).
`tests/citychase.js` 180 s: nothing stuck, nothing fell. `tests/mapcost.js`: sim 2.5 ms, drawing 5.1-6.8 ms. Air Rescue's places all fine for 30 days; the escape routes 604-734 m.

A walk round it in screenshots after: a house stood in the Magic Roundabout's middle (none now inside any roundabout); the Beacon's car park sat in a hollow 9 m under the hilltop round it, the road
arriving lower than the top (the top within 70 m is now brought down to it, so the viewpoint is the top); and the ford's stream lay at the ford's level across fields lower than the lane, a sheet of water on
the grass. Its water now follows the ground, coming to the ford's level only at the lane, in a channel of its own. The first try read the ground as it cut it and each point dug the last one's channel
deeper, into a gorge 6 m deep. Through the ford: 69 km/h in, 34 out, never flooded.

### Wexbury's roads tidied, rivers on the minimap, gentler bridges; recognised straight back to the old level; a respray back is known again

- *"A section here with way too much road, like so many bits of road."* Roads laid alongside another (nearer than their edges and 5 m for 20 m or more, not counting the 22 m at each end): 22 on the
  map. A road added after the town's bones is refused if it would be (`crowded`); then of any two still alongside, the lesser goes (`declutter`: alley, lane, country, street, avenue, dual). 22 to 3. 133 ms.
- The minimap: rivers and lakes in blue under the roads, Ashfield's river too (`map.minimapWater`, game/hud.js).
- The bridges: decks ran 3 m past the valley and rose as half a sine, leaving the road at up to 26%. Now 16 m onto the banks each side, a sine squared (level where they leave the road), clearing the
  water by a little less: about 7% at the steepest. Driven: the street's bridge 5.4 to 7.5 m and down, 6.6 m/s2 at the most; no water, no damage.
- *"Just bump up straight to the wanted level after they've had a look at me."* Driving off from the car that came to look was one star for failing to stop, and a second look to put it back. Now straight
  to the level on file, and the radio says so ("It's the suspect from earlier"). Recorded; `tests/radiovoice.js` 690 of 690.
- *"If I resprayed it back to the original colour, they still didn't recognise me, and the car symbol didn't come back."* A respray took the car off file. The file is kept now; it is known only while
  the colour matches, so back to the colour on file it is known again (checked: on file at 3, a respray not known, back to the original known at 3).
- Found, not changed: Wexbury takes 16 s to build in the test pane (ground drawn 4 s, houses 6 s, trees 3 s).

### Gentler helicopter landings; the map builds timed, and the height grid faster

*"It says you touched down too hard, but it didn't break my landers. It needs to be a bit more lenient ... in general for the helicopter. It needs to be a little bit stronger when I'm touching down."*
Air Rescue's hardest touch that counts 3 to 5 m/s (`GENTLE`); the aircraft comes down whole tilted up to 32 degrees, not 25, and at a crawl up to 4.5 m/s, not 3 (`LAND_TILT`, `LAND_CRAWL`).

Loading: *"the American map is much worse"*. The build is timed now (`game.loadTimes`, the map's `marks`). Ashfield in the test pane, 21 s: roads 1.1, height grid 3.2, surfaces 1.5, terrain 1.2, road meshes 1.4,
lifting them 1.5, cutting them into cells 1.2, raised decks 2.8, buildings 4.8, trees 1.1. Wexbury 16 s. The grid's bank sweep unpacked a list of neighbours for every cell, six times over (13 million): unrolled,
3.4 s to 2.2 s, the ground identical (sum of 5,700 heights the same to 3 places). The decks' cover test with segment boxes: 2.8 to 2.6. The rest of the decks' 2.8 s is not in the parts timed (collider 0.04,
cover 0.15, lift 0.45): to find next.

### Maps load about a third faster, the same maps; the car photos are kept on Ashfield

*"Well, I tried doing the American map. Well, both, but the American map is much worse."* Page opened to playable (`game.loadTimes.ready`), the old version and this one loaded one after the other in the
test pane, the car photos already taken on both. This machine runs either fast or about twice as slow from one load to the next, so only neighbouring pairs compare:

| | before | after | |
|---|---|---|---|
| Ashfield | 42.4 s | 27.9 s | -34% |
| Ashfield | 15.6 s | 11.7 s | -25% |
| Wexbury | 41.8 s | 25.2 s | -40% |
| Wexbury | 13.4 s | 9.3 s | -31% |
| Wexbury | 12.7 s | 9.9 s | -22% |
| Wexbury | 17.0 s | 10.5 s | -38% |

The maps are the same to the bit: `tests/worldhash.js` hashes every number of every geometry in the scene (and the canvas textures' pixels apart), and it is the same before and after on both maps;
the grass is the same 243,567 tufts in the same places. The one change anyone could find is the building textures' speckle, below. Where it went, found with the browser's sampling profiler
(`tests/loadprofile.js`, which needs the page served with `Document-Policy: js-profiling`): a good half of every build stage shows as no JavaScript running at all -- which, tried on a loop that only
makes small objects, is how this profiler shows allocating and collecting them. So most of what was done is making less garbage.
- The verges' grass, 7.9 s on Ashfield in a slow run: every tuft asked whether it was on a drive of all 383 drives one by one (4.8 s); now a 32 m grid of them (`driveLookup`). Its road check asked the
  spatial hash afresh for each tuft; now each 16 m cell's pieces of road once (`roadLookup`, the same answers while no road's keep is past 24 m: Ashfield's widest is 16.2). The fields' noise keeps its
  corners; cells keyed by numbers, not strings. 3.2 s after the first two, about 1.2 now.
- Car models fetched together, and the light bar found by rays against only the triangles under each ray: the supercar's and the runner's 50,000 triangles took 2 s each (lamps the same to 9 places).
- The far cars' simplified models: a triangle's cells first, and the textures sampled only for the ones kept (most are dropped). 2.4 s to 1.1-1.6 s for every model at every cell size; keyed by numbers
  instead of strings it measured slower (2.4 s), so strings they stay.
- `MeshBuilder.addBox` made a three.js BoxGeometry and a copy of it for every box; now the corners of one 2 m box scaled, the same float32 numbers. `addTaperedBox` keeps its arrays and vectors.
- `paintDisc` and Wexbury's `markDisc` fill each row's run of cells, found from its ends, instead of testing every cell of the square; `edgesNear` and Wexbury's river `near`/`crossings` use a stamp, not
  a Set a call; `overlapsRoad` skips a piece of road wholly out of reach; Wexbury's ground no longer makes nine arrays a point to look for a road, and its house-plots keyed by numbers.
- The ground's normals worked out on the arrays (three.js's own sums in its own order, so the same bits): a third of a second of Wexbury.
- The speckle on the brick, panel, roof and gravel textures drawn with globalAlpha instead of an rgba() string a speck: 2-5 times faster. Gravel identical; of the other three's 6.3 million colour
  values, 21 differ by one step in 255.

And a bug that cost every Ashfield load: the menu's car photos are taken by stepping the game with the fog switched off, and Ashfield's traffic reads the fog, so it threw, nothing was kept, and every
load tried again (0.6 s, and the menu never got its photos there). The fog is off only for the photo now. The first load after this takes them once, about 7 s on Ashfield; after that, never.

### The daily's getaway car: one route, your car's health, nothing moving before GO, the usual repair station

*"The getaway car on today's daily challenge doesn't always do the same route ... If it gets pushed off, it tries to go
back to the road and go on the same route."* In Lone Unit and Eyes in the Sky the getaway car now drives one road route
(`DailyChallenge._runScript`): on down the day's route from where it starts, then on by roads chosen with the day's
own numbers (straight on rather than round, not back where it has been), 9 km in all. `Runner._planScript` follows
it: on one of the route's roads it carries on from there; pushed off, it goes back by road to the node it was making
for. tests/runscript.js, Haldon, 1 December: on the route 99% of the time, the same nodes in the same order run after
run; shoved 25 m off the road at 40 s, back on it and on the same route by 61 s.
Its corners are the road's own (9 m, not cut at 16), it keeps 1 m off the middle instead of 2.4, and with the wheel
past 0.6 above 3 m/s it has at most 0.45 throttle. Stuck on Haldon's hairpin lane, by how long it stood still in the
first 50 s: cut corners at 2.4 m, 8-10 s; with the police's local planner as well, 17 s (the planner and the route
took turns and neither got it off the wall; taken back out); the throttle cap at any speed, 32.5 s (it could not
pull off the wall); the cap above 3 m/s only, 7.25 and 7.5 s; and 1 m off the middle, 0.5, 2 and 2 s.

*"It should have the same amount of health as if I was driving the Land Rover. And if it gets to 100% damage, it just
says you busted them."* Its durability is now the car's own (the Runner's 3.2, not the getaway's 7.0), and wrecked
is busted: CHALLENGE COMPLETE.

*"Traffic and everything still moves. The getaway car basically got stuck in traffic."* Traffic is held until GO
(`DailyChallenge.waiting`). Held on the brake, a stopped car goes into reverse, so the held traffic drove off
backwards at 16 m/s; `holdStill` keeps it in gear. Ten seconds waiting: the most any traffic car moved, 0.19 m.

*"Why is the repair station in a different place on the daily challenge?"* It was placed from the day's start; it is
placed from the map's own start now (`Game.garageFrom`). Haldon: (79, -44) both ways.

### The daily's lag, three tries, holding up traffic, the idle camera, trees, the fleet by stars

*"On the daily challenge today, there was a lot of lag."* The first police cars of a run drew frames of 1.1-1.3 s: the
graphics card meeting a car's model for the first time. The warm-up before TAP TO START drew the map but no cars, which
are not on it until one is made. Now one of every kind is drawn, out of sight under the map, and taken away once warm
(`Game._warmCars`). tests/firstsight.js, today's daily (Ashfield escape), 20 s from the tap: 6 frames over 100 ms
(worst 1298 and 1122 ms) and 19.4 ms drawing on average, before; none and 13.8 ms after.

*"Make it 3 tries you get ... enforce it by making it on like per device ... without having a sign-in method."* From
3 December: a try is counted at GO, on the device twice (local storage and a cookie) and on the server against the
device's key (`/api/daily/try`, `/api/daily/tries`); the most any of them says is what has been used. A device that
cleared its data comes back with a new key, so the server also counts a hash of the address and the browser, and a new
key from a device that has used all three takes that count (the address alone would be a whole house). TRY 2 OF 3 on
the start screen, tries left on the menu, NO TRIES LEFT and nothing starts when they are gone. Clearing local storage
alone: still 3 used (the cookie).

*"If you're blocking traffic for ... 40 seconds ... All units receiving reports of a vehicle blocking traffic ... a unit
... we're going to have a look ... flash their lights, honk the horn a bit. And then if you just still don't move, then
they will arrest you."* game/blocking.js. Traffic now records what it is waiting on (`inWay`), and a queue is followed
back to you. 40 s of it, not wanted, and Control puts it out; the nearest patrol car (or a new one) says it will look,
comes, and blips its lights and siren in sight of you; 12 s more and you are arrested. Drive off and it goes back to its
beat. Wexbury: reported at 40 s, the unit 161 m off on scene at 35 s, three blips, arrested. Then: *"it should actually just be if you're blocking like 3 or more
traffic cars for 20 seconds"* -- `HELD_UP` 3, `REPORT_AFTER` 20. Wexbury: the queue reached 3 at 26 s parked across
Gasworks Lane, reported 20 s later, a unit on its way 3 s after that.

*"If you are AFK for ... a minute ... the camera ... starts going above your car and ... zooms out and starts ... doing
cinematic shots of ... the map ... if you move again ... you just snap back."* game/idlecam.js: a minute without a key,
click, touch, mouse or pad (not the daily), up and away from the car, then a drift over somewhere, a run along a road
(one of 90 m or more: a 10 m one barely moved), a slow turn round the car, in turn; the HUD faded.

*"It didn't look like I was actually hit the tree. Like I could see a gap."* Every tree's collider was a 1.3 m square
box; the trunks drawn are 0.5-1 m across and tapered, and the box's corners reached 0.9 m out. Now a cylinder the size of
its own trunk at bumper height (`trunkRadius`, `addTrunk`). tests/treegap.js, Haldon, ten trees driven at: the gap
between the car and the bark when it stopped, 0.59 m on average (0.25-1.15) before, 0.20 (0.07-0.41) after. The garage's
site search counts a trunk as the old box, and every repair station is where it was (all three maps, compared with the
version before). The cars' own boxes were measured too: none is bigger than its model.

*"Wanted level 1, normal patrol cars ... 2, still normal patrol cars ... 3, the old interceptor comes in. You have to
figure out a new name ... level 4, no more patrol cars ... that's when the SUV comes in ... level 5 ... the insanely fast
new interceptor ... helicopter, police vans, ramming you."* The old interceptor model is the Cruiser
(resources/models/police-interceptor.glb). Patrol cars at 1-2; Cruisers join at 3; Cruisers and SUVs at 4 (patrol cars
stood down); Interceptors at 5, with up to two vans and some SUVs, the Cruisers stood down too. Driven by the computer:
the Interceptor 1.3x the fleet's power and 0.82x its drag, and less tough; the Cruiser 0.95x and 1.05x; the SUV 1.3x the
grip off the road and 1.5x as tough. Your own police car is as it was. Control says what is coming at each level, and
each new car what it is ("interceptor joining. Closing fast."). City, a minute at each level: 1 star {patrol 2};
3 {patrol 5, cruiser 3}; 4 {cruiser 5, suv 6, patrol 2 still being stood down}; 5 {interceptor 3, van 2, suv 7, ...}.

*"Occasionally I would hear a voice line like on the old voice."* The voice packs were from 27 November; the stinger
run's three lines had come since, so they went to the browser's voice. Recorded now, with all of the above (packs v6).
tests/voicegaps.js tries every line the game says against the packs.

### No more sealing off the exits; the idle camera on the roads and after chases

*"If I go into a housing estate ... it says, oh, all units sealed off, all exits ... it's never really helps ... I'm
sometimes just driving in the countryside map and it just says that ... So just remove that thing altogether."*
Containment (`Dispatcher._assignContainment`, `_exits`, its settings) is gone: off the roads, the units go back to the
ordinary intercepts, and the lines are never said.

*"With the cinematic camera, I don't think you should really circle around buildings ... I really liked it when it was
like following sort of the road ... If police cars are in a chase with a civilian vehicle ... follow them from above a
bit."* The orbit and the drift are gone. A run is now a route of 200 m or more (RoadGraph.route between two places),
flown along at 17 m/s, 11-20 m up, looking 40 m ahead, up to 18 s. When the police are after a civilian, that comes
first: 12 s from behind and above, beside, or high over it, eased after the car, looking between it and the nearest
unit. City, a bolting traffic car: the camera 31-50 m from it all the way, at up to 41 m/s.

### Dents mended in the bay; none from the map's edge; known cars; the bonnet view bolted on

*"The damage on my car doesn't get repaired when I repair at the repair station, like the actual visible damage."*
game/dents.js knocks the dents out while the station is repairing, and asked `game.garage.repairing` and `inBay`: since
the second station came, `game.garage` is the pair (`Garages`), which had neither, so it never started. The pair answers
both now, and a dented car with no damage to mend counts as worn, so the bay works on it too. Haldon: a dent, into the
bay, repairing, flat again 3 s later.

*"I get visible damage from hitting the edge of the map barrier."* The wall round the map already cost no damage
(takeImpact); a hit there is now marked `edge` and leaves no dent.

*"If you like go over 50 miles an hour, then even if they're still trying to have a look at you, then they should anyway
initiate wanted level 1 ... it should be easier for them to see me ... if they stay relatively close to you for like 10
seconds ... just initiate it."* The car having its look (game/known.js): seen doing over 50 mph, one star and a pursuit
for speeding; in sight within 30 m for 10 s in all, a look, as 2.5 s within 10 m still is. Haldon: 26 m/s away from it,
one star at once.

*"When I'm on the bonnet view camera ... You can see inside the car slightly. So just make sure it's ... completely
attached to the actual bonnet."* The seat was on the body, but where it looked trailed the body, the shake and the
rumble moved the camera, and the clearance over the ground could lift it: on a hard landing, through the bodywork. The
bonnet view now takes the car's own turn, looking 2.7 degrees below its nose; a knock shakes the view, not the seat.
Dropped 6 m with a full shake and rumble: 1.064 m up from the car the whole way.

### An app: installable, offline, updated in the background

*"I would want the game to be playable offline ... a lot of the time I'm offline in Bristol."* And the free server sleeps:
*"when you go into the app or the website, it just takes forever to load."* The game is now an installable app (a PWA):
manifest.webmanifest, the icon (the user's pick of four Gemini made, cut at resources/icons: 512, 192, 180 for iPhones,
48 for the tab; the same picture as Android's maskable one, its edges only shaving the mirrors' tips in a circle), and
sw.js, which keeps a whole copy of the game -- every file in version.json, 126 files, 36.8 MB -- and plays it from that,
online or not. The server is only asked what the newest version is.

version.json is made at deploy (tools/version.py, in the workflow): the commit, and a hash of every file. On each open
(and coming back to it, at most every 10 min) the app asks for it past every cache; a new version is downloaded in the
background into a cache of its own, only the files whose hash changed, and then *"a little ... new update available. You
press it ... if you're on the menu, then it should just instantly refresh. But if you're in the world ... a warning
saying you will lose your progress ... a little ... bar at the bottom showing how long left until [it] vanishes ... not
very intrusive ... like 10 seconds."* (src/core/appupdate.js). Ignored, it is offered again next time. /api, the socket
and version.json always go to the network; the daily table needs it, the daily itself does not.
Not on localhost (development would be served old code) unless `?sw=1`.

Tested here: first open, the copy made (126 files); the server stopped, the page reloaded and Haldon loaded with all 11
car models, 0 errors; a new version published, the bar shown in the world, tapped, the warning, UPDATE, the new copy in
use and the old one deleted; on the menu, tapped, straight to the new one.

*"There's a white rim around it ... all I can see is like the bumper and a bit of the windscreen."* Android shows the
middle two-thirds of an app icon and pads the rest; the maskable icon was the full-frame picture, so it was cut to the
car's middle. Now its own: the picture at 70% in the middle, its edge faded (a rounded 22% feather) into a blurred,
darkened copy of itself spread to the edges (resources/icons/icon-maskable-*.png): the whole car inside the part
Android keeps, and no edge to see.

### Blocking traffic is a pursuit, not an arrest; the app: no full-screen button, the right shape at once, the screen kept on

*"Then I want them to start wanting level 1 pursuit, not just instant bust me without any warning. That seems awful."*
The unit on scene, 10 s of you not moving (`PURSUE_AFTER`), is now one star for obstructing traffic. A unit sent from far
off sat behind the very queue for 90 s on Wexbury; now one over 300 m away is not sent (a new one comes from out of sight
nearby), and one that has got no nearer by 10 m in 15 s is swapped for a new one. Wexbury: reported, on scene, blips,
one star 10 s later.

*"With the app, there shouldn't be any option for full screen."* The touch controls hid the button in an installed app,
but only for `display-mode: standalone`; ours opens as `fullscreen`. Both now.

*"When I first load into the app for a bit, it's all like squashed and elongated."* An app going full screen after the
page has started can report the old size; the size is now compared every frame and the view fixed the moment it differs.

*"Is there a way to make it that ... the screen doesn't turn off for like 5 minutes?"* src/core/wakelock.js: the screen
wake lock (Chrome and those built on it, Vivaldi too), asked for on a touch, click or key, let go after 5 minutes of none.

### Crashes with the public: insurance details, a ticket, or failing to stop

*"If I hit a civilian car ... I pull over ... very near them ... exchanged insurance information ... However, if you fail
to stop ... or even if they hit you ... the little car symbol should appear, and one police officer, not in a pursuit ...
slightly faster than patrolling ... staying on the road ... if I am [still there] ... level 1 ... if I'm not ... stop next
to the civilian car ... then ... both go back to patrolling."* *"If you hit a parked car, you basically need to stop and
wait for the police officer to come ... pull up next to you ... a [bar], a bit like the busting symbol ... for 10 seconds
... you have to be stopped ... if you ... properly drive off, then they will initiate [a level 1] pursuit. If you just move
a tiny bit forward, it shouldn't."* game/crashes.js, one at a time, not wanted, your own car:
- A traffic car in a hard knock with you (either way round) is held where it stopped (`Traffic` `hold`). Stopped within
  15 m of it for 2.5 s: INSURANCE DETAILS EXCHANGED, and it drives on. Wexbury: hit, stopped, exchanged, it went 44 m.
- 80 m from it, or 30 s without stopping by it: your car on file at one star (the car symbol, game/known.js), Control
  puts it out, and the nearest patrol car (or a new one) is driven to it on the roads at up to 27 m/s. You there and in
  its sight: one star. Not: it waits 12 s with its lights going, then both go. Wexbury: on scene, details, back on patrol.
- A parked car's alarm with your car against it (nothing nearer; a parked car is shoved, not hit hard, so there may be no
  knock to go by): a patrol car comes to you and pulls up beside you (closest 12.1 m in the test: no contact); 10 s of you
  stopped fills BEING TICKETED (blue, where the busted meter is); creeping is fine, 18 m or 7 m/s from where you stopped
  is driving off: one star. Gone before it came: failing to stop, as for a car. Pulled up, it does not need to see you
  round a garden wall to write the ticket (it sat 12 m off for 2 minutes waiting to).

*"When I hit a parked car, their wheel seems to sink into the ground slightly."* The bodywork's ground (the heightfield)
is 0.35 m under the drawn ground on every map; a parked car's box reached only the drawn ground, so shoved off its spot it
settled 0.35 m low (its middle 0.394 m up instead of 0.746). The box now reaches the heightfield: 0.75 after a shove.

*"On the police radio ... 'We're in pursuit of a civilian car.' ... that really doesn't make any sense."* "In pursuit of a
vehicle" / "of another vehicle". Voice packs v9, 0 clips missing.

*"I was playing with the app, and the app I don't think has updated ... there's no option appears to update."* The
app's list had vendor/rapier.LICENSE and three.LICENSE, which the server will not hand out (no known type): 404, the
first copy gave up there every time, so no copy was ever in use -- and, before one is, sw.js served what the first load
had kept, first. The app played the version it first saw, for good, and never offered another. Now: the list has only
what the server serves (tools/version.py); a 404 is left out rather than stopping the copy; before the first copy the
network comes first; and a page that was running on the early copy is offered the update when the full one is in.
Checked live: of 129 files listed, those two were the only ones not served. Tested here with a missing file in the list:
the copy finished (128 files) and was put in use.

*"If I hit a civilian car whilst driving ... a lot of them ... didn't really pull over ... in the American map."* Ashfield,
alongside a moving traffic car and steering into it: a second of contact, at most 2 m/s change in a frame -- a scrape,
never one knock over the 4 m/s a hit is kept from, so it was never seen. Now touching a traffic car 2 m/s apart, or for
0.4 s, is a crash too, and a knock that has already bounced them apart counts the traffic car knocked at the same moment
within 2.5 m. The held car brakes to a stop (on the handbrake alone it rolled on at 2-4 m/s). 5 of 5 side-swipes caught,
the car stopped, details exchanged within 15 m.

*"There seems to be a lot of pursuit of the police cars. Constantly they're in pursuit of civilian vehicles ... make ...
civilian cars and police cars ... less likely to hit each other?"* tests/civchases.js, Ashfield: parked 7 min, 3 chases
(2 red lights, 1 bump); driving round 7 min, 2 (red lights); in a 3-star chase 6 min, none. Not constant here. A bump with
a patrol car now starts one only if the traffic car drove into it (closing on it faster), not the patrol car into it.

### Crashes, second go: sirens to the scene, hazards on the verge, a hit and run, the ticket only for a parked car

*"I want the police car, like the nearest police car, to then kind of put on its sirens. You can see on the map,
flashing. And then it goes over, has a look, and ... give you a ticket if you're still there. If you're not, then when
they get there and they see you're not there, only when that happens, then the little car symbol will appear."* And for a
moving car: *"they pull over [hazards] ... if I ... don't exchange insurance information, then ... that little car symbol
should appear ... reports of a vehicle doing hit and run ... send a police car over to ... have a chat with the civilian
car, and then they both pull off after 10 seconds."* game/crashes.js, rewritten: a scene per crash, as many as happen
(4 at once at most). The car sent is off the force's board with `onCall` on (lights and siren, flashing on the map); cars
on jobs of their own (crashes, the known-car check, blocking) are now drawn and heard (`Game.sideUnits`), where they had
vanished and gone silent. A traffic car hit pulls onto the verge with its hazards on (Traffic `crash`, its pull-over for
blue lights). Ashfield: side-swiped, it pulled 0.6 m past the kerb, hazards on; driven off, the car symbol at once (reason
'hitrun'), "reports of a hit and run on Weir Street", a car 270 m off came with its siren on, sat by it 10 s, both went.
A parked car hit: a car 390 m off came to it, siren on; you there, it pulled up 12 m off you and the ticket ran (no star,
no file); you gone, the car symbol only when it got there and found you gone (reason 'parked'). The ticket is driving off
only past 25 m from where you stopped and faster than 9 m/s ("I moved for 3 miles an hour and instantly ... a pursuit"):
being near the scene when it arrives is now a ticket, not a chase. Recognised later (game/known.js), the radio says
what for -- "Vehicle matching the hit and run", "the car that damaged the parked vehicle" -- not "the suspect from
before". Voice packs v10.

*"If I reopen the app and the server's already going, it should really just update it automatically."* A new version
ready while the menu is up is applied at once; in a run, the bar. Checked every 5 minutes while open, not only on opening.

*"The old interceptor ... I think that's a different siren ... it kind of sounds awful."* The Cruiser was not in
SIREN_RATE, so it had the old synthesised siren; now the recording at 1.03.

tests/allmaps.js now puts back today's tries before loading the daily: the fourth check of a day met NO TRIES LEFT.

### Two stars: they try to stop you

*"At [wanted level] 2 ... maybe they shouldn't ram you, but maybe they should try to stop you, because otherwise ... you can
literally just drive 2 miles an hour down a road and you'll be fine ... I don't want them to do full out ramming."*
The arrest wanted under 3 km/h with a car within 3 m; 2 mph is 3.2 km/h. From two stars it is under 10 km/h (`CRAWL_BUST`,
heat.js); one star is as it was. And after a person, two stars now has what was only from three: a car put down across
the road ahead (one on its own; abreast is still from three) and a cut-off from a side road (every 22 s at most). No PIT,
no box, no ramming at two. tests/crawl.js, Wexbury, two stars, the force on you, held at 2 mph: busted after 47 s before
(when the cars had boxed it to a stop) and 24 s now. Driving at two stars, 80 s: 2 blocks ahead and 1 cut-off, none before.

*"I can't exchange insurance information. I want a bar ... 10 seconds ... I don't need ... a big like writing ... it
should only work ... once the civilian car has like gone onto the pavement and has stopped, and then you ... stop it really
quite close to it."* The exchange is now the ticket's bar, labelled EXCHANGING DETAILS: both stopped (it for 0.8 s), the
gap between the cars under 4 m, 10 s; it keeps what it has if you shift, and no banner after. Ashfield: side-swiped, it
pulled over and stopped, parked 1.5 m behind it, the bar ran 10 s, it drove on.
*"They recognize my car instantly ... maybe it needs to be a tiny bit more delayed."* A hit and run puts your car on file
only once the car sent has reached the one you hit (as for a parked car), not the moment you go.

*"The police cars ... turned on their sirens ... but they didn't actually come to the civilian cars. They were just driving
around the edge of the map with their flashing lights on."* (Ashfield.) The car sent routed to the junction nearest the
scene asked flat, height ignored: beside or under the raised ring road that can be the ring's junction above, and the way
there is round the edge of the map. Now the junction at the scene's height, the path planned from the car's own (as
RoadGraph does for decks). And a car on its way that has got no nearer by 10 m in 20 s is swapped for a fresh one from
nearby (tested by pinning one: swapped at 20 s, the new one closing). In a normal run a car 341 m off arrived in 20 s.

*"I went like right next to one ... they know my car at the top, but they're not like engaged in pursuit."* A car on a
crash job is off the force's board, and the known-car look (game/known.js) only asks cars on it. Now a crash car that sees
your car on file within 25 m for 2.5 s knows it: the jobs are left and the chase starts at the level on file (not the one
writing your ticket). Haldon: one on its way, you put 14 m ahead of it: one star.
*"On the same picture, you can see it's untextured, that entire thing."* Haldon's farmyards were the one flat colour left:
now the roads' tarmac grain over their concrete grey.

*"If you start to be busted when you're in the cinematic camera, you instantly get snapped back to reality."* The idle camera
flew on over an arrest and over the BUSTED screen (the HUD faded out), and on a phone nothing got you out. Now an arrest
starting, or the run ending, counts as input: back behind the car at once, and another minute before it wanders again. Test:
idle camera running, bust timer set to 0.3 s: off on that frame, and not back on when the timer went to 0.

### Crash reports late; the look's lights; the railway bridge shut; the river, the search, the helicopter (2026-12-04)

*"There should be a delay, random delay ... 5 seconds or 20 seconds."* A parked car's report and a hit and run's go out 5-20 s
after (test: 19.7 s). *"They engage pursuit, they say ... going to have a look ... you're in pursuit of me now"*: the look's
line is dropped, or cut off, when the look ends. *"Flashing a different colour, like purple and blue, almost like
inspecting"*: the car having a look flashes purple where the red was.

*"If you touch the edge, you just get hit by an invisible wall ... I don't want any vehicle to be able to go over it,
including mine."* Wexbury's railway bridge has steel palisade gates at each end, red and white boards across them, shut and
solid; they swing open, away from the bridge, 6 s before the train and shut behind it (both measured: open the whole time the
train is there). A car driven at one at 18 m/s stopped dead.

*"It's very easy because you just jump over ... make it so they can't sink ... and there's no more friction in the water."*
A police car the force drives is not slowed by water and never floods. tests/rivercross.js (you parked 45 m one side, a unit
45 m the other, three stars): before, it went in, flooded to 0.43, backed out and went round, nearest 60 m; now on your bank
in 10 s, nearest 6 m.

*"Level 1 ... 30 seconds. Level 2 ... 50 ... level 3 ... 60 ... level 4 ... 1 minute and 20 seconds ... level 5 ... 2
minutes."* The search after losing you, by level (Dispatcher.searchSeconds); the daily and the runner keep 60.

*"Make the helicopter search pattern much better ... really, really easy to avoid."* It spiralled round the last sighting out
to 150 m. Now it searches the ground in 40 m squares, within a reach growing 10 m/s from 70 m, nearest the middle first and a
little the way you were going, at 60 m/s, not looking twice at a square for 60 s. tests/heliseek.js, nine hiding places
150-450 m from where you were lost, two minutes each: before found 1 of 9; now 7 of 9 (the misses vary by run: tried with the
middle carried ahead at 45% of your speed, 6/9 and never the ones beside; with a strong pull ahead, 5/9). And at five stars the
next aircraft is up 25 s after one goes to refuel, not 70: *"You wait for the helicopter to land."*

*"The searchlight thing ... I can see it just underneath my car ... a really small version ... underneath the boot."* The
cone's point was on the ground and its wide end the same again under it: moved along by half its length after it was turned
over. Now from the aircraft down to the pool.

*"Even when you're in pursuit of them, it's really easy for me just to not be sighted ... I have to intentionally let them
see me."* In a chase below the level on file, a unit's look counts from 60 m (was 22), and 8 s in the force's sight is
recognition too. Test: known at three stars, chased at one: back to three with the nearest unit at 36 m.

### Level six: the lockdown (game/lockdown.js)

*"Being at level 5 for 3 minutes ... there should be no way to escape ... literally no police cars despawn, and they just like at
full speed just zoom around the map, just searching for you ... make the area that they can actually see you around like quite
a lot bigger ... we only have one helicopter ... just try and basically fit as many police cars as possible, really, without it
lagging."* And: *"Don't make wanted level 5 any easier"*: everything below is behind `heat.lockdown`, which only three minutes
at five stars in one go turns on.

Six stars (the sixth red), the screen's edge pulsing red, LOCKDOWN on the screen and on the radio. The heat never comes down and
the search never ends. No traffic comes; what there is goes once 60 m from you and out of sight. Every bridge over water is
closed with a block that stays (Ashfield: 6; Wexbury: the one not next to you; Haldon has none). Three cars abreast driven at you
down the road ahead every 30 s (test: from 146 m to on you in 4 s, and stopped the car); a stinger laid ahead every 11 s; the
head-on van every 12 s (an armoured truck of its own was tried and taken out: *"it's not as good as what the original police
van. You didn't need to make another one."*). Units never retired unless wrecked; searching at 48 m/s; seeing you 1.8 times as far.

How many: measured on this PC, a frame (one physics step and a draw) on Ashfield: ordinary five stars (15 police, 47 traffic)
17.0 ms; a lockdown at 51 police, no traffic, 15.8 ms; at 65 police 23.4 ms (43 fps: too many). So a PC gets 56 cars on the
board (about 51 police), a phone 34 (about 30, no traffic: about an ordinary five stars' load). The frame-rate ladder still
takes the board down on a machine that cannot hold it.

To test it: **type SIX** (*"make it so I have to type in 6, but on the actual keyboard instead of just the number key"*). Straight
into the lockdown with the helicopter, the run stops scoring, as the other typed levels do; not in the daily, multiplayer or the
other modes. Measured on Ashfield, 10 s after: six stars, 51 police, 6 bridges sealed, no traffic, 0 errors.

*"I just escaped from them just then because the helicopter ran out of fuel ... Almost seems easier than wanted level 5 ...
15 police on me. Why aren't there loads and loads more?"* Two causes. The laptop's frame-rate ladder had cut the board to 22 at
five stars (with 47 traffic cars about), and the lockdown kept that cut: 12 police. Now the lockdown always puts the board back to
its own size (the traffic is going), and if frames are late in it the ladder takes 6 off at a time, never below 26, instead of
straight to 22 then 14. Test: board cut to 22, then SIX: 40 s later the board 56, 51 police. And out of sight for 12 s, a
camera has you (radio: "cameras have them on ..."): the force knows where you are and which way you are going, as when they lose
sight of you; not sooner again than every 15 s.

#### The search spreads out (all levels)

*"I just sat there for like ... 10 minutes, and they just keep searching around the same area ... They need to be really split up
... especially at this one level, they have such large ... field of view ... So they can really split off quite a lot more and just
drive around in the countryside in general."* Two causes. A searcher heading for a spot more than 90 m (SEARCH_FROM) from where you
were lost was ordered straight back to it, so the whole force milled about one spot; and the search stopped widening at 320 m. Now a
searcher keeps searching out to the search's reach plus 100 m, a unit coming in starts searching at half the reach, and the reach
grows to 600 m (Dispatcher.searchReach); in the lockdown 120 m + 8 m a second, to 1600 m, with searchers kept 126 m apart (the
lockdown's sight) instead of 70. tests/searchspread.js, Haldon, lockdown, 42 units, the car hidden and the force kept blind, two
minutes lost: old search, every unit within 110 m of the spot (median 72 m), in 5 squares of 100 m; new, median 435 m, 90th 750 m,
in 30 squares (`s.start(6, true)` for the old one).

#### Five stars' cars

*"Even at ... level 5, we should still have the old interceptors ... it seems very unrealistic to have like so many like supercars
because they're so expensive. Obviously, on ... level 6, maybe it's more plausible."* Five stars was 85 in 100 the new interceptor;
now 38 in 100 (FIVE_NEW), the rest the cruiser and the SUV; roadblocks at five the same mix. The lockdown keeps the 85.

Parked cars in the lockdown (*"get rid of those if it uses up ... put even more police down"*): measured, Wexbury (274 parked),
lockdown, 45 police, a frame 28.5 ms with them, 28.3 ms without. They cost nothing worth having back, so they stay.

#### Five stars and the lockdown: left-behind cars put back ahead; driving "a bit insane"; the red ring on the minimap

*"Some of the units are so far behind me that I never really get to see them. So make it so they then kind of despawn and then
they kind of spawn new ... getting closer to me."* And, on Ashfield's outer lanes in the standard car, where only the helicopter
kept up: *"why can't they just go ... they have 100% grip ... It's like infinite grip and infinite speed ... you can give them much
better acceleration ... on [wanted level] 6 and 5, like it doesn't matter if they act a little bit odd and just a bit insane."*

- **Put back ahead** (Dispatcher._manageRoster): at five stars and up, while they have you, a car more than 400 m off (behind
  you, or anywhere past 600 m), out of sight for 4 s, goes, and a new one is put up the road ahead of you going your way
  (Game.spawnPoliceAhead, 90-420 m on); one every 0.25 s. The spawner's own new cars go there first too. Up the road may be in
  view on open lanes only from 280 m off (every spot ahead was in view: 0 of 7 tries found one); and a clear line past 500 m does
  not count as seen (across the fields a car 900 m back was "seen" and never went).
- **Driving** (Officer._updateAssist): at five stars and up, 1.6 times the engine and less drag outside the close fight, double the
  grip and more stability everywhere, all of the extra grip believed (so their corner and braking speeds use it), and braking for
  what is ahead 1.5 times later while far enough back to be crash-proof. `window.__five = { off: true }` for without.
- **The red ring** (*"make it slightly smaller so I can actually just see it ... It's like the very, very edge of the minimap"*):
  not by seeing less (five stars' ring is 230 m, the lockdown's 414 m, against a minimap 235 m either side): the small map draws
  back until the ring is 80% of the way to its edge (470 m across at three stars as before, 575 at five, 1035 in the lockdown).

tests/edgechase.js: Ashfield, a ghost car carried round the country lanes outside the ring at 170 km/h (it cannot be stopped; the
game's own driver was boxed in inside 30 s, and on its own does only 58 km/h round there), helicopter grounded, after the first
30 s. Five stars, before (three runs): 1.3-1.7 police within 100 m, 5.6-7.5 within 300 m, 1.9-2.3 over 600 m, eyes on you 44-67%
of the time. After: 2.5 within 100 m, 11.3 within 300 m, 0.8 over 600 m, eyes on 87%. Lockdown after: 52 police, 5.5 within
100 m, 24 within 300 m, eyes on 93%; the ~20 over 600 m are the sealed bridges' crews. In steps (five stars): the engine and grip
alone, eyes on 87%, 8.4 within 300 m; grip 2 against 1.6 with all of it believed, no clear difference (kept 2); braking later,
8.4 to 11.3 within 300 m. Why they were slow at all: the chasers between 40 and 400 m back averaged 75 km/h against your 161, and
were held mostly by stopping short of what is ahead (walls, hedges, trees: "wall", "clear") and the turn to the aim ("arc"), not
by the engine; they still average about 80 there, the gain is in more of them being near. All four maps and the daily: 0 errors.

#### The police daily's Land Rover: half the health

*"The daily challenge when you're the police ... it's so hard ... I think the Land Rover needs to have less health on the daily
challenge when it's running away from you."* The getaway Badger was as tough as the same car with you driving it (4.0, the Runner
1.0); now half that, 2.0 (RUNNER_TOUGH in game/daily.js). Checked in a stop-them daily: the Badger at 2.0, 0 errors.

### Snow (game/weather.js)

*"Make it so there's an option where the rain option is to make it have snow? So there's like the entire ground is white, some
of the trees are kind of covered, and it's snowing with snowflakes. Also make the ground a bit more slippery."* The menu's weather
is now DRY · RAIN · SNOW. In snow:

- White where it faces up: each Lambert material's shader mixes toward snow by how much the surface points at the sky (its world
  normal, instancing included). The ground nearly all white; roofs, walls' tops, pavements and props' tops white; trees and
  hedges a dusting (a gentler cut, their leaves being steep: at the first try the cut for roofs left a pine bare, and one for the
  ground made it all white). Roads, markings and lit windows left as they are.
- 3200 flakes drifting down round the camera, swaying; rain's overcast sky, a little brighter; the ground's fill light whiter.
- Grip 0.65 of dry for every car on every surface (rain 0.8), which the police plan for as rain's is.
- Not in the daily (always dry, as before), and in multiplayer a snowy game is a rainy one: the server knows only rain, and
  everybody has to have the same grip.

Checked: Haldon by day, Ashfield at night, grip 0.65, no console errors; all four maps and the daily with snow chosen, 0 errors.

### Three to four stars a quarter quicker, four to five not much longer; a hit and run remembers the colour you hit them in

*"With [wanted level] 3, I think it takes a bit too long to get to [wanted level] 4 ... split [it] into 4 sections. I want you to
remove one of that sections ... with [wanted level] 4, I want it to be not much longer than how long it takes to get from
[wanted level] 3 to 4."* Seconds in sight to climb (Heat TIER_SECONDS): three to four 135 to 100, four to five 170 to 115 (still
quicker driving fast or drifting). Measured on Haldon, held in sight standing still: four to five 115 s; three to four 121 s,
the first 21 of them before any car had sight of you.

*"I hit a civilian car ... I then spray painted my car red ... the police car arrived and they got the details, but they could
still see what colour car I had. But if I changed it back to the original colour ... They didn't recognise it."* Your car went on
file with its paint when the police got to the scene; now with the paint it had when you hit them (Crashes._asSeen, kept on the
scene). Checked: on file after a respray, red not known, the original colour known.

### The idle camera drifts over the land; every car's lamps at night again (2026-12-05)

**Idle camera (game/idlecam.js).** "It doesn't need to follow the roads. It can just kind of go whatever route it wants. It can
kind of just roll across the landscape and be very slow at turning. It should be really smooth and silky the way it turns and
moves." It flew routes along the roads, turning as sharply as the roads did. Now, after the rise from the car, it drifts: 11 m/s
straight on where it points, its turn rate eased (3.5 s) toward a new wish every 5-11 s, never over 0.07 rad/s; 22 m over the
highest ground or roof under it and up to 70 m ahead (rays four times a second), eased up and down over 2.5 s; looking 0.22 rad
down, the look itself eased over 1.6 s. Near the map's edge it bends back in. Chase shots still cut in every 30 s when there is
one; with none it drifts on with no cut. A first try started the drift behind the car: by the time the next shot is chosen the
chase camera has already moved the camera back for that frame, so the drift now starts from where the last frame left it.
Measured on Haldon, 46 s of drift: 504 m covered, the view turning at most 3.6 degrees a second, never under 22 m over the ground.

**Night lamps (game/weather.js).** "The civilian cars, like when they actually come close to you, do they still have their
lights on? Because they need lights on in the dark." They did not -- no car had any. The head and tail lamp glows were placed
from the car's mesh's bounds, and since the cars became imported models (a group, no geometry of its own) that found nothing,
so it drew none: on the city at night at five stars, 0 lamp points. Now the bounds come from the model's meshes, and the lamps
go to the 120 cars nearest the camera, not the first 31 in the list (with forty police about, 8 of the 19 cars within 150 m were
past that cut). After: 138 head lamps, all 17 cars within 150 m lit, every head lamp ahead of its car.

### Typing `six` works in multiplayer (2026-12-06)

"When you type in 6 on the keyboard to get to [wanted] level 6, it should work in multiplayer." It said NO LOCKDOWN IN
MULTIPLAYER. Now `six` is asked of the host like the other levels (a police player's request goes as the `heat` event, want 6),
and the host starts the lockdown even with other people in the game -- typed only; on its own (three minutes at five stars) it
still never starts with others in the game (Lockdown._allowed). The world update carries it (`L`), so a police player's screen
gets the sixth star, the red edge and the LOCKDOWN banner too. Tried with two tabs over `?net=local`: `six` typed in the police
tab, the host went to the lockdown (25 units, six stars) and the police tab showed six stars and the red edge.

### The radio: Control warns about rams, air support says where you are, lines a person would say; snow in multiplayer (2026-12-06)

"I kind of want the commentary to be like ... control says all units be advised, subject is driving dangerously and ramming
patrol units." A few seconds after a unit says it has been rammed (and only once it has said so: counted from every knock, a
first try had Control warning at 20 s with the first ram called at 32 s), Control: "All units be advised, subject is driving
dangerously and ramming patrol units." Not oftener than every 90 s; the next one is "still ramming" / "several patrol units".

"The helicopter ... I think it should give updates of where my position is occasionally." It said where you were at most every
30 s, as a routine line that only goes into real quiet on the net, and its lock call was marked as said even when a busy net
had stopped it. tests/radiotalk.js (city, four stars, helicopter overhead, a ghost driven round 150 s of roads): before, a run
with the car 51 s in the light had no air support line at all; after, with it 121-131 s in the light, a position call every
20-36 s (5-6 a run): "India 99, suspect now westbound on Tenth Street." And when it loses the light for 3 s: "lost them, last
seen ...".

"Some of the things they say aren't ... really bad English ... all units, vehicle, dangerously ... they don't sound like a real
person would say that." The worst was the call that starts a chase: one sentence with the reason dropped in -- "Control, all
units, vehicle driving dangerously. Respond.", "Control, any units, a vehicle a hit and run.", "report of a vehicle a request
from the control room". Each reason has its own two sentences now (heat.js CHASE_CALLS; tools/voice/lines.py reads any
`const ...CALLS =`). And sixteen others reworded: "speeds 90" is "doing 90", "rammed, car's badly damaged" is "they've rammed
us, ...", "van the wrong way" is "van coming the wrong way", "earlier's suspect", "the parked car damage", "camera hit",
"gone under", "I've got one failed to stop ...", and so on. The voice pack recorded again (VERSION 14); every new line plans
to recorded clips.

"Snow doesn't work on multiplayer. It shows rain." It was sent as rain, on purpose then, as the server only knew rain. The server
keeps snow now (Room.Snow, `snow=1`), and the joiners get it; rain is still sent too, for a server from before.

### The radio, more like GTA: unit counts, the car's description, named areas (2026-12-06)

Asked for, from a list of GTA 6 / NFS Heat ideas: "1, 2, 3. Yeah, do that."

1. **How many are on it.** Six seconds after the chase starts and after every star, Control: "nine units responding", "twelve
   units now in the pursuit" (the force's cars not out of action; the number as a word, two to twenty, then "more than twenty").
2. **The description.** Four seconds after the first unit calls primary, Control puts the car out: "suspect vehicle is a blue-grey
   coupe". The description goes by the paint now (it was fixed per car, so a resprayed car was still "a blue-grey coupe"):
   "a red coupe". Seen again in another colour than the one put out: "suspect has changed colour. Look out for a blue coupe."
3. **Named areas** (game/areas.js; each map's `areas`). Ashfield: downtown, the docks, Ashfield Heights, Prospect Hill, East
   Ridge, Southfield Rise, past the ring "the outskirts". Wexbury: the town centre, the lake, its four hills, past the town
   "open country". Haldon: the quarry, the three villages, the four hills. In one for 2.5 s with eyes on, air support (or else
   the primary): "they're entering the docks", "into Haldon St Mary now, southbound". Not oftener than every 25 s, and tried
   again for a few seconds when the net is busy -- a first try marked it said when a busy net had stopped it.

These went out as routine lines at first, which only go into real quiet on the net (the description was never said in a
150 s run); they are ordinary lines now. Measured: tests/radiotalk.js (now with `repaintAt`) "nine units responding" at 12 s,
"twelve units" 11 s after the fourth star; the description, the respray and the area calls checked by driving the commentary
directly. The voice pack recorded again (VERSION 15), with the counts, the colours and each map's area names.

### Witnesses, the search zone, giving up at one or two stars, the news headline (2026-12-06)

Picked from a list of GTA-style ideas: "Okay, 1, 2, 5, but only 1 to level 1 and 1 to level 2. But then you get busted in like
properly. And 6."

1. **Witnesses** (game/crashes.js `witnessed`; Game `_civilianSaw`). A red light or dangerous driving with no police about used to
   go unseen. Now a traffic car within 70 m (red light) or 35 m (dangerous driving) with a line of sight phones it in: a toast,
   then after the usual report delay Control: "a caller reports a vehicle going through a red light on Weir Street. Any unit to
   attend." A unit drives to the spot. Still there: ticketed. Gone: the car goes on file as the caller saw it, and a unit that
   later spots it says "Vehicle matching the caller's description" and chases it for running a red light / driving
   dangerously. One every 40 s at most. Measured, city, the car held still: called in at 17 s, unit there at 32 s, ticket at
   42 s, no stars. Left to drive off (366 m away when the unit got there): "Driver's left. I've got a description", on file.
2. **The search zone** on the minimap (hud.js): while they have lost you, a dashed circle round the last-known spot,
   `Dispatcher.searchReach` across, flashing red and blue every half second. Out of it is where to be. Checked on the drawn map
   (reach 90 m there).
3. **Giving up** (Q, or the siren button, which reads HAZARDS while you are wanted). Hazards on at one or two stars: the bust
   bar reads GIVING UP, and when it fills you are fined a fifth of your points instead of arrested, the car is taken off file,
   and the chase ends. At three stars and over, or in a lockdown, the daily or as the police, hazards do nothing and you are
   busted as normal. Measured: one star, police at the car in 22 s, 200 of 1000 points fined, heat 0; three stars with hazards,
   busted in 5.1 s.
4. **The news** (`Game._news`). After a chase that reached three stars or lasted 90 s, a BREAKING bar for 9 s: "Driver arrested
   after 10-second police chase through Ashfield", "... escapes police ...", "... gives up ...", "during a lockdown" when it
   was; and top speed, police cars wrecked and stars.

New radio lines recorded (voice VERSION 16); all 1059 sample lines plan to recorded clips (tests/radiovoice.js). allmaps: city,
Wexbury, Haldon and the daily, 0 errors.

### Taking another car; the car and brush icons (2026-12-06)

"Yeah, swap cars to lose them." Then: "they should be as strong as the first car you ever made ... and I think they should be as
slow and can handle like the Land Rover. And I think it shouldn't be instant that they swap over ... 5 or even longer ... a white
paintbrush and a white like little car symbol, but with red when around them when they recognise the colour and the car you're in
... if the police see you switch, then like they should then know the colour and the type of your car again."

- **Taking it** (game/steal.js). Stopped (under 1.5 m/s) within 6.5 m of a traffic car that has stopped too: F, LB on a pad, or the
  TAKE CAR button on a phone. Six seconds with a bar (TAKING THE CAR); its driver sits on the brake; move 2.5 m or let the car go
  and it is off. Your own car stays where you left it, on the handbrake, until you are 300 m off and nobody can see it (two at
  most). R puts you back in your own car. Not as the police, in the daily or the runner, or on a multiplayer guest (the traffic
  is the host's). The "F · TAKE THIS CAR" hint shows the first three times only: at the lights there is always a car beside you.
- **The car** (vehicles.js stolenSpec): its own body, wheels and ride height, the Badger's engine, gearing, grip and weight, and
  the Runner's health. Measured from standstill, 10 s flat out: Badger 29.5 m/s, 163 m, 60 mph in 8.8 s; stolen hatchback 29.4
  m/s, 162 m, 8.8 s; stolen SUV 29.5, 164 m, 8.8 s; Runner 37.1, 213 m, 6.1 s. Durability 3.2, the Runner's (a traffic car's
  own is 11 and never disabled).
- **What the police know** (known.js). In a chase the force remembers the car it has seen you in: kind and colour, a traffic car's
  colour being its own. In a car they have not seen you in, a unit has to have you in sight within 30 m for 3 s in all, or see you
  going over 60 mph, before it knows it is you (Dispatcher RECOGNISE_*); the helicopter cannot tell one car from another. Then:
  "Eyes on the suspect, they're in a different car now", and that car goes on file. Seen at the swap at any time in the six
  seconds: they know the new car at once ("suspect has switched vehicles"), and at no stars it is a chase for stealing a car.
- **The icons** by the stars: a white car and a white paintbrush, ringed red while the police know your car's kind / its colour.
  Shown while wanted or with a car on file. They replace the single red car. A respray changes the brush only.

Measured with tests/steal.js on Ashfield: two stars, seen in the Runner, both red; hidden swap into an SUV, both white, heat
held at 2; a unit 20 m behind knew it 3.03 s later, both red, the SUV on file. Seen swap at no stars: one star, "a vehicle has
just been stolen in front of a patrol unit", both red. Restart: back in the Runner, the old car gone.

Not done: in multiplayer the other machines draw a host's taken car in its model's default colour (only a respray index goes over
the wire).

### Taken cars, second go: on top of the hills, rams count, F back into yours, a stolen-car report, how you drive gives you away; toasts and bars (2026-12-06)

What the player found driving one: "I just went inside the map ... It just seems to go through the map quite a lot, through the
ground." "If I've stolen a car, if I just hit a police car, it doesn't care ... it was chasing another vehicle ... I was ramming
it." "You shouldn't have to press R to get back in your own vehicle. It just should be F. And if you're near your vehicle, it
takes priority." "I hit a civilian car and then stole their vehicle, and then the police car came and said taking their
information. Makes no sense. It should be more like with reports of a stolen vehicle."

- **Through the ground.** stolenSpec kept the traffic flag, and a traffic car's body does not meet the hills (physics/vehicle.js:
  traffic stays on its roads). Jumping onto five hillsides on Haldon at 22 m/s from 6 m up: before, 120 frames under the ground,
  down to 6.3 m, three of five landings ending under it; now 17 frames, at most 5 cm, none (the Badger: 8 frames, 6 cm).
- **Rams.** Hitting a police car in a car they do not know is you, at once; one busy with a fleeing civilian drops it and joins
  the force on you (suspects.free). Measured: rammed, both icons red at once.
- **F back in.** Your own car stays put however far you go; F beside it (or a car you took and left) gets you back in, in 1.5
  s, and comes before any traffic car. The phone's button reads GET IN.
- **The stolen-car report.** Taking a car the police did not see you take: 15-30 s later, "a vehicle has been reported stolen
  on Bellamy Road", and it goes on file (reason 'stolen'): a patrol that sees it comes for a look ("Vehicle matching the stolen
  car"). Taking a car ends any crash you were in, so no insurance details for a driver who has gone, and the car you hit can be
  taken. In a chase the report is on file for after, not a giveaway.
- **How you drive.** "If you act very much like a normal civilian vehicle and be very slow ... they're less likely to recognise
  you ... I think they should still be able to recognise you, otherwise it feels a little bit too easy ... shoot past them
  relatively fast and kind of driving a bit off the road and a bit weird ... they engage pursuit of you most of the time."
  A unit with you in sight within 70 m (fully within 20) builds a look at 0.08 a second driving like traffic, up to 2 a second
  flat out (30 to 60 mph), on grass (0.6 of that), sliding (0.8), or just after hitting something (all of it); 3 of look and it is
  you. Measured: stopped 15 m from a unit for 10 s, 0.8 of 3, still unknown; 12 s stopped right by one, still unknown; then
  carried past at 100 km/h, known 1.1 s later.
- **Toasts.** "I don't really like the little black writing ... a little bit more modern ... caches up for a little bit longer."
  Frosted glass, a coloured bar (blue; red when the police know something; green), sentence case, a plain sans font; 3.2 s, up to
  5.5 for a long one (was 1.6). Gone: "you hit a car, stop right by it" and "you hit a parked car": "It's only stuff that you really
  need to know".
- **Bars that stayed up.** The ticket / insurance / taking-a-car bar was only ever hidden by the crash code, which stops the
  moment you are wanted, so one up then stayed up. The HUD now hides it 250 ms after it was last drawn, whoever drew it. The
  busted bar goes 0.8 s after you are no longer pinned; the arrest clock underneath is as it was (drains at 2.2x), so five stars
  is no easier.

Left as it was: a respray. "Kind of what I said with the appearance of the car kind of goes for the same thing with the
respraying ... But I think if you respray paint the car, no ... I don't know." Respraying is at no stars only, so it never meets
the in-chase look; a resprayed car is simply not the one on file.

Voice VERSION 18; 1095 of 1095 sample lines plan to recorded clips. allmaps city, Wexbury, Haldon and the daily: 0 errors.

### On the pavement: a chase from nothing, and a respray found out (2026-12-07)

What the player found: "When I stole a civilian car ... and then I lost them, and I respray painted it. And they obviously kind of
recognised the car, but they didn't really recognise the colour ... It took quite a lot to like make them actually go in pursuit.
... You have to stay on the road. Then you go onto the pavement ... the entire car is driving on the pavement, and kind of is
knocking over any lampposts, and they're searching for you. And in that scenario ... make them resume pursuit."

- **The pavement.** All grounded wheels on paved ground, at least three (Vehicle.onPavement), above 3 m/s for 0.8 s; or a street
  prop knocked down in the last 2.5 s. At no stars, with a unit that sees you within 90 m, that is a chase: "a car is being driven
  along the pavement". Two wheels up the kerb is not.
- **Game.wild** is now the one measure of driving like the getaway car, used by both the look at a stranger (Dispatcher) and the
  respray: speed over 30 mph, grass, a slide, the pavement (0.9), a prop or a crash just now (1).
- **A respray, half known.** The kind on file in another colour, in a chase below the level on file: driven wild in their sight for
  2 s it is the car on file again ("Confirmed, that's the stolen vehicle"), back up to that level. Driven quietly with a unit on
  your tail it gets there too, at a quarter of the rate (8 s, as for a full match). Off the pavement and calm at no stars, it
  passes.

Measured with tests/wild.js (three seeds' worth of pavement; seed 23 finds none):

| | seed 7 | seed 11 | seed 3 |
|---|---|---|---|
| Whole car on the pavement, unit on the road 25 m back: chase after | 0.97 s | 0.83 s | 0.83 s |
| The same, every unit 400 m off | none | none | none |
| Two wheels on the kerb | none | none | none |
| Into a lamp post, unit 30 m back | 0.7 s | 0.7 s | 0.7 s |
| Stolen, lost, report in, resprayed, then the pavement: chase / back to 2 stars | 0.93 / 2.93 s | 0.83 / 2.83 s | 0.83 / 2.83 s |
| Resprayed, in a one-star chase, quiet on the road, unit 20 m back: back to 2 | - | - | 7.57 s |
| Taken unseen in a chase, 8 s quiet on the road 35 m from a unit | look 0.44 of 3 | 0.44 | 0.44 |
| ... then onto the pavement: known after | 3.5 s | 3.8 s | 3.53 s |

Found on the way:
- With the unit straight behind you on the pavement it often never saw you: street trees between. That is the game working; the
  rig puts it on the road alongside.
- Before the quiet-in-a-chase rate, a resprayed car that left the pavement in a one-star chase was never confirmed (seed 11:
  chase after 6 s, never back to 2 stars). Now 7.57 s.

Voice VERSION 19; 1101 of 1101 sample lines plan to recorded clips. allmaps city, Wexbury, Haldon and the daily: 0 errors.

### Wexbury's bridge wall across its own road (2026-12-07)

"One of the bridges that goes over the river ... it actually blocks the edges of it, blocks the actual road and affects police
stuff and there's traffic a lot." The first river bridge (at about -255, 540) is a straight deck, widened to 14 m each side for a
road that bends on it. At both ends the road bends off the deck at the ramp's foot, and the parapet ran on straight, across the
road: 20 m of wall stood on tarmac. Each parapet is now built in pieces and left open where it would stand on any road, plus a
piece either side (a wall ends at a junction); the other two spans had none on a road and are unchanged.

Measured, old walls then new, from a fresh page each: a car driven along the road into each end at 12 m/s stopped dead in 3 of
4 runs, then 0 of 4. Traffic for 150 s with the player parked 40 m off: 27 cars and units by the bridge, 13 stuck there at the
end (two against the wall for all 121 s, queues behind at both ends); with the gaps, 26 by, none stuck. allmaps city, Wexbury,
Haldon and the daily: 0 errors. The road graph is not touched, so the daily's route does not move.

### Getaway jobs, coins and a shop; a civilian that gave up stays put (2026-12-07)

"I really like the sound of getaway jobs ... they should spawn occasionally, not in multiplayer ... on the map, so flashing thing
... You go there and you have to press ... a button ... you pick up someone and you instantly get like a pretty high wanted level
... sometimes level 6 ... any wanted level apart from 1 and 2. And ... drive across the other end of the map. And not get captured."

- **Jobs** (game/jobs.js). The first comes 75-150 s into a run, the next 3-6 minutes after one is over, and only with no stars.
  A gold beam over the kerb and a flashing gold marker with a person on the map (pinned to the edge, pointing, when far), and a
  line under the top-left panel: where, how far, how long it stands (150 s). Stopped there, F (PICK UP on a phone; it comes before
  taking a car); 2 s later they are in, and the police know the car: 3 stars 40%, 4 33%, 5 20%, the lockdown 7%. They will not get
  in with the police already after you. The drop-off is the furthest of 700 road spots tried: green, a flag. Stopped in it 2 s:
  paid, 150 / 250 / 400 / 700 coins by those stars, and the chase goes on. Busted, nothing. Not in multiplayer, the daily, the
  open world, chasing the computer or as the police. New radio call, "a wanted person has just been collected by a waiting car".
- **Coins** (game/coins.js): jobs, and getting away, 5 x stars squared (5 to 125), a lockdown 300. None for stars you typed.
- **The shop** (game/cosmetics.js), from the menu: "a reward system that doesn't involve upgrading your car ... a whole menu for
  cosmetics ... spoilers ... make sure it's pretty hard to get these things." Looks only, nothing that drives differently. Lip
  spoiler 900, ducktail 1,800, GT wing 3,500; underglow in blue, green, pink or purple 1,500; roof scoop 1,000, light pod 1,200;
  bonnet scoop 1,100. One per place, kept once bought, fitted or taken off there. On your own three cars, placed from each body's
  own shape (its back, roof and bonnet found from the mesh). The roof's middle is not its top: a pod put there floated over the
  Runner's windscreen, so it sits at the roof's highest point. Others in a multiplayer game do not see them.

Measured (tests/jobs.js and by hand on the city): 13 pickups, all on the road, 272-650 m from you; drop-offs 1,420-2,267 m on;
stars 3 x5, 4 x4, 5 x3, lockdown x1. Wanted at the pickup: refused. Delivered at 4 stars: +250, still wanted. Busted on the way:
failed, the marker gone. F in live play picks up. A pickup found on the city, Wexbury and Haldon; none offered in the daily.

**The civilian that gave up.** "If they don't instantly get busted, they just start reversing. They just reverse for ages, really
fast." A fleeing civilian that lost its nerve held the brake, and held at a standstill the brake is reverse in this game: left
alone it went 126 m backwards at up to 63 km/h. It brakes only while still rolling forwards now, handbrake otherwise: 0 m left
alone, 6.6 m after a 5 m/s shove backwards (tests/gaveup.js).

Voice VERSION 20; 1107 of 1107 sample lines plan to recorded clips. allmaps city, Wexbury, Haldon and the daily: 0 errors.

### Witnesses, parked alarms, police that wreck, app-only coins, more looks (2026-12-07)

- **Red lights.** "If you run a red light, I think they need to only call like 30% of the time." A red light at no stars is
  called in 30% of the time (RED_CALL), by a patrol or a driver; speeding past them, a hit or a theft still every time. A driver's
  call no longer sends a car to speak to you: "it should just be that the details of my vehicle get passed on to the police. They
  don't need to go to speak to the driver." Your car goes on file and that is all.
- **Stolen-car reports.** "I take a civilian vehicle, it's kind of pointless. Because then a police car will be like, oh, we've
  got a reported stolen vehicle." A taken car goes on file 60% of the time; with the police already after you, 25% ("they're busy
  searching and they think it's a different person"), and the rest are dropped without a word on the radio.
- **Parked car alarms going off by themselves.** They were: a parked car woken on a slope crept down it at 1-6 cm/s, jittering on
  the ground, never slept again, and past 0.15 m its alarm went. Standing still 60 s on the city: 34 alarms, the nearest car
  56-930 m away. Now a parked car slower than 0.3 m/s with no car within 9 m has its handbrake on and goes back to sleep, and an
  alarm needs a car within 9 m in the last 3 s: 0 alarms, 0 cars awake, 0 moved. Driven into one at 4 m/s: alarm.
- **Police that wreck.** "The interceptors should have a bit less health ... The SUVs should have quite a lot of health, but I
  think the old interceptors should have, say, a little bit more health ... maybe not hitting civilian cars less so, unless
  obviously they're in pursuit of the civilian car, and hitting buildings, keep them like at the current strongness." Hits from
  the car being chased (you, or a civilian they are after) count from 1.6 m/s of change instead of 2.6 and cost 1.6 times as
  much; walls and other cars as before. Interceptor durability x0.85 to x0.7, cruiser x1 to x1.15, SUV x1.5 kept.
  tests/policewreck.js, rams at 60 km/h from behind to wreck a standing car, before / after: patrol 6 / 4, cruiser 7 / 4,
  interceptor 6 / 3, unmarked 6 / 3, SUV more than 12 (no damage at all: under the knock threshold) / 7.
- **The wreck.** "If you like smash into one at high speed, you wreck it. I'd like it almost kind of like it kind of slides to the
  side, and it might flip. It might like spin and flip a few times." The hit that finishes a police car, from 6 m/s of change
  (full at 16), spins it, rolls it away from the hit and lifts the near wheels; broadside more roll, end-on more spin, and a
  random share each time. Into one a hit from wrecked: from behind at 110 km/h, before 88-130 degrees of turn and 6-9 of roll,
  none over; after 193-209 degrees of spin, 26-85 of roll. Broadside at 100 km/h: 144-207 degrees of roll, the patrol car on its
  roof; at 65 km/h the patrol car over too, the SUV 58 degrees and back down.
- **Giving up is gone.** "Remove being able to give up and like turn on your hazards." No hazards on Q, no HAZARDS button, the
  arrest is an arrest at every level.
- **Hitting a lot of cars.** "If I've hit then like 3 cars, like in the space of say 1 minute, then bump my wanted level up to
  2 ... if I hit 5 more cars, just at any time frame, then just like bump it up to wanted level 3 ... and then just keep it at
  that." Traffic and parked cars you hit at no stars are counted, each once: 3 in 60 s and your car goes on file at two stars, 5
  more at three. Not a chase on the spot; the level they come back to when they know you. On the radio as "the car that hit
  several vehicles". 2 hits then a third 61 s later: still one.
- **Half known is a look, not a chase.** "They weren't actively searching for me. They just knew my description, so they
  shouldn't have just instantly seen me on the pavement and just gone, that's him. They should have flashed their lights and
  said, you know, we might have the subject and have a good look at me." At no stars, in the kind of car on file, a unit that
  sees you on the pavement or through a red light comes for a look (lights, "might have the vehicle ...") instead of starting a
  chase; in another colour from the one on file the look is twice as long (5 s within 10 m). Measured: a unit 14 m behind,
  file at three stars in another colour: known after 5.0 s, three stars. tests/wild.js's respray-then-pavement now ends in that
  look rather than an instant chase.
- **A new game cleared the pavement clock.** It did not: driving on the pavement, then R, and the next run began with a chase.
- **Coins only in the app.** "You can only actually get cosmetics and coins if you have the app ... But make sure people that
  don't have the app can still see the cosmetics." In a browser tab nothing is earned (the escape and the delivery say how many
  coins it would be in the app) and nothing can be bought; the shop opens, LOOK ONLY. Installed (standalone or fullscreen
  display), as before.
- **The shop.** A turning picture of your car at the top, on its own wheels, showing whatever is picked; picking no longer buys
  it: one big button under the picture buys, fits or takes off. New: red, orange and white underglow; roof rack; bonnet vents; a
  new FRONT (splitter, chrome bull bar) and SIDES (side skirts, racing stripes laid along the body's own top line and off the
  glass). The underglow sat 0.12 m under the body's bottom, and the Runner's sills are 6 cm off the road: it was under the
  tarmac. It is on the ground where the wheels stand now.
- **Seen in multiplayer** (later the same day). "Make other players see my cosmetics in multiplayer." What you have fitted goes
  with your car's packets as one number, a bit per item (cosmetics.js looksMask, net/session.js packCar's 19th field), and the
  other games dress your car with it when it changes; the relay passes it through untouched. On your own three cars only, not a
  car you took or a police car. Checked by packing the Runner with a wing, pink underglow, bull bar and stripes (mask 327716),
  unpacking it from JSON onto a remote Runner: 4 parts on it; mask 0 takes them off. Not tried across two real machines.
  allmaps city, Wexbury, Haldon and the daily: 0 errors.

Voice VERSION 21. allmaps city, Wexbury, Haldon and the daily (Wexbury): 0 errors.

### A car you took: known up close, by the helicopter, and a swap they watch (2026-12-09)

"There's still a few issues with like the get in the car ... and then never seeing you." Three, each put to the player and said yes:

- **Up close.** A police car parked 7 m from you, in sight, took 37.5 s to work out it was you in a car you took mid-chase
  (sitting still), and the game said they had lost you all that time. Within 10 m the calm look now fills at 0.43 a second, down
  to the old 0.08 by 20 m; driving wild is as quick as before. Measured, sitting still, the unit held in front: 7 m 7.0 s (was
  37.5), 15 m 11.7 s; 30 m and further as before.
- **The helicopter.** It could never tell a car you took from any other. Driven like the getaway car (Game.wild over 0.5) while it
  has you in sight, it builds a look at twice that a second: wild 1, known in 1.5 s; 0.6, 2.5 s; calm, still never (15 s run).
  On the radio as India 99.
- **A swap they watch.** In a taken car they had not worked out yet, `seen` never came (they were looking for the other car), so
  taking another car in front of a police car counted as unseen. A unit with you in sight, or air support overhead, counts now:
  watched from 15 m, they know the new car at once; with nobody about, it is still a car they do not know.

allmaps city, Wexbury, Haldon and the daily (Haldon): 0 errors.

### More on cars they know: two cars on file, report levels, a watched respray, a crash after a swap (2026-12-09)

Four more, each put to the player and said yes:

- **Two cars.** "The police only remember one car ... get back in your own car: your own car is wiped from their records." The
  file is now a list (KnownCar.files, up to 4, oldest dropped); `file` is the record for the car you are in. Measured: own car
  on file at 4, taken hatchback chased at 2: both kept, back in your own car it is 4 and recognisable.
- **Report level.** A stolen or crash report on a car they never chased you in took the old level: wanted at 5 earlier, a stolen
  car went on file at 5. Now only the same car keeps its level (KnownCar.recordFor). Measured: stolen estate 1, hit-and-run
  civ SUV 1, a report on your own car on file at 4 stays 4.
- **Respray.** Resprayed while the car come to look at you can see you: the new colour goes on file beside the old at its level,
  the look goes on. Measured: watched, stop kept, both colours on file at 3, recognisable; unwatched, as before, not.
- **Hit and swap.** Taking another car ended every crash. Now each goes on as if you had driven off (Crashes.leftBehind): a car
  you hit reports a hit and run of your old car. Measured: stopped, reporting, a unit sent, at the scene at 36 s, your old car
  on file at 1.

allmaps city, Wexbury, Haldon and the daily (Haldon): 0 errors.

### Police cars die easier to a fast hit; each car its own engine; a new crash sound (2026-12-10)

"I want you to make the police cars even weaker. Not the police van or SUV. But ... if we're going really fast and I hit them, then
I want them to die. A bit easier. ... I think each car should have an individual sound of the engine ... And also make the crash
sound much better, because like the sound at the moment when you hit something is terrible."

- **Fast hits.** A hit from the car being chased on a patrol, cruiser, interceptor or unmarked (spec.fastHit) costs more from
  9 m/s of change, up to 1.8 times at 14. tests/policewreck.js, rams to wreck: 110 km/h patrol, cruiser, interceptor, unmarked
  2 → 1, SUV 4 → 4; 60 km/h (about 7.8 m/s) unchanged at 4, 4, 3, 3.
- **Engines.** ENGINE_VOICES in game/audio.js: per car, pulses a revolution (a four 2, the van's five 2.5, a six 3, a V8 4, the
  Stiletto's V12 6), one of three waveforms (V, inline buzz, diesel clatter), and how bright, raspy, deep, lumpy and whiny it is.
  A car you took keeps its kind's voice. Checked that each car picks its own; not listened to.
- **Crash.** All noise now: a low burst with a short drop under it, 8–54 tiny grains of crumpling metal, a clang through narrow
  inharmonic bands, and on hard hits a glass hiss, falling shards and late debris, into a soft clip. Rendered offline: strength
  0.15 peak 0.21, 111 ms; 0.5 peak 0.39, 405 ms; 1 peak 0.78, 1.1 s. `window.__oldCrash = true` still plays the first one.

allmaps city, Wexbury, Haldon and the daily (Haldon): 0 errors.

### The hit sound is a recording (2026-12-10)

"Can you change the hit sound? It's awful. It's even worse." Three synthesised crashes in a row were called terrible, so a hit now
plays qubodup's "Crash Collision" (OpenGameArt, CC0, own recordings, made for racing games; 0.58 s), resources/sounds/
opengameart-qubodup-crash.ogg. How hard sets the level, how much of it plays, how bright (a lowpass from 900 Hz up) and the pitch
(a hard one a little slower, so heavier), with a low thump under the harder ones. Rendered offline: strength 0.1 peak 0.11, 160 ms;
0.5 peak 0.58, 315 ms; 1 under 1.0, 398 ms. `window.__synthCrash = true` plays the synthesised one; `__oldCrash` the first.

allmaps city, Wexbury, Haldon and the daily (Haldon): 0 errors.

### Calls, rams, the pavement and swapping details (2026-12-10)

- **Speeding past a driver.** "Am I right that even if I just like speed in front of a civilian car, they will call the police? ...
  that's like too much." It was every time: 30 fast passes (30 m/s, 20 m behind a traffic car) tried 45 calls. Now each driver
  decides once (DANGER_CALL 0.06): 4 of 30 passes, on top of the 40 s between witness calls.
- **A police car that rams you.** "They just like ram me, and then it counts as me ramming them ... They should just detect that they
  initiated the ram ... and they just carry on ... And don't say anything." The velocity of each car just before a hit is kept
  (Vehicle.hitBefore); a unit not chasing you (no stars, or after someone else) closing 1.5 m/s faster on you than you on it did the
  ramming: nothing happens, and for 3 s your being knocked sideways is not "driving dangerously" either (the first try still
  gave a star for that). Measured, a unit into you broadside at 8, 14 and 20 m/s: 0 stars each; you into a standing one at 14: 1.
- **The pavement.** "They went into pursuit with me because I went on the pavement ... only if they're actually actively searching
  for me ... Not if I just go on the pavement, or even if they have a criminal profile on me." At no stars, the pavement in front
  of a unit no longer does anything (5 s on it, seen: 0 stars, no look). Searching after a chase in a car they half know, it still
  counts as driving like the getaway car. Knocking down street furniture in front of them still does.
- **Swapping details, then hit again.** "You exchange insurance information, but then instantly it will hit you again because it
  tries to move off ... and it just over and over again repeats." A car whose crash is over cannot start another for 10 s. Pushed
  into it the whole time after: the next crash at 10.0 s.

allmaps city, Wexbury, Haldon and the daily (Haldon): 0 errors.

### Respray and change your looks anywhere; the looks count (2026-12-10)

"How is it even possible to lose that car symbol? ... you should be able to respray paint and also use the cosmetics at any time.
Basically, if you change to a different cosmetic ... then they won't know what your car looks like either ... Make it nice and
small, not too intrusive, just like the respray paint thing ... Only of the cosmetics you own though ... underglow shouldn't count
because the police wouldn't notice underglow ... But like roof lights, most stuff counts."

- **Anywhere.** The respray and a new LOOKS button under it show whenever you are stopped with no stars, in your own car
  (Game.canRestyle); it was the garage bay only. Not in a chase (five stars no easier), the daily, a police car or the helicopter.
- **LOOKS.** Tapped, it opens what you own; tap one to fit it, a fitted one to take it off (Game.restyle). Your own cars only.
- **They count.** What is fitted, underglow left out, is part of your car's colour to the police (cosmetics visibleKey,
  Vehicle.looksKey, known.js colourOf). Measured, own car on file: blue underglow on, still known; light pod on, not known; off
  again, known (it is the car on file). Changed while the car come to look at you can see you: the new look goes on file
  beside the old and the look goes on, as with a respray.

allmaps city, Wexbury, Haldon and the daily (Haldon): 0 errors.

### Respray at the garage only, at any stars; coasting; hedges; the arrest speed (2026-12-10)

- **Respray: the garage, but in a chase too.** "I shouldn't be able to respray paint my car anywhere. It should be, I have to be in
  the garage, but I can be in any like stage of a pursuit." The respray shows stopped in a garage bay (Game.canRespray), at any
  stars; the LOOKS stay wherever you are stopped with none. In a chase it works like an unseen swap: done out of their sight, you
  are in a car they have not seen (known.js disguised) and a unit has to have a proper look again; done while they can see you
  (seen, a unit looking, or the helicopter), they know the new colour at once. Measured in the city bay at 3 stars: allowed;
  at the start place, stopped: not allowed and no RESPRAY button; seen → not disguised, unseen → disguised.
- **Coasting.** "When I let go and don't touch anything, I think the car rolls for too long ... If it goes downhill, then it
  should." Off every pedal, the car you drive slows LIFT_DRAG m/s/s faster (Vehicle._liftOff), none of it on a downhill of 6% or
  more. Not the AI's cars. `tests/coast.js`, Ashfield start, Runner from 60 km/h, a fresh page each: before, 40 km/h at 8.0 s and
  still over 20 km/h at 186 m (17 s, where it met something); 1.5, stopped in 13.5 s / 103 m (20 km/h at 8.0 s); **2.5**, stopped
  in 9.8 s / 75 m (40 at 2.6 s, 20 at 5.8 s). Not measured on a slope.
- **Hedges.** "When I hit a hedge, it makes that sound. I don't think it should almost make any sound." Going into one still
  shakes the camera but plays a short quiet rustle of leaves (Audio.rustle, peak gain 0.03) instead of the crash.
- **Tyre lights gone.** "The little symbols ... like the state of your wheels ... I think they're kind of bad. I want you to get
  rid of that." Off the dashboard; nothing in their place yet.
- **The arrest speed.** "At higher levels ... you have to be going even more than 3 miles an hour to not get busted ... like 5 miles
  an hour. I don't like that." It was 10 km/h from two stars (the crawl rule above); it is 3 km/h at every level again
  (`window.__oldCrawl` for how it was). And it is how fast the car moves, not its wheels: "I'm being pushed by a police car ... at
  like 20 ... but because I'm going sideways, my wheels are actually going less than 1 mile an hour, so then it counts as busting
  me." Shoved sideways at 20 km/h with the wheels near still: no longer pinned.

allmaps city, Wexbury, Haldon and the daily (Haldon): 0 errors. `tests/allmaps.js` has `step(n)` for when the page holds its timers back and allOk stalls.

### The looks at the garage too (2026-12-10)

"You should only be able to either spray paint your car ... or change parts at the garage. For some reason ... you can change the
cosmetics wherever you are." LOOKS shows where RESPRAY does: stopped in a garage bay, at any stars (Game.canRestyle is now
canRespray); the shop in the menu as before. Measured, city: at the start place, stopped, neither; in the bay at 2 stars, both.
allmaps city, Wexbury, Haldon and the daily (Haldon): 0 errors.

### Maybe that's the car: patrols sometimes come to look (2026-12-10)

"I drove past one and they didn't care. Like, it should be that sometimes they recognise you, but sometimes they won't, because
they obviously only recognise a bit of you ... they should say, oh, maybe that's the car, and then they'll have another closer
look." And "I respray painted my car, but they still knew what my car looked like."

Not wanted, a patrol that sees you within 40 m (STOP_SPOT) used to come for a look every time in the car on file, and never in the
same kind resprayed or with other parts ("half known is not enough"). Now each unit decides once, for 60 s (SPOT_AGAIN): 65%
(SPOT_FULL) in the car on file, 25% (SPOT_PARTIAL) in the same kind in another colour or parts, and then that look takes twice as
long (PARTIAL_LOOK). Checked in the city with the roll forced, a unit 15 m behind: car on file, roll 0.1 → it comes to look, 0.9 →
it does not; resprayed, 0.2 → it comes, 0.3 → it does not. (`window.__spotRoll` forces the roll.) After a respray the car icon by
the stars stays red, as they still know the model; the brush goes off.

allmaps city, Wexbury, Haldon and the daily (Haldon): 0 errors.

### The number keys when you are the police (2026-12-11)

"When I press 1 to level 5 on the keyboard ... the helicopter is lifted, is actually on its way, but it still remains the 1 to
level ... some of the spawned in units are like interceptors." Being the police on your own, the stars are the suspect's
(Suspects.wanted), but the keys set the player's own heat: nobody's chase, which sent the helicopter and five-star cars after
the police player while the suspect stayed at one. Now they put the suspect the stars show up to that level, never down
(Suspects.raise), with the run's score frozen as before; nothing running, "NO PURSUIT TO RAISE". Measured, city, one suspect at
1, a real 5 pressed: stars 5, own heat 0, no helicopter, and 10 s later all 14 units on it at level 5. No helicopter for a
suspect at five: there never was one.
allmaps city, Wexbury, Haldon and the daily (city): 0 errors.

### Units stay at the search when you are far away; a car you hit as the police pulls over (2026-12-11)

- **The search, far from you.** "When I was really far away from the police ... the only police cars would spawn like on the
  closest road to me, not near the area that they were searching ... all the police cars at the extra area they were searching
  had just despawned." Any unit over 900 m from every player was retired, so a search you had left far behind was emptied, and
  the spawner always put new cars round you. Now, searching, a unit within 450 m (SEARCH_KEEP) of where they lost you is not
  retired for being far, and with you over 350 m (SEARCH_SPAWN_FAR) from it new units go on a road 40-300 m from that point,
  out of sight and no nearer you than before (Game.spawnPoliceAt). `tests/farsearch.js`, city, 3 stars, you put 1,427 m from
  where they lost you, a fresh page each: before, at 10 s all 5 searching units gone (5 retired) and none at the search, by
  30 s 3 near you; after, 6 at the search, 0 near you, 0 retired at 10, 20 and 30 s. `window.__oldSearchSpawn` for how it was.
- **A car you hit as the police.** "If I hit a vehicle when I'm a police car, they don't put their hazards on. They should still
  put their hazards on and pull over ... I don't need to exchange insurance information." A quarter of traffic cars in a crash
  with the police player made off as a hit and run, whoever hit whom. Now only one that drove into you may; one you drove into
  pulls over, hazards on (Suspects._youHitThem: the closing speeds just before, as for a unit ramming you). `tests/policehit.js`,
  city, police side, driving into a stopped car, a fresh page each: before 18 pulled over, 2 ran (of 20); after 20 of 20.
  `window.__oldPoliceHit` for how it was.

allmaps city, Wexbury, Haldon and the daily: 0 errors.

### The search splits up and goes fast (2026-12-11)

"I think they should almost just kind of completely split off into loads of different roads and just zoom off. Maybe not at full
speed, but relatively fast. And kind of just go all over the map, even off-road." Below the lockdown the search now widens 12 m/s
to 1,400 m (SEARCH_GROW, SEARCH_FAR; was 4 m/s to 600), searchers keep at least 150 m apart (SEARCH_APART; was 70, the lockdown
1.8 times that as before), and drive between spots at 30 m/s, about 110 km/h (SEARCH_PACE; was 22). Off-road spots are still picked
three times in four. And the units kept at a far-off search (above) are now those within the search's reach and 150 m, not a flat
450 m: past it, a five-star search was still all retired.

`tests/searchspread.js` (now blind to the hidden car for good: a unit put on near it saw it, the chase moved there and the whole
search was retired, which read as no units), Wexbury, five stars, a fresh page each, 60 s after losing you: before (`window.
__slowSearch`) median 150 m from where they lost you, 90th percentile 244, 12 100 m squares with a unit in; after, median 388,
90th 647, 13 squares.

allmaps city, Wexbury, Haldon and the daily: 0 errors.

### A pursuit far from you, as the police: measured, nothing found (2026-12-11)

"If I'm the police car in single player and I'm just like the other side of the map and there's a pursuit. I think there might be
spawning issues there." `tests/farpursuit.js`: police side, a suspect set off, then you put 1.2-1.6 km away; its own units
counted every 10-15 s, and every spawn asked for near it. City, level 4: 9-10 units on it, 7-10 of them within 300 m, 13 spawns
210-283 m from it, none refused, until it gave up and pulled over at 50 s. Haldon, level 5: 11 then 14 units, 7 spawns 353-522 m
from it (further than in town: the band is the same, the roads are sparser), none refused, caught at 50 s. No fix made; what is
left to look at is two pursuits at once at high levels, where 14 units each and the patrol round you can meet the board's limit
on cars (Game.carCount), and spawns are then refused by design.

### More likely to notice you, and again while you stay close (2026-12-11)

"I got into a civilian car, was in a pursuit. Then they fully lost me. We spray painted the car ... I went next to 4 consecutive
police cars, and they just didn't care. I followed one for ages, and it just had no idea it was me ... if they pass me normal
distance, then occasionally ... sort of 50-50 chance that they might or might not notice me." At 25% a unit for the same kind
resprayed, four in a row all passing on was a one-in-three; and a unit that had said no did not think again for a minute however
close you sat. Now 50% for the same kind in another colour or parts (SPOT_PARTIAL), 75% for the car on file (SPOT_FULL), and within
15 m (SPOT_CLOSE) a unit that said no thinks again every 8 s (SPOT_CLOSE_AGAIN). Checked in the city, resprayed, a unit held 11 m
behind: the roll forced to no, then to yes from 2 s on: no look until 8 s, then it came to look.
allmaps city, Wexbury, Haldon and the daily (city): 0 errors.

### Damage by where it is, and a compass where the tyre lights were (2026-12-11)

"If you have damage to one of the sides of your car, then the steering is a bit off ... a bit wobbly ... if you head on, and the
front of your car is kind of crushed, then ... the engine should be sort of a bit more spluttery ... slowed down top speed ...
occasionally it splutters a bit. Because I still want it to be punishment for the damage." On the car you drive, damage no longer
takes power away overall (`window.__oldDamage` for how it was). Each hit's share goes to the front, back or a side by which way it
pushed the car (Vehicle.zoneDamage); the garage mends them all. A crushed front holds the top speed to 75% down to 45% of what top
gear makes at the redline (FRONT_TOP), and cuts the engine out for 0.25-0.6 s up to 0.25 times a second (SPLUTTER_*). A damaged
side pulls the steering towards it and wobbles it, above 15 km/h (SIDE_PULL 0.012, SIDE_WOBBLE 0.02 rad at full damage). Tried
first: the limiter lowered (the gearbox never reached it to change up: 35 km/h top at 60% front) and doubled drag (2 km/h off:
these cars never reach the top that drag sets); the pull at 0.05 rad was 34 degrees off line in 4 s at 30%.

`tests/zonedamage.js`, Haldon's longest road, kept on it: full throttle 25 s, no damage, top 149 km/h; 30% front 137, 3 splutters;
60% front 102, 4 splutters, 88 at 10 s; 60% on a side 127, none. The old model at 60%: 45 km/h at 10 s, 123 top. Wheel held
straight at 60 km/h for 4 s: no damage 0 degrees; 30% left 6 degrees, 4 m off line; 60% left 15 degrees, 10 m; 60% right 5 degrees.

"I do like the idea of a compass ... just telling you northeast ... I can tell where the repair station is ... on the map, but maybe
I can't tell how far away it is." Under the gear: the way you face (N, NE ... ) and the nearest garage's distance.
allmaps city, Wexbury, Haldon and the daily: 0 errors.

### Hospitals, fire stations, no car park, and tap the map for a route (2026-12-11)

"The multi-storey car park on the American map, it's kind of bad. Like the police don't know how to get up it ... I think you can
just get rid of it, actually." Not built any more (`sessionStorage pc.carpark = 1` or `window.__carPark` puts it back). Its block is
still kept, so no alleys or towers move onto it: it was never in the road graph, and today's Air Rescue sites came out the same
with it gone and the new buildings in ([[390,729],[1015,299],[1147,1007]] before and after, measured on a copy of the last commit).

"On every map, I want you to put a hospital ... a nice large one. And make sure it's all connected up ... marked on the map as a
hospital." And "a fire station as well. Detailed ... displayed on the map, a bit like the repair station. Maybe have a fire helmet
hat as the symbol." game/landmarks.js. Each found as the garage's lot is (garage.js searchLot, now shared; the garages' own places
checked unchanged): a lot beside a straight road, clear and level, the road past its front, driven onto off the road. The hospital:
a seven-storey white block with bands of glass, a ten-storey tower with the red cross, the emergency department with its canopy
over the ambulance bay, parking, a blue H by the road, and a helipad on the ground. The fire station: red brick, three bays with
roll-up doors and an apron to the road, a hose tower, a flagpole. Ashfield City's hospital is set on the old car park's block
(maps.js hospitalAt: downtown's roads are 65-85 m between junctions, too short for the search); the garages keep off that block,
or the first one moved onto it. Wexbury: hospital on Chapel Street, fire station on Fairfield Road. Haldon: the A396 and the B3212.
On the minimap a blue H and a red square with a helmet; opened up, named, with the garages.

Air Rescue from 12 December lands its casualty at the hospital's pad: "with the daily challenge, the hospital just stays where it
is ... go to the hospital." The first two landings are the day's as before; earlier days keep their own third.

"You can click on the map ... and it enlarges it, and you can click anywhere on the map and it will set a route ... using the roads
... if you want to click out, you just click anywhere else on the screen ... and then click the marker again to get rid of it ...
it shouldn't be visualized on the road ... just on the map." Tapping the opened map now sets a destination (on a place's icon, that
place); a purple line along the roads from the police's own routing, worked out again every 1.5 s; tap the pin to clear it; "YOU
HAVE ARRIVED" within 30 m. Dragging still moves the map; a tap off it still closes it, keeping the route. Checked: route along the
roads on Wexbury, the fire station's icon snaps to it, pin tap clears, off-map tap closes, arrival.
allmaps city, Wexbury, Haldon and the daily: 0 errors.

### The ambulance and the fire engine; fires; horns; no replay behind BUSTED (2026-12-11)

game/emergency.js, with the two models from resources/models (ambulance.glb, fire-engine.glb; the briefs beside them).

"Just have it parked outside the hospital ... when it gets called, it will go to that thing, and then they'll just kind of wait there
for a second with their flashing lights on, and then they'll head back to the hospital and park again in the same place." An
ambulance under the emergency canopy and a fire engine on the fire station's apron, on every map. A big hit by you on a civilian car
(Vehicle.lastHit.dv over 15 m/s, about 55 km/h stopped dead, your car within 12 m) has the nearest unit say "member of the public
injured ... We need EMS" (Control says it when no unit is near); a police car put out of it by that big a smash has its own line,
"officer injured ... We need EMS here now". "If it was a tiny bump because it was basically near 100% damage, then it's fine": only
a hit over that size counts, so a final knock on a car that was all but wrecked calls nobody. The ambulance goes with red and white
lights and its siren, waits 12 s, comes back without them and is put exactly in its place. Measured on Wexbury, a call 240 m off:
there in 44 s, waited, back and parked 44 s after leaving.

"Occasionally a forest fire, where it spreads ... the police will say ... we have reports of a fire, and then say where it is ...
fire engine will come out ... if you're not that near the fire station, then lots will come out, or 3 fire engines, and they will
spray water ... it'll kind of lessen and stop, and then they'll go back and they'll park outside." Every 7-12 minutes after the first
four, among trees 250-800 m from you: a fire of 7 m squares that catch from each other, 10-18 of them or 28-42 for a big one. Control
reports it about half a minute in ("we have reports of a fire on ... Fire department has been requested"). One engine, or three when
it is big or more than 700 m from the station (the extra two are made at the station and put away when they get back). They drive to
the road nearest the fire, then across the grass if it is out of the hose's 42 m; each sprays the nearest burning square in an arc of
water until it is out. "Fire department reports the fire ... is out", and back. Left alone it burns itself out after five minutes.
Drawn with one instanced mesh of flames, one of scorched ground, two point clouds (smoke, water), made once: no new lights, so no
shader rebuilds. "Make it not laggy": emergency.js costs 0.2 ms a frame (0.8 ms at worst) with a fire of 14 squares going.
Measured: a 14-square fire on Wexbury, 336 m from the station, out 65 s after the engine got there.

Getting there took some fixing, all measured on that Wexbury fire. The engine first went in circles: its target was picked again every
frame as the fire spread, and swapped between roads either side of it (now picked once a trip). Then it routed to the road node
nearest the burning square, a dead end 180 m off (now the nearest road point). Then down Pump Alley, 7 m wide, where it sat wedged for a
minute and a half (alleys and roads under 8 m now cost eight times as much to route along). It re-routed every 3 s as Crashes._drive does
and sat 25 s at a junction deciding (now 10 s; the driver asks again when it leaves its path). And a 10 m truck's back end runs inside
the line the driver steers: at a sharp turn off Northgate it went into a driveway. Stuck 6 s out of sight (25 s in sight), it is put
back on its route a little further on. After all that: there in 155 s by a 700 m route, put back once.
A big one on Ashfield City among the trees, 1.6 km from the station, 33 squares: three engines out, two there 3 minutes after the
report (each put back once), the fire out 65 s later; the third was still on its way, and turned back.

"An ambulance occasionally driving around ... only one on the map at a time": every 2.5-5.5 minutes one is handed to the traffic out
of sight, 160-420 m from you, while there is none.

"Specialised ambulance and fire engine noises": the siren recording at its own pitch for each (ambulance higher, fire engine lower),
in the pick of the nearest siren with the police.

"When I hit a parked car, their car alarm needs to go off, and then their horn needs to honk lots": the alarm now honks every 0.75 s
too. "If I'm holding up traffic, I need cars to honk at me" (game/honks.js): a car stopped 2.5 s behind you, or behind the one waiting
on you, gives one to three short ones or a long one, again every 3-7 s, no more than one horn every 0.6 s on the street. Measured:
4 horns in 10 s from a car held behind you. A horn is two sawtooth reeds a third apart, 405 and 507 Hz, through a low-pass.

"When you get busted ... I want it not to keep on showing the replay. I want all the police cars ... to go back to their normal
duties": the replay no longer plays behind the BUSTED screen (V still plays it; `window.__oldBustReplay` for the old way), and 2.5 s
after the arrest the units stand down and drive off on patrol. Measured: six units searching and responding, all on patrol 4 s on.

On the map: "you don't need to actually have to write it ... the symbols have been enough". The names under the hospital, fire station
and garages on the opened-up map are gone.

### The fire engine's real length, hitting one, a respray and a roof rack, waiting at the fire station (2026-12-11)

"When I went in front of the fire engine ... the game thinks it's much longer than it actually is." Its box was centred on the
centre of mass, which sits ahead of the model's middle (more weight on the front axle): measured, the model runs -5.91 to +4.09 m
along it, the box ran -5.0 to +5.0, so it stuck out 0.9 m past the front bumper. The ambulance's 0.6 m. Both moved back (colliderZ
-0.91, -0.61) and checked: the box now -5.91 to +4.09.

"If I hit the fire engine, the police should go and have a look because they don't seem to care." A knock on the ambulance or a fire
engine (your car's jolt over 2.5 m/s, as a crash with a traffic car; theirs is small at 4-6.5 t), parked or stopped at a call or with
you the faster, is reported as a parked car is: "a vehicle has collided with a fire engine on ...", a unit sent, a ticket if you are
there, on file as a hit and run if not. The first try counted the engine pulling out of the station into the player waiting on the
apron as the player hitting it; now it has to be standing still or slower. Measured: into the parked ambulance at 4.4 m/s, reported
and a unit on its way.

"I hit a civilian car. Then, before the police got there or got my description, I respray painted my car and changed [it] to a roof
rack, and the police still recognised my car ... the witness saw me without a roof rack." The report did carry the car as it was at
the hit; but any car of the same make was "half known" (a 50% chance a unit comes to look), however much of it had changed. Now one
change, the paint or the parts that show, is half known as before; both is another car to them (KnownCar.halfKnown). Checked: same
car known; paint only, rack only half known; both not known.

"If I'm in front of the fire station or near it, then the fire should just start then, and across the map ... I was trying to wait in
there, waiting for the fire engine." Stopped within 70 m of the station for 8 s with the engine home (not within a minute of the last
fire going out): a fire 450-1100 m from the station, reported 4 s on. Measured on Wexbury: a fire 1036 m away, three engines out (over
700 m). Extra engines no longer appear in a bay with a car in it.

### Three engines at the station, on the roads, in a line; a better fire; Haldon's station moved; not your crash (2026-12-11)

"The 3 fire engines just spawned straight in front of me. Maybe just keep the 3 fire engines just there. You don't need to spawn the
other 2 in." Three engines are parked, one in front of each bay, all the time; one goes, or all three for a big or far fire, ENGINE_GAP
(6 s) apart. None is made or put away.

"The fire engines kept on crashing into each other": they leave 6 s apart, an engine with another of them in its lane ahead within 16 m
goes no faster than it and stops 5 m short, and each picks a spot to spray from at least 14 m from the others'.

"One of them just hit a tree and got stuck in a tree. Because obviously they're quite big": they no longer leave the road. A square
catches only within 34 m of a road an engine can stand on (not a farm track or an alley), so every burning square is in reach (42 m)
of one; the fire's site is picked the same way. They stop on the road nearest a burning square and spray from there. A first go had all
three aiming for Drovers Lane, a track, and the route ending at the junction short of the spot: tracks are out, and the route now
carries on along the road to the spot.

"It just like suddenly teleported inside another one": the stuck-engine fallback now puts it only where Game._footprintFree finds room
on its route (it was any point 3 ahead).

"The fire doesn't look very good": each flame is one card turned to the camera (two crossed cards showed their edges, flat X shapes),
five a square at varied sizes, three blurred tongues each from white-yellow to a red tip; orange light on the ground under each burning
square; embers going up; thicker, darker smoke. Doused, the flames shrink with the heat.

Haldon's fire station was on the B3212 beside the railway, with a hedge across its apron: "There's a hedge in the way ... there's a
flagpole going over the train tracks." The hospital and fire station's lot search (searchLot `hedges`, `dense`) now keeps off hedges and
checks the railway all over the lot and its apron, not just its corners. Haldon's fire station is now on the A396 at (-533, 95); its
hospital, Wexbury's and Ashfield City's places and every garage are where they were.

"I think the fire engines might have hit a civilian car and then the police thought it was me": two ways that could happen. A civilian
car jolted at the moment yours was, within 2.5 m, was yours even with a fire engine against it; now not if another car is nearer to it
(Crashes._otherNearer). And the "member of the public injured" call needed only your car within 12 m of a big hit; now your car has to
have been jolted at the same moment, close, with nothing nearer.
Measured on Haldon, a big fire of 34 squares 767 m from the station: three engines, two spraying from separate spots 3 minutes on (the
third a minute behind), the fire out 80 s after the first got there, all three parked again; one was put back on its route three times
on the way home through the lanes. emergency.js per frame with that fire: 0.5 ms median; route finding 2.9 ms at most, engine updates
2.1 ms at most. A 55 ms frame the first time the fire came into view was its new materials compiling; they are compiled at load now.

"It says how far to the repair station. Has a little plus. It should be a little spanner symbol like it is on the map, because it
makes it look like health." The dash shows the map's garage icon, a white spanner on green.

## Emergency services, round two: out of the way, on the road, a cannon, and a road closed (2026-12-12)

What the player said after a night of it, and what changed.

*"I hit a civilian car really hard, and then the police were searching for me ... they weren't even near the civilian car, and they
instantly said, a civilian has been injured."* The EMS call now comes 6-15 s after the crash (an injured officer's own call 2-5 s).
A unit says it only if one is within 100 m of the crash with a clear line to it; otherwise Control has it as a report from the public.

*"None of the traffic seem to care that they have flashing lights."* Traffic now pulls over for an ambulance or fire engine on a call
coming at it, exactly as for a police car (Traffic._sirenNear).

*"There was an ambulance just driving around ... and it ran a red light, and then the police went after it."* A service vehicle can
never be made a suspect (Suspects.offence).

*"To level 5 ... there were 6 police cars on him for the entire duration."* The ambulance and the three fire engines were counted
against the police's vehicle limit: four places, and on a slow machine whose limit had stepped down to 14 that left a five-star chase
about six cars. They (and the cordon cars below) no longer count (Game.carCount).

*"It kept on saying subject just rammed us ... and it was actually them ramming us."* A unit only says you rammed it when you were
the one driving in: each car's speed towards the other just before the hit (Vehicle.hitBefore). Theirs the greater, it says nothing.

*"The routing system of the fire engines ... make it the same as the police, but just less fast, maybe a bit less crazy. And also
the back of the fire engine kept sliding out. And kept just kind of going around in circles."*
- On a call they now route as a police car in a hurry does: down the middle of the road, the corner started early and taken wide
  (corner cut 30 m, Officer's CUT_CORNER), a steadier driver (SKILL.advanced). Never off the road. Top speed 16 m/s (58 km/h) for a
  fire engine, 21 m/s for the ambulance (both were 24).
- More grip at the back (fire engine rear 1.04 -> 1.35, ambulance 1.04 -> 1.22) and the fire engine a little less torque.
- The circles were real and are found: at a sharp Wexbury junction (Albion Road / Chapel Street, about 135 degrees) the engine swung
  wide, came off its route, and was handed a new one every 0.6 s, each depending on which way it happened to be pointing mid-swing; on
  full lock, it never got under the 3 m/s at which the router offers a U-turn or the driver turns round. tests/emergency.js corner():
  25 s of laps round the junction with the corner cut 30 m, and the same with 12 m (so not the corner cut). Now, off its route, it
  crawls (2.5 m/s) for 2.5 s and asks again: round and away east inside 25 s. The stuck test ignores the crawl, or it teleported it.
- tests/emergency.js drive(), Wexbury station to a node 600 m away (1,088 m by road), game time, a reload between: as before 88 s,
  put back once (teleported off the station apron), 11.8 s off the road; now 101 s, never put back, 11.7 s off the road. Slower, as
  asked: the top speed. No sliding in either (sideways speed over 2.5 m/s: 0 s).
- Seen in passing on Haldon: an engine that left its bay the wrong way turned round after about a minute -- the crawl is what let it.

*"Where it sprays the water jet from the actual fire engine, there's no actual water jet cannon."* A roof monitor on each engine: a
chrome base and swivel, red body and gooseneck, a tapered steel barrel and a brass nozzle, placed from the model's own outline (its
roof and front measured, since the glTF's units and facing are its own). It turns to the square being sprayed, raised further the
further it is, and back to the front after. The water comes out of its tip.

*"With a forest fire, I think police units should rush there before the fire engines get there, and kind of almost section that bit
off with cones ... if the fire is on a road or very near a road, then just spawn 2 police roadblocks. As long as the player can't see
them being spawned ... and make sure the police move out the way for the fire engines."* A fire whose start is within 26 m of a road
has that road closed 55 m either side once it is reported: a police car across the middle, lights on, a line of cones a metre apart
kerb to kerb and a taper in. Each waits until nobody can see the spot (Game.seenByAnyone), up to 90 s. When an ambulance or engine
is coming through within 70 m, the car pulls in to the kerb on the fire's side and goes back 4 s after. Taken away once the fire is
out and nobody is looking.

*"When you're 100% damage, or when you start getting into the red zone ... it needs to be a bit harder to drive, because my dad ...
got to level 6."* Past 70% (the red on the bar) to 100%, the car you drive: top speed down to half of top gear's, the engine cutting
out up to 0.7 times a second, the steering wandering up to 0.05 rad. Not measured against a driver yet. `window.__noWreck` turns it off.

*"I think the interceptor police cars are a little bit too easy to wreck, only a little bit."* Their durability multiplier 0.7 ->
0.78 (it was 0.85 before an earlier request took it down).

Checked: allmaps on city, Wexbury, Haldon and the daily, 0 errors. A Haldon fire by the B-road: both cordons put down out of sight
within 11 s of the report, both cars pulled aside as the engines came through.

## Emergency services, round three: grip, a way out of the bay, a cordon that holds, hurt drivers (2026-12-12)

*"The fire engines are still crap ... you can probably put like loads of grip on them. As long as they don't go too fast round
corners ... give them like better turning circle and much more grip. And they don't need to follow the roads that much ... It can cut
corners ... they were very slow."* Applied to the ambulance as well ("just apply that to the ambulance").
- Grip x1.6 (fire engine) and x1.45 (ambulance); lock 0.55 -> 0.72 / 0.68 rad (a fire engine's tightest circle 8.5 -> 6 m); the fire
  engine's torque back above where it was. Top speed 22 / 27 m/s (16 / 21 were "very slow").
- Corners held down by the driver instead (Responder._cornerCap): the tightest bend in the next 45 m of route, its radius from the
  turn over each 8 m, taken at 4.2 m/s/s sideways (fire engine) or 5.5 (ambulance), and braked for in time. So it never pivots.
- On a call it may leave the line as a police car on a call does (Driver.allowOffRoad); never between buildings.
- Out of its bay: either way along the road, whichever is shorter, and no three-point turn or U-turn for its first 10 s. It had been
  reversing into the station wall at Wexbury and being put back off the apron; or, nose to the road, going the long way round the
  block (20 s lost).
- tests/emergency.js drive(), Wexbury, the same 600 m call, game time: yesterday 101 s, put back 0, 11.7 s off the road; with the grip
  and corner cap but the old way out of the bay 104.7 s, 3.3 s off (the block detour); now 84.3 s, put back 0, 2.7 s off, no sliding.
  The Albion Road corner that had it in circles: through in 4 s. Ambulance, 600 m from the Wexbury hospital: there in about 78 s, put
  back 0.

*"If the police roadblocked, just civilian cars were just like going past the police roadblock ... The civilian car should wait at
the roadblock."* Traffic coming in towards a fire cordon stops 25 m out from its car (past the cones' taper) and waits there, queued as
at a light, and is not counted as stuck (Traffic._cordonCap). One placed 70 m out on Haldon: stopped at 25 m and stayed.

*"I had a criminal profile ... I went past that police, right past it, and sat next to it ... It should have just zoomed after me,
and then the traffic cars just wait where it was."* The cordon car was a prop the dispatcher never looked through. Now, with you in
plain view within 45 m in a car on file (or while you are wanted, not disguised), it becomes a police unit like any other and comes
for you (Known.suspect at no stars); the cones and the waiting traffic stay. Tested with the car forced recognisable: handed over and
on you inside 4 s, the waiting car still waiting.

*"If you look from it from the side, you can see you've put it half on one bit and half on another, so it's sort of floating."* The
roof cannon is put where the roof is flat: rays cast down at the plate's middle and four points round it, the first spot going
forward where the five agree within 4 cm.

*"I hit a traffic vehicle really hard ... they said, EMS has been called. And then they also said that there's a hit and run ... how
did they know? There were no other cars nearby ... if the driver was injured, they're not going to be going to call police."*
A hard hit (the EMS one) hurts the driver, who rings nobody. If anyone saw it (a police car as before, or another car within 70 m
with a line to it) the call comes 6-15 s on; if nobody did, it comes 3-9 s after the first car to pass within 22 m finds it (up to 5
minutes). The hit and run waits on that same call.
*"Then the police car went up to them and said, take any details now. They shouldn't really say that ... wait behind their car ...
and have their sirens on."* At a hurt driver the unit says so ("Driver's hurt. Staying with them until the ambulance gets here"),
keeps its lights on, and stays until the ambulance has been and gone (150 s at most). *"Then the supposedly injured civilian car just
started driving off."* It stays on the verge with its hazards on and is let go only once seen to and out of sight. Code and radio
lines in (voice pack rebuilt); not rig-tested, which needs a staged crash.

*"On the preview version, the wheels looked good ... in the game ... everyone's wheels ... look the same, and they're kind of odd."*
The reason: the game throws the model's own wheels away and draws every car's from one shape, so the physics can spin and steer them
and two hundred wheels are one draw. That shape was a 14-sided cylinder with grey faces. Now: a tyre with rounded shoulders and a
tread, and on each face a dark dish, a bright rim lip, five spokes and a hub cap (about 700 triangles). `window.__oldWheel` gives the
old one.

Checked: allmaps on city, Wexbury, Haldon and the daily, 0 errors.

### The hurt driver, rig-tested (2026-12-12)

tests/emergency.js hurt(witness, passerAt) stages it: a traffic car on a quiet city street (no traffic within 200 m, no police within
250 m), you against its back bumper, a 20 m/s hit on both, then you gone 200 m. The rig steps the game (stepHeadless). It found three
faults:
- **No passer-by was ever counted.** Once you have gone, the traffic round the crash is only glided along its roads (dormant), and the
  check skipped dormant cars, so a crash nobody saw was never found. Now any car within 22 m counts.
- **The ambulance never reached it.** Responders and the attending unit were routed to the nearest *junction*; with the crash halfway
  down a 220 m street the ambulance went round 130 m short, and the police car wandered off to 500 m. New RoadGraph.pathToPoint routes
  to either end of the road the point is on, then along it to the point, whichever is shorter (EMS calls, home, crash scenes).
- The rig itself: a car placed the instant you are teleported is taken straight back by traffic, and one left alone drives off before
  the hit; it now waits 2.5 s and holds the car on its brake (`taking`) until hit.

After the fixes, unwitnessed (game time from the hit): no call for 38 s while nobody was near (right: nobody saw it); a car sent past at
30 s, the call 3-9 s after it came within 22 m (emsControl at 39 s), hit and run and the unit sent at 55 s, unit there and
"crashInjured" at 103 s, ambulance there at 120 s, "crashInjuredDone" at 146 s, then the car released. Witnessed (a police car in
range): call in 17 s, unit there 84 s, ambulance 120 s, done 146 s. updateErrors 0. allmaps city, Wexbury, Haldon, daily: 0 errors.

### All three engines; no "You have arrived" (2026-12-12)

*"The fire department should send all 3 fire engines at all times."* Every fire gets all three (it was one, unless the fire was big or
over 700 m from the station). A small fire 95 m from the Wexbury station: going, going, going.

*"When I go near the fire station, it says 'You have arrived' at the bottom. That should not appear ... with the getaway job as well,
it appears on the side of the screen, but it also appears at the bottom."* The toast at the end of a route tapped on the map is gone;
the route just clears. allmaps city, Wexbury, Haldon, daily: 0 errors.

## Fire crew and ambulance modes; cordons that always come; smoke; fire hurts (2026-12-12)

*"Make the fire engine and ambulance playable ... in their own special mode, a bit like Be the Police ... don't make it so you can
play on multiplayer ... relatively often, there's a fire. You spawn at the fire station ... with an ambulance ... same oftenness ...
severe car crash ... you just sit there and wait for it to be loaded on ... then you have to drive to the hospital ... with the fire
engine, make it so you can control the actual hose, either using touchpad, or mouse, or on a phone like a joystick, and make it good
sensitivity."* (game/servicemode.js)
- Single player now has FIRE CREW and AMBULANCE beside the other two (no car to choose; map and weather as ever). Not on the
  multiplayer screen. Played as the open world is: nobody is wanted, no coins, no score; the traffic's pursuits are switched off.
- Fire crew: you start on the station's apron, the other two engines in their bays. A fire 15 s in, then 30-55 s after each is out,
  called in within a few seconds; the route on the map. The roof cannon follows the mouse pointer (the ground under it, 6-46 m from
  the engine) and fires while the left button is held; a ring shows where the water lands. On a phone, a HOSE stick next to the pedals:
  held it sprays, pushed it swings the aim round and out (squared, so a small push is a fine adjustment), and a new touch starts on the
  nearest flames. Measured: 1.6 a second over 6.5 m had a seven-square fire out in 3 s; 1.1 over 5.5 m, eight full squares in 8 s;
  0.7 over 5 m lost ground to a fourteen-square one. 0.8 over 5 m. The aim first met a flat plane at the engine's height and put
  the water 9 m off a fire down a bank; it is stepped down the camera ray onto the real ground now.
- Ambulance: a bad crash every 30-55 s, 320-900 m off, out of sight: two cars, one into the other's side, hazards on, smoking. Your own
  hurt drivers come to you as calls too (Emergency.callEMS), queued if you are busy. Stop within 15 m for 10 s while they are loaded
  (moving off pauses it), then to the hospital doors for 3 s. The wrecks go once nobody is looking: a hurt driver of yours too,
  whose car, let go once they were loaded, drove off with nobody in it.
- Both: Q or SIRENS for lights and siren; traffic pulls over for you as for a police player. The chase camera sits back 6.5 m further
  for the fire engine and 3.4 m for the ambulance (on the fire engine's ladder otherwise). Started in the bay, the camera was inside
  the station: you start out on the apron (the ambulance in front of its canopy).
- Tested: both from the menu and on all three maps; a whole ambulance call (crash, loading, hospital, delivered, wrecks cleared); the
  hose by mouse on Wexbury and by stick on Haldon in a phone-sized window.

*"Sometimes when a fire happens, the police roadblock doesn't appear."* A fire is up to 34 m from its road; a cordon was only made
within 26, and none on a side with less than 22 m of road before a junction, and none at all if the spot stayed in view for 90 s. Now:
every fire; 55 m out along the roads, on through a junction by the straightest road; and if the spot is in view for 8 s, the car is
put down out of sight further out (90-330 m) and drives in with its lights on, put across the road with its cones the moment nobody
is looking (20 s at most). Wexbury: both built, 14 cones each.

*"They could just go forwards to get out of the way ... and then once the fire engines have come past, then they should just go
backwards. They don't need to kind of go round in a weird pattern."* Straight on, nose first, to just over the kerb (4.2 m on a 9 m
road), held there, then straight back: measured 4.4 m on, heading unchanged, and back to its place. It makes way for you too, in the
fire engine or ambulance with lights on.

*"The cones look a little bit too small, and there's loads of them, a bit messily placed. It needs to be bigger and more proper."*
1 m tall (0.75) with a black foot and two white bands, 1.8 m apart (1 m) in one line across, and a three-cone taper each side (four):
14 a cordon, about 20 before.

*"Sometimes the fire engines also pile up, so one will just stop in the middle of the road and it's not spraying right, and then the
other one will come behind it and just start ramming it."* An engine in reach of the fire that is held up behind another (or you), or
has stood still 2 s, stops and sprays from where it is. And one still on its way home from the last fire is turned round for the next
(they were left out, so a fire could get none).

*"One of the police cars that was in the police roadblock got destroyed, but then it didn't show it was destroyed on my map. Then I
hit it a few more times, and then it vanished."* The cordon's car was not on the map at all; it is now, as a patrol car. A wrecked
police car (any) is a grey cross where it lies rather than nothing.

*"If you go through the fire, you take a small amount of damage, or if you sit in the fire, you start taking quite a lot."* 4% a
second at first rising to 14% after 4 s in it: through a square at speed about 2%, ten seconds in it most of a car.

*"Just add smoke when cars are damaged, my car, etc. ... make sure it doesn't affect performance too much. Just have 2 smoking cars."*
game/carsmoke.js: from 55% damage, out of the bonnet, darker the worse it is; the two worst within 170 m of the camera only, 90 puffs
in one draw.

*"If I hit the civilian car and they're injured, then it shouldn't move. And then the paramedics need to go to that location."* It was
held only by a crash scene, which needs you not wanted, so wanted it drove on, or went once you were far enough off. A hurt driver's
car is now held where it stopped, hazards on, not pulled over for sirens and not taken away, until the ambulance has been (7 minutes
at most); a second hurt driver is no longer ignored while another call is waiting; and a call made while the ambulance is out is
asked again until it comes. Tested wanted, you 600 m off: it stayed (0.3 m) and the ambulance went to it.

allmaps city, Wexbury, Haldon, daily: 0 errors.

### Multiplayer fires, taken cars, a bent car, wheels and engines

*"I don't think even the fire truck's synced with multiplayer. Also, the fire itself doesn't sync with multiplayer."* Neither was:
a guest's game had its own three engines parked at the station through every fire and no fire at all. The host now sends its
engines, ambulance and road-closure cars as cars (`#e`, `#a`, `#k`), and the fire twice a second: each square's heat, which engines
are spraying where, and where each closure's cones went down. A guest's Emergency is a mirror (`mirrorUpdate`): flames, smoke,
water from the host's engines' cannons, its own cones to knock about, and the fire hurts their car as it does the host's. Tested with
two tabs (`?net=local`): 9 squares and two closures of 12 cones on both screens, the three engines driving in and two spraying.

Taking cars in a two-player game: the car the escapee got out of vanished from the other screen (it is sent now, `#l`), and the car
they took came out a random colour there (it carries its traffic id, so it is the same colour; tested t290, both 0x5b6f86). The
ambulance in the traffic was sent as a patrol car (kind not on the wire list).

*"When I wreck my friend's car at 100% damage, he can't bust me ... You shouldn't be able to tell any different that he's at 100%
damage. He should still be able to bust me, and it shouldn't show anything on the map."* A police car somebody is driving is never
marked wrecked now (`keepGoing`); only the driving says so. Tested: the guest at 100% is a unit on the host's machine, not disabled.

*"It kind of just swerves, not very realistic ... it should kind of lean one way ... it rapidly decreases your turning on one either
left or right. It can't turn anywhere near as far. Also ... much worse, the 100% damage when it gets into the red zone."* The wobble
is gone (`window.__oldPull` has it back). Bent (from 12% damage, sooner with a side stoved in) the steering pulls one way and lock the
other way is cut. Yaw rate at 20 m/s, hands off / full left / full right, deg/s, side-damaged car:

| damage | before | now |
|---|---|---|
| none | 0 / 27 / -28 | same |
| 30% | 0.7 / 27 / -28 | 4.6 / 28 / -24 |
| 60% | 1.0 / 27 / -28 | 9.6 / 28 / -12 |
| 85% | | 11 / 28 / -6 |
| 100% | 2.2 / 29 / -26 | 13 / 31 / -1 (at 8 m/s: -17, clean -49) |

A first try had 100% unable to turn that way at all (+7 at full right lock): eased to the above. In the red the top speed is a third
of top gear's (half) and the engine cuts out 1.4 times a second (0.7): 10 s of full throttle at 100%, 83 km/h before, 75 now.

*"I didn't see any difference on the wheels of the interceptors. They kind of still look kind of bad, and also the fire engines should
not have that type of wheels ... custom wheels for each one."* game/wheels.js: a style each, one instanced mesh and one draw a style
(a shader reads metal and roughness off the shape): the Interceptor gloss black twin spokes on a low-profile tyre, the ambulance
painted steel with vents and a chrome dome, the fire engine polished deep dishes with twin tyres at the back, everybody else a
silver five-spoke with a brake disc behind it. 2,100 to 4,200 triangles a wheel; the parked and far-off cars keep the old 700-triangle
one. A drilled disc came out as jagged triangles and was dropped; a polished disc took the sky's colour and read olive.

*"Every single vehicle should have a custom engine noise ... Especially that fire engine needs to be much deeper."* The ambulance and
fire engine had none of their own. Now every voice has its own pitch on the recording; the ambulance a turbo-diesel V8, the fire
engine a big six heard at 0.55 of its revs and half the pitch with a heavy low wave; diesels (them, the van, the Badger) an injector
clatter, a click a firing. Synthesised over the one recording, not new recordings.

Performance, nothing to see: with no fire (nearly always) the fire's flames, glow, scorch, embers, smoke and water are not drawn or
sent to the graphics card (they were, every frame, empty); the car smoke the same with no car smoking; a wheel style with none about
is not drawn; the list of sirens traffic checks is made once a frame, not once a car. Measured on this machine: the fire's own
update 0.36 ms a frame mid-fire; most of a frame is the cars' physics and traffic, as before.

allmaps city, Wexbury, Haldon, daily: 0 errors. Fire crew mode on the city: 0 errors.

### Building and forest fires, someone trapped, three ambulances, a gauge, and fire and ambulance dailies

*"I don't want grass fires ... I want either to be forest fires, okay ... even in the town centres, there can be fires, okay. Like in
buildings and make it look pretty realistic. And have that people are trapped."* No grass fires now. A fire is in a building (two in
three) or a wood, whichever there is in range. A building's (one of the map's boxes, 6 to 120 m tall, its front within 26 m of a road
an engine can use): its front's windows, a column every 5 m and a floor every 3.3 m, the lowest six floors, a low one's roof; fire
climbs (up 40%, either side 25% each, down 10%) and takes 45% of the windows (70% a big one). A burning window: lit orange from inside,
flames up the front flat to the wall (turned to the camera they cut into it and showed a flat-bottomed stamp) faded at the foot, soot
growing up the wall above it; smoke and embers as before. A wood's square catches only under trees, and its flames go up into them. The
city's woods are thin (at 8 trunks in 5 by 5 squares, 7 places on the map would do; at 4 in 7 by 7, more); Wexbury's stand back from
the roads, 743 of its 806 thick enough past a hose's reach, so a fire there is nearly always a building's. `tests/firelook.js` draws
one to look at.

Someone trapped: at a first- or second-floor window, waving, in every building fire of yours and two in five of anybody else's. The
radio says so (a new line: voice pack rebuilt). *"You should also send an ambulance because if there's someone trapped, they'll need
help. But the ambulance should wait until the fire's out, and then they collect the person and have police obviously blocking off the
road."* An ambulance goes to 32 m up the road and waits; out, it drives to the door, 12 s, and takes them; the cordons as before.
Tested: out at 131 s, to the door, gone with them at 149 s.

*"There's 3 ambulances and only one goes on one call at a time, not like the fire engines."* Three at the hospital, under the canopy, one
to a call. Yours is the middle bay's when you are the ambulance.

*"There should be a gauge on the side of the screen ... if the gauge runs out, then you lose."* Down the left, TRAPPED (fire engine) or
PATIENT (ambulance), green to amber to flashing red; out, TOO LATE or PATIENT LOST, R to go again (Game.restart now clears the fire and
the call). Trapped: the road distance from the station at 14 m/s, plus 35 s, plus 2 s a window that can burn, run 1.25 times as fast
with a window next to theirs alight. Off the straight line it was unfair both ways: the computer's two engines alone put out one 894 m
off with 68 s of 169 to spare, and took 129 s to one 735 m off. And in your game the other two engines are backup, leaving 45 s after
the call: going at once, a run sat at the station still saved the person. How long a person takes to drive it is not measured.

*"When you're an ambulance ... there's a car crash and basically there's a gauge until the person dies ... you can't crash and stuff,
really. Or you could hit them at slow speeds, but you really can't crash, otherwise you'll kill them."* The patient's time: there and on
to the hospital, straight lines times 1.35 at 14 m/s, plus loading, unloading and 25 s. With them on board each knock takes its damage
times 8 of their time, and one of 5.5% damage or more kills them. The ambulance into a wall head on: 3 m/s nothing, 5 m/s 1.4%, 8 m/s
3%, 12 m/s 4.4%, 16 m/s 6%, 22 m/s 8.6%; so a tap at 18 km/h costs a tenth, 30 km/h a quarter, and 50 km/h into something kills them.
A building fire's trapped person is also yours to take, as the ambulance: wait up the road, then in once it is out, their time starting
then.

*"Add a lot of these scenarios to the daily challenge, and I think remove the helicopter from the daily challenge."* From 13 December
(today keeps its Air Rescue and its table): Escape, Lone Unit, Fire Crew and Paramedic, from numbers of their own (off the old ones it
came out eleven ambulance days in nineteen; now 15 escape, 10 stop, 14 fire, 11 ambulance of the next 51). Fire Crew: the day's building,
someone trapped, reported at GO, no backup engines; out is the finish. Paramedic: the day's crash; delivered is the finish. Their time
running out, or 6 minutes, is the end. The same place every attempt (tested: R, the same crash, the same 168 s).

The fire on a guest's screen: the host sends the building and its front, so the guest lays out the same windows (to 0.1 m), and who is
trapped.

allmaps city, Wexbury, Haldon, daily: 0 errors.

### First Responders: the new name and menu; the ambulance's crashes, passing a call on, police at the scene (2026-12-12)

*"First responders. And can you get rid of the leaderboard about who has the highest score? ... I'm not talking about the daily
challenge."* The game is **First Responders** now: the page title, the app's name and its description (manifest), the menu, the
loading screen, the install line. Code names, storage keys and the Azure app keep "police-chase". The menu's BEST SCORES table is gone
(the run's score and its NEW BEST line on the end screen stay; the daily table stays).

*"Can you rebrand the menu? I think the blue flashing lights look pretty good. But it'd be nice to even have cool road animation ...
Make the menu really nice and good."* Then, mid-way: *"Maybe rethink the look of the menu, try and make it look better."*
- Behind it, a town's high street at night driven down on blue lights (`src/core/menuscene.js`, a 2D canvas, so the menu is still
  up at once): buildings with lit windows and shop fronts, street lamps, double yellow lines, the road bending one way and the other
  and the skyline sliding across as it does, cars ahead indicating and pulling over for us, cars coming the other way slowing. The
  menu's DRY / RAIN / SNOW turns it to rain streaking past on a wet road, or snow coming at the glass. It runs only while the menu
  shows, skips drawing under the shop, holds still for "reduce motion", and drops to 1 pixel per point if a frame takes over 9 ms.
- The name in heavy italic, FIRST over RESPONDERS, with a light bar under it: five red lamps, five blue, two quick flashes a side
  each second. The name and the street are lit by the same beat, smoothed: under three flashes a second, the screen-flash limit.
- The buttons with pictures; each job its colour, carried to its button, the chosen cards and START (orange getaway, blue police,
  red fire crew, green ambulance, gold daily). Two job buttons a row on a phone.
- First go: near windows were slabs of light across half the screen, so up close they draw at 22%; and the whole street darker.

*"When you have a crash in the ambulance, it should suddenly lower the HP of the patient."* JOLT_LOSS 8 to 14: a 3% knock (the
ambulance into a wall at 8 m/s) took 68 s of a 163 s patient, and the gauge flashes red with "−68s". Kill at 5.5% as before.

*"There should be an option to take the call or just give it to another ambulance ... if you give it to another ambulance, it goes
there and everything."* Every new crash call (not the daily's) comes up as NEW CALL with TAKE IT (T) and PASS IT ON (G), for 15 s,
then passed. Passed: one of the hospital's other two goes, lights and siren, 12 s at the scene, and the scene is cleared once nobody
is looking. Tested: passed at 530 m, it went, came back, the wrecks and police taken away. None free: it is yours. The patient's
time starts when you take it.

*"There should be either like 1 or 2 police cars already at the scene. That spawned in with the crash."* One patrol car 13 m behind
the wrecks, and half the time one 15 m past them on the other side, angled across the lane, lights on. Gone with the wrecks.

allmaps city, Wexbury, Haldon, daily: 0 errors.

### Putting a fire out, the cordon car, more on the radio

*"I somehow failed to put out the fire. I don't know why ... it was really hard to put out the fire. As it was on kind of different
sides, and it didn't just go out as easily as it should have."* `tests/firehose.js` sprays the hottest flame in reach after the
fire has burned for a while, with the aim a few metres off, like a hand on a mouse. Aimed right on it, a house fire is out in 4-9 s,
old hose or new, and a forest fire 9 s after 60 s of growing; so the water was fine and the aim was the trouble. A window or roof only
got water when the aim was within 3 m of it up or down; floors are 3.3 m apart, so that was one floor only, and the auto-aim and the
pointer often sit a floor low. Seen in the rig: the aim 3.4 m below the last burning window, and nothing at all happening to it. With
aim up to 4 m off, three like-for-like pairs: old 6 s, 4 s and **never** (3 left after 92 s); new 5 s, 4 s and 3 s. Now:
- a floor either way is 4.5 m up or down, so it is a floor either way;
- water that hits no flame at all goes on the nearest one within 11 m, at 0.8 strength (running down and across a wall).

*"The police car didn't move out the way enough for the ambulance and me."* It pulled forward w/2 − 1.2 m (2.2 to 4.2 m); now
w/2 + 0.4 (3.4 to 6 m), its front up on the pavement. `tests/cordonclear.js`, a responder coming at each car: old 4.4 m, new 6.2 m
for all four, and back to within 0.3-0.8 m of their spot 15 s later. Two traps found: how far it had gone was measured along the
heading it was put down at, not its nose, and one car whose nose was 0.22 off that line drove 6 m and stayed there; it is now
measured along the nose. And it is put in first gear before it moves, since the gearbox only leaves reverse above half throttle and
it creeps at 0.45.

*"Some of the voice lines with the fire engine, just in the different stages of there's someone trapped, the fire's out ... they're
just the same basically every single time ... add like 2 more for each one."* Fire reported, someone trapped and fire out each have
two more lines (four for fire out), recorded with the rest of the radio.

*"It also should be hard to [put out]. It should take a bit more time than it currently does, but it should be easier with the
positioning."* The easier aim stays; the water on a building is weaker, `HOSE_DOUSE_BUILDING` 0.12 (forests keep 0.8). With aim up
to 4 m off: at 0.8 a house fire went out in 2-7 s, and at 0.4 and 0.25 still 4-7 s (a few windows, all in the splash at once). After
a minute's burning, 0.12 took 21 s (4 windows) and 39 s (9); 0.08, 43 s. A forest fire at 0.12 grew to 15 squares in two minutes
of spraying and never went out, hence the split. Someone trapped gets 25 s more to match (`TRAPPED_BASE` 35 to 60).

### More time-critical fires, the cordon after, the ambulance home

*"Make the fire more time critical. I don't think [it's] a little bit too easy at the moment."* `tests/firehose.js` `trapped()`:
the engine arrives after the drive the clock allows for, and hoses with aim up to 4 m off. At the old 14 m/s (the pace the
computer's engines keep), seconds left on the trapped person's clock when the fire went out: alone 25, 3, 16, and one lost (an 18-window
building); with the other two engines 4, 10, 17. So it was only easy because a player drives faster than that. `TRAPPED_PACE` 14 to
17 (a fifth less drive time on the clock), and `TRAPPED_HOT` 1.25 to 1.6 (the fire at a window next to theirs runs the clock much
faster, so aim matters). Driven at 20 m/s with the other engines, after: 38, 19 and 17 s left.

*"The police cars blocking the road off. They just despawn. They should after the ambulance has been ... the police car should
really just then continue patrol."* The cordon waits while the ambulance is at the door (at most 150 s after the fire is out), then
each car goes to the dispatcher as an ordinary patrol car and drives off; the cones go once nobody is looking. Before, car and cones
went together as soon as nobody was looking. Seen: both cars held until the ambulance left, then away at 12-16 m/s on patrol. (From
600 m away the dispatcher takes far patrol cars away as it always does.)

*"The ambulance should go back to the ... ambulance station ... with its flashing lights on, like zoom as fast as it can, trying to get
the person back, to safety."* With someone aboard (a rescue from a fire, or a hurt driver from a crash) it goes back on lights and
siren at full pace, not lights off at 0.7. Seen: siren on all the way, up to 20 m/s within 20 s of leaving.

*"With a grass forest fire ... just double check the police always cordon bits of road off that are near it."* `tests/forestcordon.js`:
16 forest fires, Wexbury and Haldon; 15 got both cars, one got one (the other way was a dead end). Unchanged.

### Every lamp on the bars, a waiting engine dark, the river, a softer engine, a Wexbury bridge

*"The other fire engines put on their flashing lights, but obviously don't move. That's a bit weird."* The backup engines (sent
after BACKUP_AFTER, 45 s) were lit from the moment they were picked, standing in the station. Now an engine with a delay lights
when it leaves (`window.__oldLit` for the old way).

*"When you go into the river, your engine just gets flooded. And you should just respawn back at the fire station."* A flooded
fire engine or ambulance of yours is put back at its station (or the hospital), mended and dry: measured on the city map, the
engine dropped in the river at (179, -588) was at the station (938, -620) with flood 0 and no outcome, 12 s later. It was the
getaway's ending, caught.

*"It says you can respray paint your car when you're a fire engine."* No respray or restyle in a service vehicle (main.js
canRespray, garage.js canSpray).

*"The fire engine should have a bit less health. It's kind of insane."* Durability 20 -> 10, the ambulance's (`window.__oldEngineHp`):
a wall at 15 m/s took 2.6% and now 5.2%. Ramming a car stays cheap, damage going by the engine's own change of speed.

*"The bridge in the UK map, one of the bridges, not the railway bridge, but a traffic bridge, is really messy."* Wexbury's road
decks were spanned as wide as the road could stray over the longest a crossing might be; the one at (88, 934), on a bend, came
out a 66 m ragged slab. Each deck is now laid along the road's own chord over its real length, and as wide as the road strays
within that: half-widths 33.3 -> 21.5 m there, 14 -> 12.3 m at (-255, 540) (`window.__oldDeck`). Not a graph change.

*"On a light bar on the models, can you put a light on every single, almost light in the light bar? ... the fire engine has ...
4 supposed lights, but there's only 2. So you should try and position them perfectly. Take screenshots and micro position them on
every single vehicle that has flashing lights."* Every car had two lamps, at the bar's ends (and the ambulance's 40 cm above its
bar). Each model's panels were read off it with rays (tests/lampscan.js: the colour of what each ray hits, every 2 cm) and each
lamp checked in close-ups drawn purple (tests/lamps.js, `window.__lampDebugOn`). Lamps per vehicle: fire engine 10 (red and white
in turn), ambulance 16 (the cab's 8 and the box's 8 red corner lamps), patrol 12 (6 a face: red, red, white, white, blue, blue,
the other way round behind), cruiser 14 (7 a face), van 6 (with two white takedowns), interceptor 4, SUV 4. A lamp now carries its
own size, colour and flash group (carmodel.js LAMPS; effects.js draws up to 16 a car). `window.__oldLamps` for the old two.

### Customization, and wheels to fit

*"In the customization menu, call it customization, not looks, and also make it so you can change the wheel, change it how the
wheels look."* The garage's LOOKS button, the menu's SHOP button and the shop's title now say CUSTOMIZATION. A new WHEELS slot
sells six styles (steel 700, chrome 1200, black sport 1400, mesh 1600, deep dish 1800, gold 2000 coins); chrome, gold, mesh and
deep dish are new styles in game/wheels.js, built like the alloy. Fitted wheels go on all four (Vehicle.wheelLook, set by
dressCar, read in Game._render), show on the turning car in the shop, count as part of how the police know your car (not the
underglow) and reach the other players with the rest (the new items are at the end of ITEMS, so the old bits in looksMask hold).
Checked in game on the Runner: gold, mesh and deep dish drawn, and gold on the shop's preview.

### The hose on a roof; a little less time for the trapped

*"The roofs of buildings aren't actually properly counted as solid walls, are they? ... when I tried to put my marker up on the
roof to say where to spray, it just went straight through. It didn't work. That's why."* Two faults. The pointer was tested against
the burning building's collision box, whose top is the eaves: a pitched roof stands above it, and a pointer on it went on to the
ground behind (on one Wexbury house: aimed 1 m over the box top, the water landed 380 m away). And a pointer that did hit the box's
top was put back down at the ground, or on the lowest window still burning, never on the roof. Now the roof is felt for once a fire
with three rays down onto the town's meshes, one a frame (ridge height, which way it falls, how steeply), the pointer is tested
against that shape, and a hit on the roof keeps the water there (`window.__oldRoofAim` for the old). Same house: 0.2 m and 1 m over
the eaves now land on the roof at 8.1 and 8.8 m (ridge 9.56); 2 m and more, over the ridge, go past, as they should.

*"Make it so that you have a bit less time. I think the ambulance timing feels more ... it feels much more time critical."*
TRAPPED_BASE 60 -> 55 s. tests/firehose.js trapped(5, base, 4, false, 17, 17), reloaded between: 60 saved four of five (21, 3, 50,
29 s left); 55 four of five (21, 5, 25, 21); 50 one of five (4 s left). 50 was far more than a bit, so 55.

### Your engine's cannon; pass a fire on; one engine with you; the easy hose back

*"The positioning of the spray hose ... is like completely off ... on my fire engine."* addCannon took the front from the car's
forward, read back into the model's frame; on yours that is read before the engine is turned to face out of the station, so the
cannon stood at z -2.51 (behind the middle) instead of z 1.29 on the roof, where the computer's engines have it. Now the body's own
+Z (`window.__oldCannon`).

*"There's no option to give the fire to another fire engine. Also, even if you take the call, one other fire engine should still
come with you to help. And if you give the call to another fire engine, then both of them go off. And ... occasionally ... another
fire ... they're not ready to take the fire yet because they're still dealing with the other fire."* A fire in your fire engine's game
is now offered as the ambulance's crashes are: TAKE IT (T) or PASS IT ON (G), passed if left 15 s. Taken: one engine from the
station comes with you, lit and going at once (it was both, 45 s later). Passed: both go, the fire is theirs (a person lost there is
not the end of your run, and it does not count as one of yours). Only engines back at the station can go: with none back, PASS is
greyed out ("the other engines are still out at the last one") and it is yours. Checked in game: left alone, both went; taken, one
went lit and one stayed dark at home; both out, pass disabled and G gave it to you. The daily's Fire Crew stays yours alone, no card
(`window.__oldFireCall` for the old way).

*"Maybe it is a bit too hard to put out the fire. Make it how it was. It was quite easy then. I kind of like that maybe."*
HOSE_DOUSE_BUILDING 0.12 -> 0.8 again, as a forest: a house fire out in 2-7 s, as measured before (`window.__hardHose` for 0.12).
The trapped person's base time stays 55 s.

### A train crash; parking at the station; out of the way for a siren; a cordon on every road in; the gauge once it is yours; tougher interceptors

*"Add like a new scenario where a train crashes ... on its side with like fire all over it ... quite occasionally, but you have to
take the call basically, and it's like a critical incident. Every single fire engine comes out, and there's like police just
everywhere ... blocking off roads ... send all 3 ambulances ... massive like this disaster."* And: *"you need to get there and you have
to wait until a fire's out ... send airborne up with a spotlight ... to survey the scene ... SUVs, police cars, and no interceptor
police cars."* On Wexbury and Haldon (the maps with a railway), 15% of fires, at most one in 25 minutes, are a train off the rails
by a level crossing out of sight: four of the train's own carriages, two on their sides, one tilted, jackknifed either side of the
road, solid, alight along the top (as far as a hose reaches from the crossing's road), with someone waving on the cab. The trains
stop running until the wreck is taken away (150 s after it is out, once nobody is looking). Not offered to your fire engine: it is
yours, with a MAJOR INCIDENT notice, and every engine goes. All three ambulances wait up the road; when it is out one goes in for the
person (yours, if you are the ambulance, told to wait up the road as for a building fire) and the other two in after it. Police
cordons on every road in, two rings out, patrol cars and SUVs alternately (six on Wexbury's test). The helicopter circles 110 m out
with its light wandering over the wreck, and goes home when it is out (unless there is a chase at four stars to be in). New radio
lines, voice pack rebuilt. Checked in game on Wexbury (all three engines, ambulances, six cordons, helicopter; out about 40 s after the
engines got there; ambulances in and home; wreck cleared) and on Haldon. Not drawn on a guest's screen in multiplayer: the guest sees
the flames, not the carriages.

*"When the fire engines and ambulances come back to their base ... they kind of just snap into position. Make it so they actually
properly park and just keep trying until they perfectly do it, even if sometimes there's interference."* Within 30 m of the bay (plus
its length) it parks itself: out along the bay's line nose first until straight on it, then back down it into the bay; off the line
or crooked, out and again; held up 2.5 s, the other way for a moment. In within 0.8 m and 0.12 rad, left where it stopped (no snap).
After 120 s, and only out of sight, put there. tests/enginestuck.js park(), all three engines brought back at once, 45 m out, nose to
the station, 3 m off line: first went back and forth between the two phases every step (169 goes in 42 s) until the two had room
between them; then all three in, no second goes, 0.5-0.7 m along and 0.2 m across the bay, in 99, 76, 69 s; reversing faster when
far out, 73, 57, 56 s.

*"Make sure the fire engines don't get stuck, because they get stuck and then they suddenly teleport back onto the road, and it looks
really bad. If anything, they should just continue along the road ... until they have lots of space to turn around."* A stuck engine is
now never put back while anyone can see it. The turning was tried three ways and each measured worse (tests/enginestuck.js, Wexbury,
700 m out, seeds 1-5, before: there in 86, 88, 97, 98, 98 s, one put back): never turning round, not even at the junction ahead
(seed 1 not there in 150 s); not turning where it stands but allowed back from the junction (seed 1 went round the block near Albion
Road / Chapel Street again and again); and with the driver's turn-round banned too (seed 3 put back and never got there). The routing
is as it was (`window.__engineNoTurnHere` to try it again).

*"The police officers of cars don't seem to respond to my siren ... with the ambulance, they don't seem to respond to the ambulance
siren."* Traffic pulled over; a patrolling police car did not. Now one with your siren (or an engine's or ambulance's) coming up within
70 m pulls onto the verge on its side and waits until 4 s after it has passed (`window.__oldMakeWay`). Checked: a patrol car with your
engine 45 m behind it went from 12.5 m/s to a stop, 0.5 m onto the verge.

*"If there's say like a 4-direction road, the cars still just end up managing to get through the roadblock ... sometimes there needs
to be like 4 different directions all blocked."* A cordon's walk out from the fire carried straight on through a junction; now every
other road into it is blocked too, 14 m down it. Twelve Wexbury building fires: 2.00 cordons each before, 3.17 now
(`window.__oldCordonSides`).

*"There should be no gauge until you take the call ... because it should be impossible for the other fire engines to not get there in
time."* The trapped person's clock runs only once you have taken the fire, and starts full. Checked: undecided, no gauge and the time
held at 112 s; taken, the gauge up and counting.

*"Make it so the interceptors have quite a lot more health. I think the normal patrol cars shouldn't have much health."* The computer's
interceptor's durability 0.78 -> 1.5 (`window.__oldInterceptorHp`). tests/policewreck.js at 60 km/h: wrecked in 4 rams before (as
many as a patrol car), 6 now; the patrol car still 4, the SUV 9.

Type `train` for a train crash now (any map with a railway, not in the daily, the host's game in multiplayer): whatever is burning is
put out, the last wreck taken away, and the crash called in at once. *"When I type train, can you make it so it just instant spawns
the train crash?"* Its R does not hop the car and its N does not mute (tapped() uses a tap up, so the N is read once and checked
against the word). Checked: typed, the crash was called in, no mute, no hop; N on its own still mutes.

### The old voice now and then

*"Occasionally I still hear the old voice ... even on some of the new lines ... Most of the time it's fine, but just occasionally."*
The old voice is the browser's own: what says a line the recorded packs cannot. With today's packs every one of the 1,113 sample
lines (tests/radiovoice.js) is said by the packs, so the packs were not short; what was missing was getting them:
- **An old pack kept.** The server lets a browser keep a pack for a week, under `?v=VERSION`; the packs were rebuilt six times on
  VERSION 21, so a browser could go on using a week-old pack without the newest lines, and say those in its own voice. Now 22, and
  tools/voice/build.py counts it up itself whenever a pack it writes has changed.
- **A pack that failed to come down** (a dropped connection) stayed "loading" for good, and the whole session was the browser's
  voice. Now forgotten and fetched again (at most every 20 s).
- **Lines before the pack was in** were said in the browser's voice. Now a line waits for it, as long as it may wait (`window.
  __oldVoiceWait` for the old way). Checked: with the pack held back, a line waited, nothing was said in the browser's voice, and it
  went out recorded once the pack was back.
A line said in the browser's voice with the pack on is kept in `window.__voiceMissed`, to find any that are left.

### The hospital's canopy, a pass to engines on their way home, every patrol to a train crash, give way, a casualty gauge

*"The two side ones actually can't very easily get out of where they're parked because of struts either side."* The emergency
department's canopy was 12 m wide with its posts at u 12.9 and 24.1, a metre from the side ambulances (bays at u 14 and 23). Now 18 m,
posts at u 9.9 and 27.1, and a line either side of each bay (`window.__oldCanopy`).

*"2 fire engines, they were going back home, so they weren't actually on a call, and I couldn't send them ... if they go into a fire
or put a fire out, then they can't be sent, but they can be sent any other time."* An engine on its way back or parking counts as
free to pass a fire to (`window.__oldFreeEngines`).

*"With the train wreck, I want every single patrolling police car also to turn on their sirens and everything, and just zoom to
there ... And also the ambulances, just have them right next to the train wreck."* Every car on patrol (not one in a chase) goes, lit,
to its own place on a road 45-90 m round the wreck and stops there; one had stopped on the crossing itself, another went round again
from 22 m past at 25 m/s, so they stay once there. The ambulances go straight to places 20-30 m along the crossing's road, either side.
*"After the fire's been put out, the police cars still don't wait until the ambulance gets there, and they just kind of ram into the
fire engine."* They stay until the casualty is away (as the cordons, 150 s at most), and a patrolling car now waits behind a fire
engine or an ambulance in its way, lit or not (`window.__oldGiveWay`). Checked: three patrols there and stopped; on patrol again only
once the casualty was rescued.

*"There's no like gauge for the casualties."* The train crash has the trapped gauge too, in your fire engine: the time from the
station by road, the base 55 s and 2 s for each burning place (131 s on Wexbury's test).

*"With fire engines backing in, they kind of go out in front of the fire station. That's a bit slow."* Out in front at 6 m/s (4 turning,
2.5 lining up), not 2-2.5; park(): 59, 52, 53 s (73, 57, 56 before), still within 0.7 m (`window.__oldParkOut`).

### Ambulances back lit, the trapped figures gone, a softer spotlight, every kind's siren, the knock gauge, the stray ambulance, the right call

*"On the way back from the train fire, the ambulances don't have their flashing lights on. They should be rushing back to the hospital
... the same with house fires."* An ambulance from a fire or a train crash goes back on lights and siren (`window.__oldScenePatient`).

*"The people, I think just remove them ... You can't see them."* The figure at the window is no longer drawn; the casualty is still
there for the gauge and the ambulance (`window.__showTrapped`).

*"The spotlight on the helicopter doesn't look very good."* It was one flat sheet of colour, as bright at its edges as down the middle.
Now a shaft, brightest through its middle and fading to nothing at its sides and just under the aircraft, and a pool soft at its edge
(`window.__oldBeam`).

*"There aren't multiple siren sounds at the same time ... if they have fire engines, police, and ambulance, you have all their combined
sounds there."* Only the nearest car of all was heard. Now the nearest of each kind, police, ambulance, fire engine, each on its own
voice at its own pitch; checked at the train crash: two heard at once (`window.__oneSiren`).

*"Also add fire sounds."* A synthesised roar and crackle was tried and is off: *"it sounds awful ... like a roaring blaze."* Wikimedia
Commons has no roaring blaze (a campfire and a forge); BigSoundBank's CC0 "Gasoline fire #5" refuses a scripted download.
`window.__fireSynth` to hear the synthesised one.

*"It shouldn't say -7 ... it suddenly looks like it's 7 seconds left for a second ... the bar should go and ... have a little like
decreased sound."* The knock shows the new time, the bar slides down, and a short falling tone plays (`window.__oldJolt`).

*"Never have an ambulance sometimes patrolling around ... just kind of drive around like a normal civilian car."* The ambient
ambulance put into traffic is gone (`window.__ambientAmbulance`).

*"I hit a police car really hard when I was in an ambulance, and it said, 'A member of the public has been injured' ... where I actually
hit the police car ... the police car had actually gone flying somewhere else."* A hurt driver's call goes to where the car is when it
is called in, not where it was hit (checked: 30 m moved, call at the car), and a police car's is said as an officer injured by its crew
(`window.__oldCallAt`).

### Engines to a fire while you're the ambulance; ambulances and engines on the map

*"I waited there with the ambulance, but no fire truck even put on their sirens. I don't think they even got the signal to come."* In the
ambulance a called-in fire was handed to the fire engine's take-or-pass offer, which returns for any other vehicle, so no engine left.
The offer is now made only in the fire engine; checked in the ambulance: called, all three engines going, lit (`window.__oldFireCall`
for the offer as before in the fire engine).

*"Put ambulances and fire engines on the map, and make them flash when they're on a call ... if they're home or not on a call, then just
make them solid ... the fire engines are red and ambulances are green."* A square each, green or red, flashing while out on a call or
lit, solid otherwise (`window.__noServiceMap`).

### A roaring fire

*"Download a fire sound ... like a roaring blaze ... not just like a little crackling fire."* BigSoundBank's "Gasoline fire #5" (CC0,
no credit required; 1050 ml of petrol alight in a 1.5 m ring), saved by the player. 12 s of it well alight (10-23 s in, the last
second folded over the start so it loops without a seam), mono 22 kHz WAV, 530 KB (the original is 9 MB). About 70% of its sound is
under 400 Hz, with 1-4 sharp pops a second against 61 in the first seconds of it catching: a roar, not a crackle. Brought up to -18 dB
with the odd pop softened. Heard from about 160 m, louder the nearer and the more of the fire alight; near a train crash it sits at
about a siren's level 40 m off. The synthesised one stays behind `window.__fireSynth`.

### Only what's yours: no wanted ring in the fire engine or ambulance, the radio by mode, police jobs, the hose stick, a daytime menu

*"When the police get in pursuit of a civilian vehicle when I'm a fire engine ... a red ring appears around me, and it says ... the
wanted level. There should honestly be no wanted level indicator in any way."* In the fire engine and the ambulance: no wanted panel,
no red ring, no suspect markers, no tracking bar, no "PURSUIT" pop-up and no star sting (`window.__oldSvcHud`).

*"All non-essential chat ... them saying they're on patrol ... we have a subject running, that's not important if you're the fire
engine or an ambulance ... it's important about the fire, about officers doing to support the fire."* The radio by mode (Game._notMine,
by phrasebook key): in the fire engine or ambulance only fires, EMS, the train crash and the police at crashes; as the police, no
crash, fire or EMS calls that are not your job; running from them, all of it until a pursuit, then only the police (*"Especially if
you're in a pursuit, it doesn't really matter about a fire ... if you're like not in a pursuit, then all the chatter"*). A line not
heard is dropped before it is picked, so it does not hold back the same kind of line meant for you (`window.__allRadio`).

*"When you're the police, sometimes a car crash happens and you have to go and respond to it. So block off the road ... Same with a
fire."* Be the Police (game/policejobs.js): 70-130 s in and then every 150-280 s with no chase on, a crash out of sight (ServiceMode's,
with no police there: you), the ambulance sent; or a fire as it is called in. Your radio line, a notice and the route. Stopped within
40 m for 2 s: "On scene · road closed", cones across the road behind you. Done when the ambulance has seen to them, or the fire is out
and the casualty away; cones and wrecks go when unseen. Checked on Wexbury: crash given, line heard, 12 cones on arrival, cleared;
fire given with its line (`window.__noPoliceJobs`).

*"Once you let go, it shouldn't auto go back to the same position ... the sensitivity is too high ... the left-right is the one-way
round ... if you move the joystick up, the fire hose trajectory should go further away, not closer."* The hose stick moves where the
water lands the way you push it on the screen (up away from you, right to the right), at 11 m/s at full push; it turned round the
engine at 1.7 rad/s and in and out at 32 m/s, which seen from beside the engine was sideways and backwards. A new touch carries on from
where it was left, not back onto the nearest flame (`window.__oldHoseStick`). Not yet tried on a phone.

*"When I change it to daytime, nighttime, it doesn't change."* The menu's street by day: a pale sky (grey in rain and snow), fronts in
brick and stone, glass not lit windows, no lamps, grey road. *"Some of the traffic occasionally is the police and sometimes fire
engines as well and ambulances."* About one in seven of its cars: a police car (7%), a fire engine or an ambulance (4% each), most with
their lights going.

*"The squares look really bad ... flash like white to red or like white to green ... You need to see the direction that they're
facing."* Ambulances and engines on the map as a dot like a police car's with a point on its nose the way it faces, a white cross on an
ambulance's, a dot on an engine's; on a call, white and its colour in turn.

### Getting out of the way, crashes that differ, cars alight, fires all over

*"Fire engines don't seem to care about police cars, and also like they were just ramming into me, like even ... when it wasn't an
emergency."* A fire engine or an ambulance on its way (Responder._yield) now slows for anything on its route, not only another of
them: a police car, you, traffic. It stops 4 m short, and creeps after 5 s held up but never into the last 1.5 m. *"2 ambulances would
just like head on each other ... they couldn't seem to work out to reverse."* Two nose to nose and both stopped: one backs off for
2.6 s, toward the kerb, and finds a new route (Responder._backOff). The one with lights on keeps going, else the later-made one
backs. tests/rams.js on Wexbury in the ambulance (a fire, an ambulance call every 20 s, 150 s, touches while going or coming back):
8 bumps / 14 s touching before, 0 / 0 after (`window.__oldYield`). The two runs were not started at the same game time (50 s and
160 s in), so take it as "much less", not "none".

*"Cars should never honk at a police officer, a fire engine, or a ambulance because obviously, they're emergency services."* No
honking at you in a police car, fire engine or ambulance (`window.__honkAll`).

*"I think there's the fires a little bit too often, just a little bit."* First fire 300 s in (was 240), then every 540-900 s (was
420-720; `window.__oldFireEvery`). *"The fires need to happen in lots of different places."* The last 8 fires' places are kept per
map (localStorage `pc.fires.<map>`), and a new one is not within 150 m of any of them while somewhere else in range will do
(`window.__fireAnywhere`).

*"Can you make it so it's not always looks exactly the same as the car crash? Have different variations."* A crash scene is one of
four: into the side (the old one), head on, into the back (two cars, or three half the time), or one car turned into the kerb. The
daily's stays into the side, from its own numbers, so the day's scene did not move. *"Sometimes it's on fire, sometimes it's not.
And obviously that means that the ambulance sometimes has to wait for the fire engine."* A third of them have a car alight
(Emergency.startCarFire): reported in 4 s, the engines go as to any fire, and the ambulance, yours or not, waits (Emergency.carAlight,
"Car on fire · wait for the fire crews"). Checked as the police on Wexbury: head-on alight, 3 engines out, fire put out, then the
ambulance treated them and left.

### A plane coming down

*"Have the plane actually like come down and crash in like loads and loads of different places ... make the plane model really good
... have like a captain sort of Mayday, we're going down, and it has like smoke coming out of it ... try and make the spawning of the
plane very rare ... But try and make it so it ... comes into your field of view."* game/planecrash.js. Not before 10 minutes, then a 1
in 25 chance a minute, and 45 minutes between two; never in the daily or a shared game. Type `yiyi` for one now (`window.__planeNow`); it was `plane`, but the P of it opened the pause menu.

Where: a field 12-22 m off a road (so the hoses reach), 160 m out to 55% of the fog's reach (snow's fog ends at 460 m, and at 520 m
one came down unseen), in front of the camera, not near a building and not within 200 m of the last 6 on this map (localStorage
`pc.planes.<map>`). Failing that, on a road ahead, then wider. The flight is a curve that passes through a point about 300 m straight
ahead of the camera halfway down, wherever it lands. Aimed straight at the site, it was never on screen when the site was off to the
side (Wexbury's terraced streets in snow), and an earlier version came in from behind the camera. 21 s from 230 m up, nose dropping,
rolling over, the left engine alight and trailing black smoke. A Mayday from "Skyline four two seven" in the helicopter's voice, and a
jet roar with a failing whine.

*"A massive explosion sound as it hits the ground and breaks into ... a few pieces."* resources/sounds/plane-crash-explosion.wav: two
public-domain Wikimedia Commons recordings ("Explosion 10.ogg", "Explosion-LS100155.ogg"), pitched down and layered with a sub
thump and a 6 s rumble, 7 s, 22 kHz mono. Heard late with distance (343 m/s) and duller far off. A fireball, a smoke cloud, scorched
ground, the camera shaken. The plane breaks into four (nose, tail, each wing with its engine) and 26 bits, thrown on the way it was
going. The four come to rest and become solid.

*"Whatever any ambulance service or fire engine is doing, just cancel it and send everything there and spawn extra police units."* A
major incident as the train crash is (`f.major`): every engine, every ambulance whatever it was doing (its casualty waits;
`window.__oldMajorAmb`), two rings of roadblocks, the helicopter, every patrolling car, and 4 more police cars put on roads 150-400 m
out. The burning spots are only where a hose reaches from the road.

The `st` (police report) and `log` (driving log) shortcuts are gone: *"Remember the log and st? Remove them because you don't need to
do them anymore."*

Found while adding it: `Game` had two `spawnPoliceAt` methods, and the second (an exact spot and heading, for roadblocks) replaced
the first (a road 40-300 m from a point, out of sight). So when the police searched for you away from where you were, each new car
was put down on the search point itself, turned to the wanted level as if it were a heading (Dispatcher._manageRoster). The first is
`spawnPoliceNearPoint` now. Checked on Wexbury: five asked for at a point 250 m off, three placed, 74-178 m from it, none in sight
(two refused, no room).

Plane, second pass. Played as the police: *"I got the Mayday thing. I couldn't see the plane, and it didn't even give me a route ...
I didn't think any of the fire engines or ambulances did anything. It should be on every single mode except multiplayer."* And as the
fire crew: *"it kind of turns round for some reason ... the second it kind of hits the ground, it needs to explode. But then all the
parts just kind of vanished, and the smoke stopped ... the fires need to be less often, especially when you first go in."*
- The vanishing: a fire had started while the plane was in the air, so Emergency.startPlaneCrash refused it and took the pieces away,
  and nobody was sent. Now no fire, train crash or car fire starts while a plane is coming down (Emergency.planeComing), and an
  ordinary fire still burning is put out for it.
- A route: the police job ends whatever you were on for it (it gave none while you had a crash job); running from the police you get
  the notice and a route as well, cleared when it is out; the ambulance puts the call it is going to second, behind it.
- The turn: the curved path is gone. A straight line in, from whichever of 36 directions keeps it longest inside the camera's view;
  sites are chosen inside the real field of view (it was 35 degrees either side, wider than a phone shows). In fog the run is
  shorter and slower (snow, 460 m: 1500 m over 21 s was in view for the last 4 s; now 13 s, in view for 10).
- The explosion is heard the moment it hits, not d / 343 s later.
- The fire crew's fires: first at 45 s, then 75-120 s after the last is out (were 15 s and 30-55 s; `window.__oldFireCalls`).

## The train comes off the rails where you can see it

*"Same with the train, you need to be able to see it derail and make it look really good."* (src/game/derail.js.) A train crash due
(Emergency.startTrainCrash) now waits, up to 6 minutes, for a level crossing in plain view: on screen, inside the fog, nothing in the
way (the first one tried was behind a row of houses: Derail._inView casts a ray), with three of four points where it comes off and
ends up seen. Then a train is given a run of its own (Railway.forced) from out of sight at full speed, the barriers coming down for
it like any train. 22 m short of the crossing it comes off: the carriages are moved by Derail (Railway.scripted) as a chain that
folds up, the front ploughing on off the line and stopping in 3.6 s, each carriage after it 0.24 s later swinging the other way
(the angles alternate, so their middles stay roughly in line and they never cross), the outer ones tipping over onto their sides,
up on their edge first. Sparks and dust while they slide, a scream of steel, and at 1.7 s the bang and a fireball as the front goes
over (the plane's: PlaneCrash._boom, _fireball) with the camera shaken. Once still, a solid copy of each carriage is left where it
lies, alight where the hoses reach, and it is a major incident as the plane is (Emergency.startPlaneCrash, kind 'train'): every
engine, every ambulance, 4 more police. With no crossing in view in time, the old crash out of sight (`window.__oldTrainCrash` for
that always). Typing `train` does it now if a crossing is in view. Checked on Wexbury and Haldon: 13 and 15 burning spots, every
crew called, a route, no errors.

Fire engines, one at a time. *"Only ever send one fire engine at a time. Unless obviously a plane crash or a train crash. So if I
... choose to take the job and I'm the fire person, then only me go."* An ordinary fire gets the nearest free engine (it was all
three: *"the fire department should send all 3 fire engines at all times"*; `window.__allEngines`); taken in the fire crew, yours
alone; passed on, one other.

Going home without turning round. *"When a fire engine's finished ... going back to the fire station, try and favour to not turn
round ... otherwise they end up just kind of getting a bit stuck."* On the way home a turn-round where it stands is priced at 40 s
instead of 5 (Responder._drive, HOME_UTURN; RoadGraph opts.uTurnCost; `window.__oldHomeTurn`). tests/enginestuck.js, Wexbury, seeds
1/3/5, 500 m, one reload each: home legs 118/120/140 s before, 119/133/128 after (378 vs 380 s in all), crawling 65 s vs 55 s, one
put-back each way. No measurable change on that route either way; kept, as it was asked for and costs nothing measured.

## Police thrown sideways off a hill: the seams in the hill

*"In the countryside map, police cars do, when they're going up a hill, they do sometimes just almost hit invisible barrier and
then fly sideways and go flying ... It's in different locations ... not just in that map, it's also in the UK map. When you're about
to go on the canal ... the river ... that uphill bit ... especially steep hills it happens on."*

`tests/hillfling.js` has the real police driver do the climbing: a ghost target is carried up a hill at 150 km/h (as keepup.js does)
and one AI interceptor chases it, steering and cutting as it likes. Every physics step of that car is watched; a step that changes
its velocity more than a tyre or a spring could (2 m/s sideways, 3 up, 4 lost forward, or 2.5 rad/s of roll or pitch) is logged with
every contact, its push direction next to the hill's own surface normal there, what the solver did and what the car's own
corrections then did. Climbs: the 16 steepest open slopes, each at 0 and 35 degrees either side of the fall line; the 12 steepest
roads; on Wexbury also each road bridge's approach both ways in three lanes, and 56 crossings of the river and up its far bank.

What it was, in one step: the keel (the low box under a car that alone meets the hill, physics/vehicle.js), springs through, met
the heightfield **on the join between two of its triangles**, and Rapier pushed it off that edge as if it were a wall: a push flat
and square to the slope, 83-90 degrees off the hill's face (world-axis or diagonal, the directions of the grid's own edges). The car
lost up to 39 m/s on in that step, the invisible barrier. Then `_rideUpHill` (there for the old invisible wall) put 98.5% of the
speed back -- along whatever way the solver had turned it: 158 km/h, left going 12 m/s sideways and 4 on, came out 41 m/s sideways.
That is the fly sideways, and the going flying is what a car does leaving a slope sideways at 150 km/h.

Two changes. The hill's heightfield is made with Rapier's `FIX_INTERNAL_EDGES` (world/terrain.js `addHeightfield`; `?oldhill` in
the address leaves it off), so a join between two triangles pushes like the face it belongs to. And `_rideUpHill` puts speed back
along the way the car was going only, keeping whatever sideways the step left as it is, never larger (`window.__oldRideUp`).

Interceptor at 150 km/h, same climbs, a reload between, police 30 m behind the target (near the camera) unless said:

| | Haldon before | after | Haldon, 80 m back* before | after | Wexbury before | after |
|---|---|---|---|---|---|---|
| climbs | 60 | 60 | 60 | 60 | 128 | 128 |
| invisible wall (ground alone took 8 m/s on in a step) | 9 | 1** | 7 | 1** | 10 | 0 |
| ... then thrown sideways | 8 | 1 | 6 | 1 | 10 | 0 |
| worst sideways throw, m/s | 41.1 | 3.7 | 40.3 | 3.7 | 38.2 | 3.4 |
| climbs with a wall or a sideways throw | 15 | 6 | 10 | 1 | 16 | 1 |
| ground pushes more than 45 deg off the hill's face | 11 | 0 | 8 | 0 | 13 | 0 |
| all ground-only jolts (flew after) | 41 (9) | 34 (6) | 29 (7) | 21 (5) | 77 (19) | 64 (19) |

\* Over 45 m from the camera, where a police car's wheels are worked every other substep (`Game._pickHalf`): what you see of a
chase ahead of you. \*\* Not the hill: the body meeting one of Haldon's jump kickers (see below). Haldon's other sideways throws
after (5) are all under 3.7 m/s: the face's own lean on a diagonal climb, the push square to the slope as it should be. Rig repeatable: Haldon's before run twice gave the same
figures. Wall time for a batch the same before and after. The player's own car (`hillwall.js`, Runner at 200 km/h, 40 slopes):
walls 1 to 0, objects 3 and 3. Wexbury's bridge approaches: no ground jolt either way; what was hit there were houses and a parked
car, all solid and drawn.

What is left is not the barrier. Springs through, the keel still meets the hill face on and the car jolts in pitch and roll (Haldon
38 to 33 of those, Wexbury 68 to 62): bottoming out, the face's own push. And the river: at 145 km/h the bank, 4.5 m deep over
about 15 m, itself asks 14.7 m/s upward, and a car that follows it leaves the top 10 m up -- 19 of the 56 crossings, before and after,
a jump rather than a throw. Tried and dropped: holding the keel's upward push to what the slope under it asks (+0.5 m/s): flew 19 to
17, highest 16 m to 15.9. The bank, not the keel. Not kept.

Found on the way, not changed: Haldon's jumps are `GROUP.HILL | GROUP.RAMP`, and an upright car's body, which leaves out only HILL,
still meets them through RAMP (one in the 60 Haldon climbs: 134 km/h into a kicker, 11.6 m/s gone).

`tests/hillfling.js`: `m.begin({ kph, lead, kinds })`, then `m.run(28000)` until done (a call the browser tool cuts off at about 38 s
stops the page mid physics step and Rapier is unusable until a reload), then `m.report()`.

## The plane crash on the ground: fire in the air, an invisible wall, a ring in the sky

*"With the plane crash, so it crashed, and then I saw like some fire floating in the air, and I tried to go under it, and I hit an
invisible wall. So you need to also you can like see through. It's all a bit messed up. It looks really, really good when it comes
down and everything, but it's not so good when it actually crashes. Like, there seems to be just a circle in the air when it actually
does crash, but then it's mainly the broken pieces that really work very well."*

`tests/planewreck.js` brings planes down ahead of you (the flight skipped to its last moment), lets the pieces settle and the call be
made, then measures the wreck as you meet it: fires that start more than 0.75 m above whatever is under them, the fire's scorch marks
more than 0.75 m off the ground, square metres of a 1 m grid round the wreck where a car at 0.5 m or 1.2 m up meets a collider with
nothing drawn there (or the other way round), and pieces sunk into the ground or resting above it. Eight crashes a map, reloaded
between before (`window.__oldWreck` and `window.__oldBoom`) and after; the sites are the game's own picks ahead of you, so they differ
from run to run.

What it was:

- **The fire in the air.** Each half of the fuselage burnt at three points 5 m apart from its broken end, one of which was 5 m off
  that end, over nothing, at the height of the roof: fire 3.5 m up in an empty field. The wings burnt 1.5 m above where the wing was.
  And each burning square's scorch mark was drawn at the fire's own height: a dark disc in the air at the top of the wreck.
- **The invisible wall.** Each piece's collider was one box about its pivot. A wing's pivot is its root, so the box ran 7.5 m out past
  the root, where the fuselage had been, and stopped half way along the wing: a slab from 0.4 to 1.4 m up across empty ground, and
  nothing solid under the outer half of the wing you could see.
- **Sunk.** The pieces came to rest at a set height above the ground at the pivot, not on themselves: the engines under the ground,
  the wings flat in it, a wing tip 5.5 m into a Haldon hillside.
- **See through.** Each half of the fuselage is a tube, open at the break and drawn from outside only: look in at the broken end and
  you saw straight through its far side to the field behind.
- **The circle.** The fireball was a ball of one flat colour, so a disc 52 m across whichever way you looked, and its smoke a dark
  see-through ball growing to 140 m, its edge a ring across the sky for nine seconds. The scorch was a flat ellipse 58 m long held
  level at the impact's height: on Haldon one end 3.7 m up in the air, the other 4.3 m into the hill.

Now: a convex hull round each solid part of each piece (cabin, nose, tail, fin, tailplanes, wing, engine, pylon) for its colliders;
the pieces fall on their own points (thinned to one a half-metre cube), against the slope under them, and settle with the lowest
0.1 m into the ground; the fires are put on top of each piece where it lies, found by looking straight down at it, three a piece; the
scorch marks under a wreck's fire on the ground (the train's carriages too); the cabin lined inside, dark; the burning engine's flame
taken off at the impact (a 9 m cone left lit on the wing as it lay); the fireball is 36 big and 110 small puffs of fire thrown out
and burning out over one to three seconds, the cloud 150 of the trail's smoke puffs rising and spreading, and the scorch a patch laid
over the ground, soft at the edges.

| 8 crashes | Haldon before | Haldon after | Wexbury before | Wexbury after |
|---|---|---|---|---|
| fires in the air | 47 of 59 (worst 3.8 m) | 0 of 72 | 53 of 67 (4.5 m) | 0 of 81 |
| scorch marks in the air | 52 of 53 | 0 of 64 | 59 of 60 | 0 of 71 |
| invisible wall, m² at 0.5 m / 1.2 m | 1151 / 1211 | 2 / 3 | 1129 / 1202 | 0 / 1 |
| drawn but not solid, m² | 344 / 388 | 0 / 3 | 342 / 522 | 2 / 1 |
| pieces sunk over 0.4 m | 24 of 32 (5.6 m) | 0 of 32 (0.12 m) | 23 of 32 (3.9 m) | 0 of 32 (0.1 m) |
| impact scorch off the ground | +3.7 / -4.3 m | +0.08 m | +1.8 / -5.5 m | +0.08 m |

The few square metres left are the grid's edges against a hull's (a car's corner, not a wall). Looked at in game: the broken end is
dark inside, the wing rests on its engine with its fire on it, and the explosion is a lumpy orange fireball in black smoke.

`tests/planewreck.js`: `m.begin({ n, seed })`, then `await m.run(22000)` until done (keep each call under about 30 s), `m.report()`.

## The hose: water stops at what it hits; the phone's view down the water

*"I was basically managing to shoot water through the house, but that doesn't make sense ... even if I aim like past the house, it
depends what it hits. So ... it might do damage to the fire even if I am like actually putting the pointer past the actual house."*
The water is followed along the arc it is drawn on (ServiceMode._landing: from the nozzle, as Emergency._drawFx throws it, in 28
pieces) and comes down on the first building or wreck (a Rapier ray, GROUP.BUILDING), the burning building's own box or roof, or
hillside in its way; it puts out what is near there, and the ring shows it there. Wexbury, engine 20 m in front of a burning house,
aimed through it: 8 m and 15 m behind it the water now lands on its roof (it went on through to the ground behind); 25 m behind, a
high lob clears the roof, as the drawn arc does; in front of a window, it lands on the window as before. Spraying it from behind the
house put that fire out from the roof. `window.__waterThrough` for the old way.

*"When you start shooting the fire gun, like if you're stopped and near the fire ... this is only on the phone, then it almost goes to
a like first person sort of water cannon view, so you can see very easily because I found it really hard to control."* On a touch
screen, stopped (under 2 m/s) within 61 m of a flame, holding the HOSE stick: the camera eases to 6 m behind and 2.4 m above the
nozzle, looking down the water to where it lands (ChaseCamera.cannon, ServiceMode._cannonView). Let go and it stays 2.5 s, so
picking the stick up again does not swing it about; drive off and it goes back at once. The stick still moves the water up the
screen for further and right for right. `window.__noCannonView` to turn it off, `window.__cannonView` to try it with a mouse.

The fire crew's call, left to run out. *"If I don't pick anything and the timer runs out ... I think you get sent automatically, but
there was no routing for me ... it should automatically just give it to someone else."* It already did pass it on, but the panel
then read "Fire on Union Street · 690 m" with the fire's bar, as if it was yours. It now says another engine has it.

## A police car that hits you does not start a pursuit

*"If I hit it, obviously then it starts pursuing me. But if it hits me, then it shouldn't start pursuing me. It should just ignore me.
And also same with multiplayer ... my friend hits me ... he came up behind me and ran me, and then it starts pursuit."* The rule was
there (Game._theyHitYou: whoever was closing faster the moment before did it), but two things beat it:
- It judged the first police car in the list within 6.5 m, not the one in the hit. With another parked beside you, a unit that
  rear-ended you at 18 m/s was judged by the parked one: 2 of 4 such hits started a pursuit. Now the one that felt the same knock,
  nearest first: 0 of 8 (`window.__oldRamPick`).
- Another player's car is never simulated on your machine, so it never took a knock and had no speed "just before": every hit from
  a friend counted as you ramming them. Its owner's reported speed (netVel) is used instead: a friend's car rear-ending you, 5 of 5
  started a pursuit before, 0 of 11 now (`window.__oldRemoteRam`). Driving into a parked one, AI or friend, still counts.

## Off-ramp jams: a car stuck in reverse for good

*"In the American map, round these sort of parts, you know where there's like the motorway and the off ramp. There's always way too
many cars ... if you look on the off ramp, the amount of normal cars is just unbelievable."* A traffic car near the foot of an
off-ramp that had to back out of something (Driver unstick: 2.6 s of reverse) with another car queued close behind it could not
move. The stuck timer kept counting while it reversed, so a fresh reverse started before the old one ended, for good: one sat
on the brake in reverse for 5+ minutes with 13 cars queued up the ramp behind it, and it never went (in sight from far off, so
never tidied away). Now the stuck timer does not count while reversing, and a reverse that has gone nowhere after 1.5 s gives
up and drives forward again (`window.__oldReverseLock`). tests/rampjam.js: a car coming down the Ashfield City ramp to node 410 held
by you for 12 s, then you leave: before, 10-13 cars on the ramp and 6-11 of them stopped for the next 90 s; now 1-3, with 0-1
stopped. (One run each.)

## Knocked-over things stay on the ground; a few call and crash-scene fixes

- *"Sometimes like streetlights just kind of vanish into the ground, kind of sink into the ground. I want everything you knocked
  over and stuff to be still on the ground."* And cones: *"sometimes like half of them are in the grounds."* The colliders under
  a pavement sit 0.35 m below the kerb the cars drive on (Sim.heightAt), and loose things fell to them. A knocked lamp post or sign
  lay 0.46-0.54 m under the surface (gone); cones 0.65-0.86 m. Now each step a loose prop or cone whose lowest corner is up to
  1 m under that surface is lifted onto it (physics/world.js keepUp): 0 for the lamps and signs, about 0.05 for cones (measured
  on their box, a little wider than the cone). `window.__oldSink`.
- The take-the-call panel: the distance was there, in the small grey line. Now big, and green under 600 m, amber, red over
  1.5 km: *"Have a little thing showing how far away it is. Because obviously if it's really far away, you just send it to another
  unit."* (Fires and ambulance calls both have TAKE IT / PASS IT ON.)
- No traffic car is made inside a road the police have closed (within the furthest cordon of the fire, and 10 m): *"a civilian car
  will spawn inside that roadblock area. That's kind of annoying."* `window.__oldClosedSpawn`.
- Police cars closing the roads at a fire, a plane or a train flash on the map as the ones sent in do; their lights were already on.
  *"All of them should be flashing on the map with their lights on and everything."* `window.__oldCordonDot`.
- India 99 over a crash: 40 s to get up, then in from 1.5 km rather than 420 m (up at 40.5 s, 1.4 km off then). *"The helicopter
  should take a bit of time to get there, because otherwise it's instant."* `window.__oldSurvey`. Its spotlight is not drawn by day
  (*"I almost think it shouldn't show in daylight"*); it still sees with it. `window.__dayBeam` draws it.
- Patrol cars hit by your fire engine: measured, not changed. A 1.78 t patrol car hit side-on by the 6.5 t engine at 8 m/s went off
  at 4.7 m/s and 5 m; at 14 m/s, 11.5 m/s and 21 m, which is what the masses give (6.3 and 11 m/s all-in-one).
  Then, asked, made heavier against them: a police car keeps SERVICE_SHOVE (0.5) of the push and spin a fire engine or an ambulance
  gives it in a step (Vehicle.shoveScale; `window.__lightPatrol` as before). Same rig: at 8 m/s thrown 0.9 m (was 5.3), at 14 m/s
  8 m (was 21). Only against those two: nothing else about a police car, or a chase, changes.

## The first big crash after a few calls; car-fire call; hazards; the customization camera

- On a call-out (fire engine, ambulance, police patrol), the first plane or train crash comes after 3 or 4 calls seen to, not 10+
  minutes in: *"I think a plane crash or a train crash happen after like roughly 3 calls ... I did like 5 calls or something. I was
  just about like, I want something to happen ... It doesn't have to happen again very often."* A train half the time on a map with
  a crossing (Derail.arm), else a plane at once; after it, as before. (PlaneCrash EARLY_AFTER; `window.__oldEarly`.)
- An ambulance call for a crash where a car is alight says so, on the panel ("Collision, car on fire") and on the radio: *"It just
  says that there's a serious collision. Ambulance is on its way ... It doesn't say about the fire in any way."* Voice pack rebuilt.
  `window.__oldCarFireCall`.
- Hazard lights: *"hazards ... on civilian cars kind of look awful."* They were 20 cm blocks at the outside of the car's box, mirrors
  and all, hanging in the air at the tapered front corners, under a 1.6 m glow. Now small flat lamps a quarter of the way in from
  each side, put on the bodywork by a ray at the car, and a 0.75 m glow. `window.__oldHazards`.
- Customization: the car picked on the menu, not the one last driven, and the camera goes to the part: *"I want it to bring up your
  current car that you selected in the menu ... If you choose wheels ... the camera will zoom in, so you can have a nice close look
  at the wheels."* One picture for the whole visit; each place (spoiler, underglow, roof, bonnet, front, sides, wheels) has its own
  view, eased to, the car turned to face it; back to the turning view on the first screen. `window.__oldShopCar`, `__oldShopCam`.
- Then sooner still: *"The plane crash or train crash needs to happen within 3 calls, because it was really boring."* Counted as calls
  come in (a passed-on one too), not as they are seen to: after 2 (sometimes 1), as soon as the one going on is over, so the 3rd at
  the latest. An early train is given 45 s to find a crossing in view before it comes off out of sight (armed, it waited up to 6 min).
- House fires harder to put out again, between the two earlier settings: *"It's also way too easy to put out house fires."*
  `tests/firehose.js` building(45 s burning, aim 4 m off), one setting per page load: 0.8 out in 3 s (6 windows); 0.3 in 5 s (3) and
  15 s (7); 0.2 in 18, 13 and 13 s (5, 3, 2 windows). (0.12, earlier: 21-39 s, "a bit too hard".) `HOSE_DOUSE_BUILDING` 0.2;
  trapped() at 0.2, one engine: saved with 34 s and 7 s left. `window.__easyHose` for 0.8.

## Saltmouth: the seaside and mountain map; a police station on every map; crowns you drive through (2026-12-18)

Asked for at length, then "go": *"Old Town on the hill ... little lanes. Seafront Road ... A harbour ... Cliff Road"*, *"a large
windy mountain road ... really hairpin bends ... with boulders, so you can't just like skip any kind of windy bits, and obviously make
it so you can push stuff off the edge and have like a massive drop"*, *"ideally there wouldn't be really any civilian cars going up
there"*, a flat bit and then *"a dark tunnel, lit up"*, and *"on the other side of the tunnel, okay, halfway up a mountain, you should
come out and there should be another windy road down into another little like seaside town. Slightly different maybe."* A railway,
"low arches and narrow gaps", a lake, a fire station, fires only where an engine can get, Easter eggs, and "make it really good".

- **The map** (world/seasideplan.js the plan, world/seaside.js the ground, roads and tunnels, world/seasidetown.js what stands on it;
  maps.js `seaside`). 3 km across, as the city is. Saltmouth on its bay: the Esplanade along the front, guesthouses four storeys high
  and shops with seaside names, beach huts, a pier with a pavilion and a helter-skelter, a harbour with two stone arms, boats, a
  lifeboat station; the old town's rows round the hill behind, lanes up between them (Old Bakehouse Steps, Ship Alley, Cat Steps),
  13 passages a car's width between the rows, about half under a low arch (2.7 m clear). The Carn Road climbs the Black Carn behind:
  7 legs and 6 hairpins (13 m radius) up the west face, a shelf at 175 m with a tarn, then the Carn Tunnel, 420 m, level, lamps every
  few metres, the light outside dimmed while you are in it; out halfway up the east face, 7 more legs down to Gull Cove, white
  cottages round its own little beach. The Cliff Road along the coast between the two towns (a drystone wall on the sea side, gaps
  in it); Moor Road, Valley Road and Lighthouse Road out to the rest. Top of the mountain 319 m.
- **Boulders** (1.4-2.7 m) along every stretch of the Carn Road where the ground falls more than 2.6 m within 7 m of the kerb, and
  round the outside of every hairpin, every 2 m or so. None along the shelf's edge, where the drop is the point: a post-and-rail fence
  you can put a car through. Scree on the top, sea stacks off the headland.
- **No civilian traffic up there**: the Carn Road and the tunnel are `noTraffic` (game/traffic.js keeps them off, cost 40, as a
  ramp is). Measured: 0 of 1,789 car-samples on either over 90 s. The police use them: at two stars with you sat on the shelf, the
  first car was there in 6 s (through the tunnel from the far side) and the rest came up the hairpins and pushed you off the edge
  and down the mountain.
- **The railway** round the back of the fells, never steeper than 1 in 20, under the hills where the ground is more than 13 m above
  it: tunnels of 33, 276, 530 and 33 m; 0 road crossings.
- **Roads laid out properly.** Measured over every road, the steepest 12 m: Carn Road 15% (asked for 12; the hairpins), the tunnel
  0.6%, Cliff Road 9%, Moor and Valley Roads 10%. The old town's lanes were 36% at worst (Old Bakehouse Steps): its junctions are now
  evened out (terrain.js `relax`, a lane at most 1 in 7 between its two junctions, each end moved half the excess, 60 times over) so
  the hill is cut and banked as a hill town is: 21% at worst now, 25% up Ship Alley's last few metres. The outside of a hairpin was
  3 m lower than its inside: the flat shoulder either side of a road was 3 m and the height grid is 4 m, so a kerb could sit on the
  slope. 6.5 m out of town (terrain.js `shoulder`): the worst tilt across the Carn Road went from 0.42 to 0.09.
- **Found while building it**: the tunnel's mouths came out 30 m above the tunnel (a junction takes the ground round it; the
  mountain): a node can now be given its level. The pier and the beach huts stood on a 15 m cliff: the beach did not reach the pier.
  Plane crashes are kept out of the tunnel (the ground beside it is the mountain over it).
- **Easter eggs**: a police car cut in chalk on the west face of the Black Carn, a shipwreck under the headland, the smugglers' cave,
  the summit cairn, trig point and sign, a giant sandcastle, a giant rubber duck bobbing in the harbour; at night, the lighthouse's
  beam going round, and something in the tarn.
- **Not in the daily challenges** (`noDaily`): a new map in the rotation changes which map every future day falls on.
- **Hospital, fire station, police station** measured from the town, not the mountain in the middle (`landmarkCentre`): the police
  station in the old town, the fire station on the Cliff Road between the two towns, the hospital just up Moor Road. Nothing is
  built up the hill from Top Road; with houses there the hospital and the police station were both out on the moor.
- Builds in about 7 s; 1,163 buildings, 152 roads. tests/seaside.js draws the plan (`draw`), moves you (`tp`), drives (`drive`), takes
  a still from anywhere (`view`) and measures every road (`grades`).
- **A police station on every map** (game/landmarks.js PoliceStation): *"a police station on every map"*. Two storeys of grey and
  blue, POLICE across the front, a blue lamp over the door, a car park, a flagpole; a shield on the minimap. Placed after the hospital
  and the fire station, 240 m from either, so they keep their places. Its walls are a box a storey high for each floor: the fires'
  building list takes boxes over 6 m and picks the day's fire by its place in that list. Today's city fire daily, with the station and
  without (`window.__noPoliceStation`): the same building (82, -369), 3,484 buildings in the list both times.
- **Tree crowns are not solid**: *"tree foliage not solid"*. The trunk stops you; the crown is there for nothing but Air Rescue keeping
  its landings out from under trees. `window.__solidCrowns` for the old crowns.
- Voice pack 25: Saltmouth's 35 road names and 15 area names recorded (resources/voice/seaside.bin). Its lockdown calls are not:
  tools/voice/lines.py reads the lockdown lines only as far as the end of the first map's list (Wexbury's), so Haldon's, Ashfield's
  and Saltmouth's are spoken by the browser's voice, as Haldon's and Ashfield's already were.
- Checked before the push: city, Wexbury, Haldon, today's daily (city, fire) and Saltmouth, 30 s each at 0, 2 and 5 stars: 0 errors.
- Still to do, asked for later: boats, and vehicles blowing up.

## Saltmouth remade: the Black Carn down the middle, Kilnworth through the tunnel, the Gap Road (2026-12-18)

Driven, then: *"recenter the actual mountain into like kind of sort of the middle of the map ... I want like two sides of this map,
right? Two very different things. So I need the town to be a bit smaller ... less surrounding area near the town. And then you have to
go up this really steep mountain through the tunnel, and you come out to another area almost. I don't want just another road that
kind of just goes around the mountain."* Of the tarn on the shelf: *"it kind of looks really weird ... and I drowned even though I
wasn't even in it. So when I said a lake, I think I meant the lake other side of the tunnel."* Chosen from the ideas: an industrial
valley, no sea on the far side, the same town with less country round it, the tunnel and a hard pass road -- *"once you get to the mid
tunnel, then have a little dirt track maybe that goes up, maybe quite a lot higher, and then that kind of hugs the side of the
mountain. And if you fall off, obviously it's a very long way down."* And *"take a picture of the map ... and put it on the menu."*
Then, from that picture: *"That winding road should start at the bottom of the mountain, the actual mountain ... it should be ultra
steep. So it should wind really steeply up the mountain ... Otherwise it doesn't look really good."*

- **The Black Carn** (world/seasideplan.js `ridgeU`): a ridge the length of the map, north to south, its crest at x 100, 530 m at the
  top, falling straight on both sides. Saltmouth west of it on its bay, the fells close behind; the sea's east edge is the foot of
  its cliffs, so the far side has no sea at all. The tarn is gone.
- **The Carn Road** from the top of the town across to the Carn's foot, then up its west face in 4 legs of 175 m and 3 hairpins
  stacked on the face to the shelf at 175 m, through the 500 m tunnel, and down 4 more legs on the east face to Kilnworth's valley
  floor. The first version climbed 7 legs on a ramp of its own at 0.37, built 240 m out in front of the mountain from the top of the
  town -- the "artificial hill" in the menu picture. Now the legs lie on the face's own slope: a plane through the west face fits it
  within 6.9 m (rms) at 0.886, the east face's within 6.7 m at 0.789, and the ground is held to that plane only under the hairpins
  and faded back to the face within 25-40 m (`FLIGHTS.*.face`). On a face that steep a hairpin crosses 26 m of it, 21 m of climb,
  where the road can climb 5: each leg leaves its hairpin cut up to about 16 m into the face, a rock wall on the inside, and catches
  the ground up by the far end. Its cap raised from 12% to 15% ("ultra steep"); measured, the steepest 12 m is 18% on the top
  hairpin, as the Gap Road's. The Carn is bracken and rock down to its foot and has no trees: grassed and wooded, the road's
  terraces still read as a green hill in front of the grey face.
- **The Gap Road**: off the Carn Road on the shelf, a dirt track (`dirt`: no kerbs, no tarmac wear) up a ledge cut into the west
  face to the Gap at 262 m, and down 5 legs and 4 hairpins on the east face to the reservoir. No boulders and no fence along the ledge. Measured
  from the built ground: 12 m out from its middle the ground is 8-16 m down, 20 m out 14-34 m, 80 m out 54-95 m; driven off it, a car
  fell about 51 m in 4 s. The ledge's flat is 6 m either side of its middle: at 4.6 the rock wall above it tipped the road across
  (87 of 265 points over 0.12, the worst 0.47); at 6, one point (0.22, where it meets the Gap).
- **Kilnworth** (world/seasideworks.js, world/seasidetown.js): the reservoir behind its dam (a concrete face, parapets, a valve tower
  and footbridge), the power station under it (turbine hall, a 140 m chimney, three cooling towers you can hit), pylons and wires
  west from its switchyard, the steelworks (sheds, a blast furnace and stoves, a conveyor, a gasometer), the slag heaps, and a town of
  red-brick terraces with a chapel, the Co-op and the Furnace Arms; the railway down the valley's far side, two level crossings.
- **Hospital, police station and fire station on Moor Road** (seasideplan.js `LOTS`, game/landmarks.js and game/garage.js read
  `hospitalAt`, `policeAt`, `fireAt`): with the old country round the town gone, all three went over the mountain to Kilnworth --
  the hospital at (904, 564), the fire station at (572, -901), the police station at (979, -497). Moor Road, new, straight along the
  top of the town, has a lot for each, levelled to the road (they sloped 8 m); the garages keep 60 m off them.
- **Fixed on the way**: the town's top alleys stood on the mountain's foot (Ship Alley 75%, Prospect Row 36%): the west face is
  narrower south of the tunnel, and Ship Alley is 18% now (the town's worst is Steep Hill, 23%, as before). The reservoir's carve cut
  into Reservoir Road and tipped it 0.32 across: 0.03 with the lake 205 m wide, not 236. A crack of sky showed along the map's east
  edge, where the far terrain met the near: the far ring now starts from the map's own ground.
- **No traffic made on the mountain roads, or sent up them** (game/traffic.js `spurNodes`): the shelf, the tunnel's mouths and the
  Gap are junctions of nothing but roads traffic is kept off, so they were never pruned as spurs and stood as through road: a car
  could be made there whenever the player was within 260 m, and sent there from town (the Carn Road's own cost does not count
  when it is the goal). Driving the new hairpins, a test car met a queue of 11 civilians stopped down them, 24 of the 30 cars on
  the map on the Carn Road, the tunnel or the Gap Road. Now such a junction is a spur. Parked on the hairpins for 80 s, after a
  reload each: before, 20 of the 30 cars on them on average and 27 at the most (85 made); now 0 (74 made). `window.__oldSpur` for the old.
- **Easter eggs**: a police car on top of a cooling tower, steam, and something in the reservoir at night (the tarn's monster moved).
- **Menu picture** (resources/maps/seaside.jpg, game/mapshots.js): from high off the south end of the Carn, the town and the
  hairpins left, Kilnworth right.
- Voice pack 26: the road names (48) and area names (19) as they are now; the old ones (Cliff Road, Gull Cove, Carn Tarn) dropped.
- Builds in about 6 s; 214 roads.

## Boats, a helipad on the police station, cars parked outside it, bull bars, the tunnel, damage and police routing (2026-12-18)

**Boats.** *"Let's chuck in the boats ... fire boats, police boats."* Saltmouth has two harbour launches and a fire boat lying just off
the beach (`map.boatSpots`); stopped on the sand beside one, F takes it, as a car you left (`steal.js`, `BOARD_REACH` 13 m further than a
car). They are vehicles with `spec.boat` (`vehicles.js boatSpec`): `Vehicle._boatPass` floats them on four springs to the water's level
and drives them with thrust, keel drag and a rudder; no wheels drawn, no flooding. Afloat with stars for 4 s, the police boat
(`game/boats.js`) launches out of sight towards the harbour mouth and comes for you; alongside (12 m) with you under 2 m/s for 3 s you
are busted. Police cars that drive into the sea after you flood now (`window.__oldBoatFlood`). Not in the daily, multiplayer or as the
police. Measured: launch top speed 81 km/h; police boat first at 66 km/h, flat out you pulled away to 148 m, so its pace went 21 → 25 m/s
and it held 79-98 m behind over 40 s. First version rammed you along at 26 km/h and never caught you; now it coasts inside 9 m and a
drifting boat was busted at 39 s. The fire boat puts fires out now: *"Make the fireboats put out the fire."* Hold Space (or the mouse, or the pad's X) and its monitor
plays on the nearest thing burning within 80 m (`FIREBOAT_REACH`; the first try at 60 m could not reach a seafront fire 67 m from the
water). It aims itself, so it is a little weaker on buildings than the engine's hose: 0.2 put 5 windows out in 10 s (the hose takes
13-18 s), 0.14 put 6 out in 14 s. `window.__noFireBoat` turns it off.

**Helipad.** *"Put a helipad on top of the police station ... remove the helipad on the repair station, and make the helicopter spawn on
top of the police station."* The pad is on the station roof (`landmarks.js`), `Garages.helipad` returns it and hides the garage pads
(`window.__oldPad`). The AI helicopter lifts off from it only when it is no further from you than where it used to come in from, so 5
stars is no easier.

**Police players start in a bay.** *"If you're a police car, you should always spawn in a parking space."* `Game._policeBay`: one of six
plain station bays, nose to the road, picked by your session id so two players differ (`window.__oldPoliceStart`).

**Parked police cars.** *"Police cars just parked outside ... if you do ram one ... they should know your car ... and they send a police
car over, just like a car crash."* Two patrol cars in the station bays (`stationcars.js`); hitting one files your description at once
(known.js reason `policecar`) and calls a unit out as a crash scene with its own radio lines. Measured: you 6% damage, the police car 22%.

**Bull bars.** *"Doesn't do much damage to you ... [not] more damage to the police car."* `BULL_SAVE` 0.7 off your share for a nose hit.
60 km/h ram: you 3.7% (12.1% without); the police car 30.8% both ways.

**Damage.** *"It should steer weird at orange ... slower and less acceleration at 100%."* No pull below 35% now: drift at 5 s, old 0.2 →
-0.33 m, 0.34 → -2.19 m, 0.5 → -4.43 m; new 0, 0, -2.91 m. Wrecked: top ~71 → 47-54 km/h, 0-50 5.1-5.6 s → 6.8 s or never.

**Recognition.** *"Customising clears recognition ... a tiny car symbol by the [part] they recognise."* Any looks change, underglow too,
clears the car match; the bay's CUSTOMIZATION opens the turntable shop with your own car, game paused, known parts marked.

**Helicopter.** *"Can't see you in the tunnel ... less likely to see you when you're in the trees."* `map.roofedAt` blinds it in the
tunnel; under trees it must keep you in view trunks/5 × 3 s first (`window.__oldTreeCover`). The tunnel is tiled inside now.

**Police routing.** *"Weird glitches on the windy road ... between flat ground and sheer cliffs ... jumped around."* Units on steep
ground keep to the road (`_steepTo`, `__noSteep`); a stuck pursuer shoves traffic clear (`_shoveClear`, `__noShove`). Hairpin chase:
before 0 units reached you in 75 s, 8 jumps, 11 airborne; after 0 jumps, 0 airborne, busted ~85 s. Town chase spotted at 0.7: before 1
reached, 2 stuck, no bust; after 3 reached, 0 stuck, busted. At 0.3 it was worse: old 2 reached (18, 24.5 s), new 1 at 50 s; both busted.

## Textures on what was flat colour: the harbour, the seafront, the farm tracks (2026-12-18)

*"Just double check everything has textures ... the boat building doesn't have textures. And ... the farm tracks ... don't have
textures."* Saltmouth's lifeboat station and lighthouse now get the buildings' brick and slate (`buildingDetail`), the harbour walls and
slipway and the sea wall along the Esplanade the rock grain (`rockDetail`), and the beach huts and the pier a new board texture
(`rockDetail(mesh, 'wood')`, buildtex.js `woodTexture`). Haldon Vale's farm tracks were the lanes' dark tarmac: now gravel-brown with a
strip of grass down the middle (common.js `FARM_TRACK`, `window.__oldFarmTrack`). Then *"make the boats textured too"*: the moored
boats in the harbour and the ones you can drive (game/boats.js boatMesh) in the boards too, under their paint.

## The car thrown off Saltmouth's bumps; officers on foot up the mountain; the boathouse; the boats in the water; the ridges (2026-12-18)

**The bounce.** *"Going like 20 miles an hour, and I kind of bounced and just flew, almost ... going up like a really steep sort of
like bumpy hill has always been a bit weird with the physics."* `tests/hop.js`: your car from rest on flat ground, driven at 32 km/h up
into a rough slope ahead. Haldon Vale, 30 gentle runs: no hops at all. Saltmouth: 6% of its fairly gentle 20 m stretches have a 1 m
step steeper than 0.6 in them (Haldon 0.1%): the crags and broken ground asked for earlier. A trace: the slope ahead goes 0.15 to 1.3
in a few metres, three springs hit their bump stops at once, and the suspension pushed the car straight up its own axis: up and over.
Three changes, all cars: a face steeper than about 34 degrees pushes along its own normal, wholly by 55 (`FACE_FROM`, `window.__oldFace`),
as a wall would, not up the car; below 22 m/s the keel's one-step kick is held as the police's always was (`_keelKick`, `HOP_SPEED`); and
below 22 m/s, rising with every wheel off, 0.8 g more down (`AIR_PULL`; falls are not made harder). `window.__oldHop` for the last two.
Saltmouth, 34 steep runs, a reload between: rolled over 16 to 6, runs with a hop 19 to 15, over 1 m up 19 to 13, median height off
the ground 1.21 to 0.75 m, worst one-step kick 9 to 5.7 m/s. Tried and not kept: suspension travel 0.20 to 0.28 (bottoming 424 to 113
steps, hops and rolls unchanged); a stronger face push (0.9) and 1.2 g (no better than the milder). `tests/hillwall.js` Haldon, runner
200 km/h: wall 0, object 3, as before.

**Officers on foot.** *"I should just be out the side of this mountain, couldn't I? ... I don't really just want it that a thing pops
up saying, oh, you can't be on here ... Unless after like 30 seconds a police helicopter comes."* `game/cornered.js`: at two stars or
more, 45 m from any road and 15 m above it (or on ground steeper than 0.5), no police car within 60 m, for 20 s: the radio asks for air
support and a foot team, the helicopter comes up whatever the stars, and 30 s later, still out of reach, officers on foot have you.
Back down where the cars can get to you, the climb goes back twice as fast and the foot team turns back. Tested on the Carn: called at
20 s, the helicopter over you at about 33 s, busted at 50 s. `window.__noCornered`.

**The boathouse.** *"The boathouse isn't right."* Its slipway was one level slab at the doors' height, in the air over the beach and
the sea; now it runs down the beach into the water to 1.2 m deep, with rails, and a plinth hides the gap under the doors.

**The boats in the water.** *"The positioning of the police boat isn't right."* Every boat sat on top of the sea at exactly the same
height, dead level: now deeper (`BOAT_SINK` 0.35 to 0.6) and riding a slow swell (about ±0.15 m and a little roll; `window.__oldBoatSit`).

**The ridges popping in.** *"The ridges ... render in, you can very clearly see it."* Saltmouth's ground went from 4 m to 12 m detail at
450 m; now 4 m to 560 m, 8 m to 1150 m, then 12 m (`window.__oldTerrainLod`). Built: 1.12 M, 0.29 M and 0.13 M triangles over the 100
tiles; drawn, about 100 k more than before at a time.

Prompts for another Claude to make the police boat and the fire boat properly: `docs/boat-prompts.md`.

## Saltmouth's edge wall charged for hitting it; slits of sky in the far ground (2026-12-18)

*"There is an invisible wall that does damage ... Is that the edge of the map? ... it shouldn't do damage to me if it is the edge of the
map."* It is: Saltmouth's own wall at the heightfield's edge (1.5 km out, high enough for the hills), inside the general plate's at
1.7 km, and only the plate's was free to hit. Driven into at 90 km/h: 34% damage, now 0 (`setEdgeFace`, `window.__oldSeaEdge`). The
ground is drawn on past it, so the hills and sea go on to the horizon rather than ending in white: that part is deliberate.

*"Sometimes ... far away ... a bit of ground has vanished, and you just see like the sky or underneath the map almost. And then when
you get closer, it fixes itself."* Ground tiles side by side at different detail: along their shared edge the coarse one runs straight
across crags the fine one follows. The gap, measured along the tiles' edges between the 4 m and 12 m levels: up to 25.7 m, over 10 m at
9 of 7600 points. Every tile now hangs a 40 m skirt from its edges, coloured and lit as the edge, that stands in the gap
(terrain.js `addSkirt`, `window.__oldSkirt`).

## The helicopter and the map's edge; the end of every map shown; less hold in the water; Saltmouth's stations spread; the quarry (2026-12-18)

**The helicopter at the edge.** *"I hit into it with a helicopter and I just went down. It shouldn't affect the helicopter. Even if I
ram straight into it, it should just be an invisible wall that doesn't do any damage."* Flown at the edge at 40 m/s: wrecked (damage
1) before; now held a rotor's width short of it, damage 0 (`FlyingHelicopter._moveAndHit`, `window.__oldHeliEdge`). On the maps
whose wall is 8 m tall it can no longer fly out over it either.

**The helicopter's route.** *"I'm a helicopter, it even showed on the routing system ... it should just go as the crow flies."* A
route set in the air (or afloat) is one straight line, redrawn every frame from where you are: 2 points, against 197 along the roads
(`Hud._navUpdate`, `window.__oldAirNav`).

**The end of the map, shown.** *"It's hard to know, so you could be in the middle of a pursuit, and then you ram straight into it."*
Nearer than 110 m to the wall a patch of red and white chevrons fades in on it where you are heading, strongest by 12 m, at your
height (so in the air too); nearer than 70 m going at it, EDGE OF THE MAP on screen (`game/edgewarn.js`, `window.__noEdgeWarn`).
And *"I thought the edges of the map have like nothing ... white expanse of sky ... make it so all the other maps have the same
thing"*: Ashfield, Wexbury and Haldon now draw 1.4 km of fields and low hills past the wall, as Saltmouth draws its hills and sea
(`terrain.js buildBeyond`, `window.__oldBeyond`). Wexbury's and Ashfield's ground tiles get the 40 m skirts Saltmouth's got, against
the same slits of sky between a near tile and a far one (`window.__oldSkirt`).

**The water.** *"The water shouldn't slow you down so much. Like when you're a fire engine or a car ... That's too much friction."*
`tests/wade.js`, the Runner from Saltmouth's harbour beach into the sea at about 54 km/h: before (WADE_DRAG 2.0) 40 km/h at 0.5 s,
30 at 1 s, 19 at 3.5 s; now (0.7) 54, 53, 47. It still floods in about 3.5 s in water that deep (`window.__wadeDrag`).

**Saltmouth's stations.** *"The police station, ambulance station, and fire thing are all very close to each other. Spread them out
... loads."* They stood in a row on Moor Road. The police stay there; the hospital is on Kilnworth Road in Kilnworth; the fire station
on the Carn Road at the tunnel's east end, between the two towns. Found with `searchLot` near each place, each within 2 m of level
before levelling (`seasideplan.js LOTS`, `window.__oldLots`).

**The quarry.** *"That clever thing ... the helicopter, like coming, even if you're at like 2 stars or more because of the on the
mountain thing ... Put that on the quarry bit as well."* Up on Haldon's quarry benches you were on two countdowns ("Off the ledges or
you're arrested", and "You can't be up there"). Both are gone there (`window.__oldBench`); the benches count as out of reach for
`game/cornered.js`: 20 s, the radio asks for air support and a foot team, 30 s more, busted. Benches at 4.9, 9.2, 14.8 and 20.7 m over
the floor all count; the floor and the track in do not. A police car under you, more than 5 m below, no longer counts as reaching you
(on the mountain too). And *"textured the quarry and all the stuff in the quarry"*: its faces, boulders and jumps in stone
(`rockDetail`), the track in grit.

## Boats you can take at the jetty; the police and fire boats; aground; the fire crew afloat; the boats' models (2026-12-18)

**At the jetty.** *"There should be 3 or 4 boats, and you should be able to get in those boats, like getting in another car
almost."* Saltmouth's west harbour arm has four boats moored along its harbour side, a launch, a speedboat, a launch, a speedboat, 12
m apart from 40 m out (`seasidetown.js planMoorings`, `window.__oldMoorings`); the police boat lies on the east arm, the fire boat off
the lifeboat slipway. A car drives from the promenade up onto the arm and along it to beside the first launch (`tests/boats.js
jetty`); F there, 3 s "CASTING OFF", and you are in it. The car you came in is left on the arm, as any car you swap out of is. No
sea-wall section stands within 9 m of either arm's root, or of the slipway.

**Whose boat.** *"Make sure you can't get in police or fire engine boats ... but if you are the fire crew, then yeah, you can."* The
getaway driver: "That is the police boat", "That is the fire boat". The police: "Yours is the police boat" at a launch, and in the police
boat it is a police car, its lights with the siren. The fire crew: the fire boat only. An ambulance: "No boat for the ambulance"
(`boats.js boardRefusal`). The police and crews can now take a boat at all: the boats and the swapping (`game/steal.js`) were only run
in the getaway driver's game.

**Aground.** *"People will beach their boats ... if you're like police boat or fireboat and you are literally just on the land and
you're stuck there for like 20 seconds, then a thing pops up saying respawn ... if you're a criminal boat, then you just basically have
to sit there until the police get to you, and you'll get busted."* The propeller is at the stern now: with the stern out of the water
there is no push, and a corner on the ground drags. Run up the beach at 76 km/h a launch went 8.9 m up it before
(`window.__oldBoatGround`), 3.6 m now, all four corners on the ground and going astern does nothing; nosed in slowly it stops 2.2 m
short, two corners wet, and backs off at 23 km/h. On the ground 20 s, barely moving: the police's or the fire crew's boat gets "RESPAWN
AT THE BOAT STATION · R", a boat you took with no stars "BACK TO THE JETTY · R"; either puts it afloat at its mooring, repaired. Wanted,
nothing: in the test the police drove onto the beach and arrested at 33 s. And one found on the way: when a game ended afloat (busted,
or the fire crew out of time) the game holds you with the brake and handbrake, and a boat's brake is astern: it went off backwards at
10 m/s, 20 m in 4 s. Brake and handbrake together now stop a boat, 0 m (`Vehicle._boatPass`, `window.__oldBoatPark`).

**The fire crew afloat.** *"When you're the fire crew, you should choose between fire engine and boat."* The choice is a setting
for now (`pc.fireVehicle` = `boat`; the menu comes with the menu's redo): you start in the fire boat, the engine parked by the lifeboat
station; or F at the fire boat from the engine. Your hose goes with you, from the boat's monitor, aimed the same way, 80 m of reach
against the engine's 46 (`ServiceMode.reach`, `window.__oldBoatReach`). Q, its siren and blue lamps. Afloat, your calls are to the
buildings whose burning side faces water the boat can get to (39 of Saltmouth's 362), and the route is a straight line to the water in
front of it (`boats.js _fireCalls`, `shoreFor`, `window.__oldBoatCalls`). A building burns on its side to the road: picked by being
near the water only, a fire was on the side away from it and from the water 1 window of 4 could be reached. Picked by its side, 4 of 6
fires could be reached all over from the nearest water in front; the sea wall or the houses beside took 5 or 6 windows of 8 on the
other 2. So the water the route goes to is the one, of the 10 nearest in front, from which the monitor's arc (ServiceMode._landing)
reaches most windows: 10 fires of 10 reached all over, 48-55 m off. A building fire on Saltmouth's front, called, accepted, left 20 s,
then the route followed and the hose on it: out in 6 s.

**Too high to reach (2026-12-19).** *"I found it really hard to put out a fire because it was so high up, like on the new map ... too far
away, too high up on a building. I couldn't actually reach it."* The buildings behind the front stand up the hill: of Saltmouth's 39, 23 had
windows more than 16 m over the sea, the worst 39 m; Ashfield had 14 of 60, the worst 22 m. Now none over 16 m (`BOAT_HIGH`), and 80% of the
windows in the water's reach on every map, not only on a river (`boats.js _canReach`, `window.__oldBoatHigh`): 12 buildings left at Saltmouth,
44 at Ashfield. The monitor throws 110 m, was 80. `tests/boats.js putOut`, the hose on them as soon as they start, from where the route
goes: 6 of 6 out at Saltmouth, 5 of 5 at Ashfield, in 6 s at most. (That rig first said none went out: it draws nothing, so the boat's model,
and the nozzle on it, stayed in the middle of the map.)

**No boats for the runner, for now (2026-12-19).** *"If I get into a boat on 1 to level 6, they basically just can't bust me. I can just
basically drive around forever. So just make it so when you're the fugitive, you can't get into boats at the moment. Make it easy to change
back."* `RUNNER_BOATS` in `game/boats.js`, false; true puts them back. F by one says they are locked up. The police's and the fire crew's are
as they were. Still to do, another time: police that can bust you afloat, at every wanted level.

**The models.** *"Generate prompts for the police and fireboats ... two different variants of like civilian boats."* Written by chat
Claude from `docs/boat-prompts.md` and dropped in as they came (`game/boatmodels.js`): a police RIB in navy and blue-and-yellow
checks, a red fire boat with FIRE RESCUE down its sides and a monitor on its foredeck, a wooden-decked harbour launch and an open
speedboat, the civilian two in five paints each. 6,500-7,900 triangles each, 42-77 pieces and 30-50 ms to make. Each kind is made once
and copied, its pieces merged one to a material: 11-16 draws a boat, the six at the harbour 92 pieces against about 370 (`boats.js
boatModel`, `window.__rawBoats`). The chase camera sits further back and higher in a boat (`chaseFit`).

Still to do: the police boat chases in a straight line, and when you are across the harbour arm from it it stays against the arm.

## Damage free until orange; five stars keeps coming; fire engines, ambulances and police over Saltmouth's mountain; its old town (2026-12-19)

**Damage.** *"It shouldn't slow you down or give any effect until it ... [is] orange on the thing, and then ... it shouldn't be quite as
fast."* Speed, grip and steering are as new up to where the bar turns orange (0.355), and go from there to the same worst as before at
1.0 (`physics/vehicle.js` ORANGE, `window.__oldDent`). City, flat out 30 s, top km/h: at 0.34, 131 before, 159 now, the same as
undamaged; 0.37, 153; 0.55, 123; 0.69, 101; 0.85, 78; 1.0, 55.

**Five stars with nobody left.** *"I managed to wreck every single one of them ... there were like 4 police cars, and there were no
more police cars spawning. Is it because I was basically just going around in circles ... trying to repair constantly?"* Yes. A wreck
was only cleared away once you were 200 m from it, and each kept its place on the board (`vehicleLimit`); so did Saltmouth's six moored
boats and the police station's parked cars. And the limit, cut from 40 to 22 and 14 when the frame rate dips, was never put back. Now
up to 8 wrecks, boats and parked cars take no place (`Game.carCount`); of more than 4 wrecks the oldest goes after 15 s, out of sight or
over 45 m off (`Dispatcher._clearWrecks`); and the limit comes back 6 at a time after 20 s at 45 fps (`Game._trackBoard`).
`window.__oldBoard` puts it all back. `tests/levelfive.js`, round and round a garage, a car wrecked every few seconds, 15 wanted:

| Map, limit, length | | Cars on you | Least | Refused, board full | Sent |
|---|---|---|---|---|---|
| Saltmouth, 22, 150 s | before | 3.0 | 1 | 92 | 24 |
| | now | 13.5 | 12 | 38 | 74 |
| City, 22, 150 s | before | 11.4 | 8 | 80 | 28 |
| | now | 15 | 13 | 8 | 47 |
| Saltmouth, 14, 100 s | now, parked cars still counted | 4.6 | 2 | 55 | 24 |
| | now | 9.2 | 8 | 46 | 32 |

**Fire engines and ambulances.** *"It was just doing circles in a bit of empty grass. It had no idea what it was doing ... go up the
windy road and then through the tunnel and then the other way again."* To a place part way along a road the route ended at the nearer
junction and the last stretch was bare points with no road on them, so it was driven as open ground: aiming 26 m ahead, it cut across
every hairpin of the Carn Road, 1.2 km of it being "the last stretch". It is one route now, right to the spot
(`RoadGraph._toPoint`, `window.__oldToPoint`), down the middle of a mountain road, the 1.2 km edges cut up at 240 m
(`window.__oldLongRoads`), slow into the hairpins, no turning where there is a drop (`Driver.markRoad`, `window.__oldSteepRoad`), and not
by the old town's alleys. A boulder 0.9 m from the tarmac on the outside of a hairpin stopped everybody, old and new: the boulders stand
2.2 m further back (`window.__oldRocks`). Three short bits of the Esplanade's sea wall stood across the road where it kinks; gone.
`tests/overmountain.js`:

- Car fires on the mountain road: 12 of 12 reached, 0 circles. Before, 2 of the first 5 were not reached in 300 s.
- Fire engine, 8 places, out and back, half of them the far side: 16 of 16, 52 km/h, 140 s slow in all, 6 put back on the road. Before,
  2 of 12 never got there one way, 818 s slow.
- Ambulance, 12 out and back: 24 of 24, 52 km/h, 11 put back, nearly all of them turning round in the old town to set off home.

**Police on the mountain.** Patrols held 62% of their grip into the hairpins, kept to the road, and one whose route was lost asks for the
same place again. West town to Kilnworth: never got there in 240 s, 24 routes lost, before; 260 s, no stops, 0.2% of it off the road
now; and 314 s back. A patrol with two wheels off the edge used to be driven round to face the road and went down 60 m of mountain: it
backs up now (`Officer._offMountain`). Chased over it (`tests/beat.js` chase, 2 min, a 70 km/h ghost slowing for the bends):

| | Behind, m | Falls | Hits | Off the road |
|---|---|---|---|---|
| 3 stars, west to east, before | 8 | 8 | 81 | 33% |
| now | 10 | 0 | 79 | 17% |
| 5 stars, east to west, before | 75 | 11 | 26 | 48% |
| now | 10 | 3 | 57 | 31% |

**Patrols in the old town.** *"The routing system when they're like patrolling with the police cars in the towns and especially on the
windy roads, they aren't very good."* By the streets, not the alleys (4.6 m) and lanes (5.6 m) unless that is where it is going
(`RoadGraph.tightLane`); 36 km/h on the streets, 25 in the lanes; to somewhere ahead of it, not behind, so it does not turn round in a
5.6 m street (`Officer._beatTo`); and on its own lane it no longer steers away from the houses: the route is clear of every wall, and the
house on the inside of a bend pushed a car doing 56 km/h over the kerb on the outside (`RoadGraph.holdLane`). `window.__oldBeat`.
Sixteen trips across it (`tests/beat.js` trips, 110 s each):

| | Got there | km/h | Stopped | Off the road | Wrong side | Knocks | Reversing |
|---|---|---|---|---|---|---|---|
| before | 11 of 16 | 36 | 11% | 17% | 17% | 7 | 115 s |
| now | 14 of 16, the other 2 still on the way | 28 | 5% | 4% | 4% | 1 | 29 s |

**The old town's traffic jam.** With no police at all, the ordinary cars where you start stood still 37% of the time, and at the bottom of
Fore Street 23%, one of them for 115 s: two that met in a 5.6 m lane stayed there, nose to nose, and everybody behind them. The lanes are
one way for the traffic now, each the other way to the next (`edge.oneWay`, `game/traffic.js` narrow; the player and the police go as they
like), no car is made in one, none goes in the alleys, and a car gives way to one coming the other way that turns into the same road. Stood
behind something for 40 s out of sight, it goes. `tests/jam.js`, 150 s, 28 cars or so within 400 m:

| | Stood still, before | now | km/h, before | now |
|---|---|---|---|---|
| Where you start (-785, 319) | 37% | 1.8% | 15 | 40 |
| Bottom of Fore Street (-600, 250) | 23% | 0.7% | 26 | 36 |
| The middle of the town (-500, 150) | not measured | 6.2% | | 34 |

Keeping them out of the lanes altogether was tried first: 0% and 54 km/h, and no traffic at all where you start, the streets there being
joined up by nothing else. `window.__oldLaneTraffic`.

**Kilnworth's streets.** Each terrace ran 6 m past the street at its end, the junction was made at the terrace's end, and the street bent
5 m over to it and back. A patrol could not get round the corner: wide on to the pavement, stopped at a wall, 4 s, back, and again. The
rows end at the street now (`seasideplan.js`); a patrol does 43 km/h there and along the sea front (`edge.calm`).

Saltmouth only. Tried on every map, the city's patrols went from 58 km/h to 42 and from 1% of the time off the road to 6.

Parked up in six places for 90 s, three patrols round you (`tests/beat.js` beat):

| Where | | km/h | Stopped | Off the road | Knocks |
|---|---|---|---|---|---|
| Old town, west | before | 28 | 12% | 22.5% | 4 |
| | now | 36 | 1% | 1% | 0 |
| Old town, Fore Street | before | 26 | 21% | 3.3% | 7 |
| | now | 34 | 2% | 0.4% | 1 |
| Foot of the Carn Road | before | 29 | 14% | 24.2% | 1 |
| | now | 31 | 12% | 8.6% | 1 |
| Far side of the mountain | before | 49 | 7% | 1.9% | 3 |
| | now | 56 | 0% | 0.1% | 0 |
| Kilnworth, high street | before | 35 | 11% | 9.5% | 6 |
| | now | 32 | 7% | 6.9% | 0 |
| Kilnworth, east | before | 35 | 13% | 11.6% | 8 |
| | now (two goes) | 31, 30 | 8%, 12% | 5.3%, 1.8% | 0, 3 |

**The other maps**, for anything broken on the way. City patrols 58 km/h before, 53 now, no knocks either way. A 90 km/h ghost in the city was
with a police car 65% of the time and 66%; at 120, 21% and 22%. Haldon's patrols 54 and 55 km/h. Wexbury's fire engine, 16 trips: 1 not
there in 240 s both times, the same one, stuck beside two more engines on the station's apron; 399 s slow before, 320 now.

Still to do: two patrols can meet head on at a Kilnworth corner,
and the engine on Wexbury's apron.

## A new menu, one question at a time; the fire crew, the ambulance and boats in multiplayer (2026-12-19)

**The menu.** *"redo the menu… multiplayer or single player… choose… fire crew… choose your car. Then choose your map… Daily challenge… easy to
get to… joining… code… choose your car… runner greyed out."* One question a screen (`core/menu.js`): the daily, single player or multiplayer;
who are you; engine or boat; which car; which map. What cannot be had is greyed out and says why: the fire boat off Saltmouth, a second
getaway driver, a crew where there is a getaway driver. Joining connects first, so the jobs shown are the ones that game has room for; BACK
from there leaves it.

**Anybody can be anything, but a getaway driver and a crew never meet.** *"I want it all interchangeable… if one person is the fire crew or
ambulance, the other person can't be a runner."* Each player's job goes round with the game (`net/session.js` `DEPTS`, `deptRefusal`). With a
getaway driver hosting, the chase as it always was. Without one, an open world (`Game.netOpen`): the host runs the traffic, the patrols and
the fires, everybody does their own job. The server passes every message on as it is, so it did not change.

**Played through with two tabs** (`tests/coop.js`, which also clicks through the menu; a tab that is not in front does not run, so it steps
both by the clock on the wall). Host and guest: fire and police, police and fire, ambulance and fire, fire and ambulance, getaway driver and
police, two fire boats, a speedboat and the police boat. What that found:

- **No guest saw any fire at all**, in the live game as well, since somebody could be trapped in one: the casualty went over as `t`, which is
  the message's own type, so it arrived as no message. `tr` now, and an event's own fields cannot be written over (`sendEvent`).
- A guest's water did nothing to a building or a car on fire: the host keeps those under other names. Found by its numbers now. A house fire of
  five windows went out in 8 s of water.
- A car or a wreck on fire had no place on the guest: it was looked for on the squares of a forest fire. It is sent with where it is.
- The guest's ambulance losing a patient ended their game with nothing to press: only the host can start again. With others in the game it is
  said, and the next call comes. So for whoever was trapped.
- The crash an ambulance was sent to was on its own screen only. Its wrecks and the police there are everybody's now (`SCENE_ID`), and the car or
  boat a guest got out of.
- A fire crew in somebody else's game had a fire every ten minutes, the host's own. The first comes in 20 s and the next 75 to 120 s after one is out.
- Typing a wanted level where nobody is a getaway driver put the stars on the host, whatever they drove. *Nobody is wanted in this game.*
- A guest's own cannon pointed straight ahead whatever they aimed at. And everybody's water is seen by everybody.
- No plane and no train crash with others in the game: the wreckage is only on one machine.

**Boats.** *"add boats to multiplayer."* They were off there. Each mooring's boat has its number, so the same one is gone from everybody's jetty;
left somewhere, it stays there; back on its mooring when its player leaves. A second fire boat starts beside the first. With a fire boat out, the
fires are by the water. A friend in the police boat arrests you in your speedboat in the same five seconds.

**Your own car in the sea.** In a boat, with the car you came in pushed into the water, starting again put you in a car that had been taken away,
and the game stopped. On your own too. It goes back on the nearest road now (`_backOnRoad`).

**"Control, all units, suspect vehicle is the suspect vehicle."** Afloat. Not said of a boat.

## Ashfield's river: boats under the bridges, a container ship, the docks, a fire in the container yard (2026-12-19)

**The bridges.** *"On the American map, there's a river. Make it so with the bridges over the river, make it so you can drive a boat underneath
them and check, because I imagine there will be a lot of bugs with the boats going on land and also going underneath bridges."* They were level
with the banks, 1.4 m thick over water 2.4 m below: 0.8 m of air, for boats that stand 3.1 m out of it. The water is 1.2 m lower (`WATER` 3.6 to
2.4), and all twelve rise 2.4 m over the middle (`HUMP`) and are 0.9 m thick: 5 m of air in the middle, 4.2 m 20 m off it, where the piers are.

- **To the game, a bridge was the ground.** A boat under one was aground on it, and the camera was thrown up on top. What a boat asks is the bed,
  and what stands in it (`bedAt`); what the camera asks, over water, is that and the roof over its head (`Camera3.roofAt`), which it stays
  under. `window.__oldUnderBridge` for before. The launch down the whole river and back, 326 s: never stopped, nothing touched, the camera under a
  deck for 373 of its steps and in or over one for none (`tests/river.js` length).
- **The first try left steps in the road of up to a metre.** Each bridge had its own rise, flat from side to side, and avenues run along the river
  with streets crossing them. The game's own driver stuck at one of 26 (`tests/everyroad.js`). One surface for every deck now (`deckLine`), by where
  it is and not by which bridge: 26 roads, both ways, none.
- One of the ring motorway's columns stood in the middle of the river. Not now.
- **No boat could turn round in it**: flat out with the wheel over, 47 to 51 m, and the river is 48. The rudder hard over costs way now, as it does
  (`BOAT_HELM`): 36 to 44 m, and 17 to 24 at a third.

**On land.** Flat out at the bank in twenty places: 5 to 7 m up it at most, and half of them have to stay there until somebody comes, as asked
before. Flat out into the ship, the quay, the stage, the moored boats, a pier and both ends of the river, in each boat: it stays upright, rides up
0.4 m at most, loses 0 to half its condition and backs off again. The two ends are banks like any other (`tests/river.js` ram).

**Wedged, and nothing offered.** Nose up on the bank the stern's two corners stay in the water, and stuck was one at most; and rocking it back
and forth started the count again. A launch sat there 36 s, half a metre from where it stuck. It is by whether you get anywhere now: not all
in the water, and 3 m in 20 s (`window.__oldAground`). Every boat run up the bank in seven places and rocked: off it, or offered the way back,
all of them (`tests/river.js` wedged), and the same on Saltmouth's beach. Wanted, the police boat is alongside in 20 s with cars along the
bank, and you are caught at 44 to 64.

**The docks** (`world/cityport.js`). *"I almost think there should be almost like a container ship."* The quay on the east bank south of Third
Street, three cranes, the *Ashfield Trader* alongside (92 m), a yard of containers behind, and Dock Road round it all, which traffic and patrols
use. Down a ramp from the quay to the landing stage: six boats, as at Saltmouth, taken the same way. But for the few houses in
Dock Road's way, every building in the city stands where it stood, and the garages and the stations: the new part takes no numbers from the
map's own.

**"I can imagine a fire is at a container yard. That'd be super cool."** One building fire in five with the docks in range is there, three in ten of
those on the ship (`PORT_SHARE`, `SHIP_SHARE`); left to chance it was 40 buildings in 3,600. Nobody is trapped in a container, and none in the
daily, where somebody always is. The engine from the station: at the yard in 89 s and out at 104, at the ship in 94 and 114.

**The fire crew afloat** start at the stage, their engine on the quay. A river's banks are lined with the backs of houses, so afloat the side to
the water burns, if nothing stands between: 2 calls of 24 were behind a house or a raised road with none of their windows in reach, so those 12
buildings of 60 are left out. The boat said SALTMOUTH on its stern.

**The police** after a car parked by the river, 75 s each place (`tests/riverchase.js`, which had stopped telling them where you are): 2 to 6 m
from it at all four tried, none in the water; the old map, 3 to 6 m at five, and none. After a speedboat, the police boat was alongside in 30 s,
and that was that.

**Two players** on it, a fire boat and a friend who takes the police boat: each sees the other's boat, the car left on the stage and the fire.

**START was cut in half** on a window 768 px high: the menu squeezed its own buttons to fit. It scrolls instead, and only
down: on a phone a glow past the edge gave it 29 px sideways as well.

**All five maps** run clean (`tests/allmaps.js`), the daily and a getaway both started by clicking through the menu. The docks add 1 to 3% to
what is drawn. `tests/riverchase.js` before this said nobody ever reached you, on the old map as well: it was the rig.

Still to do: the engine on Wexbury's apron.

## Saltmouth's railway through the mountain, two stations, a tight tunnel; patrols not for you; the helicopter's ceiling; Kilnworth opened up (2026-12-19)

**The railway.** *"It needs to run straight through the mountain, and have a station at either side of the mountain."* It ran down
Kilnworth's valley alone and never came near the Black Carn. Now (`seasideplan.js planRail`, `STATIONS`): in at the west edge behind
Saltmouth, Saltmouth's station over Moor Road, under the Black Carn dead straight and level for 737 m south of both lots of hairpins,
Kilnworth's station between the gasworks and the steelworks, and out by the south edge as before. 4.2 km, six level crossings. The
stations are Wexbury's (`station.js placeStation`), each with a road to its car park; the train stops at both for 25 s. The timetable
takes any number of stops now and is still a function of the clock alone; Wexbury's is the same as it was to the centimetre, every quarter
second of it. One road had a point exactly on the line and so no crossing was found for it: the line was moved 1.3 m.

**The tunnel.** *"Super tight, only big enough for the train."* 3.7 m wide for a train of 2.8, no walkways. *"Those barriers on the UK map
... the same barriers on the exact entrance"*: Wexbury's gates, taller, on both mouths. At 30, 80 and 150 km/h, from outside and in,
nothing gets past them shut.

**The train pushes you out.** *"You're gonna get rammed by the train, and you're just gonna get pushed out the other end ... make sure it
gets cleanly pushed out. You don't just get stuck, and then the train just stops or completely bugs you into the wall."* Its nose is a wedge
made to throw a car to one side, and in there the side is a wall. So what it meets in the tunnel it carries in front of it, square on the
rails, at its own pace, several nose to tail if there are several, and lets go outside the far gates (`Railway._pushOut`,
`window.__oldTube`). 30% damage, once. `tests/tunnel.js`, 12 ways of being in there, both directions, crosswise, backwards, at full throttle
either way, steering into the wall with the handbrake on, and three cars at once: all out of the far end, none more than 0.7 m off the
middle, all upright. What did not work: let go straight ahead with a shove sideways, the tyres put it back beside the line within a second
and the train ground along it; now its nose is turned out 13 degrees over the last 14 m. And a car lying across the tunnel was charged for
the walls while it was being straightened and came out a wreck (`Vehicle.carried`).

**Patrols.** *"The spawning of the police cars when they're patrolling is almost kind of so obvious that it's basically for you ... 3
police cars just spawned on the dirt track. Like, what were they doing there, right?"* With nobody wanted they were put down 130-360 m
from you, up the road you were on first, on any road at all, and then kept within 650 m of you. Now each has a beat of its own
(`Game.spawnPatrol`, `window.__oldPatrolSpawn`): 380 m off at least, 720 if you are flying, out of sight, 450 m from the next one's, on roads a patrol
has any business on (`RoadGraph.beatRoad`: no dirt, no farm track, no hairpins), the first within a drive of you so that you do still meet
police. `tests/patrolspawn.js`, held over the dirt track for five minutes: nearest one put down 825 m off, none within 600 m, 1.6% of their
time off their roads. It took four goes: 22 to 34% of the time one was still crossing the mountain, because with few junctions near it a patrol picked
any on the map, and because going on over the Carn Road and back saved it turning round. One answering a call still may. The daily has no patrols spawned and is as it was.

**The helicopter.** *"The helicopter can't seem to get any higher than the peak of the mountain."* The ceiling was 420 m on every map and
the Black Carn is 522. It is 350 m over the highest ground now, where that is more: 875 m at Saltmouth (`window.__oldCeiling`).

**Kilnworth.** *"Make the town a bit more open, a bit more like the UK map. So it's kind of different to the other town."* Seven straight
rows of brick terraces 70 m apart are five wide bowed roads 105 m apart, houses back from them in gardens with drives and parked cars,
trees, some of them rendered, a wide-pavemented high street and a green with the chapel on it. *"And maybe make it a touch bigger"*: then a
sixth road to the south (Victoria Terrace) and 60 m wider, 570 by 525 m.
Patrols there, 80 s each by the green and by Mill Street (`tests/beat.js` beat, the game's own runaways off): 50 and 47 km/h, never stopped for nothing, 8.4 and
6.6% of the time off the road, 1 knock and 0; the terraces were 32 km/h, 7%, 6.9%, 0 and up to 12% and 3.

**All five maps** run clean (`tests/allmaps.js`), the daily too, from a copy of exactly what was pushed.

## Six fire engines, and forest fires that get away (2026-12-19)

*"Make the actual fire station just have 6 fire engines ... make it the actual fire station bigger and just add 6, not another one ... if the
fire engines don't get there within like a certain amount of time, the fire starts rapidly spreading ... a fire engine took ages because it
was the other side of the mountain. And the forest fire should have been absolutely massive. And in that situation, that fire engine should
call for backup."*

**The station.** Six doors, six engines, on the lot it has always had (40 by 30 m), so no map, route or daily moves: the engine house 31.6 m
wide (was 26), bays 5.2 m apart (was 6), offices upstairs (`landmarks.js ENGINE_BAYS`). Yours is the bay it always was. All six home at once
off one fire: each in its own bay within 0.8 m, 85 s at the longest from turning in.

**Away (`Emergency._wildUpdate`).** A forest fire with no water on it 70 to 130 s after the call (`WILD_AFTER`, so only sometimes) takes off:
up to 240 squares (42 was the biggest; 130 with others in the game, each being sent to them), about 240 m across, in 45 s. One spread in
six is an ember landing 2 to 4 squares off, over the road. It goes on into the trees past the hoses' reach: those squares burn themselves
down in 260-420 s, or 12 s once nothing by the road is left. First 90-150 s: the first engine round Saltmouth's mountain took 260 s and found
them burnt out. Cordons with the fire at their feet leave and the road is closed again further out. Never in the daily. `window.__noWild`.

**Backup.** Whoever is there asks for an engine for every 14 squares burning, over the radio: an engine there, or you with your hose on it.
Nobody there 100 s after it took off, Control sends one more. A train or plane crash still gets three. `tests/wildfire.js`, the engine held
60-70 s: Haldon, there at 138 s, six in all, out at 308 s. Saltmouth, the other side of the mountain: there at 266 s, 161 squares by the road,
out at 624 s. 1 ms a frame to draw at 240 squares (5.5 ms a step without, 7.1 with).

## Trees, speed and the mountain: officers on foot (2026-12-21)

*"It activated when I went through there. It shouldn't activate through there because it's just some hills... It's only on the massive
mountain bit... you can only bust if you're going under 20 miles an hour... I was doing 40 miles an hour through these trees. And they
managed to bust me somehow."* Two rules said "officers on foot". The wedged-in one (`game/heat.js`) counted tree trunks as walls and
went on counting while you drove; the climbing one (`game/cornered.js`) took any steep or high ground. Now neither runs at 20 mph or
over, trunks are not walls, and the climbers come only on the Black Carn (`mountainAt`) and the quarry benches. `tests/onfoot.js`,
off-road places on Saltmouth that count as out of reach, 40 m apart: off the mountain 747 before, 0 now; on it 739, now 964.

## The best way up the Carn Road (2026-12-21)

*"They're super slow... find the actual optimal route for them to go up both sides of the windy road."* `tests/climb.js`, one unit
from the foot to you at the tunnel's mouth, three stars, nobody else: west about 51 s, east about 43 s, 70 km/h.

| What was tried | West, s (patrol, interceptor, SUV) | East, s | Kept |
|---|---|---|---|
| As it was | 52.5, 51, 50 | 44, 42.8, 42 | |
| A line across the road's width (`Driver._raceMountain`) | 52.3, 50.3, 48.8 | 60.8 (hit twice), 42, 42.3 | yes |
| Hairpins on 75% of grip, not 62% | 64.8, 53.8, 55, all hitting | 42.5, 41.3, 41.3 | no |
| Full throttle on the climb whenever under speed | 51.3, 49.8, 48.8 | 43.3, 42, 42 | yes |
| Braking later, counting the hill | 52.5, 50.3, 48.8 | not measured | no |

So one car was already near what the road allows: 1-2 s gained. In a whole chase the loss is elsewhere. At three stars, 80 s,
2 of 15 reached you and 5 stood still on the hairpins with no route, in the way. Now a unit stood so for 4 s comes after you
(`window.__oldIdle`). One run since (`tests/carnchase.js`): none stuck, busted. Not a proof: it happened in some runs and not others.

## The police station, resets in a shared game, and the station car park (2026-12-21)

*"Every time he should load in, he should always be at the police station... if the person hosting the game presses R or restarts
the game, the other person's car should always reset... His damage didn't reset."* A police guest starts in a station bay, not two
streets from the suspect; the host's R or restart mends their car and puts it back (`_netResetMine`). *"I also kept on seeing
civilian cars spawn in front of me. Maybe when he was far away."* "Too far to see in the fog" was measured from the one player the
car was made near; now from everybody. *"The computer controlled one should always take off from the police station helipad... have
it go back and actually land on top."* It does, at 75 m/s over the extra distance, and the refuel clock runs as before, so wanted
level 5 is no easier (on Saltmouth: there in 8 s from 600 m, back and down in 12 s). *"More police cars... one really fast
interceptor... they should deploy from there."* Three at the station, nose out, one an interceptor; wanted within 300 m they turn out
(`game/stationcars.js`). *"The car park at the train station... has a bit of a dip."* Station Road pulled its mouth down 0.9 m; level
now (`levelStationParks`).

## The police boat's way (2026-12-21)

*"The police boats, because their routing system is kind of bad."* It drove at you and swung off for land within 26 m. Now, with
open water between, it goes for you, led a little; else round by `_waterPath`. `tests/policeboat.js`, Saltmouth, 8 pairs with no
straight line, seconds to within 15 m: before 20, 33, 29, 24, never, 32, 16, 47; now 19, 19, 28, 24, 11, 23, 11, 23.
`window.__oldBoatRoute`.


## The old mine under the Black Carn (2026-12-21)

*"I want there to be a shaft going down with a little danger sort of symbol, really tight, barely lit. And just have a massive tunnel
system underneath the mountain ... and have multiple openings."* `src/world/mine.js`, Saltmouth only: two mouths at the west foot
(about -250, -560 and -250, -745) and one on the Kilnworth side (515, -545), runs 5.4 m wide dropping to 54 m, two caverns, a dead
end, a bulb every 27 m. Police did not follow (no road goes in; they do since 2026-12-23, below), and being down there does not count as cornered.

What it took, all measured with `tests/mine.js` (every route driven both ways):

* The runs go 160 m under the Gap Road. Cutting the height grid for them sagged the road's tarmac down into the mine, so after the
  collider is made the grid is put back to the mountain, and only something far below it is given the mine's floor
  (`heightAt(x, z, y)`, the camera, the crash camera, the heat's stranded test).
* A cut 3.6 m wider than the walls tilted the car on diagonal runs (a 4 m cell's far corner was still mountain): 5.8 m.
* Floors are level into every join; sloped to the node, the cavern's floor and the run's differed and the car sank into it.
* Sharp turns in the caverns: a follower got through 5 of 10 waypoints of one route; wider caverns and two runs re-joined away
  from the first cavern, all four routes complete with 0-1 touches.
* Underground the sky and the terrain are not drawn and the background is black, so no join shows daylight.

`window.__noMine` for none.

## Big hills: your car no longer rolls off a bank (2026-12-21)

*"It's just pretty weird physics when you're going up these big hills."* Traced in `tests/hop.js`'s rough climbs on Saltmouth: one
wheel meets a steep bank, at anything down to 8 mph, the car tips on past 50 degrees, and every big upward kick after it is the body
bouncing on the hill on its side. The police already had a guard against rolling; your car now has it too, only with a wheel down, on
ground rising more than 1 in 4, under 22 m/s (`Vehicle._onSteepHill`, `window.__oldHillFlip`). Not in the air, so cliffs tumble as
before; not on the flat.

35 climbs straight up at 30 mph, grade 0.25-0.8, before -> after: rolled 9 -> 1, runs with a hop 27 -> 13, thrown over 1 m 28 -> 17,
kicks 43 -> 23. 32 gentler climbs at 20 mph after: rolled 0, hops 7.

## The mine again: the camera, the rock, the lift at the door (2026-12-21)

*"There's glitches with the camera ... you need to texture the mineshaft. Also ... when I went in, there was a bit of weird sort of
movement from my car. It seemed to like kind of go up a bit."*

* **Lift:** between a mouth's open cutting and the first roofed cell, the ground the wheels were told of stood between the floor and
  the mountain. Now anything under a run's roof gets the floor. Two mouths also sat on a rise and the run climbed from them: moved
  to the foot of the slope, everything downhill of the mouths.
* **Camera:** it is brought in along the line from the car until no rock is between (round bends, into joins), not clamped to the
  nearest run; nothing hides the sky and terrain any more (that popped).
* **Holes:** `holes()` in `tests/mine.js` looks six ways from every run with the sky magenta: 166 of 1014 views showed it, up to 97%
  of the screen (the caverns had no roof over their rounded ends; a sloped profile left wedges at every join). Runs are now square in
  section, rounded at the ends, a wall only where it is in no other run: 21 views, none over 1.6%.
* Rock and timber textures, painted on canvases.

## Cars that blow up, car fire of its own, thinner smoke (2026-12-21)

"I want cars to now be able to blow up ... once smoke appears, the police cars will be disabled. But if you keep ramming them, then
it might like catch fire and then blow up ... a fire engine per car ... make sure that I never do like a little bump and then it'll
blow up. It should only happen if there's a big bump, massive smash." Police and civilian cars (never a person's, never the daily).
`src/game/burnout.js`; `window.__noBurnout`.

What does it (`Vehicle.bigHit`, the hardest change of speed in a step):

* 18 m/s or more in one knock; or 8.5 m/s of fall landed on the roof; or 16 m/s of fall any way up.
* A car already done for (police disabled, civilian past 0.7 damage): three rams of 5 m/s or more (10 counts two), then 3.5-5 s alight.

Measured (`tests/burnout.js`): 2.5 m on to the roof no, 3.5 m on to the wheels no, 10 m on to the roof yes, 21 m on the wheels yes;
six 20 km/h bumps on a disabled car no; one 45 km/h ram on a whole car no; rams at 60 and 100 on a disabled one yes; into a building
at 50 km/h no (13 m/s), at 100 yes (29). 150 s of five-star chase: nothing blew up. (One did in an earlier run, at the moment the rig
teleported the player on to the road: the rig's, so far as the timing shows, not proven.)

The wreck is the car's own model with its paint charred (rust and ash where it was light, so doors and windows still read), sat on
bare rims. An exploded car's body is replaced by an inert stand-in: anything still holding it would otherwise panic Rapier.

**Fire on vehicles** (`src/game/carfire.js`): "the fire always looks a bit odd ... It just doesn't look very good on vehicles."
It was drawing the buildings' flames, metres across. Now nine small noise-shaped tongues per car (bonnet, windows, roof, arches),
thinner smoke and fewer sparks; buildings and woods are as they were. `window.__oldCarFire`.

Also: crash camera for civilian cars (`window.__oldSlowCars`); your own car's smoke thinner, to the side, and faded near the lens
(`window.__oldSmoke`); at one star, wrecking a police car within 25 m makes it two.

Not tried: a joined game (the host sends `boom`; the guest's side has only been called by hand).

### The same day, after it was played

"My whole game just freezes for like a second" / "the flames didn't actually move onto the car" / "they almost look a bit cartoony"
/ "they should start smoking when they have quite a lot of damage on them, and then they should just blow up when they get
disabled, basically when they can't move, and that's it."

* **Rule**: the three-rams-and-a-fuse stage is gone (and its numbers above). Smoke from 0.55 damage; disabled (civilians: the same
  damage) = it blows. A massive hit, roof landing or big fall still does it at once. So the knock that tips a badly smoking car
  over can be a modest one. A drowned car does not blow.
* **Freeze**: the first blast cost 475 ms to paint the burnt skin on the CPU and 288 ms building shaders. The skin is now burnt in
  the shader, and `Burnout.warm` draws everything once, tiny, at the start (about 200 ms there). First blast after: 23 ms + 19 ms,
  no new shader programs. (`renderer.compile` alone did not do it: it built different programs from the drawing's.)
* **Fire on the car**: the fire's cells were left where the car was when it caught. They ride it now (shoved 5.4 m, still on it).
* **Flames**: smooth teardrops replaced by domain-warped noise that tears off at the top, no outline.

## Repair station swaps, speeding alone, one police car at a wreck, a better boom, fences, tunnel seams (2026-12-22)

* **Customization**: from the main menu it is still the turntable; at the repair station it is the old little row of options
  again ("only like if you're in the main menu ... that's when I want the close up"; `window.__turntableInGarage` for the turntable).
* **Another car**: in the repair bay, stopped, nobody after you, not the daily: CHANGE CAR gives the three free cars (paint and looks
  kept; the police no longer know the car). A police player next to their station can change between the two police cars, in any
  mode but the daily. `window.__noCarChange`.
* **Speeding alone**: a driver who sees only speed no longer phones it in ("with just speeding, like nah, it's not enough"). Sliding,
  the pavement, loose ground at pace, a knock or street furniture still can, fast or not. `window.__oldSpeedCalls`.
* **A wrecked car**: one police car now drives in out of sight and holds short of the fire until it is out, with your description
  if you were within 80 m ("they instantly just spawned like 2 police cars at either end of the road"). Plane and train crashes and
  fires of buildings keep their closed roads. `window.__oldCarCordon`.
* **Boom**: layered (crack, thump falling 115 to 30 Hz, rumble, whoosh, falling debris, an echo tail), peaks under 1.
  `window.__oldBoom`. Judged by its numbers only: nobody has heard it yet.
* **Officers on foot** (stuck between walls, or up the mountain out of reach) only counts in a pursuit or while you are within 60 m
  of where they lost you ("I'm basically in the same place, but I kind of moved quite a lot"). `window.__oldFootAnywhere`.
* **Saltmouth shelf fences** are street furniture now (8 panels, 38 kg): a car goes through and they go over. Before, drawn only.
  `window.__oldFence`.
* **Railway tunnel seam**: its walls were boxes 63 m long; a car 0.6 m off centre at 17 m/s dropped to 4 m/s (0.4 damage) at
  the join. A straight run is one wall now: three lines through the 737 m bore at 17 m/s, no slowdown, no damage.
  `window.__oldBoreWalls`.
* **Not every disabled car blows** (same day, "they're just constantly blowing up ... fire engines just constantly everywhere"): a
  police car goes up on a knock of 24 m/s (was 18), or when disabled if it took a hit of 11 m/s or more in the last 4 s, or one in
  seven disabled ones just does; otherwise it stays stopped and smoking as before. Civilians keep 18. `window.__oldBlowAll`.

## Ramming a police car on its way to a crash; a car change no longer mends (2026-12-22)

* *"I hit a normal car, then they were called and I rammed them and they blew up, but there was no wanted level or anything."* A car
  sent to a crash comes off the dispatcher's board, and the ramming rule (`Game._checkProvocation`) asked only the board and the
  suspects' units. It asks every police car now (`Game._offBoard`): at a crash, seeing to a blocked road, having a look at your car,
  and at a fire's cordon. `tests/callram.js`, city, at no stars, before -> after: crash car hit from behind 0 -> 1 star, from the side
  0 -> 1, head-on at 22 m/s against its 15 0 -> 1, blocked-road car 0 -> 1, cordon car 0 -> 1. Off the board and still driveable, it
  is back on it and after you. `window.__oldCallRam`.
  Unchanged: one that drives into you faster than you into it is its own doing (you 18 m/s, it 22, head-on: no star, even
  though it blows up). One wrecked by the very hit that starts the chase is one star, not two.
* *"I have 100% damage ... and then I just go and instant change [car] ... then you just have 100% health."* CHANGE CAR made a new car
  with none of the old one's damage. It takes the damage, where it is, and the tyres with it (`Vehicle.wearFrom`); the bay mends it as
  ever. At 90% with a flat: 0% and new tyres before, 90% and the flat after. The dents you see are not carried over.
  `window.__oldSwapMend`.

## Saltmouth's tunnel and sea front, gentle touches, false calls, boats about (2026-12-23)

Rig: `tests/smallthings.js`. "Before" is with the switch named.

* **Green streak over the rail tunnel** (*"a weird like glitchy thing ... if you look up"*): the railway's grass verges were laid on the
  mountain over the bore. They stop at the mouths now (`countryextras.js` buildRailTrack). `window.__oldBoreVerge`.
* **Sea front** (*"streetlights and bits of concrete messed up on the bank"*): the wall and the lamps stand 9.8 m from the middle of the
  road and the level ground ended before that, so along the cliff they hung down its gullies. The promenade is level to 14.5 m
  with a rock face under it (`seaside.js` levelPromenade), and the wall is one mitred run. `window.__oldPromenade`.
* **Pointed trees from underneath**: the cones had no bottoms, so from down a hill you saw through them. Closed: 18 more triangles a
  tree near, 6 far. `sessionStorage['pc.opentrees'] = 1` and reload.
* **A police car at a fire knows a resprayed car**: it asked only for the very same car. The kind on file in another colour, within
  22 m and in sight for 1.5 s, and it comes for a look, most of which it has had already (`Known.watched`). Stopped 9 m from it: resprayed,
  never -> a star at 4.5 s; same colour, 10 s -> 3 s; not on file, never and never. The same for a car at a crash, at twice the look.
  `window.__oldSceneBlind`.
* **Any touch on a police car is a pursuit** (*"even very gently ... instant start pursuit"*): only a knock over 2.6 m/s counted. Now
  first contact does, if it was you moving at it (`Game._checkTouch`). Sideswipe at 0.6 and 1.5 m/s, nudge at 1 m/s, pushing it from
  a stand: no star before, a star within 0.05 s of touching now. It creeping into you, or you passing without touching: still none.
  Civilian cars unchanged. `window.__oldTouch`.
* **False dangerous-driving calls** (*"I'm sure I don't run a red light ... I think I speed"*): Saltmouth has no traffic lights, so it
  was never a red. One wheel on the verge over 8 m/s counted, as did a slide for one frame, and a bump off the ground itself. Now: all
  wheels off the road 1.2 s, a slide held 0.7 s, a knock of 4 m/s or more against something, the pavement and street furniture as
  before. 65 s round Saltmouth's roads at up to 30 m/s: 2.5 s that could be phoned in -> 0.1 s. The bumps are by reasoning: none came up
  in that drive. `window.__oldDanger`.
* **Red lights**: a junction with room for one light only kept that light, red for good. No lights there at all now.
* **No car sent for dangerous driving** (*"they can just say the description on the phone"*): on file, as a red light is. Crashes
  still get one. `window.__oldDangerSend`.
* **The station's interceptor** stays in its bay under five stars, where the force first has them. At one star: the two patrol cars; at
  five all three. `window.__oldStationFast`.
* **Edge of the map**: the red boundary only, no words. **Getaway job**: no line at the bottom for it coming or going.
* **A unit answers Control** when asked how the search is going, names a road or an area, and goes there (`Commentary._answer`,
  `Dispatcher.sendToLook`): city, 240 m off, there in 32 s of the search. The lines are recorded. `window.__oldNoAnswer`.
* **Boats**: Saltmouth's box boats are the new models (7 of them, none nearer another than 10 m). And up to four launches and speedboats go
  about on the sea and Ashfield's river (`Boats._seaTraffic`), on your own only: 50 s each, none aground, none stopped.
  `window.__noSeaTraffic`.

## Boats can be stolen again, and stopped (2026-12-23)

*"If I get into a boat on 1 to level 6, they basically just can't bust me"*, so they were locked. `RUNNER_BOATS` is true again, with
the player's own idea behind it: *"once it gets to 100% damage ... water starts to leak, and you need to get to the shore quickly and
get to a car. But then you'd also need to make the police boats much more dangerous."* Rig: `tests/boatchase.js`.

* **Fragile**: launch and speedboat durability 0.75, at most 35% from one knock (a head-on was all of it). `window.__oldBoatHull`.
* **Holed at full damage** (`Boats._leak`): 30 s on the bar, losing up to 55% of its push and settling in the water, then it is under and
  you are caught. Aground at the shore the clock stops. `window.__noLeak`.
* **Ashore** (`game/steal.js` _ashore): stopped by the land, F (TAKE CAR) runs you to the nearest car within 130 m, yours or a passing one,
  at 12 m/s. A police car within 9 m of you or it on the way: caught. The nearest car was 95-150 m off where the rig landed, so less reach
  than that was no way out. Five landings at two stars: four in a car after 9-11 s, one caught.
* **Police boats**: push 2.1 (was 1.35): 30 m/s against a speedboat's 26. They ram from one star (3.5 s between, 1.2 s from two), one at
  one and two stars, two at three and four, three from five; a wrecked one is replaced after 20 s. They go round other boats (one
  pushed a passing boat up the river bank). Caught alongside, stopped, after 5 s, not 3: a ram stops you. `window.__oldPoliceBoat`.
* **Cars along the shore** (`Dispatcher._shoreWatch`): each to its own place on the roads by the water near where you will be in 6 s, 70 m
  apart, stopped there. 48 s along Saltmouth's coast at three stars: the nearest 93-160 m off once they had caught up (24 s on), none in the water. `window.__oldShore`.
* Flat out and running from them:
  Saltmouth, launch, one star: holed at 51 s, 11 s left at 70 s. Three stars: 43% after 70 s, five knocks.
  Saltmouth, speedboat, five stars (before they went round boats): holed at 72 s, three boats on it.
  City river, launch, one star: 16% after 70 s, one knock. Speedboat, three stars: stopped and caught at 32 s.

## Boats: seen, chased and mended properly; the boat station (2026-12-23)

*"No busting symbol appears when I'm in a boat. I need multiple police boats to spawn sort of at the edge of the map ... I don't know if
the escaping works. I can't see police boats on the map."* Rig: `tests/boatescape.js`.

* **The bust bar** is the cars' own, 5 s, with a police boat alongside and you stopped: shown the moment it starts, on both maps.
* **They come from the edge of the map** (`Boats._edge`, `_launch`), two at one to three stars, four at the top, 1.5 s apart, from a stretch
  the camera has not been turned to for 8 s. Saltmouth 840 m off, in sight 26-41 s on; the city's river 1950 m, 50 s on.
* **Escaping works.** They used to know where you were wherever you were. Now they see by the cars' rules (`Dispatcher`, 1.6 times as far
  over water), go to where you were last seen and search about. Tucked in behind the land at one star: lost at 3 s, stars gone at 32 s
  (Saltmouth) and 53 s (city). Not while one is still on its way out to you. `window.__oldBoatEyes`.
* **On the map**: police boats after you as the cars are; the fire boat and the moored police boat as small hulls.
* **Level with you ashore**: wanted in a car with water within 170 m for 5 s, one comes and keeps alongside off the shore (`_byWater`). Along
  the Esplanade at 15 m/s: 500-840 m off when it set out, within 90 m and 8-16 m of level after 35 s. `window.__noShadow`.
* **Mending a boat** (`game/slipway.js`): *"if you kind of back onto the [ramp] ... a hook should come down and hook you underneath and put
  you into the station. Then it should repair you."* Saltmouth: back up to the slip. A cradle runs down the rails, its hook swings up, the winch hauls
  you up and in under the roller door, 6 s of repairs from 95% damage, and down again: 29 s all told. Ashfield's river has no beach for a slip: a hoist
  on the quay past the landing stage, 11 s. In a boat the map's spanner is these. Rig: `tests/slipway.js`. `window.__noSlip`.
  Two things threw the boat out half mended: the winch's tug counted as a crash (35% each), and the "stranded in a building" rescue put it on the road.
* **The slip is solid**, with a wall each side: a hull floats over its foot, so solid by itself it was still crossed. Both sides at full tilt: stopped 5.8 m out.
* **The fire engine outside** is the station's own, on a level pad: *"it needs to actually respond to fires, but only fires that are on that side
  of the mountain."* A fire 99 m off: there in 13 s, home and parked after. One at Kilnworth: it stays, the main station's goes. `window.__noCoastEngine`.
* **The freeze when a car blows up**: *"like freeze when I blow up a car."* The burnt look of each car was worked out in the frame it blew up, and
  its shaders built then. Now both are done ahead, 1.2 ms a frame. First explosion, city: 413 ms -> 48 ms to draw, 17-35 -> 3-9 ms to work out, no shaders
  built. `window.__noBurntReady`.
* **The bonnet view** went inside the body on a hard landing: the body is drawn lifted so its wheels are not in the ground, and the camera was not lifted
  with it. `window.__oldHoodLift`. The boats' front views are ahead of the wheelhouse now, not in it.

## Police down the mine, its mouths, and the hard road over (2026-12-23)

*"make the police good at routing, and also like sort of the line of sight in the mine shafts."* No road goes in, so none ever came: they drove
about on the Gap Road, 170 m over your head, and saw you from there, straight through the mountain (sight stops at walls, not at the ground).

* **Sight** (`earthBetween`, world/seaside.js): between a car down the mine and one that is not, the hill counts. Through a mouth is open. The same
  for both helicopters.
* **Routing** (`ai/minerun.js`): the mine's own ways, and the open ground from each mouth to a road, apart from the road graph so that nothing above
  moves. Two to five go in after you by wanted level, by different mouths; the rest stand at the mouths. Out of sight they go to where you
  were last, then look about the tunnels; when you are out, so are they, by the way nearest you. They pass each other on the left. New cars are put
  on by a mouth's road. `window.__noMineRun`. Rig: `tests/minechase.js` (who is doing what: `tests/minewatch.js`).
  Chased in with three or four behind you, from every mouth: they are on your tail throughout. Parked in the middle cavern: a car with you at 57 s (84 s
  before new cars came by the mouths). At the far dead end at four stars: five down there, with you at 120 s. In between it was never: they were
  taken off for being 900 m from you on their way round.
* What went wrong on the way: jobs dealt afresh every second had them turning round for a mouth a few metres nearer (now what each is doing counts for
  250 m); head on in a tunnel, each waited for the other for good; the four-star swap to faster cars took them off in the tunnel behind you; and
  just outside a mouth they left by the road, the slope there being "steep".
* **The mouths**: *"there was just a gap of and then there was a bit of sky almost."* The rock face was one slab no wider than the cutting, with daylight
  past its corners. Now it is columns, each up to the ground there, 9 m on into the hill each side. Checked with the sky magenta, nine views.
* **The hard way over.** *"make sure it's hard, but like make sure there's no like glitches."* `tests/gaproad.js` drives the Gap Road with the police after you.
  Alone, both ways at 1.3 times what its bends stand: no jolts, no hops, no falls; its grade never changes by more than 9% in 6 m. The one "wall" the rig
  found was a burnt-out police car.
* **Police on it.** They went straight at you, or straight across a hairpin, with nothing to say there was no ground on the way: three of nine off the
  ledge in one chase, and at five stars a dozen drops of 6 m from leg to leg inside one bend of the Carn Road. `Driver._roundLedge`: on a mountain
  road a line over a step goes along the road instead. The
  way back at four stars: 9 times over an edge before, none after; the bend at five stars, readings of a car in the air 28 -> 0; three
  more runs, 2 small hops. East side, four stars: 7 of 11 with you inside 55 s, none stuck. `window.__oldLedge`. They will still shove you off it.
* **The bonnet view on hills**, measured (`tests/hoodhill.js`, dropped on the Gap Road from 3 m and more): it sank 0.52 m into the body before, 0 now.
* Not explained: once in twelve chases in at the north mouth the three behind stood still and did not follow. Ten more runs, the same order of tests included, never did it again.
