// Sound.
//
// Mostly built at runtime from oscillators and a buffer of white noise, with
// one recording where synthesis could not do the job: the engine.
//
// Layers:
//   engine   a recorded engine pitched to rpm, over oscillators locked to the
//            firing frequency, through a filter that opens with throttle
//   intake   filtered noise that swells with revs
//   tyres    scrub and squeal, driven by slip angle and slip
//   wind     broad noise driven by road speed
//   siren    wail and yelp, faded in with the nearest marked unit
//   impacts  one-shot filtered noise bursts
//   radio    dispatch calls: the recorded voice pack if it is on (radiovoice.js), or spoken by the browser's speech engine,
//            between a PTT click and a squelch crash

import { RadioVoice } from './radiovoice.js';
import { clamp, clamp01, lerp, damp } from '../util/math.js';

// =====================================================================
//  Police radio
// =====================================================================

/**
 * What a transmission is band-limited to.
 *
 * A police radio is recognisable long before you have parsed a word of it,
 * and almost all of that is the channel rather than the voice: 300 Hz to
 * 3 kHz, squashed flat by the compressor at the transmitter, with the click
 * of the PTT closing at one end and the squelch crash at the other. The
 * carrier hiss and the noise of the net between calls go through this channel. The spoken
 * calls cannot -- see _transmit -- so they get the click and the crash instead.
 */
const RADIO_LO = 330, RADIO_HI = 2850;

/**
 * Who is talking, and how.
 *
 * The voice used to be synthesised here: a buzz through two formant filters,
 * stepped from one vowel to the next once a syllable. It was meant to read as
 * speech without ever saying anything, and it did not read as speech -- the
 * verdict was "a really weird noise, it's not even speech", which is fair.
 * Nonsense syllables are uncanny in exactly the way a real voice is not.
 *
 * So the radio now actually says the line, with the browser's own speech
 * engine. Control is a dispatcher at a desk: steady, a female voice where there
 * is one. A unit is somebody in a car doing ninety: quicker, a male voice. The
 * helicopter gets a third voice where the machine has one, and the rotor under
 * everything it says.
 *
 * Rates are well above the engine default, on purpose. At its own pace a
 * desktop voice took 6.8 s over "Control, reports of a vehicle driving
 * dangerously, all units respond" -- about half the speed of real radio
 * traffic, which is clipped and quick -- and in a busy chase every call behind
 * it went stale waiting. The Windows voices do not scale linearly with rate,
 * either: measured on that line, 1.3 only took it to 6.1 s, 2.1 to 4.9 s.
 * Network voices do scale roughly linearly, so they get a gentler version of
 * the same numbers (see _transmit) rather than being read at double speed.
 *
 * `duck` is how far everything else in the mix drops while that speaker is
 * talking, and it is not the same for all three because the voices are not
 * equally loud. Rendered through the same Windows speech engine Chrome uses,
 * the same sentence came out at -16.5 dBFS from Hazel, -15.6 from Susan, and
 * -23.5 from George: the male voice is seven or eight dB quieter than the
 * others before the game does anything to it, and the speech engine will not
 * go above full volume to make up for it. So the mix makes up for it instead,
 * and the unit voice is also taken a little slower and brighter -- George is
 * already the fastest of the three at his default rate, and at 2.3 he was the
 * hardest to follow as well as the quietest.
 */
const SPEAKERS = {
  control: { prefer: 'female', rate: 2.0, pitch: 1.00, rumble: 0,    duck: 0.55 },
  unit:    { prefer: 'male',   rate: 1.8, pitch: 1.08, rumble: 0,    duck: 0.25 },
  air:     { prefer: 'other',  rate: 2.1, pitch: 0.94, rumble: 0.35, duck: 0.50 },
};

const FEMALE_NAME = /female|zira|hazel|susan|libby|sonia|maisie|aria|jenny|michelle|samantha|karen|moira|tessa|serena|kate|fiona|victoria|allison|ava|emma|natasha|catherine|heera|linda/i;
const MALE_NAME = /\bmale\b|david|mark|george|ryan|guy|daniel|alex|fred|oliver|thomas|arthur|james|christopher|eric|roger|brian|richard|william|sean|ravi/i;

/**
 * Choose a voice for each speaker from whatever the machine has.
 *
 * English only, British first -- it is a British police net -- then any other
 * English. Local voices ahead of ordinary network ones: a network voice can lag
 * a second behind the line on the HUD, or not arrive at all offline, and a call
 * that turns up late is worse than one in a plainer voice. Natural voices are
 * the exception; see englishVoices. Returns null when there is no English
 * voice at all, which sends the radio to its fallback.
 */
export function pickVoices(all, chosen = voiceChoices()) {
  const en = englishVoices(all);
  if (!en.length) return null;
  const female = en.filter((v) => FEMALE_NAME.test(v.name));
  const male = en.filter((v) => !FEMALE_NAME.test(v.name) && MALE_NAME.test(v.name));

  const control = female[0] || en[0];
  const unit = male[0] || en.find((v) => v !== control) || en[0];
  const air = en.find((v) => v !== control && v !== unit) || unit;
  const picked = { control, unit, air };

  // Whatever the player chose on the menu wins, for as long as that voice is
  // still on the machine.
  for (const who of Object.keys(picked)) {
    const v = chosen[who] && (all || []).find((x) => x.name === chosen[who]);
    if (v) picked[who] = v;
  }
  return picked;
}

/**
 * The English voices, best first: British, then natural, then local.
 *
 * "Natural" voices -- Edge's neural ones, Ryan and Thomas and Sonia -- come
 * ahead of local ones despite coming over the network. The reason for
 * preferring local was a line turning up late; the reason for this is the
 * complaint that started it, that the only local British man, George, is
 * seven dB quieter than the women and hard to make out under the engine. A
 * neural voice is both louder and far clearer, and it starts quickly enough.
 */
export function englishVoices(all) {
  const en = (all || []).filter((v) => /^en([-_]|$)/i.test(v.lang));
  const score = (v) => (/^en[-_]GB/i.test(v.lang) ? 4 : 1)
    + (/\b(natural|neural)\b/i.test(v.name) ? 3 : 0)
    + (v.localService ? 2 : 0);
  return en.slice().sort((a, b) => score(b) - score(a));
}

/** Who says what, for the menu. */
export const SPEAKER_NAMES = { control: 'Control', unit: 'Units', air: 'Air support' };

const VOICE_KEY = 'pc.voices';

/** The voice picked on the menu for each speaker, by name. Empty is automatic. */
export function voiceChoices() {
  try {
    const v = JSON.parse(localStorage.getItem(VOICE_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch (e) {
    return {};
  }
}

const PACK_KEY = 'pc.voicepack';

/** The optional voice pack (game/radiovoice.js): "you can have a thing at the very bottom saying optional like voice pack". */
export function voicePack() {
  try { return localStorage.getItem(PACK_KEY) === '1'; } catch (e) { return false; }
}

export function setVoicePack(on) {
  try { if (on) localStorage.setItem(PACK_KEY, '1'); else localStorage.removeItem(PACK_KEY); } catch (e) { /* storage blocked */ }
}

/** Fetch the part of it every map needs, for the menu: true once it is here. */
export async function fetchVoicePack() {
  const v = new RadioVoice();
  await v.load('common');
  return !!v.packs.get('common');
}

export function setVoiceChoice(who, name) {
  const v = voiceChoices();
  if (name) v[who] = name; else delete v[who];
  try { localStorage.setItem(VOICE_KEY, JSON.stringify(v)); } catch (e) { /* storage blocked */ }
}

/**
 * The rate a speaker's lines go out at in this voice. See SPEAKERS.
 *
 * The full rates only suit the Windows desktop voices, which barely speed up
 * when asked to: 2.0 on George is nowhere near twice as fast. Every other
 * engine -- Android's, Apple's, the network voices -- takes the rate at its
 * word, and on a phone 2.0 really was double speed: "the voices say the stuff
 * way too fast". They were only spared before if they happened to report
 * themselves as network voices, and a phone's own voices are local. So the
 * test is now what the engine is, not where it runs.
 */
export function rateFor(voice, style) {
  // No voice at all means the engine's own default is reading it, and there is
  // nothing to know about it; treat it as the cautious case.
  if (!voice) return 1 + (style.rate - 1) * 0.3;
  const windowsDesktop = voice.localService && /^Microsoft\b/i.test(voice.name)
    && !/\b(natural|online)\b/i.test(voice.name);
  return windowsDesktop ? style.rate : 1 + (style.rate - 1) * 0.3;
}

const SAMPLE_LINES = {
  control: 'Control, all units, vehicle failing to stop. Respond.',
  unit: "Unit 3, they've left the road, northbound.",
  air: 'India 99, still with them, eastbound, 90.',
};

let sampler = null;

/** The recorded voice's sample line, on the menu: the radio's band and no more. False if it cannot be said. */
function sampleRecorded(who) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || window.__noRecorded || !voicePack()) return false;
  if (!sampler) {
    sampler = { voice: new RadioVoice(), ctx: new AC() };
    const { ctx } = sampler, hp = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = RADIO_LO;
    lp.type = 'lowpass'; lp.frequency.value = RADIO_HI;
    sampler.into = hp;
    hp.connect(lp); lp.connect(ctx.destination);
  }
  const { voice, ctx } = sampler;
  ctx.resume();
  voice.load('common').then(() => {
    if (sampler.line) sampler.line.stop();
    const plan = voice.plan(speakable(SAMPLE_LINES[who]), who);
    if (plan) sampler.line = voice.play(ctx, sampler.into, plan, ctx.currentTime + 0.05, 0.9);
  });
  return true;
}

/**
 * Say a sample line in a voice, the way it would go out in a chase, so a voice
 * can be heard before it is chosen. Speech only: no radio clicks on the menu.
 */
export function speakSample(who, voice) {
  const speech = typeof window !== 'undefined' && window.speechSynthesis;
  if (sampleRecorded(who)) { if (speech) speech.cancel(); return; }
  if (!speech || !voice) return;
  const style = SPEAKERS[who];
  speech.cancel();
  const u = new SpeechSynthesisUtterance(speakable(SAMPLE_LINES[who]));
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = rateFor(voice, style);
  u.pitch = style.pitch;
  speech.speak(u);
}

/**
 * A HUD line, rewritten the way a person would read it aloud.
 *
 * Speech engines read what they are given: "U3" comes out as "you three",
 * "PIT" gets spelled, a slash is "slash" and an em dash is nothing at all.
 */
export function speakable(text) {
  return String(text)
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s+\/\s+/g, ' and ')
    .replace(/\bU(\d+)\b/g, 'Unit $1')
    .replace(/\bPIT\b/g, 'pit')
    .replace(/\b(\d+)s\b/g, '$1 seconds')
    .replace(/,\s*,/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Which of the three speakers a line of dispatch belongs to. */
function voiceFor(text) {
  // And a pilot's Mayday (game/planecrash.js), in the same voice.
  if (/India 99|Air support|^Mayday/i.test(text)) return 'air';
  if (/^Control\b|^All units\b/i.test(text)) return 'control';
  // "U3 responding, northbound" -- a callsign at the front means a unit, and
  // a police player has one of those like everybody else.
  if (/^[A-Z]+\d+\b/.test(text)) return 'unit';
  return 'control';
}

/**
 * Firing frequency of a 4-stroke V8: rpm/60 * cylinders/2. The three
 * oscillators sit at f, 2f and 3f -- putting real energy in the harmonics
 * matters because a 50 Hz fundamental is inaudible on laptop speakers.
 */
const ENGINE_ORDER = 4;

/**
 * Each car its own engine: "I think each car should have an individual sound of the engine. And also, I mean the cars I drive."
 * Keyed by spec key (a car you took keeps its kind: hatchback, estate, civsuv). On top of the one recording and the synth:
 *   order   pulses a revolution (2 a four, 2.5 a five, 3 a six, 4 a V8, 6 a V12): the pitch for the same revs
 *   wave    'v' hollow and odd-heavy, 'inline' buzzier with the evens, 'diesel' rough and clattery
 *   bright  how far the filter opens; rasp, the driven path; sub, the bottom end; burble, the idle lump
 *   beat    cents between the two banks (an old or a diesel lumpier); whine, intake and turbo; vol, overall
 *   pitch   the recording's pitch against everybody else's for the same note: a big slow engine sounds bigger played lower
 *   revs    how fast it is heard turning for the revs the gearbox has it at: a truck diesel turns over at half a car's revs
 *   clatter a diesel's injector knock, a click every firing, 0 to 1
 *   'truck' a big six's wave, heavy in the low harmonics with the third knocked up
 * "Every single vehicle should have a custom engine noise ... Especially that fire engine needs to be much deeper." The ambulance and the
 * fire engine had none of their own (the plain voice, a car's), and every car the same recording at the same pitch for the same note.
 */
const ENGINE_VOICES = {
  runner:      { order: 4,   wave: 'v',      bright: 1.0,  rasp: 1.15, sub: 1.1,  burble: 1.4, beat: 9,  whine: 1.0, vol: 1.0,  pitch: 1.0 },
  supercar:    { order: 6,   wave: 'v',      bright: 1.4,  rasp: 0.8,  sub: 0.55, burble: 0.4, beat: 5,  whine: 1.9, vol: 1.05, pitch: 1.12 },
  patrol:      { order: 3,   wave: 'v',      bright: 0.9,  rasp: 0.85, sub: 0.8,  burble: 0.8, beat: 7,  whine: 1.0, vol: 0.95, pitch: 0.96 },
  interceptor: { order: 3,   wave: 'inline', bright: 1.2,  rasp: 1.25, sub: 0.75, burble: 0.6, beat: 6,  whine: 2.2, vol: 1.05, pitch: 1.06 },
  cruiser:     { order: 4,   wave: 'v',      bright: 0.72, rasp: 1.35, sub: 1.25, burble: 1.9, beat: 15, whine: 0.7, vol: 1.0,  pitch: 0.9 },
  unmarked:    { order: 4,   wave: 'v',      bright: 0.9,  rasp: 0.7,  sub: 1.0,  burble: 0.6, beat: 8,  whine: 1.2, vol: 0.9,  pitch: 1.0 },
  suv:         { order: 4,   wave: 'v',      bright: 0.68, rasp: 0.95, sub: 1.35, burble: 1.2, beat: 11, whine: 0.9, vol: 1.0,  pitch: 0.88 },
  van:         { order: 2.5, wave: 'diesel', bright: 0.6,  rasp: 1.5,  sub: 1.0,  burble: 1.3, beat: 22, whine: 1.4, vol: 0.95, pitch: 0.84, clatter: 0.45 },
  offroad:     { order: 3,   wave: 'diesel', bright: 0.7,  rasp: 1.4,  sub: 1.1,  burble: 1.4, beat: 18, whine: 1.1, vol: 1.0,  pitch: 0.86, clatter: 0.35 },
  hatchback:   { order: 2,   wave: 'inline', bright: 1.3,  rasp: 1.0,  sub: 0.45, burble: 0.5, beat: 4,  whine: 1.3, vol: 0.85, pitch: 1.12 },
  estate:      { order: 2,   wave: 'inline', bright: 1.0,  rasp: 0.8,  sub: 0.6,  burble: 0.6, beat: 6,  whine: 1.0, vol: 0.85, pitch: 1.04 },
  civsuv:      { order: 3,   wave: 'v',      bright: 0.85, rasp: 0.9,  sub: 0.9,  burble: 0.9, beat: 9,  whine: 1.0, vol: 0.9,  pitch: 0.95 },
  // A turbo-diesel V8 van: a lumpy, gravelly note, the turbo whistling over it, a knock under it.
  ambulance:   { order: 4,   wave: 'diesel', bright: 0.58, rasp: 1.3,  sub: 1.3,  burble: 1.5, beat: 19, whine: 1.8, vol: 1.05, pitch: 0.74, revs: 0.75, clatter: 0.7 },
  // A big six-cylinder truck diesel: slow, low, a heavy rumble and a clatter, the turbo spooling up above it.
  fireengine:  { order: 3,   wave: 'truck',  bright: 0.4,  rasp: 1.7,  sub: 2.0,  burble: 1.9, beat: 26, whine: 2.1, vol: 1.3,  pitch: 0.5, revs: 0.55, clatter: 1.0 },
};
const VOICE_PLAIN = { order: 0, wave: 'v', bright: 1, rasp: 1, sub: 1, burble: 1, beat: 9, whine: 1, vol: 1 };

/**
 * Overall engine level, intake roar included. Halved on request: the engine
 * was the loudest thing in the mix and sat on top of the radio.
 */
// Well down on what it was (0.5): "the engine noise is so loud compared with sirens ... it's
// kind of horrible ... just make it much quieter. I'd rather hear sirens than engine."
const ENGINE_VOLUME = 0.2;

/** How loud the recorded voices go into the radio channel (it takes less off some voices than others), and how far the mix drops under them. */
const RECORDED_GAIN = { control: 0.32, unit: 0.33, air: 0.37 }, RECORDED_DUCK = 0.5;

/** Two voices between all the units: each a shade higher or lower by its callsign, the same one every time. */
function unitPitch(kind, words) {
  const m = kind === 'unit' && /^unit (\d+)/i.exec(words);
  return m ? 1 + (((+m[1] * 7) % 5) - 2) * 0.022 : 1;
}

/** How far the mix drops under a call from a speaker with no duck of its own. */
const RADIO_DUCK = 0.55;

/**
 * How long a call may wait for the channel before it is dropped, in seconds.
 * Calls are about things happening now; one read out late describes a PIT that
 * has already happened or a junction the car went through. About one line's
 * worth: a call may wait for the one on the air to finish, not for two more
 * behind it. Priority calls get slightly longer, since losing one loses more.
 */
const HOT_TTL = 4.5;
const CALL_TTL = 3;

/** Seconds of silence a routine line needs before it may go out at all. */
const LOW_QUIET = 2;

/** The recorded engine loop, and what it is doing. */
const ENGINE_SAMPLE = 'resources/sounds/freesound_community-engine-61234.mp3';

/**
 * The recording is a steady idle: 31 s with a rock-solid 50 Hz fundamental and
 * no rev sweep in it at all, so it cannot be sliced into per-rev bands -- it
 * has to be pitch shifted. 50 Hz of firing frequency on a V8 is 750 rpm.
 */
const SAMPLE_RPM = 750;

/**
 * Pitch is compressed rather than proportional. Idle to redline is an 8:1
 * ratio, and a single sample stretched that far is a mosquito at the top end.
 * At 0.62 the sample still rises monotonically through about two octaves,
 * while the synthesised sub underneath tracks the *true* firing frequency --
 * and the ear takes its pitch cue from the bass, so the engine still reads as
 * revving all the way to the limiter.
 */
const PITCH_EXP = 0.62;

/** The stable stretch of the recording to loop, in seconds. */
const LOOP_FROM = 2.0, LOOP_TO = 15.0, LOOP_FADE = 0.2;

/**
 * The rotor, for a player flying the helicopter.
 *
 * A recording, for the same reason the engine is: the beat of a rotor is a
 * blade slapping the air a few times a second over a turbine whine, and
 * oscillators make a convincing drone but never that. Public domain, from
 * Wikimedia Commons, and 11.75 s in is the flattest two seconds in it --
 * measured rather than guessed, by walking the whole file looking for the
 * window whose level varies least.
 *
 * `ROTOR_AT` is the rotor fraction the recording represents: it was taken of
 * a helicopter in the cruise, so it is the sound at full song, and anything
 * below that is pitched and quietened down from it.
 */
const ROTOR_SAMPLE = 'resources/sounds/commons-helicopter-over-a-lake.ogg';

/**
 * A hit is a recording now: "Can you change the hit sound? It's awful. It's even worse." Every made-up crash so far was called
 * terrible, so: qubodup's "Crash Collision" (OpenGameArt, CC0, own recordings, made for racing games). A soft knock plays it
 * quiet, short and muffled; a hard one full, a little slower so it is heavier, with a low thump under it (Audio.impact).
 */
/** The hedge rustle's peak gain: about a tenth of a light knock. */
const RUSTLE_LEVEL = 0.03;
const CRASH_SAMPLE = 'resources/sounds/opengameart-qubodup-crash.ogg';
const ROTOR_FROM = 11.75, ROTOR_TO = 13.75, ROTOR_FADE = 0.18;
const ROTOR_AT = 1.0;
/** How far the rotor note is allowed to be pitched by the rotor's own speed. */
const ROTOR_PITCH = 0.55;

/**
 * A real siren, close up, pitched differently by the kind of car. "Can you find a proper
 * siren sound on the web?", then "I would kind of like an American one", then of a
 * recording made through a window, "you can tell the recording is like from far away."
 * A Whelen siren on an American fire engine (Wikimedia Commons, CC0): its wail while a
 * car is working towards you, its yelp once it is on you, as crews do, the change being
 * how you know it has closed. `from`/`to`/`fade` as the rotor's above, the yelp's loop
 * being exactly six of its 0.331 s cycles, so it meets itself in step. SIREN_RATE is the
 * pitch by kind of car; a kind not listed keeps the synthesised siren.
 */
/** How loud a horn is at its loudest, close by (GameAudio.horn). */
const HORN_LEVEL = 0.07;
const SIREN_FILE = 'resources/sounds/commons-whelen-siren.ogg';
const SIREN_SAMPLES = {
  wail: { from: 9.3, to: 14.02, fade: 0.12 },
  yelp: { from: 5.2, to: 7.216, fade: 0.03 },
};
// The Cruiser too: not listed, it had the old synthesised one -- "if it does change the siren, it kind of sounds awful."
const SIREN_RATE = { patrol: 1, cruiser: 1.03, interceptor: 1.06, suv: 0.94, van: 0.87, ambulance: 1.16, fireengine: 0.78 };
/** How loud each is made, as a loop's average level, before distance. */
const SIREN_LEVEL = 0.55;
/**
 * A fire: "download a fire sound ... like a roaring blaze ... not just like a little crackling fire." BigSoundBank's "Gasoline fire #5"
 * (CC0): 12 s of it well alight (10-23 s in, the last second folded over the start so it loops), mono 22 kHz, brought up to -18 dB
 * with the odd pop softened. About 70% of its sound is under 400 Hz: a roar, not a crackle.
 */
const FIRE_FILE = 'resources/sounds/bigsoundbank-gasoline-fire-loop.wav';
const FIRE_LEVEL = 0.9;

/**
 * Fold a region of a recording into a seamless mono loop by crossfading the
 * material just past the loop end back over its beginning. Looping a raw
 * region clicks at the seam every pass, which at idle is several times a second.
 */
function makeSeamlessLoop(ctx, raw, fromSec, toSec, fadeSec) {
  const sr = raw.sampleRate;
  const from = Math.floor(fromSec * sr);
  const fade = Math.floor(fadeSec * sr);
  const len = Math.min(Math.floor((toSec - fromSec) * sr), raw.length - from - fade) - fade;
  if (len <= fade * 2) return null;

  const chans = raw.numberOfChannels;
  const src = new Float32Array(len + fade);
  for (let c = 0; c < chans; c++) {
    const data = raw.getChannelData(c);
    for (let i = 0; i < len + fade; i++) src[i] += data[from + i] / chans;
  }

  const out = ctx.createBuffer(1, len, sr);
  const o = out.getChannelData(0);
  o.set(src.subarray(0, len));
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    o[i] = o[i] * t + src[len + i] * (1 - t);
  }
  return out;
}

/**
 * Soft clipping curve for the waveshaper. tanh rather than a hard clip: it
 * rounds into saturation the way a real exhaust does, instead of adding the
 * fizzy high harmonics a hard knee would.
 */
function softClipCurve(amount = 3) {
  const n = 1024;
  const curve = new Float32Array(n);
  const norm = Math.tanh(amount);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / norm;
  }
  return curve;
}

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.held = false;         // paused: see setHeld
    this.failed = false;
    this.sirenPhase = 0;
    this.masterVolume = 0.75;
  }

  /**
   * Browsers refuse to start audio without a user gesture, so this is called
   * from the first key press or click rather than at load.
   */
  resume() {
    if (this.failed) return;
    if (!this.ctx) {
      try { this._build(); } catch (e) { this.failed = true; return; }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    // iPhones only let a page speak once it has spoken from inside a tap, and
    // the radio's first line comes later, from the game loop. A silent empty
    // line on the first interaction unlocks it; elsewhere it does nothing.
    if (!this._speechPrimed && this.speech) {
      this._speechPrimed = true;
      try {
        const u = new SpeechSynthesisUtterance('');
        u.volume = 0;
        this.speech.speak(u);
      } catch (e) { /* no speech engine worth priming */ }
    }
  }

  _build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.failed = true; return; }
    const ctx = new AC();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.masterVolume;

    // A gentle limiter on the way out. The engine at full chat, a siren
    // alongside and a collision thud all land at once often enough that
    // without one the mix clips into crackle exactly when it matters most.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -8;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.004;
    this.limiter.release.value = 0.18;
    this.master.connect(this.limiter);
    this.limiter.connect(ctx.destination);

    // ---- shared noise source -------------------------------------------
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buf;

    const makeNoise = () => {
      const n = ctx.createBufferSource();
      n.buffer = buf;
      n.loop = true;
      n.start();
      return n;
    };

    // ---- engine ----------------------------------------------------------
    //
    // Three plain oscillators through a lowpass sound like a synth drone. A
    // real exhaust is a train of pressure pulses pushed through a resonant
    // pipe, so this is built the same way:
    //
    //   * a custom PeriodicWave whose harmonic series is shaped like an
    //     exhaust pulse rather than a sawtooth,
    //   * a half-order sub for the weight big V8s get from their uneven
    //     firing across the two banks,
    //   * two banks a few cents apart, which beat against each other and give
    //     the note its lump instead of a dead steady tone,
    //   * a waveshaper path crossfaded in with throttle, because an engine
    //     under load is not just louder, it is dirtier,
    //   * a resonant peak tracking the firing frequency, standing in for the
    //     pipe itself.

    const N = 28;
    const real = new Float32Array(N);
    const imag = new Float32Array(N);
    for (let h = 1; h < N; h++) {
      // Gentle rolloff with the odd harmonics favoured -- a hollower, more
      // pipe-like spectrum than a saw, and much deeper on small speakers.
      const odd = h % 2 === 1 ? 1.3 : 0.72;
      imag[h] = odd / Math.pow(h, 1.18);
    }
    const engineWave = ctx.createPeriodicWave(real, imag);
    // The other two (ENGINE_VOICES): an inline four's buzz, evens nearly as strong as odds and a brighter top; a diesel's
    // clatter, a jagged series with the 3rd, 5th and 7th knocked up.
    const mk = (fn) => { const r = new Float32Array(N), im = new Float32Array(N); for (let h = 1; h < N; h++) im[h] = fn(h); return ctx.createPeriodicWave(r, im); };
    this.engineWaves = {
      v: engineWave,
      inline: mk((h) => (h % 2 === 1 ? 1.05 : 0.92) / Math.pow(h, 0.98)),
      diesel: mk((h) => ((h === 3 || h === 5 || h === 7) ? 1.7 : (h % 2 ? 1.1 : 0.8)) / Math.pow(h, 1.05) * (h % 4 === 0 ? 0.6 : 1)),
      truck: mk((h) => (h <= 3 ? 1.5 : 1) * (h % 3 === 0 ? 1.6 : 1) * (h % 2 ? 1.1 : 0.85) / Math.pow(h, 1.4)),
    };

    this.engineMix = ctx.createGain();
    this.engineMix.gain.value = 1;

    const mkOsc = (gain, detune, wave, dest) => {
      const o = ctx.createOscillator();
      if (wave) o.setPeriodicWave(wave); else o.type = 'sine';
      o.detune.value = detune || 0;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g); g.connect(dest || this.engineMix);
      o.start();
      return o;
    };
    // The sub always plays: it tracks the true firing frequency across the
    // whole rev range, which is what keeps the pitch reading correctly once
    // the sampled layer's pitch has been compressed. Its level is faded in
    // with revs -- it exists to put back the bottom end that pitching the
    // recording up takes away, and at idle it is below what a laptop speaker
    // can reproduce anyway, so down there it only eats headroom.
    this.subGain = ctx.createGain();
    this.subGain.gain.value = 0.3;
    this.subGain.connect(this.engineMix);
    this.oscSub = mkOsc(0.9, 0, null, this.subGain);

    // The rest are the synthesised stand-in, used until the recording has
    // loaded and as the fallback if it cannot be fetched at all.
    this.synthGain = ctx.createGain();
    this.synthGain.gain.value = 1;
    this.synthGain.connect(this.engineMix);
    this.oscA = mkOsc(0.55, 0, engineWave, this.synthGain);
    this.oscB = mkOsc(0.42, 9, engineWave, this.synthGain);
    this.oscHarm = mkOsc(0.20, -6, engineWave, this.synthGain);

    // Sampled layer, faded in when the file arrives.
    this.sampleGain = ctx.createGain();
    this.sampleGain.gain.value = 0;
    this.sampleGain.connect(this.engineMix);
    this.sampleSource = null;

    // Clean path: the note as heard off the throttle.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 700;
    this.engineFilter.Q.value = 1.2;
    this.cleanGain = ctx.createGain();
    this.cleanGain.gain.value = 0.9;
    this.engineMix.connect(this.engineFilter);
    this.engineFilter.connect(this.cleanGain);

    // Driven path: soft-clipped and band-limited, faded in with throttle.
    this.preGain = ctx.createGain();
    this.preGain.gain.value = 0.5;
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = softClipCurve(3.2);
    this.shaper.oversample = '2x';
    this.driveFilter = ctx.createBiquadFilter();
    this.driveFilter.type = 'bandpass';
    this.driveFilter.frequency.value = 500;
    this.driveFilter.Q.value = 1.1;
    this.driveGain = ctx.createGain();
    this.driveGain.gain.value = 0;
    this.engineMix.connect(this.preGain);
    this.preGain.connect(this.shaper);
    this.shaper.connect(this.driveFilter);
    this.driveFilter.connect(this.driveGain);

    // Exhaust resonance, then the master engine level.
    this.enginePeak = ctx.createBiquadFilter();
    this.enginePeak.type = 'peaking';
    this.enginePeak.frequency.value = 200;
    this.enginePeak.Q.value = 3;
    this.enginePeak.gain.value = 6;

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.cleanGain.connect(this.enginePeak);
    this.driveGain.connect(this.enginePeak);
    this.enginePeak.connect(this.engineGain);
    this.engineGain.connect(this.master);

    // Idle burble: a slow wobble on the level that dies away as the revs rise.
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfo.frequency.value = 6;
    this.lfoDepth = ctx.createGain();
    this.lfoDepth.gain.value = 0;
    this.lfo.connect(this.lfoDepth);
    this.lfoDepth.connect(this.engineGain.gain);
    this.lfo.start();

    // ---- diesel clatter ----------------------------------------------------
    // The injectors' knock: noise in the band a knock lives in, opened once a firing by a ramp riding on a constant (0 to 2 every
    // pulse). How much is the voice's `clatter`.
    this.clatterFilter = ctx.createBiquadFilter();
    this.clatterFilter.type = 'bandpass';
    this.clatterFilter.frequency.value = 2300;
    this.clatterFilter.Q.value = 1.6;
    this.clatterAM = ctx.createGain();
    this.clatterAM.gain.value = 0;
    this.clatterLevel = ctx.createGain();
    this.clatterLevel.gain.value = 0;
    makeNoise().connect(this.clatterFilter);
    this.clatterFilter.connect(this.clatterAM);
    this.clatterAM.connect(this.clatterLevel);
    this.clatterLevel.connect(this.master);
    this.clatterOsc = ctx.createOscillator();
    this.clatterOsc.type = 'sawtooth';
    this.clatterOsc.frequency.value = 30;
    this.clatterOsc.connect(this.clatterAM.gain);
    this.clatterOsc.start();
    if (ctx.createConstantSource) {
      this.clatterBias = ctx.createConstantSource();
      this.clatterBias.offset.value = 1;
      this.clatterBias.connect(this.clatterAM.gain);
      this.clatterBias.start();
    }

    // ---- intake roar -----------------------------------------------------
    this.intakeFilter = ctx.createBiquadFilter();
    this.intakeFilter.type = 'bandpass';
    this.intakeFilter.frequency.value = 500;
    this.intakeFilter.Q.value = 1.4;
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0;
    makeNoise().connect(this.intakeFilter);
    this.intakeFilter.connect(this.intakeGain);
    this.intakeGain.connect(this.master);

    // ---- tyre squeal -----------------------------------------------------
    this.tyreFilter = ctx.createBiquadFilter();
    this.tyreFilter.type = 'bandpass';
    this.tyreFilter.frequency.value = 1150;
    this.tyreFilter.Q.value = 7;
    this.tyreGain = ctx.createGain();
    this.tyreGain.gain.value = 0;
    makeNoise().connect(this.tyreFilter);
    this.tyreFilter.connect(this.tyreGain);
    this.tyreGain.connect(this.master);

    // ---- tyre scrub ------------------------------------------------------
    // Its own voice, because scrubbing and sliding are different sounds and
    // happen at different times. The squeal above only starts once a wheel is
    // properly sliding; a tyre complains long before that, as soon as it is
    // being asked to carry a slip angle through a corner. Lower and broader
    // than the squeal -- a growl rather than a shriek -- so the two layer
    // rather than competing.
    this.scrubFilter = ctx.createBiquadFilter();
    this.scrubFilter.type = 'bandpass';
    this.scrubFilter.frequency.value = 620;
    this.scrubFilter.Q.value = 3.2;
    this.scrubGain = ctx.createGain();
    this.scrubGain.gain.value = 0;
    makeNoise().connect(this.scrubFilter);
    this.scrubFilter.connect(this.scrubGain);
    this.scrubGain.connect(this.master);

    // ---- wind ------------------------------------------------------------
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 700;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    makeNoise().connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);

    // ---- siren -----------------------------------------------------------
    //
    // It has to be recognisable as a siren, and the first version was not: a
    // square wave swept slowly over a narrow range, muffled by a fixed lowpass
    // well below its own harmonics. Played quietly behind an engine that reads
    // as a wobbling synth note -- "almost music", which is exactly what it
    // sounded like and nothing like a police car.
    //
    // What makes the real thing identifiable is a bright, harmonically rich
    // tone through a resonant horn, sweeping a wide interval; and the *pattern*
    // carries the meaning. So: sawtooth for the harmonics, a bandpass riding
    // an octave above the fundamental for the horn, and a wail that becomes a
    // yelp when they are on top of you -- which tells you how close they are
    // without looking.
    this.sirenOsc = ctx.createOscillator();
    this.sirenOsc.type = 'sawtooth';
    this.sirenOsc.frequency.value = 760;
    // Second voice a fifth up, slightly detuned. Real sirens are a pair of
    // horns and never quite in tune with each other; one oscillator on its own
    // is a test tone however it is filtered.
    this.sirenOsc2 = ctx.createOscillator();
    this.sirenOsc2.type = 'square';
    this.sirenOsc2.frequency.value = 1140;
    this.sirenOsc2Gain = ctx.createGain();
    this.sirenOsc2Gain.gain.value = 0.34;

    this.sirenHorn = ctx.createBiquadFilter();
    this.sirenHorn.type = 'bandpass';
    this.sirenHorn.frequency.value = 1500;
    this.sirenHorn.Q.value = 3.2;
    this.sirenBody = ctx.createBiquadFilter();
    this.sirenBody.type = 'highpass';
    this.sirenBody.frequency.value = 420;

    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenHorn);
    this.sirenOsc2.connect(this.sirenOsc2Gain);
    this.sirenOsc2Gain.connect(this.sirenHorn);
    this.sirenHorn.connect(this.sirenBody);
    this.sirenBody.connect(this.sirenGain);
    this.sirenGain.connect(this.master);
    this.sirenOsc.start();
    this.sirenOsc2.start();

    this._buildRadio();

    this.ready = true;
    this._loadEngineSample();
    this._loadRotorSample();
    this._loadCrashSample();
    for (const k of Object.keys(SIREN_SAMPLES)) this._loadSirenSample(k);
  }

  /**
   * The rotor loop, on its own gain so it can be faded in only for a player
   * who is actually flying. Fire-and-forget like the engine: a missing file
   * leaves a silent aircraft rather than a broken game.
   */
  async _loadSirenSample(key) {
    const def = SIREN_SAMPLES[key], ctx = this.ctx;
    try {
      const res = await fetch(SIREN_FILE);
      if (!res.ok) throw new Error('http ' + res.status);
      const raw = await ctx.decodeAudioData(await res.arrayBuffer());
      const loop = makeSeamlessLoop(ctx, raw, def.from, def.to, def.fade);
      if (!loop) throw new Error('loop region too short');
      const d = loop.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] * d[i];
      const src = ctx.createBufferSource();
      src.buffer = loop;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(this.master);
      src.start();
      if (!this.sirenVoices) this.sirenVoices = {};
      this.sirenVoices[key] = { src, gain, scale: SIREN_LEVEL / (Math.sqrt(sum / (d.length / 4)) || 1), loop };
    } catch (e) { /* the synthesised siren carries on for that kind of car */ }
  }

  /** The crash recording (CRASH_SAMPLE); with none, the synthesised one plays. */
  async _loadCrashSample() {
    try {
      const res = await fetch(CRASH_SAMPLE);
      if (!res.ok) throw new Error('http ' + res.status);
      this.crashBuffer = await this.ctx.decodeAudioData(await res.arrayBuffer());
    } catch (e) {
      this.crashBuffer = null;
    }
  }

  /** One hit from the recording: level, length, brightness and pitch from how hard (0..1). */
  _crashSample(ctx, out, buf, s, now) {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (1.08 - s * 0.2) * (0.95 + Math.random() * 0.1);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900 + s * s * 14000;
    lp.Q.value = 0.5;
    const g = ctx.createGain();
    const lvl = 0.12 + s * 0.6;
    const len = Math.min(buf.duration, 0.18 + s * buf.duration);
    g.gain.setValueAtTime(lvl, now);
    g.gain.setValueAtTime(lvl, now + len * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, now + len);
    src.connect(lp); lp.connect(g); g.connect(out);
    src.start(now);
    src.stop(now + len + 0.05);
    if (s > 0.3) {
      const th = ctx.createOscillator();
      th.type = 'sine';
      th.frequency.setValueAtTime(70, now);
      th.frequency.exponentialRampToValueAtTime(35, now + 0.15);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0001, now);
      tg.gain.exponentialRampToValueAtTime(0.05 + s * 0.15, now + 0.006);
      tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      th.connect(tg); tg.connect(out);
      th.start(now); th.stop(now + 0.3);
    }
  }

  async _loadRotorSample() {
    const ctx = this.ctx;
    try {
      this.rotorGain = ctx.createGain();
      this.rotorGain.gain.value = 0;
      this.rotorGain.connect(this.master || ctx.destination);

      const res = await fetch(ROTOR_SAMPLE);
      if (!res.ok) throw new Error('http ' + res.status);
      const raw = await ctx.decodeAudioData(await res.arrayBuffer());
      const loop = makeSeamlessLoop(ctx, raw, ROTOR_FROM, ROTOR_TO, ROTOR_FADE);
      if (!loop) throw new Error('loop region too short');

      const src = ctx.createBufferSource();
      src.buffer = loop;
      src.loop = true;
      src.connect(this.rotorGain);
      src.start();
      this.rotorSource = src;
      this.rotorReady = true;
    } catch (e) {
      this.rotorReady = false;
    }
  }

  /**
   * An aircraft makes a rotor noise, not an engine one.
   *
   * The whole car note is silenced for it -- a helicopter with a V8 idling
   * inside it is worse than silence -- and the recording is pitched and
   * swelled by how hard the rotor is actually turning, so a start winds up
   * and a shutdown winds down.
   */
  _updateRotor(player, dt) {
    if (!this.rotorGain) return false;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (!player.isAircraft) {
      this.rotorGain.gain.setTargetAtTime(0, t, 0.2);
      return false;
    }
    const spin = clamp01(player.spin === undefined ? 1 : player.spin);
    if (this.rotorSource) {
      const rate = 1 + (spin - ROTOR_AT) * ROTOR_PITCH;
      this.rotorSource.playbackRate.setTargetAtTime(clamp(rate, 0.35, 1.3), t, 0.12);
    }
    // Louder under power and when close to the ground, where the beat comes
    // back off the rooftops.
    const work = 0.55 + 0.45 * clamp01(player.collective === undefined ? 1 : player.collective);
    this.rotorGain.gain.setTargetAtTime(spin * spin * work * 1.8, t, 0.12);

    // And nothing from the car note.
    this.sampleGain.gain.setTargetAtTime(0, t, 0.15);
    this.synthGain.gain.setTargetAtTime(0, t, 0.15);
    return true;
  }

  /**
   * Fetch, decode and loop the engine recording, then crossfade it in over the
   * synthesised layer. Deliberately fire-and-forget: if the file is missing or
   * the decode fails, the synth carries on and the game is none the wiser.
   */
  async _loadEngineSample() {
    const ctx = this.ctx;
    try {
      const res = await fetch(ENGINE_SAMPLE);
      if (!res.ok) throw new Error('http ' + res.status);
      const raw = await ctx.decodeAudioData(await res.arrayBuffer());
      const loop = makeSeamlessLoop(ctx, raw, LOOP_FROM, LOOP_TO, LOOP_FADE);
      if (!loop) throw new Error('loop region too short');

      const src = ctx.createBufferSource();
      src.buffer = loop;
      src.loop = true;
      src.connect(this.sampleGain);
      src.start();

      this.sampleSource = src;
      this.sampleReady = true;

      // Hand the mid and top of the note over to the recording; the sub keeps
      // the true firing frequency underneath it.
      const t = ctx.currentTime;
      this.sampleGain.gain.setTargetAtTime(1.45, t, 0.25);
      this.synthGain.gain.setTargetAtTime(0.14, t, 0.25);
    } catch (e) {
      this.sampleReady = false;
    }
  }

  // ------------------------------------------------------------- radio

  /**
   * The radio channel.
   *
   * Everything the radio says goes through one bus, because the bus *is* the
   * sound: band-limited hard at both ends, a presence peak where speech
   * intelligibility lives, and a waveshaper standing in for the compressor at
   * the transmitter that squashes every syllable to the same level.
   *
   * Split out from _build so tests/radio.js can raise the same chain inside an
   * OfflineAudioContext and look at what actually comes out of it.
   */
  _buildRadio() {
    const ctx = this.ctx;
    this.radioIn = ctx.createGain();
    // Two highpass stages, not one. A single 12 dB/octave slope at 330 Hz
    // still lets a third of the energy through underneath it -- the voice
    // fundamental is around 110 Hz and its low harmonics sail past -- and
    // that bass is exactly what stops it sounding like a radio. Cascading
    // two takes it to 24 dB/octave, and the difference is the whole effect.
    const hp1 = ctx.createBiquadFilter();
    hp1.type = 'highpass'; hp1.frequency.value = RADIO_LO; hp1.Q.value = 0.7;
    const hp2 = ctx.createBiquadFilter();
    hp2.type = 'highpass'; hp2.frequency.value = RADIO_LO; hp2.Q.value = 0.7;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = RADIO_HI; lp.Q.value = 0.9;
    const pk = ctx.createBiquadFilter();
    pk.type = 'peaking'; pk.frequency.value = 1700; pk.Q.value = 1.1; pk.gain.value = 7;
    const sh = ctx.createWaveShaper();
    sh.curve = softClipCurve(4.5);
    sh.oversample = '2x';
    this.radioGain = ctx.createGain();
    this.radioGain.gain.value = 0.70;
    this.radioIn.connect(hp1); hp1.connect(hp2); hp2.connect(lp); lp.connect(pk);
    pk.connect(sh); sh.connect(this.radioGain);
    this.radioGain.connect(this.master);

    this.radioQueue = [];
    this.radioFreeAt = 0;      // ctx time the channel is clear again
    this.lastAlertAt = -1e9;
    this.transmitSerial = 0;
    this.currentUtterance = null;
    this.currentMsg = null;    // the transmission on the air, if any
    this._endCurrent = null;   // cuts it short, when it can be cut

    // The speech engine and its voices. Voices arrive asynchronously in most
    // browsers -- the list is empty on the first call and filled in by a
    // voiceschanged event -- so the choice is made again whenever it changes.
    this.speech = (typeof window !== 'undefined' && window.speechSynthesis) || null;
    this.voices = null;
    if (this.speech) {
      const choose = () => { this.voices = pickVoices(this.speech.getVoices()); };
      choose();
      this.speech.addEventListener('voiceschanged', choose);
      // Speech carries on across a page reload -- pressing M to go back to
      // the menu reloads -- so without this the last calls of a chase follow
      // you into the menu.
      window.addEventListener('pagehide', () => this.speech.cancel());
    }
  }

  /**
   * Queue a dispatch transmission.
   *
   * Called from Game.radio, so every line that reaches the HUD is also heard.
   * The channel is one at a time -- two units never talk over each other on a
   * real net, and it is the queueing that makes it sound like a net rather
   * than a soundboard.
   */
  radio(text, hot = false, opts = {}) {
    if (!this.ready || this.muted || this.failed) return;
    // Bracketed lines are the game talking to the player about settings, not
    // anybody talking on the radio.
    if (!text || text.startsWith('[')) return;
    // Routine lines -- commentary, units saying they are on their way -- only
    // go out into a gap. Never queued: by the time the channel came free they
    // would be describing a road the car has already left.
    if (opts.low && !this.roomForRoutine) return;

    const now = this.ctx.currentTime;
    // A newer call of the same kind replaces one still waiting. Two "PIT
    // authorised" calls queued back to back are one call that is late.
    if (opts.key) {
      this.radioQueue = this.radioQueue.filter((m) => m.key !== opts.key);
    }
    // A long pursuit generates more traffic than there is airtime. Keep the
    // newest, since stale calls are the ones worth dropping.
    if (this.radioQueue.length > 2) this.radioQueue.splice(0, this.radioQueue.length - 2);
    this.radioQueue.push({
      text, hot, low: !!opts.low, final: !!opts.final, key: opts.key || null,
      at: now, ttl: opts.final ? 30 : hot ? HOT_TTL : CALL_TTL,
    });

    // Something is happening now and routine chatter is on the air: cut the
    // chatter off so the call goes out while it is still true. A PIT that was
    // authorised four seconds after it happened is worse than no call at all.
    if (hot && this.currentMsg && this.currentMsg.low && this._endCurrent) this._endCurrent();
  }

  /**
   * Lines of a kind (key starting `prefix`) overtaken by events: dropped from the queue, and cut off if on the air. "If they see
   * me and they engage pursuit, they say ... going to have a look ... well, no, you're in pursuit of me now" (game/known.js).
   */
  unsay(prefix) {
    if (!this.ready) return;
    this.radioQueue = this.radioQueue.filter((m) => !(m.key && m.key.startsWith(prefix)));
    const c = this.currentMsg;
    if (c && c.key && c.key.startsWith(prefix) && this._endCurrent) this._endCurrent();
  }

  /**
   * Whether anything is on the net or waiting for it. Commentary checks this
   * so a line waits for space instead of being thrown away at the queue.
   */
  get busy() {
    if (!this.ready || this.muted || this.failed) return false;
    return this.radioQueue.length > 0 || this.ctx.currentTime < this.radioFreeAt;
  }

  /** Seconds the channel has been clear. Infinite when there is no radio to hear. */
  get quietFor() {
    if (!this.ready || this.muted || this.failed) return Infinity;
    if (this.busy) return 0;
    return this.ctx.currentTime - this.radioFreeAt;
  }

  /** Whether a routine line may go out now. */
  get roomForRoutine() { return this.quietFor >= LOW_QUIET; }

  /** The recorded radio (game/radiovoice.js), and the road names of the map being played. */
  loadRadio(map) {
    if (window.__noRecorded || !voicePack()) return null;
    this.recorded = this.recorded || new RadioVoice();
    this.radioPacks = map ? ['common', map] : ['common'];
    this.recorded.load('common');
    return map ? this.recorded.load(map) : null;
  }

  /** Start the next transmission if the channel is clear. Called per frame. */
  _pumpRadio() {
    if (!this.radioQueue.length) return;
    const now = this.ctx.currentTime;
    if (now < this.radioFreeAt) return;
    // The pack still coming down: the line waits for it (as long as the line may wait), not said in the browser's voice meanwhile.
    // And one that failed is asked for again.
    if (this.recorded) {
      this.recorded.retry(this.radioPacks || ['common']);
      if (this.recorded.loading && !window.__oldVoiceWait) {
        this.radioQueue = this.radioQueue.filter((m) => now - m.at <= m.ttl + 6);
        if (this.radioQueue.some((m) => now - m.at < m.ttl + 5)) return;
      }
    }
    // Spoken lines take real time to say, so a busy chase can back up behind
    // one. A call that could not get on the air within a few seconds is about
    // something that has already happened -- "PIT authorised" after the PIT --
    // and is dropped rather than read out late.
    this.radioQueue = this.radioQueue.filter((m) => now - m.at <= m.ttl);
    if (!this.radioQueue.length) return;
    // The most important call waiting goes first, oldest first among equals:
    // the arrest before a priority call, a priority call before routine
    // traffic. With calls only allowed a few seconds' wait, strict order meant
    // "they've pushed free" expiring behind "India 99, airborne".
    let best = 0;
    const rank = (m) => (m.final ? 2 : m.hot ? 1 : 0);
    for (let i = 1; i < this.radioQueue.length; i++) {
      if (rank(this.radioQueue[i]) > rank(this.radioQueue[best])) best = i;
    }
    this._transmit(this.radioQueue.splice(best, 1)[0]);
  }

  /**
   * One transmission: the key closing, the line spoken, the squelch crash.
   *
   * The clicks and the carrier hiss are scheduled on the audio clock like
   * everything else. The voice is not, because the browser's speech engine
   * plays through its own output rather than through Web Audio -- which also
   * means it cannot be put through the radio channel's band limiting. What
   * makes it sound like a radio instead is everything around it: the PTT click
   * before, a faint open-carrier hiss underneath (and the rotor, for the
   * helicopter), and the squelch crash after.
   *
   * The channel is held for as long as the engine is actually speaking, since
   * nothing can know in advance how long a line will take to say.
   */
  _transmit(msg) {
    const ctx = this.ctx;
    const kind = voiceFor(msg.text);
    const style = SPEAKERS[kind];
    let t = Math.max(ctx.currentTime + 0.03, this.radioFreeAt + 0.12);

    // A priority call from Control gets the attention tone first -- not every
    // time, or it stops meaning anything, but often enough to be part of the
    // sound of a busy net.
    if (msg.hot && kind === 'control' && t - this.lastAlertAt > 9) {
      this.lastAlertAt = t;
      t = this._alertTone(t) + 0.14;
    }

    // ---- the key closing -------------------------------------------------
    this._squelch(t, 0.05, 0.55, 2400);
    t += 0.10;

    // The signalling a real digital net wraps around every transmission. A
    // base station sends a short data burst identifying itself as the key goes
    // down -- the "brrrp" -- and a handheld on a trunked system gets a talk
    // permit chirp before it can speak.
    if (kind === 'control') t = this._dataBurst(t, 0.16) + 0.05;
    else if (kind === 'unit') t = this._talkPermit(t) + 0.04;

    const carrier = this._openCarrier(t, style.rumble);
    if (kind !== 'control') this._crackle(t + 0.4, 2.5, style.rumble > 0 ? 2 : 3);
    this.callDuck = style.duck;
    this.radioFreeAt = Infinity;
    const serial = ++this.transmitSerial;
    this.currentMsg = msg;
    this._endCurrent = null;

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (this.transmitSerial === serial) {
        this.currentUtterance = null;
        this.currentMsg = null;
        this._endCurrent = null;
      }
      // ---- the key coming up -----------------------------------------------
      // Louder and longer than the click that opened it: the receiver's
      // squelch has a moment of open carrier before it shuts, and that crash
      // of noise is the single most recognisable thing about the whole sound.
      let end = Math.max(ctx.currentTime + 0.02, t + 0.2);
      // Units sign off with a roger beep as the key comes up; the base station
      // sends its data burst again.
      if (kind === 'unit') end = this._rogerBeep(end + 0.02);
      else if (kind === 'control') end = this._dataBurst(end + 0.03, 0.12);
      carrier(end);
      this._squelch(end + 0.03, 0.12, 1.7, 3200);
      this.radioFreeAt = end + 0.27;
    };

    const startIn = Math.max(0, (t - ctx.currentTime) * 1000);
    // The voice list often arrives after the page does, and a browser only
    // announces that once -- so a game that started before the voices were
    // ready used to play the clicks and the static with nothing said in
    // between, for the rest of the session: "it has the beeps... but it
    // doesn't actually say anything". Ask again whenever a line has no voice.
    let voice = this.voices && this.voices[kind];
    if (this.speech && !voice) {
      this.voices = pickVoices(this.speech.getVoices());
      voice = this.voices && this.voices[kind];
    }

    // Said already, and through the radio. With the pack on it is the pack: a voice of the browser's picked on the menu long before
    // used to win over it, silently -- "I still can't hear the voices ... they sound the same".
    const words = speakable(msg.text);
    const said = this.recorded ? this.recorded.plan(words, kind) : null;
    if (said) {
      this.callDuck = RECORDED_DUCK;
      const line = this.recorded.play(ctx, this.radioIn, said, t, RECORDED_GAIN[kind], unitPitch(kind, words));
      this.lastPlan = said;
      this._endCurrent = () => { line.stop(); finish(); };
      setTimeout(finish, Math.max(0, (line.end - ctx.currentTime) * 1000));
    } else if (this.speech) {
      // Said in the browser's voice with the pack on: kept, for the console (window.__voiceMissed). "Occasionally I hear the old voice".
      if (this.recorded && typeof window !== 'undefined') {
        const w = window.__voiceMissed || (window.__voiceMissed = []);
        if (w.length < 60) w.push({ text: words, kind, at: Math.round(performance.now() / 1000), packs: [...this.recorded.packs].map(([k, v]) => `${k}:${v ? 'in' : 'loading'}`).join(' ') });
      }
      const u = new SpeechSynthesisUtterance(words);
      // And if there is genuinely no English voice on this machine, let the
      // engine read it in whatever it does have. Saying the line in the wrong
      // accent beats a radio that never says anything.
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang;
      }
      const rate = rateFor(voice, style);
      u.rate = rate;
      u.pitch = style.pitch;
      // Full volume: the speech engine will not go any louder than 1, so the
      // rest of the voice's headroom comes from ducking the engine under it.
      u.volume = clamp01(this.masterVolume / 0.75);
      u.onend = finish;
      u.onerror = finish;
      this.currentUtterance = u;
      // Cancelling fires onerror as well, which finish() ignores the second
      // time; calling it here directly covers a line still waiting on its
      // opening clicks, which the engine has not been given yet.
      this._endCurrent = () => {
        finish();
        if (this.speech.speaking || this.speech.pending) this.speech.cancel();
      };
      setTimeout(() => {
        if (finished || this.muted) { finish(); return; }
        this.speech.speak(u);
      }, startIn);
      // Some engines never report the end of an utterance. A generous guess
      // at how long the line takes, so a lost event cannot hold the channel
      // for the rest of the chase.
      // About 9.8 characters a second at rate 1 on a desktop voice, and the
      // speed-up from a higher rate is far less than proportional -- so the
      // square root, which keeps the guess on the long side.
      const guess = 1.5 + (words.length / 9.5) / Math.sqrt(rate);
      setTimeout(finish, startIn + (guess + 3) * 1000);
    } else {
      // No speech engine at all: the key goes down and comes up again with
      // nothing readable in between. There used to be recorded police traffic
      // here, and under every pursuit, until it was asked to go.
      setTimeout(finish, startIn + 600);
    }
  }

  /**
   * The open carrier under a transmission: a faint band-limited hiss, and the
   * rotor for the aircraft. Returns a function that closes it at a given time.
   */
  _openCarrier(at, rumble) {
    const ctx = this.ctx;
    const nodes = [];
    const layer = (freq, q, level) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(level, at + 0.04);
      src.connect(f); f.connect(g); g.connect(this.radioIn);
      src.start(at);
      nodes.push({ src, g, level });
    };
    layer(1900, 0.6, 0.010);
    if (rumble > 0) layer(700, 0.8, 0.05 * rumble);
    return (end) => {
      for (const n of nodes) {
        n.g.gain.cancelScheduledValues(end);
        n.g.gain.setValueAtTime(n.level, end);
        n.g.gain.exponentialRampToValueAtTime(0.0001, end + 0.05);
        n.src.stop(end + 0.08);
      }
    };
  }

  /** A burst of band-passed noise: the PTT closing, or the squelch tail. */
  _squelch(at, dur, level, from) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.7;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(900, at + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.12 * level, at + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(f); f.connect(g); g.connect(this.radioIn);
    src.start(at);
    src.stop(at + dur + 0.05);
  }

  /**
   * Attention signal ahead of a priority call from Control.
   *
   * It was two sine notes of a fifth apart, a fifth of a second each -- which
   * is a real paging convention and, at game volume behind an engine, reads as
   * a little tune playing every time the radio goes. One note, short, square
   * through the channel's own band limiting: a beep that belongs to a radio
   * rather than an interval that belongs to music.
   */
  _alertTone(at) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = 1180;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.055, at + 0.006);
    g.gain.setValueAtTime(0.055, at + 0.11);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
    o.connect(g); g.connect(this.radioIn);
    o.start(at); o.stop(at + 0.2);
    return at + 0.19;
  }

  /** Time knocked off the patient's clock: a short falling tone, not on the radio. */
  timeLost() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, at = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(660, at);
    o.frequency.exponentialRampToValueAtTime(220, at + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.09, at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
    o.connect(g); g.connect(this.master);
    o.start(at); o.stop(at + 0.45);
  }

  /** One short tone into the radio channel. Returns when it ends. */
  _blip(at, hz, dur, level = 0.05, type = 'square') {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(level, at + 0.004);
    g.gain.setValueAtTime(level, at + Math.max(0.005, dur - 0.012));
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(this.radioIn);
    o.start(at); o.stop(at + dur + 0.02);
    return at + dur;
  }

  /**
   * A digital ID burst: the rapid two-tone warble a base station or a car's
   * data terminal sends as the key goes down. Frequency-shift keying between
   * two tones a few milliseconds at a time, which is what gives it the
   * zipping "brrrp" rather than a beep.
   */
  _dataBurst(at, dur = 0.16) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    const bit = 0.0085;
    let t = at, hi = false;
    while (t < at + dur) {
      // Not a steady alternation: real data has runs of the same bit.
      if (Math.random() < 0.62) hi = !hi;
      o.frequency.setValueAtTime(hi ? 1800 : 1200, t);
      t += bit;
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.026, at + 0.006);
    g.gain.setValueAtTime(0.026, at + dur - 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(this.radioIn);
    o.start(at); o.stop(at + dur + 0.02);
    return at + dur;
  }

  /** Talk permit: three quick chirps before a handheld is allowed to speak. */
  _talkPermit(at) {
    let t = at;
    for (let i = 0; i < 3; i++) t = this._blip(t, 1320, 0.035, 0.024) + 0.028;
    return t;
  }

  /** Roger beep: a short rising two-note blip as a unit lets go of the key. */
  _rogerBeep(at) {
    const t = this._blip(at, 1050, 0.055, 0.024);
    return this._blip(t + 0.01, 1580, 0.07, 0.024);
  }

  /**
   * Static crackle under a transmission from a moving car: a few short pops
   * of noise at random moments. Scheduled up front like everything else;
   * the ones that land after the speech ends just fall inside the tail.
   */
  _crackle(at, span, count) {
    const ctx = this.ctx;
    for (let i = 0; i < count; i++) {
      const t = at + Math.random() * span;
      const dur = 0.02 + Math.random() * 0.05;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = 1500 + Math.random() * 1400; f.Q.value = 0.9;
      const g = ctx.createGain();
      const level = 0.03 + Math.random() * 0.04;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f); f.connect(g); g.connect(this.radioIn);
      src.start(t, Math.random()); src.stop(t + dur + 0.02);
    }
  }

  /**
   * The net between calls. Nobody is talking to you, but the channel is not
   * silent: somebody keys up and thinks better of it, a terminal sends a
   * status burst, a distant unit's roger beep comes through on its own. Every
   * 14 to 32 seconds, only when the channel is clear, quieter than a call.
   */
  _pumpNetNoise(dt) {
    if (this.muted) return;
    this.netTimer = (this.netTimer === undefined ? 10 : this.netTimer) - dt;
    if (this.netTimer > 0) return;
    this.netTimer = 14 + Math.random() * 18;
    const now = this.ctx.currentTime;
    if (now < this.radioFreeAt || this.radioQueue.length) return;
    const at = now + 0.05;
    const r = Math.random();
    let end;
    if (r < 0.4) {
      // A kerchunk: key down, nothing said, key up.
      this._squelch(at, 0.04, 0.35, 2400);
      end = at + 0.22;
      this._squelch(end, 0.09, 0.9, 3000);
    } else if (r < 0.75) {
      end = this._dataBurst(at, 0.1 + Math.random() * 0.1);
      this._squelch(end + 0.02, 0.07, 0.6, 3000);
    } else {
      end = this._rogerBeep(at);
      this._squelch(end + 0.02, 0.08, 0.7, 3000);
    }
    this.radioFreeAt = end + 0.3;
  }

  /**
   * Rain: two layers of filtered noise -- a broad hiss for the rain in the air
   * and a lower, rougher band for it drumming on the car. Started the first
   * frame the audio is running with `rainLevel` set; stays for the drive.
   */
  _startRain() {
    const ctx = this.ctx;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0.0001;
    this.rainGain.connect(this.master);
    const layer = (type, freq, q, level) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      src.playbackRate.value = 0.7 + Math.random() * 0.3;
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = level;
      src.connect(f); f.connect(g); g.connect(this.rainGain);
      src.start(ctx.currentTime + Math.random() * 0.5);
    };
    layer('highpass', 2600, 0.5, 0.9);
    layer('bandpass', 900, 0.7, 0.55);
    this.rainGain.gain.setTargetAtTime(0.05 * this.rainLevel, ctx.currentTime, 1.2);
  }

  /**
   * How loud everything is, 0 to 1. Remembered across sessions by the caller.
   */
  setVolume(v) {
    this.masterVolume = clamp01(v);
    if (this.master && !this.muted && !this.held) {
      this.master.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.05);
    }
    return this.masterVolume;
  }

  /**
   * Silence while the game is paused.
   *
   * The engine is a bank of oscillators whose pitch and gain are set from the
   * car every frame, and a paused game does not run frames -- so they carried
   * on sounding whatever they had been left on, which is a single held chord
   * for as long as the game is paused. "When you do pause the game it keeps
   * the sound... it doesn't talk or anything, it just means, a whining sound."
   *
   * Separate from mute, and it does not disturb it: coming back from a pause
   * restores whatever the sound was set to rather than turning it on.
   */
  setHeld(held) {
    if (this.held === !!held) return;
    this.held = !!held;
    if (this.held && this.radioQueue) this.radioQueue.length = 0;
    if (this.held && this.speech) this.speech.cancel();
    if (this.master) {
      const to = (this.held || this.muted) ? 0 : this.masterVolume;
      this.master.gain.setTargetAtTime(to, this.ctx.currentTime, 0.04);
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    // Drop anything still queued, or unmuting fires off a backlog of calls
    // about a pursuit that finished a minute ago.
    if (this.muted && this.radioQueue) this.radioQueue.length = 0;
    // The voice does not go through the master gain, so muting has to stop it
    // directly. Cancelling fires the utterance's error handler, which releases
    // the channel.
    if (this.muted && this.speech) this.speech.cancel();
    if (this.master) {
      const to = (this.muted || this.held) ? 0 : this.masterVolume;
      this.master.gain.setTargetAtTime(to, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  /**
   * The sting when the wanted level goes up.
   *
   * Three notes of a minor chord arriving together and held, over a sub drop
   * and a short noise swell -- the shape every chase game uses for this,
   * because it reads as "something has just got worse" in about a second. It
   * is pitched off the tier, a whole tone higher each star, so five stars
   * arrives brighter and more urgent than two without being a different sound.
   */
  wantedUp(tier) {
    if (!this.ready || this.muted || this.held || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const step = Math.max(0, Math.min(4, (tier | 0) - 1));
    // A minor triad, root rising a whole tone a star: tense rather than triumphant.
    const root = 146.83 * Math.pow(2, step / 6);
    const bus = ctx.createGain();
    bus.gain.value = 0.9;
    bus.connect(this.master);

    for (const [mult, level, wave] of [[1, 0.16, 'sawtooth'], [1.2, 0.11, 'sawtooth'],
      [1.5, 0.09, 'square'], [2, 0.07, 'sawtooth']]) {
      const o = ctx.createOscillator();
      o.type = wave;
      // A short upward bend into the note, which is what gives it the shove.
      o.frequency.setValueAtTime(root * mult * 0.84, now);
      o.frequency.exponentialRampToValueAtTime(root * mult, now + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(level, now + 0.035);
      g.gain.exponentialRampToValueAtTime(level * 0.55, now + 0.35);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);
      o.connect(g); g.connect(bus);
      o.start(now); o.stop(now + 1.15);
    }

    // The floor dropping out from under it.
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(root * 0.5, now);
    sub.frequency.exponentialRampToValueAtTime(root * 0.25, now + 0.5);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, now);
    sg.gain.exponentialRampToValueAtTime(0.30, now + 0.02);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.7);
    sub.connect(sg); sg.connect(bus);
    sub.start(now); sub.stop(now + 0.8);

    // A swell of air underneath, so it lands rather than just appearing.
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.1;
    f.frequency.setValueAtTime(420, now);
    f.frequency.exponentialRampToValueAtTime(2600, now + 0.22);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.exponentialRampToValueAtTime(0.09, now + 0.18);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    src.connect(f); f.connect(ng); ng.connect(bus);
    src.start(now); src.stop(now + 0.7);
  }

  /** A short thud whose weight scales with the impact. */
  /**
   * A crash. "It sounds like a taser ... when you hit stuff." It was one burst of white noise with a
   * falling lowpass: a hiss with nothing under it and nothing after it, which is static, not a car. Now
   * four parts, all from the shared noise and a few oscillators, as before:
   *   thump   the weight of it: a low sine dropping in pitch, the car's mass stopping
   *   crunch  a few short knocks of noise through a resonant band, a panel folding, not one smooth hiss
   *   metal   inharmonic partials ringing off, the body shell; louder and longer the harder the hit
   *   glass   on a hard one, a scatter of bright high pings, something breaking
   * `window.__oldCrash = true` puts the old one back, to compare.
   */
  /** A respray at the garage: two short hisses of a spray gun (Game.respray). */
  spray() {
    if (!this.ready || this.muted || this.ctx.state !== 'running' || !this.noiseBuffer) return;
    const ctx = this.ctx, now = ctx.currentTime;
    for (let k = 0; k < 2; k++) {
      const t = now + k * 0.32;
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 3200;
      const gn = ctx.createGain();
      gn.gain.setValueAtTime(0.0001, t);
      gn.gain.exponentialRampToValueAtTime(0.09, t + 0.03);
      gn.gain.setValueAtTime(0.09, t + 0.2);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      n.connect(f); f.connect(gn); gn.connect(this.master);
      n.start(t, Math.random() * 0.5);
      n.stop(t + 0.3);
    }
  }

  /**
   * A parked car's alarm (game/parked.js): a whooping square-wave siren, sweeping up and down a couple of
   * times a second. Returns { level(0..1), stop() }: how loud from where you are, and off; or null.
   */
  carAlarm() {
    if (!this.ready || this.muted || this.ctx.state !== 'running') return null;
    const ctx = this.ctx, now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 1150;
    const lfo = ctx.createOscillator();
    lfo.type = 'triangle';
    lfo.frequency.value = 2.4;
    const depth = ctx.createGain();
    depth.gain.value = 420;
    lfo.connect(depth); depth.connect(osc.frequency);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1400;
    f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.value = 0;
    osc.connect(f); f.connect(g); g.connect(this.master);
    osc.start(now); lfo.start(now);
    let stopped = false;
    return {
      level: (v) => { if (!stopped) g.gain.setTargetAtTime(0.05 * v * v, ctx.currentTime, 0.08); },
      stop: () => {
        if (stopped) return;
        stopped = true;
        g.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
        osc.stop(ctx.currentTime + 0.3); lfo.stop(ctx.currentTime + 0.3);
      },
    };
  }

  /**
   * A car horn, once: `level` 0..1 (the caller's distance in it), `dur` s, `pitch` times an ordinary car's. Two reeds a third
   * apart through a cone, as a horn is. "When I hit a parked car, their car alarm needs to go off, and then their horn needs to
   * honk lots. And also, if I'm holding up traffic, I need cars to honk at me."
   */
  horn(level = 0.5, dur = 0.3, pitch = 1) {
    if (!this.ready || this.muted || this.ctx.state !== 'running' || !(level > 0.01)) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 2200;
    f.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(HORN_LEVEL * level, now + 0.012);
    g.gain.setValueAtTime(HORN_LEVEL * level, now + dur);
    g.gain.linearRampToValueAtTime(0, now + dur + 0.05);
    f.connect(g); g.connect(this.master);
    for (const hz of [405, 507]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz * pitch;
      o.connect(f);
      o.start(now);
      o.stop(now + dur + 0.08);
    }
  }

  /** Through a hedge: a short, quiet brush of leaves, barely there (Vehicle._hedgeDrag). */
  rustle() {
    if (!this.ready || this.muted || this.ctx.state !== 'running' || !this.noiseBuffer) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.7 + Math.random() * 0.3;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 2200 + Math.random() * 800; bp.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(RUSTLE_LEVEL, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.45);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start(now, Math.random() * 0.5); src.stop(now + 0.5);
  }

  impact(strength) {
    if (!this.ready || this.muted || this.ctx.state !== 'running') return;
    if (window.__oldCrash) { this._impactOld(strength); return; }
    if (this.crashBuffer && !window.__synthCrash) { this._crashSample(this.ctx, this.master, this.crashBuffer, clamp01(strength), this.ctx.currentTime); return; }
    this._crash(this.ctx, this.master, this.noiseBuffer, clamp01(strength), this.ctx.currentTime);
  }

  /** A car going up (game/burnout.js): a thump that drops away, a roar of noise after it, and the crash of the panels. */
  boom(level) {
    if (!this.ready || this.muted || this.ctx.state !== 'running' || !(level > 0.01)) return;
    if (window.__oldBoom) return this._boomOld(level);
    // "Try and get a slightly better explosion sound ... it's pretty good, but you know, can be better." Layers, as a real one is:
    // a crack (the first few ms, bright), the thump (a sine falling from 110 to 30 Hz with a little drive), a rumble (noise through a
    // low-pass that closes slowly), the fireball (band-passed noise rising then falling, the whoosh), debris (grains falling on the
    // road after), and a short echo off the buildings (a decaying-noise convolver) so it hangs rather than stops.
    const ctx = this.ctx, now = ctx.currentTime, k = clamp01(level), R = Math.random;
    const bus = ctx.createGain();
    bus.gain.value = 0.82;
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve(1.4);
    bus.connect(clip); clip.connect(this.master);
    if (!this._boomVerb) {
      const len = Math.floor(ctx.sampleRate * 1.6), buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let n = 0; n < len; n++) d[n] = (R() * 2 - 1) * Math.pow(1 - n / len, 3.2); }
      this._boomVerb = ctx.createConvolver();
      this._boomVerb.buffer = buf;
      this._boomVerb.connect(this.master);
    }
    const wet = ctx.createGain();
    wet.gain.value = 0.32 * k;
    wet.connect(this._boomVerb);
    const noise = (at, len, type, f0, f1, q, g0, peak, tail, to = bus) => {
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = this.noiseBuffer; src.loop = true;
      f.type = type; f.Q.value = q;
      f.frequency.setValueAtTime(f0, at); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + len);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + g0);
      g.gain.exponentialRampToValueAtTime(0.0001, at + len + tail);
      src.connect(f); f.connect(g); g.connect(to);
      if (to === bus) g.connect(wet);
      src.start(at, R() * 1.5); src.stop(at + len + tail + 0.05);
    };
    // thump
    const low = ctx.createOscillator(), lg = ctx.createGain(), drive = ctx.createWaveShaper();
    drive.curve = softClipCurve(2.5);
    low.type = 'sine';
    low.frequency.setValueAtTime(115, now);
    low.frequency.exponentialRampToValueAtTime(30, now + 0.55);
    lg.gain.setValueAtTime(0.0001, now);
    lg.gain.exponentialRampToValueAtTime(0.95 * k, now + 0.012);
    lg.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);
    low.connect(drive); drive.connect(lg); lg.connect(bus);
    low.start(now); low.stop(now + 1.3);
    // crack
    noise(now, 0.05, 'highpass', 5200, 1800, 0.6, 0.002, 0.7 * k, 0.12);
    noise(now, 0.09, 'bandpass', 2400, 900, 0.8, 0.003, 0.8 * k, 0.15);
    // rumble: the body of it
    noise(now, 1.7, 'lowpass', 1500, 120, 0.9, 0.02, 1.0 * k, 0.8);
    // fireball: the whoosh, opening and then falling away
    noise(now + 0.02, 0.9, 'bandpass', 500, 1700, 0.7, 0.35, 0.42 * k, 0.9);
    // debris landing, random and thinning
    for (let n = 0; n < 7 + 8 * k; n++) {
      const at = now + 0.25 + Math.pow(R(), 1.6) * 2.2;
      noise(at, 0.03 + R() * 0.05, 'bandpass', 700 + R() * 3800, 400 + R() * 600, 2 + R() * 5, 0.003, (0.06 + R() * 0.16) * k, 0.05);
    }
    this.impact(k);
  }

  /** The earlier one, for `window.__oldBoom`. */
  _boomOld(level) {
    const ctx = this.ctx, now = ctx.currentTime, k = clamp01(level);
    const low = ctx.createOscillator(), lg = ctx.createGain();
    low.frequency.setValueAtTime(95, now);
    low.frequency.exponentialRampToValueAtTime(28, now + 0.7);
    lg.gain.setValueAtTime(0.9 * k, now);
    lg.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
    low.connect(lg).connect(this.master);
    low.start(now); low.stop(now + 1.2);
    const noise = ctx.createBufferSource(), f = ctx.createBiquadFilter(), ng = ctx.createGain();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3200, now);
    f.frequency.exponentialRampToValueAtTime(180, now + 1.8);
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.exponentialRampToValueAtTime(1.1 * k, now + 0.03);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 2.2);
    noise.connect(f).connect(ng).connect(this.master);
    noise.start(now); noise.stop(now + 2.3);
    this.impact(k);
  }

  /**
   * The crash, again: "make the crash sound much better, because like the sound at the moment when you hit something is terrible."
   * The last one was a sine thump, a few noise knocks and five triangle partials, which rang like a bell, and sine pings for
   * glass, which were bleeps. Now all noise, shaped the way a car folding sounds:
   *   body    the hit itself: a burst of low noise with a short drop in pitch under it, the mass of the car stopping
   *   crunch  dozens of tiny grains of noise in random bands, dense at first and thinning out: sheet metal crumpling
   *   panel   noise through a few narrow inharmonic bands, a metallic clang that is noise, not a note
   *   glass   on a hard one, a bright hiss and then falling shards, tiny high grains through narrow bands
   *   debris  on a hard one, a few late knocks: bits landing
   * All into a soft clip, so a big one is loud without a click.
   */
  _crash(ctx, out, noise, s, now) {
    const bus = ctx.createGain();
    bus.gain.value = 1.15;
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve(1.6);
    bus.connect(clip); clip.connect(out);
    const R = Math.random;
    const grain = (at, len, lvl, freq, q, type = 'bandpass') => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, lvl), at + Math.min(0.003, len * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0001, at + len);
      src.connect(f); f.connect(g); g.connect(bus);
      src.start(at, R() * 1.8);
      src.stop(at + len + 0.02);
    };

    // body: low noise, and a short sine drop under it for the weight
    grain(now, 0.12 + s * 0.22, 0.18 + s * 0.42, 140 + s * 120, 0.7, 'lowpass');
    const th = ctx.createOscillator();
    th.type = 'sine';
    th.frequency.setValueAtTime(75 + s * 25, now);
    th.frequency.exponentialRampToValueAtTime(34, now + 0.16);
    const thg = ctx.createGain();
    thg.gain.setValueAtTime(0.0001, now);
    thg.gain.exponentialRampToValueAtTime(0.08 + s * 0.2, now + 0.006);
    thg.gain.exponentialRampToValueAtTime(0.0001, now + 0.14 + s * 0.12);
    th.connect(thg); thg.connect(bus);
    th.start(now); th.stop(now + 0.4);

    // crunch: grains, dense then thinning
    const span = 0.07 + s * 0.3;
    const grains = Math.round(8 + s * 46);
    for (let i = 0; i < grains; i++) {
      const u = Math.pow(R(), 1.8);            // bunched towards the start
      const at = now + u * span;
      const fade = 1 - u * 0.75;
      grain(at, 0.004 + R() * 0.014, (0.05 + s * 0.2) * fade * (0.5 + R() * 0.7), 500 + R() * (2200 + s * 2600), 1.5 + R() * 3);
    }

    // panel: noise through narrow inharmonic bands
    const base = 240 + R() * 160;
    const ring = 0.08 + s * 0.28;
    for (const [mul, lv] of [[1, 1], [1.73, 0.8], [2.61, 0.6], [3.9, 0.4]]) {
      grain(now + R() * 0.01, ring / Math.sqrt(mul), (0.05 + s * 0.12) * lv, base * mul, 18 + R() * 10);
    }

    if (s > 0.4) {
      // glass: a bright hiss, then shards falling
      const g0 = (s - 0.4) / 0.6;
      grain(now + 0.005, 0.05 + g0 * 0.08, 0.05 + g0 * 0.12, 5200, 0.7, 'highpass');
      const shards = Math.round(6 + g0 * 26);
      for (let i = 0; i < shards; i++) {
        const at = now + 0.02 + Math.pow(R(), 0.8) * (0.25 + g0 * 0.45);
        grain(at, 0.008 + R() * 0.03, 0.015 + R() * 0.05 * g0, 3000 + R() * 6000, 6 + R() * 10);
      }
      // debris: a few late knocks
      const bits = Math.round(2 + g0 * 5);
      for (let i = 0; i < bits; i++) {
        const at = now + 0.25 + R() * (0.4 + g0 * 0.5);
        grain(at, 0.015 + R() * 0.03, 0.02 + R() * 0.04 * g0, 700 + R() * 1800, 3 + R() * 3);
      }
    }
    setTimeout(() => { bus.disconnect(); clip.disconnect(); }, 2500);
  }

  /** The first crash of all, for comparing: `window.__oldCrash = true`. */
  _impactOld(strength) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const s = clamp01(strength);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(1400 + s * 1800, now);
    f.frequency.exponentialRampToValueAtTime(140, now + 0.25);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.10 + s * 0.32, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28 + s * 0.2);

    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(now);
    src.stop(now + 0.55 + s * 0.2);
  }

  /**
   * Called once per rendered frame. Everything is a smoothed parameter set,
   * so this is cheap -- no nodes are created here.
   */
  update(dt, player, dispatcher, heat) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const smooth = 0.045;

    this._pumpRadio();
    if (this.rainLevel > 0 && !this.rainGain) this._startRain();
    this._pumpNetNoise(dt);

    // ---- rotor, for anyone flying ----------------------------------------
    // Everything below this is a car: an engine note, a gearbox, tyre scrub
    // and wind over a windscreen. None of it belongs to a helicopter, and the
    // radio above it is already done, so an aircraft stops here.
    if (this._updateRotor(player, dt)) return;

    // ---- engine ----------------------------------------------------------
    // Its own voice (ENGINE_VOICES), set once a car.
    const voice = ENGINE_VOICES[player.specKey] || VOICE_PLAIN;
    if (voice !== this._voice) {
      this._voice = voice;
      const w = this.engineWaves[voice.wave] || this.engineWaves.v;
      this.oscA.setPeriodicWave(w); this.oscB.setPeriodicWave(w); this.oscHarm.setPeriodicWave(w);
      this.oscB.detune.setTargetAtTime(voice.beat, t, 0.05);
    }
    // As it is heard: a truck diesel turning over at half the revs (voice.revs).
    const rpm = player.rpm * (voice.revs || 1);
    const revs = clamp01(player.rpm / player.spec.engine.redline);
    const load = player.controls.throttle;
    // Firing frequency: a V8 fires four times a revolution, a V12 six, and
    // the order is most of the difference between a burble and a shriek.
    const order = voice.order || player.spec.engine.order || ENGINE_ORDER;
    const f0 = clamp((rpm / 60) * order, 20, 950);

    // Every oscillator is locked to the firing frequency, so the whole note
    // moves as one rather than sliding apart.
    this.oscSub.frequency.setTargetAtTime(f0 * 0.5, t, smooth);
    this.oscA.frequency.setTargetAtTime(f0, t, smooth);
    this.oscB.frequency.setTargetAtTime(f0, t, smooth);
    this.oscHarm.frequency.setTargetAtTime(f0 * 2, t, smooth);

    // The recording is an idle loop, so revving it means playing it faster.
    // The exponent compresses an 8:1 rev range into about two octaves, which
    // keeps the top end from turning into a mosquito.
    if (this.sampleSource) {
      // The recording is a V8. A twelve fires half as often again at the same
      // revs, so it is pitched as though the engine were turning that much
      // faster -- the note, not the tacho, is what the ear follows.
      const pulses = rpm * (order / ENGINE_ORDER);
      const vp = voice.pitch || 1;
      const rate = clamp(Math.pow(pulses / SAMPLE_RPM, PITCH_EXP) * vp, 0.55 * Math.min(1, vp), 4.6);
      this.sampleSource.playbackRate.setTargetAtTime(rate, t, smooth);
    }
    // Bring the sub in as the sample climbs and thins out.
    this.subGain.gain.setTargetAtTime((0.22 + revs * 0.95) * voice.sub, t, smooth);

    // Opening the filter with throttle is what makes the engine sound like it
    // is working rather than just spinning faster.
    this.engineFilter.frequency.setTargetAtTime(
      (260 + load * 1900 + revs * 2400) * voice.bright, t, smooth,
    );
    this.engineFilter.Q.setTargetAtTime(1.1 + load * 1.6, t, smooth);

    // Crossfade clean to driven with throttle. Off the throttle the note is
    // rounded and quiet; on it, the waveshaper adds the rasp.
    this.preGain.gain.setTargetAtTime(0.5 + load * 3.0, t, smooth);
    this.cleanGain.gain.setTargetAtTime(0.9 - load * 0.42, t, smooth);
    this.driveGain.gain.setTargetAtTime((0.10 + load * 0.72) * voice.rasp, t, smooth);
    this.driveFilter.frequency.setTargetAtTime(clamp(f0 * 4.5, 180, 3400), t, smooth);

    // The exhaust resonance rides with the note rather than sitting still.
    this.enginePeak.frequency.setTargetAtTime(clamp(f0 * 3, 90, 2600), t, smooth);
    this.enginePeak.gain.setTargetAtTime(5 + load * 6, t, smooth);

    // Burble at idle, gone by the time it is pulling.
    this.lfo.frequency.setTargetAtTime(5.5 + revs * 7, t, 0.2);
    this.lfoDepth.gain.setTargetAtTime((1 - clamp01(revs * 2.2)) * 0.020 * voice.burble, t, 0.2);

    // Duck the note briefly while the clutch is out mid-shift.
    const shifting = player.shiftTimer > 0 ? 0.35 : 1;
    // And under the radio while somebody is talking. The spoken calls play
    // outside Web Audio and are already at the speech engine's maximum, so the
    // only way to bring the voices up any further is to bring everything else
    // down while they are on -- by however much that speaker needs (SPEAKERS).
    // The siren, tyres and wind go down with the engine: the siren sweeps
    // straight through the band speech lives in, and in a chase it is loudest
    // exactly when a unit close by is talking.
    const talking = this.radioFreeAt === Infinity;
    const duckTo = talking ? (this.callDuck || RADIO_DUCK) : 1;
    this.duck = damp(this.duck || 1, duckTo, talking ? 10 : 3, dt);
    const engVol = (0.085 + load * 0.130 + revs * 0.080) * shifting * ENGINE_VOLUME * this.duck * voice.vol;
    this.engineGain.gain.setTargetAtTime(engVol, t, smooth);

    // The diesel's knock, a click a firing, louder on the throttle and lost under the note at the top.
    this.clatterOsc.frequency.setTargetAtTime(clamp(f0, 8, 400), t, smooth);
    this.clatterLevel.gain.setTargetAtTime((voice.clatter || 0) * (0.05 + load * 0.06) * (1 - revs * 0.5) * ENGINE_VOLUME * this.duck * shifting, t, smooth);

    this.intakeFilter.frequency.setTargetAtTime((300 + revs * 1500) * Math.sqrt(voice.whine), t, smooth);
    this.intakeGain.gain.setTargetAtTime(load * revs * 0.05 * ENGINE_VOLUME * this.duck * voice.whine, t, smooth);

    // ---- tyres -----------------------------------------------------------
    const rolling = player.grounded > 0 && player.speed > 4;
    const sliding = rolling ? clamp01((player.maxSlip - 0.45) / 0.45) : 0;
    this.tyreFilter.frequency.setTargetAtTime(950 + sliding * 500, t, 0.08);
    this.tyreGain.gain.setTargetAtTime(sliding * 0.075 * this.duck, t, 0.06);

    // Scrub: the worst lateral slip angle any grounded wheel is carrying.
    // Starts around three degrees, which is where a tyre begins to protest,
    // and is well up before anything is sliding. Scaled by speed too -- the
    // same slip angle at walking pace makes almost no noise.
    let worstAngle = 0;
    if (rolling) {
      for (const w of player.wheels) {
        if (!w.grounded) continue;
        const a = Math.abs(w.slipAngle);
        if (a > worstAngle) worstAngle = a;
      }
    }
    const scrub = clamp01((worstAngle - 0.040) / 0.155)
      * clamp01((player.speed - 4) / 9);
    this.scrubFilter.frequency.setTargetAtTime(560 + scrub * 260, t, 0.09);
    this.scrubGain.gain.setTargetAtTime(scrub * 0.055 * this.duck, t, 0.07);

    // ---- wind ------------------------------------------------------------
    this.windGain.gain.setTargetAtTime(clamp01(player.speed / 75) * 0.045 * this.duck, t, 0.12);
    this.windFilter.frequency.setTargetAtTime(400 + player.speed * 14, t, 0.12);

    // ---- siren -----------------------------------------------------------
    // In a chase, the nearest marked car. Out of one, only a car giving you a
    // one-second "move along" blip (Officer._warnIfBlocked) -- which is always
    // the yelp: a couple of whoops, not a wail starting up.
    let nearest = Infinity, blip = false, sirenCar = null;
    // The nearest of each kind as well, police, ambulance, fire engine, each heard on its own: "there aren't multiple siren sounds at
    // the same time ... if they have fire engines, police, and ambulance, you have all their combined sounds there." Only the nearest
    // car of all was heard. (`window.__oneSiren`.)
    const near = { police: null, ambulance: null, fireengine: null };
    const note = (v, d) => {
      const k = v.specKey === 'ambulance' || v.specKey === 'fireengine' ? v.specKey : 'police';
      if (!near[k] || d < near[k].d) near[k] = { v, d };
    };
    if (dispatcher) {
      // Those after a civilian as well, who are off this list and on a call whatever
      // anybody's wanted level: they were silent.
      const busy = dispatcher.game && dispatcher.game.suspects ? dispatcher.game.suspects.units() : [];
      // And those on a job of their own (Game.sideUnits): a car going to a crash with its siren on was silent.
      if (dispatcher.game && dispatcher.game.sideUnits) busy.push(...dispatcher.game.sideUnits());
      for (const u of busy.length ? dispatcher.units.concat(busy) : dispatcher.units) {
        const blipping = u.vehicle.blipFor > 0;
        const called = u.vehicle.onCall && !u.vehicle.unmarked;
        if (!blipping && !called && !u.vehicle.sirenOn && (heat.tier === 0 || u.vehicle.unmarked)) continue;
        if (u.vehicle.disabled) continue;
        const d = u.distanceTo(player.position);
        if (!blipping) note(u.vehicle, d);
        if (d < nearest) { nearest = d; blip = blipping && heat.tier === 0; sirenCar = u.vehicle; }
      }
    }
    // The ambulance and the fire engines on a call (game/emergency.js), on their own pitch of the recording.
    const em = dispatcher && dispatcher.game && dispatcher.game.emergency;
    if (em) {
      for (const v of em.sounding()) {
        const d = Math.hypot(v.position.x - player.position.x, v.position.z - player.position.z);
        note(v, d);
        if (d < nearest) { nearest = d; blip = false; sirenCar = v; }
      }
    }
    // Your own, switched on with Q: heard as a car 60 m off, the wail -- right
    // on top of you it would drown the engine and the radio.
    if ((player.isPolice || player.isService || player.isBoat === 'fire') && player.sirenOn && nearest > 60) { nearest = 60; blip = false; sirenCar = player; }
    if (nearest < 190) {
      this.sirenPhase += dt;

      // Wail while they are working their way towards you; yelp once they are
      // on you. Same two modes a real crew switches between, and the switch
      // itself is information: the pattern changing is how you know the car
      // behind has closed without taking your eyes off the road.
      const yelp = nearest < 55 || blip;
      const period = yelp ? 0.32 : 3.1;
      const ph = (this.sirenPhase % period) / period;
      // The yelp is a sawtooth in frequency -- fast up, snap back. The wail is
      // the same interval taken smoothly, up and down.
      const sweep = yelp ? ph : 0.5 - 0.5 * Math.cos(ph * Math.PI * 2);
      const hz = 640 + sweep * 900;
      const glide = yelp ? 0.006 : 0.03;
      this.sirenOsc.frequency.setTargetAtTime(hz, t, glide);
      // A fifth above, three cents out, so the pair beats against each other.
      this.sirenOsc2.frequency.setTargetAtTime(hz * 1.502, t, glide);
      // The horn rides with the note rather than sitting still below it, which
      // is what stops the sweep sounding like a filter opening.
      this.sirenHorn.frequency.setTargetAtTime(hz * 1.9, t, glide);

      const prox = 1 - clamp01(nearest / 190);
      const want = Math.pow(prox, 1.5) * 0.075 * this.duck;
      // That kind of car's recording if it has one and it has loaded; otherwise
      // the synthesised note above.
      const rate = sirenCar && SIREN_RATE[sirenCar.specKey];
      const rec = rate && this.sirenVoices && this.sirenVoices[yelp ? 'yelp' : 'wail'];
      this.sirenGain.gain.setTargetAtTime(rec ? 0 : want, t, 0.12);
      if (this.sirenVoices) {
        for (const k of Object.keys(this.sirenVoices)) {
          const on = rec === this.sirenVoices[k];
          this.sirenVoices[k].gain.gain.setTargetAtTime(on ? want * this.sirenVoices[k].scale : 0, t, 0.15);
        }
      }
      if (rec) rec.src.playbackRate.setTargetAtTime(rate, t, 0.25);
      this.sirenSounding = rec ? (yelp ? 'yelp' : 'wail') : 'synth';
    } else {
      this.sirenGain.gain.setTargetAtTime(0, t, 0.25);
      if (this.sirenVoices) {
        for (const k of Object.keys(this.sirenVoices)) this.sirenVoices[k].gain.gain.setTargetAtTime(0, t, 0.25);
      }
      this.sirenSounding = null;
    }
    this._otherSirens(near, sirenCar, t);
    this._fireSound(em, player, dt, t);
  }

  /** The fire's loop (FIRE_FILE), silent until a fire is near. Fire-and-forget: without it, no fire sound. */
  async _loadFire() {
    this._fireLoading = true;
    try {
      const ctx = this.ctx, res = await fetch(FIRE_FILE);
      if (!res.ok) throw new Error('http ' + res.status);
      const buf = await ctx.decodeAudioData(await res.arrayBuffer());
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(this.master);
      src.start();
      this._fireRec = { src, gain };
    } catch (e) { /* no fire sound */ }
  }

  /**
   * A fire burning: "Also add fire sounds." A low roar (noise, lowpassed, breathing slowly) and the crackle of wood going, louder
   * the nearer and the more of it alight; heard from about 160 m. (`window.__noFireSound`.)
   */
  _fireSound(em, player, dt, t) {
    const f = em && em.fire;
    let want = 0;
    // The recording (FIRE_FILE) once loaded; the synthesised one was "awful", so it is heard only with `window.__fireSynth`.
    if (!this._fireRec && !this._fireLoading && !window.__fireSynth) this._loadFire();
    const rec = this._fireRec && !window.__fireSynth;
    if (f && (rec || window.__fireSynth)) {
      let lit = 0;
      if (f.cells) for (const c of f.cells.values()) if (c.burning) lit++;
      const d = Math.hypot(f.x - player.position.x, f.z - player.position.z);
      const size = Math.min(1, 0.35 + lit * 0.08);
      if (lit > 0 || f.major) want = Math.pow(1 - clamp01(d / 160), 1.6) * size * this.duck;
    }
    if (rec) {
      // Heard from about 160 m, a little louder the more of it is alight; the roar's own swell is in the recording.
      this._fireRec.gain.gain.setTargetAtTime(want * FIRE_LEVEL, t, 0.3);
      this.fireLevel = want;
      if (this._fire) this._fire.gain.gain.setTargetAtTime(0, t, 0.3);
      return;
    }
    if (!this._fire && want <= 0) return;
    const ctx = this.ctx;
    if (!this._fire) {
      const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), b = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { last = 0.97 * last + 0.03 * (Math.random() * 2 - 1); b[i] = last * 6; }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 520;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(lp);
      lp.connect(gain);
      gain.connect(this.master);
      src.start();
      this._fire = { gain, lp, pop: 0, ph: 0 };
    }
    const F = this._fire;
    F.ph += dt;
    // The roar breathes, the flames drawing and falling back.
    const breath = 0.8 + 0.2 * Math.sin(F.ph * 1.7) + 0.1 * Math.sin(F.ph * 4.3);
    F.gain.gain.setTargetAtTime(want * 0.22 * breath, t, 0.3);
    F.lp.frequency.setTargetAtTime(420 + 260 * breath, t, 0.2);
    this.fireLevel = want;
    // Crackle: short bright pops, more of them the nearer.
    if (want > 0.02) {
      F.pop -= dt;
      if (F.pop <= 0) {
        F.pop = 0.03 + Math.random() * (0.25 / (0.3 + want));
        const n = Math.floor(ctx.sampleRate * (0.004 + Math.random() * 0.01)), pb = ctx.createBuffer(1, n, ctx.sampleRate), d = pb.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
        const s = ctx.createBufferSource();
        s.buffer = pb;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 1200 + Math.random() * 2500;
        const g = ctx.createGain();
        g.gain.value = want * (0.12 + Math.random() * 0.3);
        s.connect(hp);
        hp.connect(g);
        g.connect(this.master);
        s.start(t + Math.random() * 0.02);
      }
    }
  }

  /** Every other kind's nearest siren, on a voice of its own: the wail at that kind's pitch, by its distance. */
  _otherSirens(near, sirenCar, t) {
    const loops = this.sirenVoices;
    if (!loops || !loops.wail || !loops.wail.loop) return;
    if (!this._kindVoices) this._kindVoices = {};
    const mine = sirenCar ? (sirenCar.specKey === 'ambulance' || sirenCar.specKey === 'fireengine' ? sirenCar.specKey : 'police') : null;
    for (const k of Object.keys(near)) {
      const n = near[k], on = !window.__oneSiren && n && k !== mine && n.d < 190 && n.v !== sirenCar;
      let vo = this._kindVoices[k];
      if (!vo && !on) continue;
      if (!vo) {
        const src = this.ctx.createBufferSource();
        src.buffer = loops.wail.loop;
        src.loop = true;
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        src.connect(gain);
        gain.connect(this.master);
        // Started part way in, so two of a kind side by side are not in step.
        src.start(0, Math.random() * loops.wail.loop.duration);
        vo = this._kindVoices[k] = { src, gain };
      }
      const prox = on ? 1 - clamp01(n.d / 190) : 0;
      vo.gain.gain.setTargetAtTime(on ? Math.pow(prox, 1.5) * 0.075 * this.duck * loops.wail.scale : 0, t, 0.2);
      if (on) vo.src.playbackRate.setTargetAtTime(SIREN_RATE[n.v.specKey] || 1, t, 0.25);
    }
    this.sirensHeard = 1 + Object.keys(near).filter((k) => this._kindVoices[k] && this._kindVoices[k].gain.gain.value > 0.001).length;
  }
}
