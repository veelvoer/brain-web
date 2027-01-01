'use strict';
// "Doe de lamp aan": the whole screen becomes a lamp. Recognised here, without the brain; he keeps listening for "hey Jefke".
// A web page cannot change the brightness of the phone itself, only the colour of its pixels: for full light the phone's own slider must be at maximum (once). The Android app can (app.js).
window.JefLight = (() => {
  const box = document.getElementById('licht'), STORE = 'jef-licht', TOLD = 'jef-licht-uitleg';
  const FILL = /^(?:hey|he|hee|hallo|jef|jeff|jefke|jeffke|zeg|oke|ok|eens|even|nu|maar|alsjeblieft|alstublieft|aub|graag|voor|mij|me|terug|weer|gewoon|de|het|t|een|mijn|m|n|je|jij|gij|ge|kan|kun|kunt|wil|wilt|mag|zou|wat|beetje|iets)$/;
  const core = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/%/g, ' procent ').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((x) => x && !FILL.test(x)).join(' ');
  const V = '(?:doe|zet|steek|maak|knip|schakel)', N = '(?:lamp|lampje|licht|lichtje|lampen|lichten|zaklamp|nachtlamp|leeslamp)';
  const re = (s) => new RegExp('^(?:' + s + ')$');
  const ON = re(`(?:${V} )?${N} aan(?: ?(?:doen|zetten|steken|maken))?|${V} ligt aan|(?:maak|geef) licht|(?:word|wees|speel) lamp`);
  const OFF = re(`(?:${V} )?${N} uit(?: ?(?:doen|zetten|maken))?|${V} ligt uit|(?:doof|blus) ${N}|${N} (?:doven|blussen)`);
  const LESS = re(`dim ${N}|(?:${V} )?${N} (?:dimmen|dimmer|zachter|donkerder|minder fel|lager|omlaag)|(?:minder|zachter) licht`), LESS_ON = re('dim|dimmen|dimmer|donkerder|minder fel|te fel');
  const MORE = re(`(?:${V} )?${N} (?:feller|helderder|sterker|harder|hoger|omhoog)|(?:meer|feller) licht`), MORE_ON = re('feller|helderder|lichter');
  const FULL = re(`(?:${V} )?${N} (?:op )?(?:vol|volle bak|voluit|maximum|maximaal|max|helemaal open|volle sterkte)`);
  const LEVEL = new RegExp(`^(?:(?:${V}|dim) )?${N} (?:aan )?(?:op|naar|tot) (\\d{1,3})(?: procent)?$`);
  const WARM = re(`(?:${V} )?(?:${N} warm(?:er)?(?: aan)?|warm ${N}(?: aan)?|${N} geel|gezellig licht)`), COLD = re(`(?:${V} )?(?:${N} (?:wit|koud|kouder)(?: aan)?|wit ${N}(?: aan)?)`);
  let on = false, level = 100, warm = false;

  // -> 'aan' | 'uit' | 'min' | 'meer' | 'vol' | 'warm' | 'wit' | a number (percent) | null. Only a sentence that is completely one of these counts.
  function match(t) {
    const c = core(t); if (!c) return null;
    for (const [what, r] of [['aan', ON], ['uit', OFF], ['min', LESS], ['meer', MORE], ['vol', FULL], ['warm', WARM], ['wit', COLD]]) if (r.test(c)) return what;
    if (on && LESS_ON.test(c)) return 'min'; if (on && MORE_ON.test(c)) return 'meer';
    const m = LEVEL.exec(c); return m && +m[1] <= 100 ? +m[1] : null;
  }
  const clear = () => ({ on, level, warm });
  function show() {
    const v = Math.pow(level / 100, 1 / 2.2), rgb = warm ? [255, 190, 110] : [255, 255, 255];   // level is light, not pixel value
    box.style.backgroundColor = `rgb(${rgb.map((x) => Math.round(x * v)).join(',')})`; box.hidden = !on;
    if (window.JefNative) JefNative.light(on);
    face_.hidden = on;   // nothing to draw: all the work goes to the ears
    document.querySelector('meta[name=theme-color]').content = on ? box.style.backgroundColor : '#000000';
    try { if (on) sessionStorage.setItem(STORE, JSON.stringify(clear())); else sessionStorage.removeItem(STORE); } catch (_) {}
    document.getElementById('lichtknop').textContent = on ? 'Licht uit' : 'Licht aan';
  }
  function act(what) {
    if (what === 'uit' || what === 0) on = false;
    else {
      if (what === 'aan') { if (!on) { level = 100; warm = false; } }   // always starts fully white
      else if (what === 'vol') level = 100; else if (what === 'warm') warm = true; else if (what === 'wit') warm = false;
      else if (what === 'min') level = Math.max(3, Math.round(level * 0.55)); else if (what === 'meer') level = Math.min(100, Math.round(level / 0.55)); else level = Math.max(1, what);
      on = true; JefNet.awake();
    }
    show();
  }
  // Half sentences already switch it, so it feels immediate; when the sentence turns out to be something else it goes back.
  let before = null, did = null;
  function preview(t) { const m = match(t); if (m === did) return; undo(); if (m !== 'aan' && m !== 'uit') return; before = clear(); did = m; act(m); }
  function undo() { if (!before) return; ({ on, level, warm } = before); before = did = null; show(); }
  function hear(t) {
    const m = match(t); if (m === null) { undo(); return false; }
    if (m === did) before = did = null; else { undo(); act(m); }
    say(on ? 'Het licht is aan.' : 'Het licht is uit.');
    try { if (on && !window.JefNative && !localStorage.getItem(TOLD)) { localStorage.setItem(TOLD, 'ja'); warn('Niet fel genoeg? Zet de helderheid van je gsm een keer op maximum. Dat kan ik niet zelf.', 9000); } } catch (_) {}
    return true;
  }
  function boot() { try { const s = JSON.parse(sessionStorage.getItem(STORE)); if (s && s.on) { level = Math.max(1, Math.min(100, +s.level || 100)); warm = !!s.warm; on = true; } } catch (_) {} show(); }
  return { match, preview, undo, hear, boot, act, ears(v) { box.classList.toggle('hoort', v); }, get on() { return on; }, get level() { return level; } };
})();
