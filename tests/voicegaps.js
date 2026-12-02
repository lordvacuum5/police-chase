// Radio lines the recorded voice cannot say, so the browser's own voice says them instead: "occasionally I would hear a voice line
// like on the old voice ... It's a really quiet one ... it sounds like you haven't got all of them." A 5-star chase, you driven
// round by the game's own driver, every line the game sends to the radio tried against the packs (RadioVoice.plan).
//   const m = await import('/tests/voicegaps.js');  await m.voiceGaps({ secs: 30 })  (again to carry on)   // window.__vg
import { speakable } from '/src/game/audio.js';
import { RadioVoice } from '/src/game/radiovoice.js';

export async function voiceGaps(opts = {}) {
  const g = window.__game;
  const rv = window.__vgVoice = window.__vgVoice || new RadioVoice();
  await rv.load('common');
  if (g.mapDef) await rv.load(g.mapDef.id);
  const gaps = window.__vgGaps = window.__vgGaps || new Map();
  if (!g.__vgWrapped) {
    g.__vgWrapped = true;
    window.__vgSaid = 0;
    const R = g.radio.bind(g);
    g.radio = (text, ...rest) => {
      window.__vgSaid++;
      if (!String(text).startsWith('[')) {
        const words = speakable(text);
        const kind = /India 99|Air support/i.test(text) ? 'air' : /^Control\b|^All units\b/i.test(text) ? 'control' : /^[A-Z]+\d+\b/.test(text) ? 'unit' : 'control';
        if (!rv.plan(words, kind)) gaps.set(`${kind}: ${words}`, (gaps.get(`${kind}: ${words}`) || 0) + 1);
      }
      return R(text, ...rest);
    };
  }
  const { Driver, SKILL } = window.__modules;
  const drv = window.__vgDrv = window.__vgDrv || new Driver(g.player, SKILL.pursuit);
  g.onBusted = () => { g.outcome = null; };
  const t0 = performance.now();
  for (let i = 0; i < (opts.secs || 30) * 20 && performance.now() - t0 < 38000; i++) {
    if (g.heat.value < 4.5) g.heat.value = 5;
    if (!drv.hasPath || drv.remaining(40) < 40) {
      const n = g.graph.randomNode(Math.random, 'street');
      const pts = n && g.graph.pathFromPosition(g.player.position.x, g.player.position.z, g.player.forward.x, g.player.forward.z, n.id, 2.4, Infinity, g.player.speed, 16);
      if (pts && pts.length > 1) drv.setPath(pts);
    }
    g.forceControls = drv.followPath(0.05);
    g.stepHeadless(0.05);
    if (g.outcome) g.outcome = null;
    if (i % 20 === 0) await new Promise((r) => setTimeout(r));
  }
  return (window.__vg = { map: g.mapDef.id, said: window.__vgSaid, gaps: [...gaps].sort((x, y) => y[1] - x[1]).slice(0, 40) });
}
