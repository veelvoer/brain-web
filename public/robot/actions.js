'use strict';
// What a card or a spoken request makes the PC do. This page only knows names; the PC looks up what they mean (acties.ini) and refuses the rest.
window.JefActs = (() => {
  const OWN = { lock: 'slot', unlock: 'open', toggle: 'wissel' };
  const find = (id) => JefNet.actions.find((a) => a.id === id), label = (id) => (find(id) || { label: id }).label;
  const WHY = { fout: 'Dat lukte niet op je pc.', weg: 'Die actie staat niet meer in de lijst van je pc.', slot: 'Je pc is op slot. Ontgrendel hem eerst.', niets: 'Er staat geen muziek open op je pc.', wacht: 'Je pc laat even niemand toe. Wacht een minuut.', verlopen: 'Dat duurde te lang. Probeer het nog eens.', onbekend: 'Je pc weet niet of het scherm op slot is, dus ik doe het niet.', oud: 'Dat kan nog niet: zet eerst de nieuwe versie van jef-nfc op je pc.', stil: 'Je pc antwoordde niet, dus ik weet niet of het gelukt is.' };
  async function one(id) {
    if (OWN[id]) return JefUnlock.act(OWN[id]);
    const n = await JefNet.act('a:' + id);
    if (!n) return { ok: false, text: JefUnlock.unreachable() };
    return n.result === 'ok' ? { ok: true, text: id === 'suspend' ? 'Je pc gaat nu slapen.' : `Gelukt: ${label(id)}.` } : { ok: false, text: WHY[n.result] || WHY.fout };
  }
  // One after the other; stops at the first that fails. -> { ok, text, did, last }
  async function run(ids, step = one) {
    let r = { ok: false, text: 'Deze kaart doet nog niets.' }, done = 0;
    for (const id of ids) {
      r = { ...await step(id), last: id };
      if (!r.ok) return done ? { ...r, text: `${label(id)} ging niet. ${r.text}` } : r;
      done++;
    }
    return r;
  }
  const plain = (ids) => ids.every((id) => find(id) && !find(id).flags);
  // A voice can be anyone: opening needs your face, and what the PC marked needs a spoken yes. confirm(question) -> Promise<boolean>
  async function voice(ids, confirm) {
    if (!JefNet.code) return { ok: false, text: 'Je pc is nog niet gekoppeld. Tik op Pc en kaarten.' };
    const missing = ids.find((id) => !find(id));
    if (missing || !ids.length) return { ok: false, text: 'Die actie ken ik niet op je pc.' };
    const ask = ids.filter((id) => find(id).flags.includes('b'));
    if (ask.length && !(await confirm(`Zeker? ${ask.map(label).join(' en ')}. Zeg ja of nee.`))) return { ok: false, text: 'Oké, ik doe het niet.', calm: true };
    return run(ids, async (id) => {
      if (!find(id) || !find(id).flags.includes('g')) return one(id);
      const s = await JefUnlock.state();
      if (s === null) return { ok: false, text: JefUnlock.unreachable() };
      if (s === 'open') return id === 'unlock' ? { ok: true, text: 'Je pc is al open.' } : one(id === 'toggle' ? 'lock' : id);
      const who = await JefUnlock.verify();
      return who.ok ? one(id) : who;
    });
  }
  // ---------- commands he writes on the spot, one after the other until your question is answered ----------
  // Looking and controlling is never asked: the PC runs it in a sandbox that cannot change anything, or as one of its own fixed actions.
  // Changing files: your yes and your face. Everything else (installing, sudo, settings): a click on the PC.
  const TIME = 30000, STEPS = 8, KNOWN = 120000;   // ms for your yes; most steps for one question; how long your face stays known
  const FREE = { ...WHY, weg: 'Dat programma vind ik niet op je pc.', nee: 'Er is niet geklikt op je pc, dus ik deed het niet.', geenklik: 'Daarvoor moet je op je pc klikken, maar hij kan geen venster tonen. Installeer daar zenity.', tijd: 'Het duurde te lang, dus je pc heeft het gestopt.', uit: 'Vrije commando\'s staan uit op je pc.', bezet: 'Je pc is nog met het vorige commando bezig.', gestopt: 'Oké, gestopt.', nooit: 'Dat doe ik nooit met een commando. Openen kan alleen met je kaart of je gezicht.', terminal: 'Ik heb een terminal geopend op je pc. Typ daar je wachtwoord.' };
  const GOON = ['ok', 'fout', 'tijd', 'weg'];   // he sees these and may try something else
  // Your screen and clipboard are only read when your own words ask for it.
  const PRIVATE = [[/^jef scherm/, /scherm|schermafbeelding|screenshot|venster|melding|zie je|kijk/i], [/^jef klembord/, /klembord|clipboard|gekopieerd|kopieerde|geplakt|plakken/i]];
  let faceAt = -1e9;
  // ui: confirm(question, ms), show(cmd, why, asks), status(text, sent), output(text), tell(text), stopped(), brain(extra) -> the next step or the answer
  async function one_(j, text, ui, seen) {
    const f = JefNet.free, cmd = j.cmd, why = j.answer;
    if (!f) return { end: FREE.uit };
    if (!JefNet.isCommand(cmd)) return { end: 'Dat commando klopt niet, dus ik doe het niet.' };
    let mode = !f.box ? '' : j.soort === 'klik' || j.soort === 'ja' ? j.soort : seen ? 'kijk2' : 'kijk';
    if (mode.startsWith('kijk') && PRIVATE.some(([c, t]) => c.test(cmd) && !t.test(text))) mode = 'ja';
    ui.show(cmd, why, mode);
    let told = false;
    const wait = (s) => { ui.status(s === 'klik' ? 'Klik op je pc om het toe te laten.' : 'Je pc is bezig…', true); if (s === 'klik' && !told) { told = true; ui.tell('Hiervoor moet je op je pc klikken.'); } };
    for (let i = 0; i < 3; i++) {
      if (mode === 'ja' || mode === '') {
        if (!(await ui.confirm(`${why} Je ziet het op je scherm. Zeg ja of nee.`, TIME))) return { end: 'Oké, ik doe het niet.', calm: true };
        if (performance.now() - faceAt > KNOWN) {
          ui.status('Even je gezicht controleren…');
          const t0 = performance.now(), who = await JefUnlock.verify('ik voer het niet uit');
          if (!who.ok) return { end: who.text };
          if (performance.now() - t0 > TIME) return { end: 'Dat duurde te lang, dus ik voer het niet uit.' };
          faceAt = performance.now();
        }
      }
      if (ui.stopped()) return { end: FREE.gestopt, calm: true };
      ui.status('Naar je pc…', true);
      const r = await JefNet.command(cmd, '', wait, ui.stopped, mode);
      if (!r) return { end: JefUnlock.unreachable() };
      // The PC could not do it in the sandbox; nothing was changed there. Now ask.
      if (r.result === 'vraag' && mode.startsWith('kijk')) { mode = 'ja'; continue; }
      if (r.result === 'vraagk' && mode.startsWith('kijk')) { mode = 'klik'; continue; }
      return r;
    }
    return { end: FREE.fout };
  }
  async function task(first, text, ui) {
    if (!JefNet.free) return { ok: false, text: FREE.uit };
    const did = []; let j = first, seen = false;
    for (let n = 0; n < STEPS; n++) {
      const r = await one_(j, text, ui, seen);
      if (r.end) return { ok: false, text: r.end, calm: r.calm };
      if (r.result === 'terminal') return { ok: true, text: FREE.terminal };
      if (!GOON.includes(r.result)) return { ok: false, text: FREE[r.result] || FREE.fout };
      if (ui.stopped()) return { ok: false, text: FREE.gestopt, calm: true };
      if (r.result === 'ok' && !r.out && !j.meer) return { ok: true, text: j.answer || 'Gelukt.' };
      const image = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(r.out || '');
      if (image) { ui.status('Ik bekijk je scherm…', true); const a = await ui.brain({ beeld: image[1], scherm: true }); return { ok: true, text: a.answer, mood: a.mood, audio: a.audio, read: true }; }
      ui.output(r.out); ui.status('Even lezen…');
      seen = seen || !!r.out;
      did.push({ cmd: j.cmd, soort: j.soort || 'kijk', stand: r.result, uit: r.out });
      const next = await ui.brain({ stappen: did.slice(-5) });
      if (!next.cmd) return { ok: next.ok !== false, text: next.answer, mood: next.mood, audio: next.audio, read: true };
      if (ui.stopped()) return { ok: false, text: FREE.gestopt, calm: true };
      j = next;
    }
    return { ok: false, text: 'Dit vraagt te veel stappen. Ik ben gestopt. Zeg gerust hoe ik verder moet.' };
  }
  return { find, label, run, voice, task, plain };
})();
