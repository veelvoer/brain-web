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
  return { find, label, run, voice, plain };
})();
