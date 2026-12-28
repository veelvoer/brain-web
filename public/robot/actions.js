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
  // ---------- a command he wrote on the spot ----------
  const TIME = 30000;   // ms for your yes, and again for your face
  const FREE = { ...WHY, weg: 'Dat programma vind ik niet op je pc.', nee: 'Er is niet geklikt op je pc, dus ik deed het niet.', geenklik: 'Dit is te riskant voor alleen je stem, en je pc kan geen klikvenster tonen. Installeer daar zenity.', tijd: 'Het duurde te lang, dus je pc heeft het gestopt.', uit: 'Vrije commando\'s staan uit op je pc.', bezet: 'Je pc is nog met het vorige commando bezig.', gestopt: 'Oké, gestopt.' };
  // ui: confirm(question, ms, test) -> yes | false | null (you said something else), show(cmd, why), status(text), output(text), tell(text), stopped()
  async function free(cmd, why, ui) {
    if (!JefNet.free) return { ok: false, text: FREE.uit };
    if (!JefNet.isCommand(cmd)) return { ok: false, text: 'Dat commando klopt niet, dus ik doe het niet.' };
    ui.show(cmd, why);
    if (!(await ui.confirm(`${why} Je ziet het op je scherm. Zeg ja of nee.`, TIME))) return { ok: false, text: 'Oké, ik doe het niet.', calm: true };
    ui.status('Even je gezicht controleren…');
    const t0 = performance.now(), who = await JefUnlock.verify('ik voer het niet uit');
    if (!who.ok) return who;
    if (ui.stopped()) return { ok: false, text: FREE.gestopt, calm: true };
    if (performance.now() - t0 > TIME) return { ok: false, text: 'Dat duurde te lang, dus ik voer het niet uit.' };
    ui.status('Naar je pc…');
    let asked = false;
    const wait = (s) => { ui.status(s === 'klik' ? 'Klik op je pc om het toe te laten.' : 'Je pc is bezig…', true); if (s === 'klik' && !asked) { asked = true; ui.tell('Hiervoor moet je op je pc klikken.'); } };
    const r = await JefNet.command(cmd, '', wait, ui.stopped);
    if (!r) return { ok: false, text: JefUnlock.unreachable() };
    ui.output(r.out);
    if (r.result !== 'ok') return { ok: false, text: FREE[r.result] || FREE.fout };
    const f = JefNet.free;
    if (r.out) return { ok: true, text: 'Gelukt. Het antwoord staat op je scherm.' };   // never spoken: a voice would send it to the server
    const name = keepName(why);
    if (asked || !f || !f.click || !name || !(cmd === f.term || f.apps.includes(cmd))) return { ok: true, text: 'Gelukt.' };
    const keep = await ui.confirm(`Gelukt. Zal ik dit bewaren als actie?`, 15000);
    if (!keep) return { ok: true, text: keep === null ? '' : 'Oké.', calm: true };
    asked = false;
    const k = await JefNet.command(cmd, name, wait);
    return k && k.result === 'ok' ? { ok: true, text: 'Bewaard als actie.' } : { ok: false, text: k ? (k.result === 'nee' ? 'Er is niet geklikt op je pc, dus ik bewaarde het niet.' : FREE[k.result] || FREE.fout) : JefUnlock.unreachable() };
  }
  // The same tidying as Acties.schoon on the PC: letters, digits and a little punctuation.
  const keepName = (why) => why.replace(/^(ik|dit|dat)\s+/i, '').replace(/[^A-Za-z0-9\u00c0-\u024f .,+&'-]/g, ' ').split(/\s+/).filter(Boolean).join(' ').slice(0, 40).trim().replace(/[ .,]+$/, '').replace(/^./, (c) => c.toUpperCase());
  return { find, label, run, voice, free, plain };
})();
