'use strict';
// "Leer mijn stem": Jef learns how you say "hey Jefke". The sound is handled in wekwoord/jefke-worker.js and stays on this phone;
// this file only leads you through it. Stop: tap his face.
window.JefStem = (() => {
  const $ = (i) => document.getElementById(i);   // this file loads before robot.js
  const LEARN = /(?:^|\s)(?:leer|leren|onthou|onthoud|train|oefen)(?:\s+(?:nu|eens|maar|dan|even|jij|je|ook))*\s+(?:mijn|m'n|men|me)\s+stem(?!\p{L})|(?:mijn|m'n)\s+stem\s+(?:te\s+)?(?:leren|onthouden|trainen|oefenen)(?!\p{L})/iu;
  const FORGET = /(?:^|\s)(?:vergeet|wis|verwijder)(?:\s+(?:nu|eens|maar|dan|even))*\s+(?:mijn|m'n|men|me)\s+stem(?!\p{L})|(?:mijn|m'n)\s+stem\s+(?:te\s+)?(?:vergeten|wissen|verwijderen)(?!\p{L})/iu;
  const PARTS = [
    [6, 'gewoon', 'Ik ga je stem leren. Zeg na elke piep: hey Jefke. Eerst zes keer gewoon, zoals je het altijd zegt.'],
    [3, 'zacht', 'Goed zo. Nu drie keer zacht.'],
    [3, 'van verder weg', 'Leg mij nu neer en ga een paar stappen achteruit. Nog drie keer, na de piep.'],
  ];
  const TOTAL = PARTS.reduce((s, p) => s + p[0], 0), LEAST = 7;
  const WHY = { stil: 'Ik hoorde niets. Probeer het nog eens, na de piep.', lang: 'Dat was te lang. Zeg alleen hey Jefke.', lawaai: 'Er is veel lawaai. Probeer het nog eens.' };
  let id = 0, busy = false, hearing = false, known = false, waiting = null, unsure = 0;
  const pause = (ms) => new Promise((f) => setTimeout(f, ms));
  const show = (t) => { say(t); warn(t, 0); };
  const until = async (ok, ms) => { for (const end = performance.now() + ms; !ok();) { if (performance.now() > end) return false; await pause(60); } return true; };
  const check = (me) => { if (me !== id) throw null; };   // stopped meanwhile
  // Says it and waits until he is silent.
  async function tell(me, t, screen) {
    show(screen || t); const audio = await voice(t); check(me);
    const v = talker(); state = 'talk'; let over = false; afterTalk = () => { over = true; }; v.add(t, audio); v.end();
    await until(() => over || me !== id, 6000 + t.length * 120); check(me); say(screen || t); warn(screen || t, 0);
  }
  function put(what, ms) {
    return new Promise((done) => { const t = setTimeout(() => { waiting = null; done({ ok: false, why: 'De microfoon antwoordt niet.' }); }, ms); waiting = { what, done: (m) => { clearTimeout(t); waiting = null; done(m); } }; JefSleep.send({ leer: what }); });
  }
  async function take(me, screen) {
    show(screen); beep(); await pause(380); check(me);   // his own beep must not count
    hearing = true; const m = await put('zin', 12000); hearing = false; check(me); return m;
  }
  async function lesson(me) {
    if (JefSleep.on) JefSleep.wake(); else if (!running) $('go').onclick();
    await until(() => running && !paused && (state === 'idle' || state === 'listen') && JefSleep.works, 15000); check(me);
    if (!JefSleep.works || paused) throw new Error('Mijn oor werkt niet op deze gsm, dus ik kan je stem niet leren.');
    dropRec(); hush(); chat = follow = false; asked = -1e9; state = 'idle'; noticeId++; await pause(300); check(me);
    if (!(await until(() => JefSleep.ear === 'stil', 9000))) throw new Error('Ik krijg de microfoon niet open. Tik op mijn gezicht en probeer het nog eens.');
    check(me); JefSleep.send({ leer: 'begin' });
    let n = 0;
    for (const [many, how, text] of PARTS) {
      await tell(me, text, text);
      for (let i = 0, wrong = 0; i < many;) {
        const m = await take(me, `Zeg “hey Jefke”, ${how} (${n + 1} van ${TOTAL})`);
        if (m.ok) { n++; i++; wrong = 0; face_.perk('blij'); await pause(500); check(me); continue; }
        face_.set('verward');
        if (++wrong > 3) { if (how === 'gewoon') throw new Error('Het lukt niet: ' + (WHY[m.why] || m.why) + ' Zoek een stille plek en probeer het later nog eens.'); break; }   // soft or far is a bonus
        await tell(me, WHY[m.why] || m.why);
      }
    }
    if (n < LEAST) throw new Error('Ik heb te weinig goede voorbeelden. Probeer het nog eens op een stille plek.');
    for (let i = 0; ; i++) {
      await tell(me, i ? 'Ik hoorde je bijna niet. Praat nog eens een kwart minuut, wat dichter bij mij.' : 'Heel goed. Neem mij terug vast en vertel nu een kwart minuut iets gewoons, bijvoorbeeld wat je vandaag doet. Zeg mijn naam niet.');
      show('Vertel maar iets…'); hearing = true; const m = await put('praat', 25000); hearing = false; check(me);
      if (m.ok) break; if (i >= 1) throw new Error('Ik hoorde je niet genoeg praten. Probeer het later nog eens.');
    }
    show('Even oefenen. Dit duurt tot een minuut.'); face_.set('denken'); voice('Even oefenen.').then((a) => { if (me === id && a) { const v = talker(); v.add('Even oefenen.', a, true); } });
    const m = await put('klaar', 240000); check(me);
    if (!m.ok) throw new Error('Het oefenen is mislukt: ' + m.why);
    unsure = m.of - m.heard;
    await tell(me, (unsure <= m.of * 0.25 ? 'Klaar, ik ken je stem!' : `Klaar. Ik herkende ${m.heard} van de ${m.of} keer. Doe het gerust nog eens op een stillere plek, dan word ik beter.`) + (m.kept ? '' : ' Maar ik kan het niet bewaren op deze gsm.') + ' Zeg maar hey Jefke.');
  }
  function end(me) { if (me !== id) return; busy = hearing = false; waiting = null; warn(''); state = 'idle'; setTimeout(listen, 100); }
  async function start() {
    if (busy) return; const me = ++id; busy = true;
    try { await lesson(me); end(me); } catch (e) { if (me !== id) return; JefSleep.send({ leer: 'stop' }); end(me); if (e) notice(e.message, ['verdrietig'], true); }
  }
  function stop() { if (!busy) return false; id++; JefSleep.send({ leer: 'stop' }); hush(); afterTalk = null; end(id); warn('Gestopt met leren.', 3000); return true; }
  function forget() { stop(); JefSleep.send({ leer: 'vergeet' }); }
  function got(m) {
    if (m.stem !== undefined) { known = !!m.stem; $('stem').textContent = known ? 'Leer mijn stem opnieuw' : 'Leer mijn stem'; $('stemweg').hidden = !known; return; }
    if (m.leer === 'tel') { if (busy) show(`Vertel maar iets… nog ${Math.max(0, 14 - m.s)} s`); return; }
    if (m.leer === 'vergeten') return void notice('Oké, ik ben je stem vergeten.', ['neutraal'], true);
    if (m.leer === 'vergeet') return void notice('Vergeten is niet gelukt: ' + m.why, ['verward'], true);
    if (waiting && waiting.what === m.leer) waiting.done(m);
  }
  function hear(t) { if (FORGET.test(t)) { forget(); return true; } if (LEARN.test(t)) { start(); return true; } return false; }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') stop(); });
  $('stem').onclick = start;
  let sure = 0;   // forgetting asks a second tap
  $('stemweg').onclick = () => { const b = $('stemweg'); if (performance.now() < sure) { sure = 0; b.textContent = 'Vergeet mijn stem'; menu(false); return forget(); } sure = performance.now() + 5000; b.textContent = 'Zeker? Tik nog eens'; menu(true); setTimeout(() => { b.textContent = 'Vergeet mijn stem'; }, 5000); };
  return { start, stop, forget, got, hear, get busy() { return busy; }, get hearing() { return hearing; }, get known() { return known; } };
})();
