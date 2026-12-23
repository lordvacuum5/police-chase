// Heads-up display.
//
// Everything here is 2D canvas or DOM, kept off the WebGL path so it costs the
// GPU nothing. The minimap is the one piece that needs care: the whole road
// network is rasterised once into an offscreen canvas at load, and each frame
// only blits a crop of it.

import { clamp, clamp01, lerp, toMph } from '../util/math.js';
import { ROAD_KIND } from '../world/roadgraph.js';
import { WORLD_HALF } from '../world/common.js';
import { TRACK_SECONDS } from '../ai/dispatcher.js';
import { ENDURANCE as AIR_TANK } from './flyheli.js';
import { AI_ID, session } from '../net/session.js';
import { SPRAY_COLOURS } from './garage.js';
import { canDress, ownedItems, fitted, looksVersion, openShop } from './cosmetics.js';
import { partsIn } from './known.js';
/** The little car by a part the police know (the one by the stars, index.html #knownkind, smaller). */
const KNOWN_CAR_SVG = '<svg viewBox="0 0 24 20"><path fill="#fff" d="M4.2 8.6 L6.6 3.2 Q7.1 2 8.4 2 L15.6 2 Q16.9 2 17.4 3.2 L19.8 8.6 Q22.5 9.2 22.5 11.6 L22.5 15.2 Q22.5 16 21.7 16 L2.3 16 Q1.5 16 1.5 15.2 L1.5 11.6 Q1.5 9.2 4.2 8.6 Z M3 14 h4 v4.5 h-4 Z M17 14 h4 v4.5 h-4 Z"/></svg>';

const MAP_PX = 1200;          // offscreen map resolution
const MAP_SPAN = 470;
/** The busted bar, once you are no longer pinned, s; the ticket bar after it was last drawn, ms. */
const BUST_FREE_SHOW = 0.8;
const BAR_HOLD_MS = 250;
/** A toast: up this long, s, and a little longer for a long one, up to TOAST_MAX. */
const TOAST_FOR = 3.2;
const TOAST_MAX = 5.5;         // metres visible on the minimap
/**
 * Metres visible once it is expanded. Enlarging the picture without widening
 * the crop was the original behaviour and it is not what anybody wants from
 * tapping a map: "it just enlarges it, it doesn't actually enlarge the area
 * that I can see." The world is 2 km across, so this is over half of it in one
 * view, and the rest is a drag away.
 */
const BIG_SPAN = 1150;
/** The route to a destination tapped on the map: worked out again this often, s; arrived within this, m (Hud._navUpdate). */
const NAV_EVERY = 1.5;
const NAV_THERE = 30;
/** The small map widens until the red ring is this share of the way to its edge (Hud._drawMinimap). */
const RING_FIT = 0.8;

export class Hud {
  constructor(game) {
    this.game = game;
    // Set by the game when this client is a police player in a multiplayer
    // game: where the car everyone is after is, for the radar.
    this.suspect = null;

    this.starsEl = document.getElementById('stars');
    this.heatFill = document.getElementById('heatfill');
    this.statusEl = document.getElementById('status');
    this.gearEl = document.getElementById('gear');
    this.gearLabel = document.getElementById('gearlabel');
    this.dmgLabel = document.getElementById('dmglabel');
    this.radioEl = document.getElementById('radiolog');
    this.overlay = document.getElementById('overlay');
    this.otitle = document.getElementById('otitle');
    this.osub = document.getElementById('osub');
    this.helpEl = document.getElementById('help');
    this.banner = document.getElementById('banner');
    this.btitle = document.getElementById('btitle');
    this.bsub = document.getElementById('bsub');
    this._bannerTimer = null;
    this.tyreEls = [0, 1, 2, 3].map((i) => document.getElementById('t' + i));
    this.dmgFill = document.getElementById('dmgfill');
    this.dmgPct = document.getElementById('dmgpct');
    this._lastDmg = -1;
    this.floodEl = document.getElementById('floodwrap');
    this.floodFill = document.getElementById('floodfill');
    this.floodPct = document.getElementById('floodpct');
    this._flood = null;

    this.bustEl = document.getElementById('bust');
    this.bustFill = document.getElementById('bustfill');
    this.bustSecs = document.getElementById('bustsecs');
    this._bustShown = false;
    this.trackEl = document.getElementById('track');
    this.trackFill = document.getElementById('trackfill');
    this._trackShown = false;
    this.scoreEl = document.getElementById('scorevalue');
    this.scoreBox = document.getElementById('score');
    this.popsEl = document.getElementById('scorepops');
    this.repairEl = document.getElementById('repair');
    this.sprayEl = document.getElementById('spray');
    this.knownEl = document.getElementById('knowncar');
    this.repairLabel = document.getElementById('repairlabel');
    this.repairValue = document.getElementById('repairvalue');
    this.repairFill = document.getElementById('repairfill');
    this._repairShown = false;

    this.toastEl = document.getElementById('toast');
    this.centreEl = document.getElementById('centresay');
    this.noticeEl = document.getElementById('notice');
    this._toastTimer = null;

    this.roadEl = document.getElementById('roadsign');
    this._roadName = '';
    this._roadAt = 0;

    this.speedo = document.getElementById('speedo');
    this.sctx = this.speedo.getContext('2d');
    this.minimap = document.getElementById('minimap');
    this.mctx = this.minimap.getContext('2d');
    /** Expanded, and where it is looking if it has been dragged off the car. */
    this.mapBig = false;
    this.mapCentre = { x: 0, z: 0 };
    this.mapDragged = false;
    this._wireMinimapTap();

    this.messages = [];
    this.smoothSpeed = 0;
    this.smoothRpm = 0;

    this._buildMapTexture();
  }

  // ------------------------------------------------------------- map texture

  _buildMapTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = MAP_PX;
    const ctx = c.getContext('2d');
    const scale = MAP_PX / (WORLD_HALF * 2);

    ctx.fillStyle = '#0d1116';
    ctx.fillRect(0, 0, MAP_PX, MAP_PX);

    const toPx = (x) => (x + WORLD_HALF) * scale;

    // Draw wide roads first so junctions read cleanly. Every kind there is,
    // not a list of them: the list was written before Wexbury's bypass and
    // Haldon Vale's tracks, and left both off the map -- "there's certain
    // roads that aren't showing up on the map".
    const order = Object.keys(ROAD_KIND).filter((k) => k !== 'cut')
      .sort((a, b) => ROAD_KIND[b].width - ROAD_KIND[a].width);
    const colour = {
      motorway: '#4a5766', avenue: '#3b444f', ramp: '#3b444f', dual: '#46525f',
      country: '#39413a', street: '#2f353d', lane: '#333a33', track: '#36382f',
    };

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Water first, under the roads (so a bridge is a road across it): "can you make the river on the map ... blue, so you can
    // actually see it on the map? ... the same with the American map." A map's rivers as lines with a width, its lakes as outlines.
    const wmap = this.game.world && this.game.world.__map, water = wmap && wmap.minimapWater;
    if (water) {
      ctx.strokeStyle = ctx.fillStyle = '#1f5f8f';
      for (const r of water.rivers || []) {
        ctx.lineWidth = Math.max(2, r.width * scale);
        ctx.beginPath();
        ctx.moveTo(toPx(r.points[0].x), toPx(r.points[0].z));
        for (let i = 1; i < r.points.length; i++) ctx.lineTo(toPx(r.points[i].x), toPx(r.points[i].z));
        ctx.stroke();
      }
      for (const poly of water.lakes || []) {
        ctx.beginPath();
        ctx.moveTo(toPx(poly[0].x), toPx(poly[0].z));
        for (let i = 1; i < poly.length; i++) ctx.lineTo(toPx(poly[i].x), toPx(poly[i].z));
        ctx.closePath();
        ctx.fill();
      }
    }
    for (const kind of order) {
      ctx.strokeStyle = colour[kind] || '#333a33';
      for (const e of this.game.graph.edges) {
        // Cuts are not drawn: the ways through between buildings are something
        // the player finds, not something the map hands them.
        if (e.cut) continue;
        if (e.kind !== kind) continue;
        ctx.lineWidth = Math.max(1.4, (ROAD_KIND[kind].width * 0.55) * scale);
        ctx.beginPath();
        ctx.moveTo(toPx(e.points[0].x), toPx(e.points[0].z));
        for (let i = 1; i < e.points.length; i++) {
          ctx.lineTo(toPx(e.points[i].x), toPx(e.points[i].z));
        }
        ctx.stroke();
      }
    }

    // Haldon Vale's set pieces (world/countryextras.js), which are not roads:
    // the quarry, the railway, and the shortcuts across the fields -- "can't
    // see the gates": nothing said where they were.
    const map = this.game.world && this.game.world.__map;
    const line = (pts) => {
      ctx.beginPath();
      ctx.moveTo(toPx(pts[0].x), toPx(pts[0].z));
      for (let i = 1; i < pts.length; i++) ctx.lineTo(toPx(pts[i].x), toPx(pts[i].z));
      ctx.stroke();
    };
    if (map && map.quarry) {
      const q = map.quarry;
      ctx.fillStyle = '#4b4740';
      ctx.beginPath();
      ctx.arc(toPx(q.x), toPx(q.z), q.r * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    if (map && map.rail) {
      ctx.strokeStyle = '#6a6a72';
      ctx.lineWidth = Math.max(1.6, 3 * scale);
      ctx.setLineDash([Math.max(2, 6 * scale), Math.max(2, 6 * scale)]);
      line(map.rail.points);
    }
    if (map && map.shortcuts) {
      ctx.strokeStyle = '#6b5638';
      ctx.lineWidth = Math.max(1.2, 2.5 * scale);
      ctx.setLineDash([Math.max(1.5, 4 * scale), Math.max(1.5, 4 * scale)]);
      for (const s of map.shortcuts) line([s.a, s.b]);
    }
    ctx.setLineDash([]);

    this.mapCanvas = c;
    this.mapScale = scale;
  }

  // ------------------------------------------------------------------ radio

  addMessage(text, hot = false) {
    this.messages.push({ text, hot });
    if (this.messages.length > 6) this.messages.shift();
    this.radioEl.innerHTML = this.messages
      .map((m) => `<div class="${m.hot ? 'hot' : ''}"><span>&gt;</span> ${escapeHtml(m.text)}</div>`)
      .join('');
  }

  clearMessages() {
    this.messages.length = 0;
    this.radioEl.innerHTML = '';
    if (this.banner) this.banner.classList.remove('show');
  }

  // ----------------------------------------------------------------- update

  update(dt, player, heat, dispatcher) {
    // ---- wanted stars ----
    // The police side's open world: nobody is after you, so the stars are the
    // chase you are on -- the hottest suspect's own level, as a police player
    // in a multiplayer game sees the escapee's. "In single player, when ... a
    // normal car hits you, there's no wanted levels."
    const shown = this.game.openWorld ? this.game.suspects.wanted() : this.game.netWanted || heat;
    // The fire engine and the ambulance: no wanted panel at all (Game._openWorldMarker).
    const svcHud = !!this.game.serviceMode && !window.__oldSvcHud;
    if (svcHud !== this._svcHud) { this._svcHud = svcHud; const el = document.getElementById('heat'); if (el) el.style.display = svcHud ? 'none' : ''; }
    // Nor its sting when a chase you have nothing to do with goes up a level.
    const tier = svcHud ? 0 : shown.tier;
    let stars = '';
    for (let i = 0; i < 5; i++) stars += i < tier ? '<b>★</b>' : '☆';
    // Level six (game/lockdown.js): a sixth, red. Its empty outline always there: "when the wanted level stars aren't
    // filled, I can't even see it ... stars in 5 still."
    stars += shown.lockdown ? '<b class="six">★</b>' : '☆';
    if (this.starsEl.innerHTML !== stars) this.starsEl.innerHTML = stars;

    // Going up is an event, and it used to happen in silence: a star quietly
    // filled in while you were watching the road. Now the panel flashes and
    // the sting plays, which is the only warning you get that the response
    // just changed. Only upward -- the heat sliding back down as you get away
    // is the good news, and it has the ESCAPED banner already.
    if (this._lastTier === undefined) this._lastTier = tier;
    if (tier > this._lastTier) this._flashStars(tier);
    this._lastTier = tier;
    this.heatFill.style.width = (shown.progress * 100).toFixed(0) + '%';

    // The police side's open world: what the suspects are doing, since nobody
    // is after you.
    const st = (this.game.openWorld && this.game.suspects.statusLine()) || this.game.netStatus || dispatcher.statusLine();
    if (this.statusEl.textContent !== st.text) this.statusEl.textContent = st.text;
    if (this.statusEl.className !== st.cls) this.statusEl.className = st.cls;

    // ---- gear, or height ----
    // An aircraft has no gearbox and no tyres, and what a pilot actually
    // wants in that corner is how far off the ground they are -- so the gear
    // readout becomes a radar altimeter and the four tyre lights become a
    // fuel gauge. Same four boxes, filling up from the left.
    if (player.isAircraft) {
      const alt = Math.max(0, Math.round(player.radarAlt));
      const g2 = alt >= 1000 ? (alt / 1000).toFixed(1) + 'k' : String(alt);
      if (this.gearEl.textContent !== g2) this.gearEl.textContent = g2;
      if (this.gearLabel && this.gearLabel.textContent !== 'HEIGHT') {
        this.gearLabel.textContent = 'HEIGHT';
      }
      // Fuel on the damage bar, which is a bar and reads as one, rather than
      // on four tyre lights that read as four of something. With a
      // ninety-second tank this is the gauge the whole sortie is flown
      // against, so it says the seconds as well.
      const left = clamp01(player.fuel / AIR_TANK);
      const secs = Math.max(0, Math.round(player.fuel));
      const low = left < 0.25;
      this.dmgFill.style.width = (left * 100).toFixed(1) + '%';
      this.dmgFill.style.background = low ? '#ff3b30' : left < 0.5 ? '#ffb020' : '#35d0a5';
      const label = `${secs}s` + (player.refuelling > 0 ? '  ▲ FUELLING' : '');
      if (this.dmgPct.textContent !== label) this.dmgPct.textContent = label;
      this.dmgPct.className = low ? 'bad' : left < 0.5 ? 'warn' : '';
      if (this.dmgLabel && this.dmgLabel.textContent !== 'FUEL') {
        this.dmgLabel.textContent = 'FUEL';
      }
      // The four lights become the airframe's own condition instead.
      const hurt = clamp01(player.damage);
      for (let i = 0; i < 4; i++) {
        const gone = hurt > i / 4;
        const col = gone ? '#ff3b30' : '#35d0a5';
        const el = this.tyreEls[i];
        if (!el) continue;
        if (el.style.background !== col) el.style.background = col;
      }
      this._airHud = true;
    } else {
      if (this._airHud) {
        this._airHud = false;
        this._lastDmg = -1;
        if (this.dmgLabel) this.dmgLabel.textContent = 'DAMAGE';
      }
      this._carGearAndTyres(player);
    }

    // ---- damage ----
    // Worth showing plainly: past about 35% the engine starts losing power,
    // so a driver needs to know why the car has gone flat.
    const dmg = Math.round(player.damage * 100);
    if (!player.isAircraft && dmg !== this._lastDmg) {
      this._lastDmg = dmg;
      this.dmgFill.style.width = dmg + '%';
      this.dmgFill.style.background = dmg > 70 ? '#ff3b30' : dmg > 35 ? '#ffb020' : '#35d0a5';
      this.dmgPct.textContent = dmg + '%' + (dmg > 35 ? '  ▼ PWR' : '');
      this.dmgPct.className = dmg > 70 ? 'bad' : dmg > 35 ? 'warn' : '';
    }

    // ---- the engine flooding ----
    // "If you go into the water at any point, a little bar ... just below the damage [bar] ... but obviously don't make that
    // appear until you actually go into any water, so it doesn't get in people's way." Gone once it is out and dry.
    // Not for wading through a ford: only once the water is up the car's sides.
    const in_ = !player.isAircraft && ((player.wet && player.flooded > 0.25) || player.flood > 0.004) ? Math.round((player.flood || 0) * 100) : null;
    if (in_ !== this._flood && this.floodEl) {
      this._flood = in_;
      this.floodEl.classList.toggle('on', in_ !== null);
      if (in_ !== null) {
        this.floodFill.style.width = in_ + '%';
        this.floodFill.style.background = in_ > 60 ? '#ff3b30' : '#2f9bff';
        this.floodPct.textContent = in_ + '%';
        this.floodPct.className = in_ > 60 ? 'bad' : '';
      }
    }

    // ---- busted meter ----
    // Shown as soon as the clock starts, and kept up while it drains, so
    // breaking free reads as the bar falling rather than simply vanishing.
    // Not for long once you are free, though: the clock drains at its own pace (Heat), and the bar sat there falling for seconds
    // after the police had gone -- "they stay there too long". Gone BUST_FREE_SHOW s after the last moment you were pinned; back,
    // where the clock has got to, if you are pinned again.
    this._bustFree = heat.bustPinned ? 0 : (this._bustFree || 0) + dt;
    const show = heat.bustTimer > 0.01 && this._bustFree < BUST_FREE_SHOW;
    if (show !== this._bustShown) {
      this._bustShown = show;
      this.bustEl.classList.toggle('on', show);
    }
    // The bar under the stars for a ticket, insurance details or taking a car (Crashes._bar): gone a moment after it was last drawn.
    const cr = this.game.crashes;
    if (cr && cr.el && cr.el.classList.contains('on') && performance.now() - (cr.barAt || 0) > BAR_HOLD_MS) cr.el.classList.remove('on');
    if (show) {
      this.bustFill.style.width = (heat.bustProgress * 100).toFixed(1) + '%';
      this.bustSecs.textContent = heat.bustRemaining.toFixed(1);
      this.bustEl.classList.toggle('pulse', heat.bustPinned && heat.bustRemaining < 2.5);
    }

    // ---- tracking meter ----
    // The window after you break line of sight in which they still know
    // exactly where you are. Only worth showing while there is a pursuit and
    // they cannot currently see you: with eyes on you it would sit full the
    // whole time and say nothing.
    const k = dispatcher.knowledge;
    // In the open world nobody is wanted, and it is the fleeing car being tracked: "when the
    // police lose sight of them, I want the tracking thing to appear on my screen."
    const worldLeft = this.game.openWorld && !svcHud ? this.game.suspects.tracking() : null;
    const tracking = svcHud ? false : this.game.openWorld ? worldLeft !== null
      : heat.tier > 0 && !k.seen && k.timeSinceSeen < TRACK_SECONDS;
    if (tracking !== this._trackShown) {
      this._trackShown = tracking;
      this.trackEl.classList.toggle('on', tracking);
    }
    if (tracking) {
      const left = worldLeft !== null ? worldLeft : clamp01(1 - k.timeSinceSeen / TRACK_SECONDS);
      this.trackFill.style.width = (left * 100).toFixed(1) + '%';
      this.trackEl.classList.toggle('fading', left < 0.34);
    }

    // ---- score ----
    // Not on the police side of a solo pursuit: see Game._update.
    const noScore = !!this.game.runner || !!this.game.openWorld;
    const score = noScore ? null : this.game.score;
    if (this.scoreBox) this.scoreBox.hidden = noScore;
    if (score) {
      // A frozen run says so, rather than leaving a number that has quietly
      // stopped moving and looks like a bug.
      const val = score.value.toLocaleString() + (score.frozen ? '  — OFF' : '');
      if (this.scoreEl.textContent !== val) this.scoreEl.textContent = val;
      if (this._scoreFrozen !== score.frozen) {
        this._scoreFrozen = score.frozen;
        this.scoreEl.classList.toggle('off', !!score.frozen);
      }
      // Each bonus as a line that rises and fades under the wanted panel.
      const key = score.popups.map((p) => p.text + p.points).join('|');
      if (key !== this._popKey) {
        this._popKey = key;
        this.popsEl.innerHTML = score.popups
          .map((p) => `<div><b>+${p.points.toLocaleString()}</b>${p.text}</div>`).join('');
      }
      const kids = this.popsEl.children;
      for (let i = 0; i < kids.length; i++) {
        const t = score.popups[i] ? score.popups[i].t : 9;
        kids[i].style.opacity = String(Math.max(0, Math.min(1, (2.6 - t) / 0.6)));
        kids[i].style.transform = `translateY(${-Math.min(t, 0.25) * 24 + 6}px)`;
      }
    }

    // ---- garage ----
    const garage = this.game.garage;
    const r = garage ? garage.readout : null;
    const on = !!r;
    if (on !== this._repairShown) {
      this._repairShown = on;
      this.repairEl.classList.toggle('on', on);
    }
    if (r) {
      if (this.repairLabel.textContent !== r.label) this.repairLabel.textContent = r.label;
      if (this.repairValue.textContent !== r.value) this.repairValue.textContent = r.value;
      this.repairFill.style.width = (r.fill * 100).toFixed(1) + '%';
      if (this.repairEl.dataset.cls !== r.cls) {
        this.repairEl.dataset.cls = r.cls;
        this.repairEl.classList.toggle('work', r.cls === 'work');
      }
    }

    this._paintSpray(player);

    this._drawSpeedo(dt, player);
    // A pilot has no use for the name of the road below, and every use for
    // whether the car is in sight. Same plate, different job.
    if (player.isAircraft) this._drawSpotting();
    else this._drawRoadSign(player);
    this._drawMinimap(player, dispatcher, heat);
  }

  /**
   * The respray colours while you can use them (Garage.canSpray), and the car icon by the stars while the
   * police know the car you are in (game/known.js): in its colour, or white in its own.
   */
  /** The looks you own, beside the respray: tap one to fit it, tap a fitted one to take it off (Game.restyle). */
  _paintLooks(player, can) {
    const grp = this.looksGrp || (this.looksGrp = document.getElementById('looksgrp'));
    if (!grp) return;
    const items = can && canDress(player) ? ownedItems() : [];
    const show = items.length > 0;
    if (grp.hidden === show) grp.hidden = !show;
    const row = grp.querySelector('#looksrow'), btn = grp.querySelector('#looksbtn');
    if (!show) { if (!row.hidden) row.hidden = true; return; }
    if (!btn._wired) {
      btn._wired = true;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        // The little row of what you own, to tick: "when it's at the repair station, I want the old options". The turntable is the main
        // menu's (core/menu.js); `window.__turntableInGarage` for it here as well (cosmetics.js openShop).
        if (!window.__turntableInGarage) { row.hidden = !row.hidden; return; }
        const g = this.game, was = g.paused;
        g.paused = true;
        g._shopOpen = true;
        const known = () => { const k = g.known, b0 = k && k.belief; return b0 && g.player && b0.kind === g.player.specKey ? partsIn(b0.colour).split(',').filter(Boolean) : []; };
        openShop(() => { g._shopOpen = false; g.paused = was; }, { player: true, fit: (slot, id) => g.restyle(slot, id), known });
      });
    }
    // The parts the police have on file for this car, fitted now: each marked with a little car -- "a tiny symbol with a little car
    // symbol next to ... the customized part that they recognize". Change any of them and they no longer know it.
    const k = this.game.known, b0 = k && k.belief, knownParts = b0 && b0.kind === player.specKey ? partsIn(b0.colour).split(',').filter(Boolean) : [];
    const ver = looksVersion() + '|' + knownParts.join(',');
    if (row._ver === ver && row.children.length === items.length) return;
    row._ver = ver;
    row.textContent = '';
    for (const t of items) {
      const b = document.createElement('button');
      const on = fitted(t.slot) === t.id;
      b.textContent = t.name;
      if (on && knownParts.includes(t.id)) {
        const i = document.createElement('i');
        i.className = 'kn';
        i.title = 'The police know this part';
        i.innerHTML = KNOWN_CAR_SVG;
        b.appendChild(i);
      }
      if (on) b.className = 'on';
      b.addEventListener('click', (e) => { e.stopPropagation(); this.game.restyle(t.slot, on ? null : t.id); });
      row.appendChild(b);
    }
  }

  /** CHANGE CAR: the cars you can take where you stand (Game.carChoices), the one you are in marked. */
  _paintCars(choices) {
    const grp = this.carGrp || (this.carGrp = document.getElementById('cargrp'));
    if (!grp) return;
    const show = !!choices;
    if (grp.hidden === show) grp.hidden = !show;
    const row = grp.querySelector('#carrow'), btn = grp.querySelector('#carbtn');
    if (!show) { if (!row.hidden) row.hidden = true; return; }
    if (!btn._wired) {
      btn._wired = true;
      btn.addEventListener('click', (e) => { e.stopPropagation(); row.hidden = !row.hidden; });
    }
    const me = this.game.player.specKey, ver = choices.map((c) => c.id).join(',') + '|' + me;
    if (row._ver === ver) return;
    row._ver = ver;
    row.textContent = '';
    for (const c of choices) {
      const b = document.createElement('button');
      b.textContent = c.name;
      if (c.id === me) b.className = 'on';
      b.addEventListener('click', (e) => { e.stopPropagation(); this.game.swapCar(c.id); });
      row.appendChild(b);
    }
  }

  _paintSpray(player) {
    const g = this.game;
    // The respray and the looks only in a garage's bay, at any stars (Game.canRespray, canRestyle).
    const can = !!g.canRespray, dress = !!g.canRestyle;
    const choices = g.carChoices;
    const any = can || dress || !!choices;
    if (this.sprayEl && this.sprayEl.hidden === any) this.sprayEl.hidden = !any;
    this._paintCars(choices);
    const grp = this.sprayGrp || (this.sprayGrp = document.getElementById('spraygrp'));
    if (grp && grp.hidden === can) grp.hidden = !can;
    const row = this.sprayEl && this.sprayEl.querySelector('#sprayrow');
    // Shut again each time you leave the bay, so it is the small button next time.
    if (!can && row && !row.hidden) row.hidden = true;
    if (can) {
      const btn = this.sprayEl.querySelector('#spraybtn');
      if (!btn._wired) {
        btn._wired = true;
        btn.addEventListener('click', (e) => { e.stopPropagation(); row.hidden = !row.hidden; });
      }
      const cur = SPRAY_COLOURS[player.paint || 0];
      const dot = btn.querySelector('i');
      const bg = cur.hex === null ? 'repeating-linear-gradient(45deg, #888 0 3px, #555 3px 6px)' : `#${cur.hex.toString(16).padStart(6, '0')}`;
      if (dot.dataset.bg !== bg) { dot.dataset.bg = bg; dot.style.background = bg; }
      if (!row.children.length) {
        SPRAY_COLOURS.forEach((c, i) => {
          const b = document.createElement('button');
          b.title = c.name;
          if (c.hex === null) b.className = 'orig';
          else b.style.background = `#${c.hex.toString(16).padStart(6, '0')}`;
          b.addEventListener('click', (e) => { e.stopPropagation(); g.respray(i); });
          row.appendChild(b);
        });
      }
      const on = player.paint || 0;
      for (let i = 0; i < row.children.length; i++) row.children[i].classList.toggle('on', i === on);
    }
    this._paintLooks(player, dress);
    // The car and the brush: shown while you are wanted or have a car on file, each ringed red while the police know it.
    const k = g.known, me = g.player;
    const show = !!(k && me && !me.isPolice && !me.isAircraft && !g.daily && ((g.heat && g.heat.value > 0) || k.file));
    if (this.knownEl && this.knownEl.hasAttribute('hidden') === show) this.knownEl.toggleAttribute('hidden', !show);
    if (show) {
      if (!this.knownKind) { this.knownKind = document.getElementById('knownkind'); this.knownColour = document.getElementById('knowncolour'); }
      const kind = k.carKnown, colour = k.colourKnown;
      if (this.knownKind && this.knownKind.classList.contains('on') !== kind) this.knownKind.classList.toggle('on', kind);
      if (this.knownColour && this.knownColour.classList.contains('on') !== colour) this.knownColour.classList.toggle('on', colour);
    }
  }

  // ---------------------------------------------------------------- speedo

  _drawSpeedo(dt, v) {
    const ctx = this.sctx;
    const S = this.speedo.width;
    const cx = S / 2, cy = S / 2, r = S * 0.42;

    // An aircraft's needle is its speed through the air, not its speed along
    // its nose: it can fly sideways, and 80 km/h of drift is still 80 km/h.
    const through = v.isAircraft ? v.speed : v.forwardSpeed;
    this.smoothSpeed = lerp(this.smoothSpeed, Math.abs(toMph(through)), 1 - Math.exp(-14 * dt));
    this.smoothRpm = lerp(this.smoothRpm, v.rpmFraction, 1 - Math.exp(-18 * dt));

    ctx.clearRect(0, 0, S, S);

    const A0 = Math.PI * 0.78;
    const A1 = Math.PI * 2.22;
    // Miles per hour, because the roads outside are signed in them. 180 is
    // past what anything in the game will do, so the needle never pins.
    const maxMph = 180;

    // dial
    ctx.strokeStyle = 'rgba(140,170,200,0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, A0, A1);
    ctx.stroke();

    // ticks
    ctx.strokeStyle = 'rgba(200,220,240,0.45)';
    for (let k = 0; k <= maxMph; k += 10) {
      const a = A0 + (A1 - A0) * (k / maxMph);
      const major = k % 30 === 0;
      ctx.lineWidth = major ? 2.5 : 1;
      const r0 = r - (major ? 13 : 7);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1));
      ctx.stroke();
    }

    // rpm arc
    const rpmA = A0 + (A1 - A0) * this.smoothRpm;
    ctx.lineWidth = 5;
    ctx.strokeStyle = this.smoothRpm > 0.92 ? '#ff3b30' : '#4ea3ff';
    ctx.beginPath();
    ctx.arc(cx, cy, r - 20, A0, Math.max(A0 + 0.01, rpmA));
    ctx.stroke();

    // needle
    const sa = A0 + (A1 - A0) * clamp01(this.smoothSpeed / maxMph);
    ctx.strokeStyle = '#e8eef5';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(sa) * 12, cy - Math.sin(sa) * 12);
    ctx.lineTo(cx + Math.cos(sa) * (r - 26), cy + Math.sin(sa) * (r - 26));
    ctx.stroke();

    // readout
    ctx.fillStyle = '#e8eef5';
    ctx.font = '600 44px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(this.smoothSpeed)), cx, cy + 30);
    ctx.font = '500 13px ui-monospace, Consolas, monospace';
    ctx.fillStyle = '#8c9bab';
    ctx.fillText('mph', cx, cy + 50);
  }

  /**
   * The wanted panel flashing as a star lands.
   *
   * The class is taken off and put back on with a reflow in between, so that
   * two levels in quick succession flash twice rather than the second one
   * being swallowed by the animation the first one started.
   */
  _flashStars(tier) {
    const el = document.getElementById('heat');
    if (el) {
      el.classList.remove('levelup');
      void el.offsetWidth;
      el.classList.add('levelup');
      clearTimeout(this._flashTimer);
      this._flashTimer = setTimeout(() => el.classList.remove('levelup'), 1300);
    }
    if (this.game.audio) this.game.audio.wantedUp(tier);
  }

  /** A line in the middle of the screen: three seconds up, then it fades. */
  centreLine(text) {
    if (!this.centreEl) return;
    this.centreEl.textContent = text;
    this.centreEl.classList.add('show');
    clearTimeout(this._centreTimer);
    this._centreTimer = setTimeout(() => this.centreEl.classList.remove('show'), 3000);
  }

  /**
   * A pursuit starting, in the police side's open world: a title and a line,
   * up top, for `seconds`. See #notice.
   */
  notice(title, text, seconds = 7) {
    if (!this.noticeEl) return;
    this.noticeEl.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = title;
    this.noticeEl.append(b, document.createTextNode(text));
    this.noticeEl.classList.add('on');
    clearTimeout(this._noticeTimer);
    this._noticeTimer = setTimeout(() => this.noticeEl.classList.remove('on'), seconds * 1000);
  }

  /**
   * A word on screen for a moment: what a control did, when it has no other
   * visible answer. Deliberately small -- the banner is for the chase.
   */
  /**
   * A word about what just happened. `kind`: 'info' (blue), 'warn' (red: the police know something), 'good' (green).
   * "I don't really like the little black writing ... It's a little bit more modern ... And also caches up for a little bit longer."
   * Written in sentence case whatever it was given in (the calls are in capitals), each part after a dot capitalised.
   */
  toast(text, kind = 'info') {
    if (!this.toastEl) return;
    const t = sentence(String(text));
    if (!this.toastText) {
      this.toastEl.innerHTML = '<i></i><span></span>';
      this.toastText = this.toastEl.querySelector('span');
    }
    this.toastText.textContent = t;
    this.toastEl.dataset.kind = kind;
    // Again from the start, so a second one in a row is seen to be a new one.
    this.toastEl.classList.remove('on');
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('on');
    clearTimeout(this._toastTimer);
    const secs = Math.min(TOAST_MAX, TOAST_FOR + Math.max(0, t.length - 30) * 0.03);
    this._toastTimer = setTimeout(() => this.toastEl.classList.remove('on'), secs * 1000);
  }

  /**
   * Tap the map to open it; drag it about; tap anything else to put it back.
   *
   * Open, it is twice the size *and* shows two and a half times the ground --
   * the canvas is 380 pixels square behind a 190 px picture, so the big one is
   * drawn pixel for pixel rather than blown up, and the extra ground comes from
   * a wider crop rather than a bigger picture. It also turns north-up, because
   * dragging around a map that is rotating under you is horrible.
   *
   * Dragging moves the view and pins it there; without a drag it stays on the
   * car. A press that does not move is still a tap, so the map closes the way
   * it always did, and a press anywhere else closes it from the document.
   */
  _wireMinimapTap() {
    const wrap = document.getElementById('mapwrap');
    if (!wrap) return;
    const open = (on) => {
      this.mapBig = on;
      wrap.classList.toggle('big', on);
      if (!on) this.mapDragged = false;
    };
    let press = null;
    wrap.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (!this.mapBig) { open(true); return; }
      press = { x: e.clientX, y: e.clientY, moved: false };
      if (wrap.setPointerCapture) wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!press || !this.mapBig) return;
      const dx = e.clientX - press.x, dy = e.clientY - press.y;
      // A few pixels of slop, so a shaky tap is still a tap.
      if (!press.moved && Math.hypot(dx, dy) < 4) return;
      press.x = e.clientX; press.y = e.clientY;
      if (!press.moved) {
        press.moved = true;
        // Take over from wherever the view had got to following the car.
        const p = this.game.player;
        if (!this.mapDragged && p) { this.mapCentre.x = p.position.x; this.mapCentre.z = p.position.z; }
        this.mapDragged = true;
      }
      // Metres per screen pixel, off the canvas's own box so the CSS scale is
      // already in it. North-up, so screen x is world x and screen y is world z.
      const rect = this.minimap.getBoundingClientRect();
      const m = BIG_SPAN / Math.max(1, rect.width);
      this.mapCentre.x -= dx * m;
      this.mapCentre.z -= dy * m;
      const lim = Math.max(0, WORLD_HALF - BIG_SPAN / 2);
      this.mapCentre.x = clamp(this.mapCentre.x, -lim, lim);
      this.mapCentre.z = clamp(this.mapCentre.z, -lim, lim);
    });
    const release = (e) => {
      // A tap on the open map: a destination there, or, on the one there is, none. "You can click anywhere on the map and it
      // will set a route ... using the roads ... click anywhere else on the screen that isn't on the mini map [to close it],
      // and then click the marker again to get rid of it, and cancel the destination thing."
      if (press && !press.moved) this._mapTap(e.clientX, e.clientY);
      if (press && wrap.releasePointerCapture) {
        try { wrap.releasePointerCapture(e.pointerId); } catch (_) { /* gone already */ }
      }
      press = null;
    };
    wrap.addEventListener('pointerup', release);
    wrap.addEventListener('pointercancel', release);
    document.addEventListener('pointerdown', () => open(false));
  }

  /**
   * Where a tap on the open map is in the world, and what it does there: on the destination, clears it; on a place's icon
   * (a garage, the hospital, the fire station), goes there; anywhere else, goes there.
   */
  _mapTap(clientX, clientY) {
    const rect = this.minimap.getBoundingClientRect();
    if (!rect.width || !this.mapCentreNow) return;
    const m = this.mapSpanNow / rect.width;            // metres per CSS pixel; north-up, so screen x is world x
    const x = this.mapCentreNow.x + (clientX - (rect.left + rect.width / 2)) * m;
    const z = this.mapCentreNow.z + (clientY - (rect.top + rect.height / 2)) * m;
    const near = (p, px) => p && Math.hypot(p.x - x, p.z - z) < px * m;
    if (this.nav && near(this.nav, 18)) { this.clearNav(); return; }
    const places = [...((this.game.garage && this.game.garage.markers) || []), ...(this.game.landmarks ? this.game.landmarks.markers : [])];
    const on = places.find((p) => near(p, 16));
    this.setNav(on ? on.x : x, on ? on.z : z);
  }

  /** A destination: routed along the roads from where you are, on the map, again as you go (Hud._navUpdate). */
  setNav(x, z) {
    this.nav = { x, z, pts: null, at: -Infinity };
    this._navUpdate(true);
  }

  clearNav() { this.nav = null; }

  /**
   * The route to the destination, every NAV_EVERY s: the road graph's own routing (world/roadgraph.js pathFromPosition) from
   * the car to the junction nearest it, then straight to the point. There within NAV_THERE m: arrived, and gone.
   */
  _navUpdate(now = false) {
    const nav = this.nav, p = this.game.player, gr = this.game.graph;
    if (!nav || !p || !gr) return;
    if (Math.hypot(p.position.x - nav.x, p.position.z - nav.z) < NAV_THERE) {
      // The route just goes; no toast. "When I go near the fire station, it says 'You have arrived' at the bottom. That should not
      // appear ... with the getaway job as well, it appears on the side of the screen, but it also appears at the bottom."
      this.nav = null;
      return;
    }
    // Flying or afloat, straight there, from wherever it is this frame: "I'm a helicopter, it even showed on the routing system ...
    // it should just go as the crow flies." Roads are no use to either. `window.__oldAirNav`: by the roads.
    if (!window.__oldAirNav && (p.isAircraft || (p.spec && p.spec.boat))) {
      nav.pts = [{ x: p.position.x, z: p.position.z }, { x: nav.x, z: nav.z }];
      return;
    }
    const t = performance.now() / 1000;
    if (!now && t - nav.at < NAV_EVERY) return;
    nav.at = t;
    const goal = gr.nearestNode(nav.x, nav.z);
    if (!goal) return;
    try {
      const f = p.forward;
      const path = gr.pathFromPosition(p.position.x, p.position.z, f.x, f.z, goal.id, 0, Infinity, p.speed, 9, null);
      const pts = path || [];                       // points already, as the police drive them
      nav.pts = [{ x: p.position.x, z: p.position.z }, ...pts.map((q) => ({ x: q.x, z: q.z })), { x: nav.x, z: nav.z }];
    } catch (err) {
      nav.pts = [{ x: p.position.x, z: p.position.z }, { x: nav.x, z: nav.z }];
    }
  }

  // ------------------------------------------------------------- road sign
  /**
   * Which road you are on, on a nameplate beside the speedometer.
   *
   * The names are the ones dispatch has always used on the radio ("last seen
   * on Cold Harbour"), so the plate and the voice agree, and a call about a
   * road you are nowhere near is easy to tell from one about the road you are
   * on. Looked up a few times a second rather than every frame -- it is a
   * search through the road index, and the answer changes at walking pace.
   *
   * Cutting across a field keeps the last road, dimmed: a name that blanks
   * every time two wheels touch grass is worse than one that is a moment out
   * of date.
   */
  /**
   * Whether the pilot can call it in, and if not, why not.
   *
   * The whole role is one key, and nothing on screen used to say whether
   * pressing it would do anything -- so a pilot who was slightly too far, or
   * pointed the wrong way, or behind a roof, got the same silence as one with
   * nobody to find. Green means press it.
   */
  _drawSpotting() {
    if (!this.roadEl) return;
    const sp = this.game.spotting;
    const text = sp ? sp.text : 'NO TARGET';
    if (this.roadEl.textContent !== text) this.roadEl.textContent = text;
    this.roadEl.hidden = false;
    const cls = sp && sp.state === 'ready' ? 'spot-on'
      : sp && sp.state === 'wait' ? 'spot-wait' : 'off';
    if (this.roadEl.className !== cls) this.roadEl.className = cls;
  }

  _drawRoadSign(v) {
    if (!this.roadEl) return;
    const now = performance.now();
    if (now - this._roadAt < 250) return;
    this._roadAt = now;

    const name = this.game.roadSign ? this.game.roadSign(v.position) : '';
    if (name && name !== this._roadName) {
      this._roadName = name;
      this.roadEl.textContent = name;
    }
    this.roadEl.hidden = !this._roadName;
    this.roadEl.classList.toggle('off', !name);
  }

  /**
   * Where the tyre lights were: the way you are facing, and the nearest garage's distance. "I do like the idea of a compass ... just
   * telling you northeast ... I can tell where the repair station is ... on the map, but maybe I can't tell how far away it is."
   * North is -z, as on the minimap.
   */
  _nav(player) {
    if (!this.compassEl) { this.compassEl = document.getElementById('compass'); this.garageEl = document.getElementById('garagedist'); }
    if (!this.compassEl) return;
    const f = player.forward;
    const deg = ((Math.atan2(f.x, -f.z) * 180 / Math.PI) + 360) % 360;
    const dir = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
    if (this.compassEl.textContent !== dir) this.compassEl.textContent = dir;
    const gs = this.game.garage && this.game.garage.markers;
    let best = Infinity;
    if (gs) for (const m of gs) best = Math.min(best, Math.hypot(m.x - player.position.x, m.z - player.position.z));
    const show = best < Infinity;
    if (this.garageEl.hidden === show) this.garageEl.hidden = !show;
    if (show) {
      const txt = best >= 1000 ? `${(best / 1000).toFixed(1)} km` : `${Math.round(best / 10) * 10} m`;
      const sp = this.garageEl.lastElementChild;
      if (sp.textContent !== txt) sp.textContent = txt;
    }
  }

  /** Gear and the four tyre lights: the car's half of that corner of the HUD. */
  _carGearAndTyres(player) {
    const g = player.gear === -1 ? 'R' : player.gear === 0 ? 'N' : String(player.gear);
    if (this.gearEl.textContent !== g) this.gearEl.textContent = g;
    if (this.gearLabel && this.gearLabel.textContent !== 'GEAR') {
      this.gearLabel.textContent = 'GEAR';
    }
    this._nav(player);
    // The tyre lights are gone: "the little symbols ... like the state of your wheels ... I think they're kind of bad."
    if (!this.tyreEls[0]) return;
    for (let i = 0; i < 4; i++) {
      const w = player.wheels[i];
      const s = clamp01(w.slip);
      const el = this.tyreEls[i];
      // A flat tyre -- a stinger -- flashes red until it is fixed.
      const flat = w.condition < 0.8 && (performance.now() % 700) < 420;
      const col = flat ? '#ff3b30'
        : !w.grounded ? '#3a4048'
          : s > 0.6 ? `rgb(255,${Math.round(90 + (1 - s) * 120)},40)`
            : `rgb(${Math.round(50 + s * 200)},${Math.round(110 + s * 60)},${Math.round(120 - s * 60)})`;
      if (el.style.background !== col) el.style.background = col;
    }
  }

  // --------------------------------------------------------------- minimap

  /**
   * Heading-up minimap: the map rotates under a fixed player marker, so
   * "ahead" is always up. The source crop is oversized by sqrt(2) so the
   * corners stay covered as it turns.
   */
  _drawMinimap(player, dispatcher, heat) {
    const ctx = this.mctx;
    const W = this.minimap.width;
    const src = this.mapCanvas;

    // Expanded, the map is north-up and shows a lot more ground; small, it is
    // heading-up and centred on the car as it always was.
    //
    // One angle does all of that. The projection below turns the world so that
    // `ang` points up the screen, and north here is -z, which is `ang = PI` --
    // so passing PI instead of the car's heading gives a north-up map and every
    // marker, tail and the N itself follow without a single special case.
    const big = this.mapBig;
    // Wide enough for the red ring to sit inside the edge: "how far they can see me ... the red ring around me. Can you make it
    // slightly smaller so I can actually just see it? It's like the very, very edge of the minimap." Five stars' ring is 230 m
    // against the map's 235 m either side, and the lockdown's 414 m was off it altogether. Not by seeing less (that would make five
    // stars easier): the map draws back until the ring is RING_FIT of the way to the edge, and eases there.
    const sight = this.suspectRange || (heat.tier > 0 && dispatcher.inContact && dispatcher.sightRange) || 0;
    const want = clamp((sight * 2) / RING_FIT, MAP_SPAN, BIG_SPAN);
    this.smallSpan = this.smallSpan ? this.smallSpan + (want - this.smallSpan) * 0.04 : want;
    const span = big ? BIG_SPAN : this.smallSpan;
    const heading = Math.atan2(player.forward.x, player.forward.z);
    const ang = big ? Math.PI : heading;

    // What the view is centred on. Expanded it starts on the car and follows it
    // around, until it is dragged -- after which it stays where it was put,
    // because a map that slides out from under the finger is no use for looking
    // at the far side of town. Clamped so the edge of the world cannot be
    // dragged into the middle of the picture.
    let cx = player.position.x, cz = player.position.z;
    if (big && this.mapDragged) { cx = this.mapCentre.x; cz = this.mapCentre.z; }
    if (big) {
      const lim = Math.max(0, WORLD_HALF - span / 2);
      cx = clamp(cx, -lim, lim);
      cz = clamp(cz, -lim, lim);
    }

    // Published so what the map is actually showing can be checked rather than
    // assumed: metres across the view, and where its middle is.
    this.mapSpanNow = span;
    this.mapCentreNow = { x: cx, z: cz };

    const OVER = big ? 1 : 1.45;
    const spanPx = span * this.mapScale * OVER;
    const sx = (cx + WORLD_HALF) * this.mapScale - spanPx / 2;
    const sy = (cz + WORLD_HALF) * this.mapScale - spanPx / 2;

    ctx.fillStyle = '#0d1116';
    ctx.fillRect(0, 0, W, W);

    ctx.save();
    ctx.translate(W / 2, W / 2);
    // The map image has +x to the right and +z downward. Rotating by
    // heading + PI turns the car's forward vector to point up the screen.
    ctx.rotate(ang + Math.PI);
    const D = W * OVER;
    ctx.drawImage(src, sx, sy, spanPx, spanPx, -D / 2, -D / 2, D, D);
    ctx.restore();

    const k = W / span;              // pixels per metre on the minimap
    // Project a world point into the rotated frame: `ang` is up, and its right
    // is to the right.
    const sh = Math.sin(ang), ch = Math.cos(ang);
    const toMap = (x, z) => {
      const dx = x - cx, dz = z - cz;
      const fwd = dx * sh + dz * ch;
      const right = -dx * ch + dz * sh;
      return { x: W / 2 + right * k, y: W / 2 - fwd * k };
    };

    // ---- the daily challenge's route ----
    // "A little blue line on the mini-map of which way to go." Under everything else, from where you are on
    // it to the finish, and a ring round the finish.
    const dl = this.game.daily;
    if (dl && dl.route && dl.type === 'escape') {
      const pts = dl.route.pts;
      ctx.save();
      ctx.beginPath();
      for (let i = Math.max(0, dl._idx - 2); i < pts.length; i++) {
        const q = toMap(pts[i].x, pts[i].z);
        if (i === Math.max(0, dl._idx - 2)) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
      }
      ctx.strokeStyle = 'rgba(10,30,60,0.9)';
      ctx.lineWidth = big ? 6 : 7;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.strokeStyle = '#3fa9ff';
      ctx.lineWidth = big ? 3 : 4;
      ctx.stroke();
      // The gates still to go through: blue dots on the line, and the missed one orange and bigger.
      if (dl.gates) {
        const next = dl._nextGate();
        for (let gi = 0; gi < dl.gates.length; gi++) {
          const gt = dl.gates[gi];
          if (gt.passed) continue;
          const q = toMap(gt.x, gt.z);
          const miss = gi === next && dl.missed;
          ctx.beginPath();
          ctx.arc(q.x, q.y, miss ? 7 : 3.5, 0, Math.PI * 2);
          ctx.fillStyle = miss ? '#ff8a3d' : '#bfe3ff';
          ctx.fill();
        }
      }
      const end = toMap(pts[pts.length - 1].x, pts[pts.length - 1].z);
      ctx.beginPath();
      ctx.arc(end.x, end.y, big ? 6 : 8, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#3fa9ff';
      ctx.stroke();
      ctx.restore();
    }

    // ---- a destination tapped on the map (Hud._mapTap) ----
    // "I think it shouldn't be visualized on the road. I think it should just be on the map." Purple, so it is not the daily's blue.
    this._navUpdate();
    const nav = this.nav;
    if (nav && nav.pts && nav.pts.length > 1) {
      ctx.save();
      ctx.beginPath();
      nav.pts.forEach((q, i) => { const a = toMap(q.x, q.z); if (i) ctx.lineTo(a.x, a.y); else ctx.moveTo(a.x, a.y); });
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(30,10,50,0.9)';
      ctx.lineWidth = big ? 6 : 7;
      ctx.stroke();
      ctx.strokeStyle = '#b779ff';
      ctx.lineWidth = big ? 3 : 4;
      ctx.stroke();
      ctx.restore();
    }
    if (nav) {
      // The pin, pinned to the edge in its direction when it is off the map, as the garage is.
      let q = toMap(nav.x, nav.z);
      const dx = q.x - W / 2, dy = q.y - W / 2, lim = W / 2 - 16;
      if (Math.max(Math.abs(dx), Math.abs(dy)) > lim) {
        const s = lim / Math.max(Math.abs(dx), Math.abs(dy));
        q = { x: W / 2 + dx * s, y: W / 2 + dy * s };
      }
      ctx.save();
      ctx.translate(q.x, q.y);
      ctx.fillStyle = '#b779ff';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, -12, 9, Math.PI * 0.85, Math.PI * 0.15);
      ctx.lineTo(0, 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, -12, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // ---- detection ring ----
    // How far the force can see you right now, centred on your own marker.
    // Only up while they actually have contact: once they are searching, the
    // ring would be telling you about a rule that is no longer the one in
    // force, and the last-known marker below is the useful thing instead.
    //
    // It is a range limit, not a guarantee. Line of sight still has to be
    // clear, so a unit inside the ring with a building between you cannot see
    // you -- but a unit outside it cannot see you at all, whatever is in the
    // way. That is the whole point of drawing it.
    // Centred on the car, which is the middle of the picture until the map has
    // been dragged off it.
    const me = toMap(player.position.x, player.position.z);
    // Round the subject, when you are the police. "Whenever someone is a
    // police officer, the red circle shouldn't be round them, it should be
    // round the subject." The range is how far the force can see the car it is
    // chasing, so it is drawn round that car: the getaway car in BE THE
    // POLICE, the escapee in a multiplayer game. Round your own police car it
    // meant nothing at all.
    const hunted = player.isPolice ? (this.suspect && !this.suspectStale ? this.suspect : null) : player.position;
    const at = hunted ? toMap(hunted.x, hunted.z) : null;
    // In the police side's open world nobody is wanted; the suspect being
    // chased brings its own range (Game._openWorldMarker).
    const ringRange = this.suspectRange
      || (heat.tier > 0 && dispatcher.inContact && dispatcher.sightRange);
    const ring = (c, range) => {
      const rad = range * k;
      ctx.save();
      ctx.beginPath();
      ctx.arc(c.x, c.y, rad, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,59,48,0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      // A wash inside it, so "inside the ring" reads at a glance.
      const grd = ctx.createRadialGradient(c.x, c.y, rad * 0.55, c.x, c.y, rad);
      grd.addColorStop(0, 'rgba(255,59,48,0)');
      grd.addColorStop(1, 'rgba(255,59,48,0.13)');
      ctx.fillStyle = grd;
      ctx.fill();
      ctx.restore();
    };
    if (at && ringRange) ring(at, ringRange);
    // And every other car being chased that is seen. "Every single civilian car needs to have a red
    // circle around it, just like normal."
    if (player.isPolice && this.moreSuspects) {
      for (const mk of this.moreSuspects) if (mk.range && !mk.stale) ring(toMap(mk.p.x, mk.p.z), mk.range);
    }

    // ---- last known position, if they have lost you ----
    // Only once the tracking bar has emptied: until then the "last known"
    // position is simply where the car is, and drawing it as a guess while the
    // force still has a hard fix says the opposite of what is happening.
    const kn = dispatcher.knowledge;
    // The escapee's own map only. A police player has the suspect's flashing marker in the
    // same place, and got two circles: "there are like two mini circles ... why are there two?"
    if (!player.isPolice && heat.tier > 0 && !kn.seen && !dispatcher.inContact && kn.confidence > 0) {
      const p = toMap(kn.position.x, kn.position.z);
      // The search zone: how far from there they are looking by now (Dispatcher.searchReach), flashing red and blue, as GTA draws
      // it. "Search zone on the minimap: while they've lost you, a circle shows where they're looking." Out of it is where to be.
      const zone = dispatcher.searchReach * k;
      const blue = Math.floor(performance.now() / 500) % 2 === 1;
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, zone, 0, Math.PI * 2);
      ctx.fillStyle = blue ? 'rgba(60,120,255,0.13)' : 'rgba(255,59,48,0.13)';
      ctx.fill();
      ctx.strokeStyle = blue ? 'rgba(90,150,255,0.6)' : 'rgba(255,80,70,0.6)';
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      const rad = lerp(70, 12, kn.confidence) * k;
      ctx.strokeStyle = `rgba(255,176,32,${0.25 + kn.confidence * 0.4})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.stroke();
    }

    // ---- air support ----
    // Drawn before the cars so a unit on top of it still reads, and with its
    // own sight circle: while you are inside that, hiding does not work.
    const heli = this.game.helicopter;
    if (heli && heli.active) {
      const p = toMap(heli.pos.x, heli.pos.z);

      // The searchlight, where it is actually pointing -- not a detection
      // radius round the aircraft. The light is what sees you, it moves
      // independently of the airframe, and it is something you can watch and
      // drive out of, so it is the thing worth drawing.
      const b = toMap(heli.beam.x, heli.beam.z);
      ctx.fillStyle = 'rgba(255,240,180,0.20)';
      ctx.beginPath();
      ctx.arc(b.x, b.y, 26 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,240,180,0.65)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 26 * k, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#ffe9a3';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
      ctx.fill();
      // Rotor tick, so it is not mistaken for another car.
      ctx.strokeStyle = '#ffe9a3';
      ctx.lineWidth = 2;
      const a = performance.now() * 0.012;
      ctx.beginPath();
      ctx.moveTo(p.x - Math.cos(a) * 10, p.y - Math.sin(a) * 10);
      ctx.lineTo(p.x + Math.cos(a) * 10, p.y + Math.sin(a) * 10);
      ctx.stroke();
    }

    // ---- the garage ----
    // Always on the map, and pinned to the edge in its direction when it is
    // further away than the map shows, so it can be found from anywhere.
    // Each of them, where a map has two (Garages.markers).
    const gar = this.game.garage;
    const gms = gar ? (gar.markers || (gar.marker ? [gar.marker] : [])) : [];
    for (const gm of gms) {
      let p = toMap(gm.x, gm.z);
      const dx = p.x - W / 2, dy = p.y - W / 2;
      const lim = W / 2 - 18;
      const far = Math.max(Math.abs(dx), Math.abs(dy)) > lim;
      if (far) {
        const s = lim / Math.max(Math.abs(dx), Math.abs(dy));
        p = { x: W / 2 + dx * s, y: W / 2 + dy * s };
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = '#2f9d5c';
      ctx.strokeStyle = '#e9f7ee';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-13, -13, 26, 26, 6); else ctx.rect(-13, -13, 26, 26);
      ctx.fill();
      ctx.stroke();
      // A spanner, as on the bay floor.
      ctx.rotate(-Math.PI / 4);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-2.2, -3, 4.4, 13);
      ctx.beginPath();
      ctx.arc(0, -5.5, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2f9d5c';
      ctx.fillRect(-2, -12, 4, 6.5);
      ctx.restore();
    }

    // ---- the hospital and the fire station (game/landmarks.js) ----
    // "Can you have it marked on the map as a hospital? Because I kind of want the map to be a little bit more informative." A
    // blue H; a red square with a fire helmet: "maybe have a fire helmet hat as the symbol". Where they are, not pinned to the
    // edge: the garages are, and four arrows round the rim would say nothing.
    const lms = this.game.landmarks ? this.game.landmarks.markers : [];
    for (const lm of lms) {
      const p = toMap(lm.x, lm.z);
      if (Math.max(Math.abs(p.x - W / 2), Math.abs(p.y - W / 2)) > W / 2 - 12) continue;
      drawPlaceIcon(ctx, p.x, p.y, lm.kind, 1);
    }
    // No names under them on the opened-up map: "On the map, you don't need to actually have to write it ... the symbols have been
    // enough."

    // ---- Air Rescue's next landing (game/airrescue.js) ----
    // As the garage is: "you know how the repair station is at the edge of the map ... you can kind of see the
    // direction. Make it so it's like that".
    const land = this.game.daily && this.game.daily.rescue && this.game.daily.rescue.target;
    if (land) {
      let p = toMap(land.x, land.z);
      const dx = p.x - W / 2, dy = p.y - W / 2, lim = W / 2 - 26;
      const out = Math.max(Math.abs(dx), Math.abs(dy)) > lim;
      if (out) {
        const s = lim / Math.max(Math.abs(dx), Math.abs(dy));
        p = { x: W / 2 + dx * s, y: W / 2 + dy * s };
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      if (out) {
        // Pointing the way.
        ctx.save();
        ctx.rotate(Math.atan2(dy, dx));
        ctx.fillStyle = '#ff9a2e';
        ctx.beginPath();
        ctx.moveTo(21, 0); ctx.lineTo(12, -9); ctx.lineTo(12, 9);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = '#ff9a2e';
      ctx.strokeStyle = '#fff3e0';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-13, -13, 26, 26, 6); else ctx.rect(-13, -13, 26, 26);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('H', 0, 1);
      ctx.restore();
    }

    // ---- a getaway job (game/jobs.js) ----
    // "It should be like on the map, so flashing thing." Gold with a person to pick up, green with a flag to drop off; pinned
    // to the edge, pointing, when it is further than the map shows, as the garage is.
    const job = this.game.jobs && this.game.jobs.marker;
    if (job) {
      let p = toMap(job.x, job.z);
      const dx = p.x - W / 2, dy = p.y - W / 2, lim = W / 2 - 26;
      const out = Math.max(Math.abs(dx), Math.abs(dy)) > lim;
      if (out) {
        const s = lim / Math.max(Math.abs(dx), Math.abs(dy));
        p = { x: W / 2 + dx * s, y: W / 2 + dy * s };
      }
      const col = job.kind === 'drop' ? '#35d0a5' : '#ffc531';
      const flash = 0.55 + 0.45 * Math.sin(performance.now() * 0.009);
      ctx.save();
      ctx.translate(p.x, p.y);
      if (out) {
        ctx.save();
        ctx.rotate(Math.atan2(dy, dx));
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(22, 0); ctx.lineTo(13, -9); ctx.lineTo(13, 9);
        ctx.fill();
        ctx.restore();
      }
      // A ring that pulses out, then the badge.
      ctx.globalAlpha = 1 - flash * 0.6;
      ctx.strokeStyle = col;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 14 + flash * 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.6 + 0.4 * flash;
      ctx.fillStyle = col;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#1a1406';
      if (job.kind === 'drop') {
        // A flag.
        ctx.fillRect(-4, -8, 2.2, 16);
        ctx.beginPath();
        ctx.moveTo(-2, -8); ctx.lineTo(7, -4.5); ctx.lineTo(-2, -1);
        ctx.fill();
      } else {
        // A person: head and shoulders.
        ctx.beginPath();
        ctx.arc(0, -4, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-7, 8); ctx.quadraticCurveTo(0, -3, 7, 8);
        ctx.fill();
      }
      ctx.restore();
    }

    // ---- the suspect, when you are the one chasing them ----
    // A police player is told where the car is for as long as the pursuit has
    // eyes on it, the way the rest of the force is; the marker is the same
    // orange as the car's own blip on the escapee's map.
    // More than one at once in the police side's open world (moreSuspects,
    // from Game._openWorldMarker): each gets the same marker.
    const marks = this.suspect ? [{ p: this.suspect, stale: this.suspectStale }] : [];
    if (this.moreSuspects) marks.push(...this.moreSuspects);
    for (const mk of marks) {
      // Seen: a solid dot where they are. Lost: the last place anybody saw
      // them, flashing, so it reads as a memory rather than a position.
      const stale = mk.stale;
      const blink = stale ? (Math.floor(performance.now() / 380) % 2 === 0) : true;
      if (blink) {
        const p = toMap(mk.p.x, mk.p.z);
        const edge = 11;
        const off = p.x < edge || p.y < edge || p.x > W - edge || p.y > W - edge;
        ctx.globalAlpha = stale ? 0.75 : 1;
        ctx.fillStyle = '#ff7a1a';
        if (off) {
          // Past the edge of what the map shows, which in a chase is most of
          // the time: hold the marker against the rim as an arrow pointing
          // the way they went, so the map still answers "which way".
          const cx = W / 2, cy = W / 2;
          let dx = p.x - cx, dy = p.y - cy;
          const len = Math.hypot(dx, dy) || 1;
          dx /= len; dy /= len;
          const r = W / 2 - edge;
          const ax = cx + dx * r, ay = cy + dy * r;
          ctx.save();
          ctx.translate(ax, ay);
          ctx.rotate(Math.atan2(dy, dx));
          ctx.beginPath();
          ctx.moveTo(8, 0);
          ctx.lineTo(-5, 5.5);
          ctx.lineTo(-5, -5.5);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.85)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
          if (stale) {
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = '#ff7a1a';
            ctx.stroke();
          } else {
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = 2.5;
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      }
    }

    // ---- police ----
    // The units on a traffic suspect are taken off the dispatcher's list
    // (Suspects), and so fell off the map: "I want the police to still be on
    // the map when they're in pursuit of another AI traffic vehicle."
    const onSuspect = new Set(this.game.suspects ? this.game.suspects.units() : []);
    // "When the police are in pursuit, can you make it so their dots on the
    // map flash red and blue?" A patrol car stays plain blue, so a flashing
    // dot is a car that is chasing somebody.
    const flashRed = Math.floor(performance.now() / 260) % 2 === 0;
    // The car checking a known car (game/known.js) is taken off the dispatcher's list too, and vanished from the map just as
    // it turned to look: "they should start flashing like they're in pursuit, but without a ring around me ... they should
    // actually keep on the map." Drawn as chasing; the ring round you is the heat's, and that stays 0.
    const known = this.game.known, checking = known && known.stop && known.stop.unit;
    if (checking && !dispatcher.units.includes(checking)) onSuspect.add(checking);
    // And the one sent to a car holding the traffic up (game/blocking.js): on the map, plain, like a patrol.
    // And every other car on a job of its own (Game.sideUnits): at a crash, lights and siren on its way.
    const extra = (this.game.sideUnits ? this.game.sideUnits() : []).filter((u) => !dispatcher.units.includes(u) && !onSuspect.has(u));
    // And the police boats after you: "I can't see police boats on the map".
    if (this.game.boats && this.game.boats.force) extra.push(...this.game.boats.force);
    for (const u of [...dispatcher.units, ...onSuspect, ...extra]) {
      // A wrecked unit is out of the pursuit; leaving it on the map just
      // makes you plan around a car that is never coming.
      if (!u.vehicle || u.vehicle.removed) continue;
      // Wrecked: a grey cross where it lies, not a live dot and not nothing. "One of the police cars that was in the police roadblock got
      // destroyed, but then it didn't show it was destroyed on my map. Then I hit it a few more times, and then it vanished from my map."
      if (u.vehicle.disabled) {
        if (u.vehicle === player) continue;
        const q = toMap(u.vehicle.position.x, u.vehicle.position.z);
        if (q.x < -20 || q.y < -20 || q.x > W + 20 || q.y > W + 20) continue;
        ctx.strokeStyle = 'rgba(150,156,166,0.9)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(q.x - 5, q.y - 5); ctx.lineTo(q.x + 5, q.y + 5);
        ctx.moveTo(q.x + 5, q.y - 5); ctx.lineTo(q.x - 5, q.y + 5);
        ctx.stroke();
        continue;
      }
      // Your own car, on the board as a unit in the daily's Lone Unit (Game.selfUnit), is already the
      // arrow: it was also drawn as another player's ringed dot. "I could see on the mini map ... the
      // little blue dot like you can see it in multiplayer."
      if (u.vehicle === player) continue;

      const pos = u.vehicle.position;
      const p = toMap(pos.x, pos.z);
      if (p.x < -20 || p.y < -20 || p.x > W + 20 || p.y > W + 20) continue;

      // Another player driving a police car, rather than an AI one: drawn as
      // the same ringed dot the escapee is on a police player's map, in blue.
      // "I want it to be a blue for if it's a person playing as a police
      // officer."
      let person = u.human && u.netId != null && !String(u.netId).startsWith(AI_ID);
      // To the escapee, out of a chase, a police player is one more patrol car on the map: "when the
      // criminal player is not in a pursuit ... they can't actually see who is the other police player
      // on the map. But when they're in a pursuit, I want them to be able to see it." Their siren
      // does not give them away either.
      const masked = person && session.active && session.role !== 'police' && !(heat.value > 0);
      if (masked) person = false;
      // A remote unit carries no role worth reading (it is always PURSUE), so
      // it counts as chasing whenever the force is.
      const chasing = !masked && (onSuspect.has(u)
        || (u.human ? heat.tier > 0 || u.vehicle.sirenOn : u.role !== 'patrol' && u.role !== 'hold'));
      const role = masked ? '#4ea3ff' : u.role === 'intercept' ? '#ffb020'
        : (u.role === 'pit' || u.role === 'box') ? '#ff3b30' : '#4ea3ff';
      ctx.fillStyle = chasing ? (flashRed ? '#ff3b30' : '#2f7bff') : person ? '#2f7bff' : role;
      ctx.beginPath();
      ctx.arc(p.x, p.y, person ? 8 : 7, 0, Math.PI * 2);
      ctx.fill();
      if (person) {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      // A short tail showing which way they are going reads faster than a dot.
      // In its role colour, which the flashing dot no longer shows.
      if (u.vehicle.speed > 3) {
        const f = u.vehicle.forward;
        const tf = f.x * sh + f.z * ch;
        const tr = -f.x * ch + f.z * sh;
        ctx.strokeStyle = person ? '#2f7bff' : role;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + tr * 16, p.y - tf * 16);
        ctx.stroke();
      }
    }

    // ---- the police cars closing the road at a fire (game/emergency.js cordons) ----
    // Police cars like any other, on the map as patrol cars, and a grey cross once wrecked.
    const em = this.game.emergency;
    for (const k of em ? em.cordons : []) {
      const v = k.v;
      if (!v || v.removed) continue;
      const q = toMap(v.position.x, v.position.z);
      if (q.x < -20 || q.y < -20 || q.x > W + 20 || q.y > W + 20) continue;
      if (v.disabled) {
        ctx.strokeStyle = 'rgba(150,156,166,0.9)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(q.x - 5, q.y - 5); ctx.lineTo(q.x + 5, q.y + 5);
        ctx.moveTo(q.x + 5, q.y - 5); ctx.lineTo(q.x - 5, q.y + 5);
        ctx.stroke();
        continue;
      }
      // Flashing, as the ones sent in are: its lights are on. "Some of them on the map are flashing ... and some of them aren't. I think
      // the ones that are have rushed to the scene, and those that haven't are roadblocking ... all of them should be flashing on the map
      // with their lights on and everything." (`window.__oldCordonDot`.)
      ctx.fillStyle = v.onCall && !window.__oldCordonDot ? (flashRed ? '#ff3b30' : '#2f7bff') : '#4ea3ff';
      ctx.beginPath();
      ctx.arc(q.x, q.y, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    // ---- the ambulances and the fire engines (game/emergency.js) ----
    // "Put ambulances and fire engines on the map, and make them flash when they're on a call ... the fire engines are red and
    // ambulances are green." Then: "The squares look really bad ... flash like white to red or like white to green ... You need to see
    // the direction that they're facing ... similar to the police ones ... but not quite the same." A dot like a police car's, a
    // point on its nose the way it faces, a white cross on an ambulance's; out on a call, white and its colour in turn.
    // (`window.__noServiceMap`.)
    if (em && !window.__noServiceMap) {
      const lit = Math.floor(performance.now() / 260) % 2 === 0;
      const list = [...em.ambulances.map((r) => [r, '#2fd35a', true]), ...em.engines.map((r) => [r, '#ff3b30', false])];
      for (const [r, col, amb] of list) {
        const v = r && r.v;
        if (!v || v.removed || v === this.game.player) continue;
        const q = toMap(v.position.x, v.position.z);
        if (q.x < -20 || q.y < -20 || q.x > W + 20 || q.y > W + 20) continue;
        const onCall = r.state === 'going' || r.state === 'there' || !!v.sirenOn || !!v.onCall;
        const body = onCall && lit ? '#ffffff' : col, mark = onCall && lit ? col : '#ffffff';
        const f = v.forward, tf = f.x * sh + f.z * ch, tr = -f.x * ch + f.z * sh;
        ctx.save();
        ctx.translate(q.x, q.y);
        ctx.rotate(Math.atan2(-tf, tr));
        ctx.fillStyle = body;
        ctx.strokeStyle = 'rgba(10,14,20,0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 7.5, 0.62, Math.PI * 2 - 0.62);
        ctx.lineTo(13, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.rotate(-Math.atan2(-tf, tr));
        ctx.fillStyle = mark;
        if (amb) { ctx.fillRect(-1.4, -4.4, 2.8, 8.8); ctx.fillRect(-4.4, -1.4, 8.8, 2.8); }
        else { ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      }
    }

    // ---- the boats that are not after you: the fire boat, the police boat at its berth ----
    // "Also the fireboats, you can't see them on the map." A hull, pointed the way it lies: red the fire service's, white and red by turns
    // out on a call; blue the police's.
    const bo = this.game.boats;
    if (bo && bo.map) {
      const lit = Math.floor(performance.now() / 260) % 2 === 0;
      for (const v of new Set([...bo.boats, bo.ai && bo.ai.v])) {
        if (!v || v.removed || v === player || (v.isBoat !== 'fire' && v.isBoat !== 'police')) continue;
        const q = toMap(v.position.x, v.position.z);
        if (q.x < -20 || q.y < -20 || q.x > W + 20 || q.y > W + 20) continue;
        const f = v.forward, tf = f.x * sh + f.z * ch, tr = -f.x * ch + f.z * sh;
        ctx.save();
        ctx.translate(q.x, q.y);
        ctx.rotate(Math.atan2(-tf, tr));
        ctx.fillStyle = v.isBoat === 'police' ? '#4ea3ff' : v.sirenOn && lit ? '#ffffff' : '#ff3b30';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(12, 0);
        ctx.quadraticCurveTo(5, -6.5, -9, -5.5);
        ctx.lineTo(-9, 5.5);
        ctx.quadraticCurveTo(5, 6.5, 12, 0);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // ---- other players' helicopters ----
    //
    // A remote aircraft is not a car and not a dispatcher unit -- it has no
    // collider and nothing to send anywhere -- so it fell through both of
    // the loops above and appeared on nobody's map. Which is the worst thing
    // for it to be missing from: a helicopter is the one unit you cannot see
    // out of the window and most want to know about.
    if (this.game.netAir) {
      for (const a of this.game.netAir.values()) {
        const q = toMap(a.pos.x, a.pos.z);
        if (q.x < -20 || q.y < -20 || q.x > W + 20 || q.y > W + 20) continue;
        ctx.save();
        ctx.translate(q.x, q.y);
        ctx.fillStyle = '#ffe9a3';
        ctx.beginPath();
        ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
        ctx.fill();
        // A turning rotor, so it reads as the aircraft rather than a unit.
        ctx.strokeStyle = '#ffe9a3';
        ctx.lineWidth = 2;
        const spin = performance.now() * 0.012;
        ctx.beginPath();
        ctx.moveTo(-Math.cos(spin) * 10, -Math.sin(spin) * 10);
        ctx.lineTo(Math.cos(spin) * 10, Math.sin(spin) * 10);
        ctx.stroke();
        ctx.restore();
      }
    }

    // ---- north marker, since the map now turns under you ----
    const nx = W / 2 - sh * W * 0.43;
    const ny = W / 2 + ch * W * 0.43;
    ctx.fillStyle = 'rgba(180,200,220,0.55)';
    ctx.font = '600 20px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);

    // ---- player ----
    // On the small map this is the middle of the picture pointing straight up,
    // as it always was, and the maths below says so on its own: the car's own
    // heading is what the frame is turned by. Expanded and dragged, the car is
    // somewhere off in the picture and pointing wherever it is pointing, so the
    // marker is drawn where it actually is and turned to match.
    const pf = player.forward;
    ctx.save();
    ctx.translate(me.x, me.y);
    ctx.rotate(Math.atan2(-pf.x * ch + pf.z * sh, pf.x * sh + pf.z * ch));
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(9, 10);
    ctx.lineTo(0, 5);
    ctx.lineTo(-9, 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // frame
    ctx.strokeStyle = 'rgba(140,170,200,0.25)';
    ctx.lineWidth = 4;
    ctx.strokeRect(0, 0, W, W);
  }

  // ---------------------------------------------------------------- overlay

  showOverlay(title, sub, { canRestart = true } = {}) {
    this.otitle.textContent = title;
    this.osub.innerHTML = sub;
    // A police player in a multiplayer game cannot start the chase again --
    // that is the escapee's to do -- so do not tell them to press R.
    const hint = document.getElementById('ohint');
    if (hint) hint.hidden = !canRestart;
    this.overlay.classList.add('show');
  }

  hideOverlay() { this.overlay.classList.remove('show'); }

  /**
   * A big line across the middle of the screen that goes away by itself.
   *
   * For the things that are worth announcing but are not the end of the run --
   * escaping, most obviously. Nothing is paused and nothing wants a keypress.
   */
  flash(title, sub, seconds = 4.5) {
    if (!this.banner) return;
    this.btitle.textContent = title;
    this.bsub.innerHTML = sub || '';
    this.banner.classList.add('show');
    if (this._bannerTimer) clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => {
      this.banner.classList.remove('show');
      this._bannerTimer = null;
    }, seconds * 1000);
  }
  /** The news after a big chase (Game._news): a headline and a line under it, for `seconds`. */
  news(head, detail, seconds = 9) {
    const el = document.getElementById('news');
    if (!el) return;
    document.getElementById('nhead').textContent = head;
    document.getElementById('ndetail').textContent = detail;
    el.classList.add('show');
    if (this._newsTimer) clearTimeout(this._newsTimer);
    this._newsTimer = setTimeout(() => { el.classList.remove('show'); this._newsTimer = null; }, seconds * 1000);
  }
  toggleHelp() { this.helpEl.classList.toggle('show'); }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** "CAR TAKEN · THE POLICE SAW YOU" as "Car taken · The police saw you"; anything with lower case in it as it is. */
function sentence(t) {
  if (/[a-z]/.test(t)) return t;
  return t.split(' · ').map((p) => {
    const l = p.toLowerCase();
    const i = l.search(/[a-z]/);
    return i < 0 ? l : l.slice(0, i) + l[i].toUpperCase() + l.slice(i + 1);
  }).join(' · ');
}

/**
 * A place's icon on a map, centred on (x, y), `k` times the minimap's size: the hospital's blue H, the fire station's red
 * square with a helmet in it (game/landmarks.js). The big map draws them too (Hud._bigMap).
 */
export function drawPlaceIcon(ctx, x, y, kind, k = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = kind === 'hospital' ? '#1d4fa0' : kind === 'police' ? '#13295c' : '#c4161c';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(-13, -13, 26, 26, 6); else ctx.rect(-13, -13, 26, 26);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  if (kind === 'hospital') {
    ctx.fillRect(-7, -8, 4, 16);
    ctx.fillRect(3, -8, 4, 16);
    ctx.fillRect(-7, -2, 14, 4);
  } else if (kind === 'police') {
    // The police station (game/landmarks.js): a white shield, a blue star on it.
    ctx.beginPath();
    ctx.moveTo(0, -9); ctx.lineTo(8, -6); ctx.quadraticCurveTo(8, 5, 0, 10); ctx.quadraticCurveTo(-8, 5, -8, -6); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#13295c';
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? 2 : 4.6;
      ctx[k ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  } else {
    // A fire helmet from the side: the dome, the long brim swept back, the badge.
    ctx.beginPath();
    ctx.moveTo(-7, 2);
    ctx.quadraticCurveTo(-7, -8, 1, -8);
    ctx.quadraticCurveTo(8, -8, 8, 2);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-10, 2.5);
    ctx.lineTo(11, 2.5);
    ctx.quadraticCurveTo(12, 6, 8, 6);
    ctx.lineTo(-9, 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#c4161c';
    ctx.fillRect(-2.5, -5.5, 4, 4);
  }
  ctx.restore();
}

