// Multiplayer: one escapee, everyone else in a police car.
//
// There is no server-side simulation. Every client runs the same game, and
// each one owns exactly the cars it drives:
//
//   * the escapee (who created the game) owns their own car and every AI
//     police car, because the dispatcher, the heat and the roadblocks all
//     live on that machine already;
//   * each police player owns their own interceptor.
//
// An owner broadcasts what its cars are doing; everyone else receives those
// cars as ordinary cars and follows them along the line the packets describe.
// The consequence is that the player who hits somebody is the one whose
// physics decides what the hit felt like, which is the usual bargain: both
// cars bounce on both screens, and neither side can shove the other around
// from a stale packet.
//
// The transport is a WebSocket to the ASP.NET server (server/Program.cs),
// which is a relay and a room list and nothing more. With `?net=local` it is
// a BroadcastChannel instead, which reaches other tabs in the same browser --
// the whole of multiplayer, testable on one machine against the static dev
// server.

const PROTOCOL = 1;

/**
 * Each player's job, "all interchangeable": 'runner' (the getaway driver), 'police', 'fire' or 'ems'. Sent between the players
 * themselves ('dept', relayed like everything else: the server is not asked). The one who creates the game still runs its world
 * (the server's 'escapee': the traffic, the force, the fires), whatever their job.
 */
export const DEPTS = ['runner', 'police', 'fire', 'ems'];

/**
 * Whether `dept` can be taken with the others' jobs already in the game: "if one person is the fire crew or ambulance, the other
 * person can't be a runner"; one getaway driver at most, so with one in the game the rest are the police. '' when it can, else why not.
 */
export function deptRefusal(dept, others) {
  const has = (d) => others.includes(d);
  if (dept === 'runner' && has('runner')) return 'There is a getaway driver already';
  if (dept === 'runner' && (has('fire') || has('ems'))) return 'Not with a fire crew or ambulance in the game';
  if ((dept === 'fire' || dept === 'ems') && has('runner')) return 'Not with a getaway driver in the game';
  return '';
}

/**
 * How far behind the newest packet remote cars are drawn, in ms.
 *
 * This is latency the game adds on purpose, and every millisecond of it is
 * felt: a car you are chasing is drawn where it was, not where it is. It has
 * to cover the gap between packets and the jitter on top, so it comes down
 * with the send rate rather than on its own.
 */
const INTERP_DELAY = 90;

/**
 * ...except up close, where it is dropped and the car is carried forward from
 * the newest packet instead.
 *
 * Ninety milliseconds at 80 km/h is two metres, and two metres is the
 * difference between a shunt and a miss: "he hit me, and on my screen he hit
 * me from quite far away -- like an in-game metre or so -- but on his screen
 * it looked like he properly hit me." Both machines were right about what they
 * drew. The hitter was looking at where the other car had been.
 *
 * Far away, that does not matter and the delay buys smoothness, so it is kept.
 * Inside CLOSE metres it is gone entirely: the car is put where its own
 * velocity says it should be by now, which is a guess, but a guess over one
 * packet's worth of time about a car a few metres away and travelling in
 * roughly the same direction as you.
 *
 * This is not the same as extrapolating all the time, which was tried and is
 * genuinely bad: a car that brakes hard for a junction carries on into it and
 * is then yanked back. The guess is capped at AHEAD_MAX, and it only happens
 * where being two metres out is worse than being a fraction of a metre wrong.
 */
const NEAR_CLOSE = 7;
const NEAR_FAR = 32;
const AHEAD_MAX = 110;

/** Snapshots kept per car. A second at the send rate is plenty. */
const BUFFER = 36;
/** Sends a second. Thirty costs about a kilobyte a second more than twenty. */
export const SEND_HZ = 30;

/**
 * How often to say something even when nothing is happening, and how hard to
 * try to get a dropped connection back. See _keepAlive and _dropped.
 */
const PING_MS = 12000;
const RECONNECT_TRIES = 6;
const RECONNECT_WAIT = 700;

/**
 * Car kinds, as an index: a snapshot is a list of numbers, and the kind is the
 * only string in it. Append only -- the position in this list is on the wire.
 */
const KINDS = ['runner', 'supercar', 'offroad', 'patrol', 'interceptor', 'suv', 'van', 'unmarked',
  // Air support, which is not a car at all -- it has no collider and no
  // wheels, and the receiving end draws it as a model rather than building a
  // vehicle for it. On the wire it is the same sixteen numbers: a position, a
  // rotation and a velocity is all anybody else needs to draw a helicopter.
  'helicopter',
  // Traffic (game/traffic.js).
  'hatchback', 'estate', 'civsuv',
  // The Cruiser (game/vehicles.js).
  'cruiser',
  // The emergency services (game/emergency.js). Not on the list, an engine went over as -1 and came out the other end as a patrol
  // car, and the ambulance in the traffic the same.
  'ambulance', 'fireengine',
  // The boats (game/boats.js): somebody afloat went over as -1, and came out the other end as a patrol car in the sea.
  'speedboat', 'launch', 'policeboat', 'fireboat'];

export const FLAG = { POLICE: 1, UNMARKED: 2, DISABLED: 4, BLIP: 8, SIREN: 16, SUSPECT: 32, HAZARD: 64, WRECK: 128 };

/** A car, as it goes on the wire: seventeen numbers and an id. */
/**
 * What marks a car id as one of the AI's rather than a player's.
 *
 * It used to be the letter "a", and a player's id is eight characters of
 * `Math.random().toString(36)` -- so about one player in thirty-six had an id
 * beginning with an a and was taken for an AI car by every machine but their
 * own. Their car was dropped from the world packet's bookkeeping and blinked
 * in and out on everybody else's screen, they did not count as somebody who
 * could see a car appear, and a hit on them went looking for a patrol car
 * with their name. A hash cannot appear in base 36, so it cannot collide.
 */
export const AI_ID = '#';
/** And of those, the cars of a crash scene (ServiceMode.netScene): whoever's ambulance it is sends them, not only the host. */
export const SCENE_ID = '#x';

export function packCar(id, v, extra = {}) {
  let flags = 0;
  if (v.isPolice) flags |= FLAG.POLICE;
  if (v.unmarked) flags |= FLAG.UNMARKED;
  if (v.disabled) flags |= FLAG.DISABLED;
  if (v.blipFor > 0 || extra.blip) flags |= FLAG.BLIP;
  // On a call counts: a unit after a fleeing civilian is lit whoever is wanted.
  if (v.sirenOn || v.onCall) flags |= FLAG.SIREN;
  if (v.fleeing) flags |= FLAG.SUSPECT;
  if (v.hazards) flags |= FLAG.HAZARD;
  // A helicopter in pieces (FlyingHelicopter._shed), for everybody else to break theirs.
  if (v.partsOff) flags |= FLAG.WRECK;
  const r2 = (n) => Math.round(n * 100) / 100;
  const r3 = (n) => Math.round(n * 1000) / 1000;
  return [
    id,
    KINDS.indexOf(v.specKey),
    r2(v.position.x), r2(v.position.y), r2(v.position.z),
    r3(v.quaternion.x), r3(v.quaternion.y), r3(v.quaternion.z), r3(v.quaternion.w),
    r2(v.linvel.x), r2(v.linvel.y), r2(v.linvel.z),
    r3(v.steerAngle || 0),
    r2(v.forwardSpeed || 0),
    Math.round((v.damage || 0) * 100) / 100,
    flags,
    // A respray (Game.paintCar): its index in SPRAY_COLOURS, 0 for the car's own colour.
    v.paint || 0,
    // A fleeing civilian's wanted level (game/suspects.js), for its ring on everybody's map.
    // Below nought when the force has lost it: what level, and that nobody can see it.
    v.fleeing ? (v.suspectKnown === false ? -1 : 1) * (v.suspectLevel || 1) : 0,
    // What a player has fitted from the shop (game/cosmetics.js looksMask), for everybody else to see on their car.
    v.looksMask || 0,
    // A car taken out of the traffic (game/steal.js): the traffic id its colour comes from (trafficPaint), so it is the same colour
    // on everybody's screen. It was coloured by the player's own id, which is any colour at all.
    v.colourKey ?? 0,
  ];
}

export function unpackCar(a) {
  return {
    id: a[0],
    kind: KINDS[a[1]] || 'patrol',
    x: a[2], y: a[3], z: a[4],
    qx: a[5], qy: a[6], qz: a[7], qw: a[8],
    vx: a[9], vy: a[10], vz: a[11],
    steer: a[12],
    speed: a[13],
    damage: a[14],
    flags: a[15],
    paint: a[16] || 0,
    level: a[17] || 0,
    looks: a[18] || 0,
    colour: a[19] ?? 0,
  };
}

/**
 * Where one remote car is, smoothed.
 *
 * Packets arrive twenty times a second and at whatever jitter the network
 * adds, so the car is drawn a tenth of a second in the past and interpolated
 * between the two snapshots either side of that. Extrapolating instead reads
 * better on a straight and terribly everywhere else -- a car that brakes hard
 * carries on into the junction and is then yanked back.
 */
/**
 * One sender's clock against ours. The time a packet took is the network's least plus what it was held up by; the least, over the
 * last CLOCK_WINDOW packets, is the nearest to the truth, and moves with the two clocks' drift.
 */
const CLOCK_WINDOW = 120;
export class SenderClock {
  constructor() { this.gaps = []; this.least = Infinity; }

  local(ts, now) {
    const g = now - ts;
    this.gaps.push(g);
    if (this.gaps.length > CLOCK_WINDOW) {
      const out = this.gaps.shift();
      if (out <= this.least) this.least = Math.min(...this.gaps);
    }
    if (g < this.least) this.least = g;
    // Never ahead of now: a packet cannot be drawn before it came.
    return Math.min(now, ts + this.least);
  }
}

export class Track {
  constructor(id) {
    this.id = id;
    this.snaps = [];
    this.kind = 'patrol';
    this.flags = 0;
    this.damage = 0;
    this.lastAt = 0;
  }

  push(car, at) {
    this.kind = car.kind;
    this.flags = car.flags;
    this.damage = car.damage;
    this.lastAt = at;
    this.snaps.push({ at, car });
    if (this.snaps.length > BUFFER) this.snaps.shift();
  }

  /** The newest thing heard about this car, whenever that was. */
  newest() {
    const n = this.snaps.length;
    return n ? this.snaps[n - 1].car : null;
  }

  /**
   * State at `now`, `delay` ms in the past. With a delay smaller than the age
   * of the newest packet there is nothing to interpolate between, so the car
   * is carried on along its own velocity -- see NEAR_CLOSE.
   */
  sample(now, delay = INTERP_DELAY) {
    const want = now - delay;
    const n = this.snaps.length;
    if (!n) return null;
    const newest = this.snaps[n - 1];
    if (want > newest.at) {
      const ahead = Math.min(want - newest.at, AHEAD_MAX) / 1000;
      return ahead > 0.001 ? carriedOn(newest.car, ahead) : newest.car;
    }
    if (n === 1 || want <= this.snaps[0].at) return this.snaps[0].car;
    let a = this.snaps[n - 1], b = null;
    for (let i = 0; i < n - 1; i++) {
      if (this.snaps[i].at <= want && this.snaps[i + 1].at >= want) {
        a = this.snaps[i]; b = this.snaps[i + 1];
        break;
      }
    }
    if (!b) return this.snaps[n - 1].car;      // running behind: hold the newest
    const span = b.at - a.at;
    const t = span > 1 ? (want - a.at) / span : 0;
    return lerpCar(a.car, b.car, t);
  }
}

/**
 * The same car, `dt` seconds further along its own velocity.
 *
 * Position only: the facing is left where it was, because a car's heading does
 * not run on in a straight line the way its position does, and a tenth of a
 * second of yaw rate applied to a car mid-corner points it somewhere it never
 * went.
 */
function carriedOn(car, dt) {
  return Object.assign({}, car, {
    x: car.x + car.vx * dt,
    y: car.y + car.vy * dt,
    z: car.z + car.vz * dt,
  });
}

function lerpCar(a, b, t) {
  const l = (x, y) => x + (y - x) * t;
  // Shortest arc: quaternions on opposite hemispheres would otherwise spin the
  // car the long way round between two packets.
  let d = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw;
  const s = d < 0 ? -1 : 1;
  // Everything else as the newer packet has it: the respray and a civilian's wanted level were left out, so a car drawn
  // between two packets had no paint, and one carried on past the last had it -- "I resprayed my car a few different
  // times. Apparently, it was glitching on his screen and like multicoloured."
  return Object.assign({}, b, {
    id: a.id, kind: b.kind,
    x: l(a.x, b.x), y: l(a.y, b.y), z: l(a.z, b.z),
    qx: l(a.qx, s * b.qx), qy: l(a.qy, s * b.qy), qz: l(a.qz, s * b.qz), qw: l(a.qw, s * b.qw),
    vx: b.vx, vy: b.vy, vz: b.vz,
    steer: l(a.steer, b.steer),
    speed: l(a.speed, b.speed),
    damage: b.damage,
    flags: b.flags,
  });
}

// ------------------------------------------------------------- transports

/** The real one: a WebSocket to the relay in server/Program.cs. */
function openSocket(query) {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${scheme}://${location.host}/ws?${query}`);
  return {
    kind: 'ws',
    socket,
    send(obj) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(obj));
    },
    close() { try { socket.close(); } catch { /* already gone */ } },
    onOpen(fn) { socket.addEventListener('open', fn); },
    onMessage(fn) {
      socket.addEventListener('message', (e) => {
        let msg = null;
        try { msg = JSON.parse(e.data); } catch { return; }
        fn(msg);
      });
    },
    onClose(fn) { socket.addEventListener('close', fn); socket.addEventListener('error', fn); },
  };
}

/**
 * The local one: other tabs of this browser, over a BroadcastChannel, with no
 * server at all. Everything above this line is the same either way, so the
 * whole of multiplayer can be played -- and tested -- against the static dev
 * server. The creator answers joins, because in a game it is the host anyway.
 */
function openChannel(query) {
  const params = new URLSearchParams(query);
  const channel = new BroadcastChannel('pc:' + params.get('room'));
  const listeners = { open: [], message: [], close: [] };
  channel.addEventListener('message', (e) => {
    const msg = e.data;
    // Everything is addressed: to a peer, or to everyone but the sender.
    if (msg.to && msg.to !== params.get('id')) return;
    if (msg.from === params.get('id')) return;
    listeners.message.forEach((fn) => fn(msg));
  });
  setTimeout(() => listeners.open.forEach((fn) => fn()), 0);
  return {
    kind: 'bc',
    send(obj) { channel.postMessage(obj); },
    close() { channel.close(); },
    onOpen(fn) { listeners.open.push(fn); },
    onMessage(fn) { listeners.message.push(fn); },
    onClose(fn) { listeners.close.push(fn); },
  };
}

// --------------------------------------------------------------- session

class Session {
  constructor() {
    this.reset();
  }

  reset() {
    this.active = false;
    this._clocks = new Map();
    this.local = false;         // BroadcastChannel rather than a server
    this.role = null;           // 'escapee' or 'police'
    this.dept = null;           // this player's job (DEPTS); null while choosing
    this.depts = {};            // every player's job, by id, as they have said
    this.room = '';
    this.id = '';
    this.name = '';
    this.map = null;
    this.conditions = null;   // night and rain, as the host set them
    this.players = [];
    this.tracks = new Map();
    this.transport = null;
    this.heat = 0;
    this.lockdown = false;      // the host's level six (game/lockdown.js)
    this.seen = false;          // does the pursuit have eyes on the escapee
    this.bust = 0;              // seconds the escapee has been pinned, 0-5
    this.escapeeId = null;
    this.error = '';
    this.closed = false;
    this.reconnecting = false;
    this.tries = 0;
    this._closing = false;
    this._events = [];
    this._sendAt = 0;
  }

  get isHost() { return this.role === 'escapee'; }

  /**
   * The join query. `rejoin` is a reconnect: same room, same id, and never
   * `create`.
   *
   * Never create, even for the host. The server refuses to make a room that
   * already exists, and a host whose socket blipped while anyone else was
   * still in the game would be told "there is already a game called that" and
   * dropped for good. Joining works for both roles: the escapee's slot is
   * freed the moment their socket closes, so the first one back into it is
   * made the escapee again, which is them.
   */
  _query(rejoin = false) {
    const o = this._opts || {};
    return new URLSearchParams({
      v: String(PROTOCOL),
      room: this.room,
      id: this.id,
      name: this.name,
      create: !rejoin && o.create ? '1' : '0',
      map: o.map || '',
      night: o.wet && o.wet.night ? '1' : '0',
      // Snow is sent as rain too, for a server from before snow; with `snow` as well, snow wins (Weather). "Snow doesn't work on
      // multiplayer. It shows rain." It was only ever sent as rain.
      rain: o.wet && (o.wet.rain || o.wet.snow) ? '1' : '0',
      snow: o.wet && o.wet.snow ? '1' : '0',
    }).toString();
  }

  /**
   * Keep the socket warm.
   *
   * Everything this game sends rides on the animation frame, and a browser
   * stops those for a tab nobody is looking at -- so a player who alt-tabs
   * goes completely silent, and anything between here and the server that
   * times out an idle connection takes it away. The game then ends, for
   * somebody who only looked at their email: "lose connection quite a lot,
   * and it just ends the game."
   *
   * An interval keeps running where a frame does not, so this is a frame that
   * cannot be throttled.
   */
  _keepAlive() {
    clearInterval(this._pingTimer);
    this._pingTimer = setInterval(() => {
      if (this.closed || !this.transport) return;
      this.transport.send({ t: 'ping', from: this.id });
    }, PING_MS);
  }

  /**
   * The connection went away. Try to get it back rather than ending the game.
   *
   * A socket closing is not the same as a game ending, and treating the two
   * as one meant any blip -- a phone changing network, a proxy tidying up an
   * idle connection, a wifi hiccup -- was fatal and unrecoverable. Several
   * goes with a widening gap between them, and only then is it over.
   */
  _dropped() {
    if (this.closed || this._closing) return;
    // Let go of the connection that failed, so nothing more it says counts.
    // A WebSocket that drops fires 'error' and then 'close', and both were
    // wired here: one failure was two reconnects, two sockets opened on the
    // same id, the first left open and still delivering messages -- so an
    // arrest or a restart arrived twice -- and the attempts used up twice as
    // fast. See _attach, which ignores a transport that is not the current one.
    const dead = this.transport;
    this.transport = null;
    if (dead) { try { dead.close(); } catch { /* already gone */ } }
    if (this.tries >= RECONNECT_TRIES) {
      this.closed = true;
      this.error = this.error || 'Connection lost.';
      return;
    }
    this.tries = (this.tries || 0) + 1;
    this.reconnecting = true;
    setTimeout(() => this._reopen(), RECONNECT_WAIT * this.tries);
  }

  _reopen() {
    if (this.closed || this._closing) return;
    let t;
    try {
      const q = this._query(true);
      t = this.local ? openChannel(q) : openSocket(q);
    } catch (e) {
      this._dropped();
      return;
    }
    this._attach(t);
    t.onOpen(() => {
      if (this.transport !== t) return;
      this.reconnecting = false;
      this.tries = 0;
    });
  }

  /**
   * Make `t` the connection, and listen to it only while it is the connection.
   * A transport that has been replaced can still fire -- a late message, its
   * own close -- and neither may be taken as news about the current one.
   */
  _attach(t) {
    this.transport = t;
    t.onMessage((msg) => { if (this.transport === t) this._receive(msg); });
    t.onClose(() => { if (this.transport === t) this._dropped(); });
  }

  /**
   * Create a game, or join one by name. Resolves once the server (or, on a
   * BroadcastChannel, the host) has said which map is being played and which
   * side this player is on.
   */
  connect({ room, name, map, create, conditions, dept = null }) {
    this.reset();
    this.dept = dept;
    this.room = room;
    this.name = name || (create ? 'Host' : 'Unit');
    this.id = Math.random().toString(36).slice(2, 10);
    this.local = new URLSearchParams(location.search).get('net') === 'local';

    // Night and rain belong to the game, not to the player: whoever creates it
    // sets the weather and everyone else gets that. It used to be read from
    // each machine's own menu, so the escapee could be out in the rain at
    // night while the police had a bright dry afternoon -- and rain changes
    // grip, so they were not even driving on the same roads.
    const wet = conditions || { night: false, rain: false };
    // Kept, so a dropped connection can be rebuilt without asking the player
    // to set the game up again. The id goes with it: coming back as a new
    // player would leave the old one on everybody's roster as a ghost.
    this._opts = { room, create, map, wet };
    const query = this._query();

    const first = this.local ? openChannel(query) : openSocket(query);
    this._keepAlive();
    if (create) {
      // The creator is the escapee, and on a BroadcastChannel it is also the
      // thing that answers joins, so it knows all of this without asking.
      this.role = 'escapee';
      this.map = map;
      this.conditions = { night: !!wet.night, rain: !!(wet.rain || wet.snow), snow: !!wet.snow };
      this.escapeeId = this.id;
      this.players = [{ id: this.id, name: this.name, role: 'escapee' }];
      if (dept) this.depts[this.id] = dept;
    }

    this._attach(first);

    return new Promise((resolve, reject) => {
      const done = (err) => {
        clearTimeout(timer);
        if (err) { this.close(); reject(new Error(err)); } else { this.active = true; resolve(this); }
      };
      const timer = setTimeout(() => done(this.local && !create
        ? `No game called "${room}" in this browser.`
        : 'The server did not answer.'), this.local ? 1500 : 8000);
      this._ready = done;

      first.onOpen(() => {
        if (this.transport !== first) return;
        if (this.local) {
          // No server to register with: announce, and let the host reply.
          if (create) { done(null); this.sayDept(); } else { first.send({ t: 'hello', from: this.id, name: this.name }); }
        }
        // Over a WebSocket the query string was the request; the server
        // answers with 'joined' or 'error'.
      });
    });
  }

  _receive(msg) {
    switch (msg.t) {
      case 'joined':
        this.id = msg.id || this.id;
        this.role = msg.role;
        this.map = msg.map;
        this.conditions = msg.conditions || null;
        this.escapeeId = msg.escapee;
        this.players = msg.players || [];
        if (this._ready) { const r = this._ready; this._ready = null; r(null); }
        // Ours, and asking for theirs (a 'players' makes everyone say theirs).
        this.sayDept();
        break;
      case 'error':
        this.error = msg.message || 'Refused.';
        if (this._ready) { const r = this._ready; this._ready = null; r(this.error); }
        break;
      case 'players':
        this.players = msg.players || [];
        // The jobs of those who have gone with them: a getaway driver who dropped out was still the one getaway driver.
        for (const id of Object.keys(this.depts)) if (id !== this.id && !this.players.some((p) => p.id === id)) delete this.depts[id];
        // Somebody new: they need to hear every job, ours too.
        this.sayDept();
        break;
      case 'dept': {
        const known = msg.from in this.depts;
        if (msg.from && msg.from !== this.id) this.depts[msg.from] = DEPTS.includes(msg.dept) ? msg.dept : null;
        // One we had not heard from yet has not heard ours.
        if (!known) this.sayDept();
        break;
      }
      case 'hello':
        // Only the host answers, and only on a BroadcastChannel: the server
        // does this itself when there is one.
        if (this.local && this.isHost) {
          if (!this.players.some((p) => p.id === msg.from)) {
            this.players.push({ id: msg.from, name: msg.name || 'Unit', role: 'police' });
          }
          this.transport.send({
            t: 'joined', to: msg.from, from: this.id, id: msg.from, role: 'police',
            map: this.map, conditions: this.conditions, escapee: this.id, players: this.players,
          });
          this.transport.send({ t: 'players', from: this.id, players: this.players });
        }
        break;
      case 'bye':
        delete this.depts[msg.from];
        this.players = this.players.filter((p) => p.id !== msg.from);
        this.tracks.delete(msg.from);
        if (msg.from === this.escapeeId) {
          this.closed = true;
          this.error = 'The escapee left the game.';
        }
        break;
      case 'w': {          // the host's world: its car, and every AI car
        const at = this._when(msg);
        this.heat = msg.h || 0;
        this.lockdown = !!msg.L;
        this.seen = !!msg.s;
        this.bust = msg.b || 0;
        // How far the force can see the escapee, and the arrest of any fleeing
        // civilian: both are worked out on the host.
        this.sightRange = msg.r || 0;
        this.suspectBust = msg.sb || 0;
        // Where the host's train is in its timetable, and when we heard: see Game._netTrain.
        if (msg.tc !== undefined) { this.trainClock = msg.tc; this.trainAt = at; }
        const live = new Set();
        for (const packed of msg.c) {
          const car = unpackCar(packed);
          live.add(car.id);
          this._track(car.id).push(car, at);
        }
        // AI cars that stopped being sent have been despawned.
        for (const id of [...this.tracks.keys()]) {
          if (String(id).startsWith(AI_ID) && !String(id).startsWith(SCENE_ID) && !live.has(id)) this.tracks.delete(id);
        }
        break;
      }
      case 'p': {          // one player's own car
        const car = unpackCar(msg.c);
        if (car.id === this.id) break;
        this._track(car.id).push(car, this._when(msg));
        break;
      }
      case 'e':
        this._events.push(msg);
        break;
      default:
        break;
    }
  }

  _track(id) {
    let t = this.tracks.get(id);
    if (!t) { t = new Track(id); this.tracks.set(id, t); }
    return t;
  }

  /**
   * When a packet was so, on this machine's clock: its sender's time, plus the least that has lately been added to that on the
   * way here. It was when it arrived, and a packet held up and the next on its heels drew the car standing and then jumping:
   * "lots of civilian cars are really, really laggy". A sender without a clock of its own (an older page) is when it arrived.
   */
  _when(msg) {
    const now = performance.now();
    if (typeof msg.ts !== 'number') return now;
    let c = this._clocks.get(msg.from);
    if (!c) this._clocks.set(msg.from, (c = new SenderClock()));
    return c.local(msg.ts, now);
  }

  /** Everything this client does not own, interpolated to now. */
  /**
   * Every car this machine does not own, as it should be drawn now.
   *
   * `near` is where the person at this screen is, if anywhere: cars close to
   * them are sampled with less delay and more guesswork, because up close
   * being late is worse than being slightly wrong. See NEAR_CLOSE.
   */
  sample(near) {
    const now = performance.now();
    const out = [];
    for (const track of this.tracks.values()) {
      let delay = INTERP_DELAY;
      const newest = near && track.newest();
      if (newest) {
        const gap = Math.hypot(newest.x - near.x, newest.z - near.z);
        // Smoothstep, so a car coming towards you is eased forward rather than
        // stepping as it crosses a line.
        const t = Math.max(0, Math.min(1, (gap - NEAR_CLOSE) / (NEAR_FAR - NEAR_CLOSE)));
        delay = INTERP_DELAY * t * t * (3 - 2 * t);
      }
      const car = track.sample(now, delay);
      if (car) out.push(car);
    }
    return out;
  }

  /** Drop cars nobody has heard from for a while -- a player who crashed out. */
  prune(maxAgeMs = 5000) {
    const now = performance.now();
    const gone = [];
    for (const [id, track] of this.tracks) {
      if (now - track.lastAt > maxAgeMs) { this.tracks.delete(id); gone.push(id); }
    }
    return gone;
  }

  /** True at most SEND_HZ times a second, so callers can just ask every frame. */
  dueToSend() {
    const now = performance.now();
    if (now - this._sendAt < 1000 / SEND_HZ) return false;
    this._sendAt = now;
    return true;
  }

  sendWorld(cars, heat, seen, bust, range = 0, suspectBust = 0, trainClock = undefined, lockdown = false) {
    if (!this.active || !this.transport) return;
    this.transport.send({
      t: 'w', from: this.id, c: cars, h: heat, s: seen ? 1 : 0, L: lockdown ? 1 : 0,
      // When it was so, by the sender's clock: see SenderClock.
      ts: Math.round(performance.now()),
      // How far through the arrest the escapee is, so every screen can show
      // the same five seconds running down.
      b: Math.round((bust || 0) * 100) / 100,
      r: Math.round(range || 0),
      sb: Math.round((suspectBust || 0) * 100) / 100,
      tc: trainClock === undefined ? undefined : Math.round(trainClock * 100) / 100,
    });
  }

  sendCar(car) {
    if (!this.active || !this.transport) return;
    this.transport.send({ t: 'p', from: this.id, c: car, ts: Math.round(performance.now()) });
  }

  /** This player's job told to the others; `dept` given, it is changed first (a joiner choosing, after connecting). */
  sayDept(dept) {
    if (dept !== undefined) this.dept = DEPTS.includes(dept) ? dept : null;
    if (this.id) this.depts[this.id] = this.dept;
    if (this.transport && !this.closed) this.transport.send({ t: 'dept', from: this.id, dept: this.dept });
  }

  /** The jobs of everyone else in the game, as said so far (a joiner who has not chosen: null). */
  otherDepts() {
    return Object.entries(this.depts).filter(([id]) => id !== this.id).map(([, d]) => d);
  }

  /** The getaway driver's id: the host's, when that is their job (or nobody said: a host from before jobs); none in an open game. */
  get runnerId() {
    return (this.hostDept || 'runner') === 'runner' ? this.escapeeId : null;
  }

  /** The job of the one who runs the world (the creator). */
  get hostDept() {
    return this.depts[this.escapeeId] || (this.isHost ? this.dept : null);
  }

  sendEvent(event, data = {}) {
    if (!this.active || !this.transport) return;
    // Ours last: whatever the event carries, it is an event (a field of a fire's called `t` had it thrown away).
    this.transport.send(Object.assign({}, data, { t: 'e', from: this.id, e: event }));
  }

  /** Events since the last call: busted, escaped, a restart. */
  takeEvents() {
    const events = this._events;
    this._events = [];
    return events;
  }

  close() {
    // Deliberate, so the reconnect must not fight it.
    this._closing = true;
    clearInterval(this._pingTimer);
    this.closed = true;
    this.active = false;
    if (this.transport) {
      try { this.transport.send({ t: 'bye', from: this.id }); } catch { /* gone */ }
      this.transport.close();
    }
    this.transport = null;
  }
}

export const session = new Session();
