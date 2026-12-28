'use strict';
// Card unlock with the phone's own NFC reader (Chrome on Android). The card gets a random secret; this phone keeps only its hash.
// The PC is opened through the lamp with the same pairing code as face unlock (see unlock.js).
window.JefNfc = (() => {
  const STORE = 'jef-nfc', $ = (id) => document.getElementById(id);
  let saved = { code: null, cards: [] }; try { saved = JSON.parse(localStorage.getItem(STORE)) || saved; } catch (_) {}
  const keep = () => localStorage.setItem(STORE, JSON.stringify(saved));
  const hash = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((v) => v.toString(16).padStart(2, '0')).join('');
  let reader = null, making = 0, last = 0, tell = (t) => {};
  const note = (t, moods) => { $('nmsg').textContent = t; if (!$('npaneel').hidden) return; tell(t, moods || ['blij']); };

  // what it is doing right now, always on screen (not spoken)
  let clock = 0;
  function step(text, keepMs) {
    clearInterval(clock); clearTimeout(clock);
    $('nstap').hidden = !text; $('nstap').textContent = text;
    if (keepMs) clock = setTimeout(() => step(''), keepMs);
  }
  function countdown() {
    const show = () => {
      const s = Math.ceil((making - performance.now()) / 1000);
      if (!making) return;
      if (s <= 0) { making = 0; return step('Gestopt: geen kaart gezien.', 8000); }
      $('nstap').textContent = `3/4 Wachten op je kaart… nog ${s} s`;
    };
    step('3/4 Wachten op je kaart…'); show(); clock = setInterval(show, 500);
  }

  async function scan() {
    if (reader) return;
    const r = new NDEFReader();
    r.onreading = read; r.onreadingerror = () => { if (making) step('Kaart gezien, maar niet leesbaar.'); if (making) note('Deze kaart kan ik niet lezen. Probeer een andere (NTAG werkt het best).', ['verward']); };
    reader = r;
    try { await r.scan(); } catch (e) { reader = null; throw e; }
  }
  async function read(ev) {
    if (making) {
      const until = making; making = 0;
      if (performance.now() > until) return;
      step('4/4 Kaart gezien, ik schrijf… hou ze stil');
      const token = 'JEF:' + [...crypto.getRandomValues(new Uint8Array(16))].map((v) => v.toString(16).padStart(2, '0')).join('');
      try {
        await reader.write({ records: [{ recordType: 'text', data: token }] });
        saved.cards = [...saved.cards, await hash(token)].slice(-5); keep(); last = performance.now();
        step('Klaar: kaart geschreven en opgeslagen.', 8000);
        note('Gelukt, je kaart is klaar! Haal ze weg en hou ze er opnieuw tegen om ze te gebruiken.', ['heelblij']);
      } catch (e) {
        // card that cannot be written (e.g. MIFARE Classic): remember its number instead
        if (ev.serialNumber) {
          saved.cards = [...saved.cards, await hash('ID:' + ev.serialNumber)].slice(-5); keep(); last = performance.now();
          step('Klaar: op deze kaart kan ik niet schrijven, ik onthoud haar nummer.', 10000);
          note('Gelukt! Ik onthoud het nummer van deze kaart. Haal ze weg en hou ze er opnieuw tegen.', ['heelblij']);
          return show();
        }
        step('Schrijven mislukt: ' + (e.name || 'fout'), 15000); note('Schrijven is niet gelukt. Vraag het opnieuw en hou de kaart stil.', ['verdrietig']); }
      return show();
    }
    if (performance.now() - last < 4000) return;
    const seen = ev.message.records.filter((r) => r.recordType === 'text').map((r) => new TextDecoder(r.encoding || 'utf-8').decode(r.data));
    if (ev.serialNumber) seen.push('ID:' + ev.serialNumber);
    for (const value of seen) {
      if (!saved.cards.includes(await hash(value))) continue;
      last = performance.now();
      for (let i = 0; i < 20 && !JefBody.connected; i++) await new Promise((r) => setTimeout(r, 500));   // it may just be reconnecting
      if (!JefBody.connected) return note('Ik ken je kaart, maar verbind eerst mijn lamp.', ['verlegen']);
      const v = await JefUnlock.open(saved.code);
      return note(v.text, [v.ok ? 'heelblij' : 'verward']);
    }
  }
  // Only while the PC is unlocked: otherwise anyone holding the phone could make himself a key.
  async function make() {
    try {
      if (!saved.code) { $('npaneel').hidden = false; show(); return note('Tik eerst je koppelcode in.'); }
      if (!JefBody.connected) return note('Verbind eerst mijn lamp, en vraag het dan opnieuw.', ['verlegen']);
      step('1/4 NFC aanzetten…');
      await scan();
      step('2/4 Controleren of je pc open is…');
      const a = await JefUnlock.ask();
      if (a !== 'open') step(a === null ? 'Gestopt: je pc antwoordt niet.' : `Gestopt: je pc zegt "${a}".`, 15000);
      if (a !== 'open') return note(a === 'geen' ? 'Je pc is nog niet gekoppeld. Voer daar jef-nfc koppel-gezicht uit.' : 'Ik maak alleen een kaart als je pc aanstaat en open is.', ['teleurgesteld']);
      making = performance.now() + 60000; countdown();
      note('Hou de kaart maar tegen mijn achterkant, en hou ze stil.', ['nieuwsgierig']);
    } catch (e) { step('NFC mislukt: ' + (e.name || 'fout'), 15000); note('NFC start niet. Zet NFC aan op de gsm en geef toestemming.', ['verward']); }
  }
  function show() {
    $('ncodebox').hidden = !!saved.code; $('nmaak').hidden = !saved.code; $('nweg').hidden = !saved.code;
    $('nfc').classList.toggle('on', saved.cards.length > 0);
  }
  function init(say) {
    if (!('NDEFReader' in window)) return;
    tell = say;
    $('nfc').hidden = false; show();
    $('nfc').onclick = () => { $('npaneel').hidden = false; $('nmsg').textContent = saved.cards.length ? 'Kaarten: ' + saved.cards.length : 'Nog geen kaart.'; show(); scan().catch(() => note('Zet NFC aan op de gsm en geef toestemming.')); };
    $('ndicht').onclick = () => { making = 0; step(''); $('npaneel').hidden = true; };
    $('nbewaar').onclick = () => {
      const c = $('ncode').value.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
      if (!/^[0-9A-HJKMNP-TV-Z]{16}$/.test(c)) return note('Die code klopt niet. Ze heeft 16 tekens.');
      saved.code = c; keep(); $('ncode').value = ''; show(); note('Code bewaard. Maak nu een kaart.');
    };
    $('nmaak').onclick = make;
    $('nweg').onclick = () => { making = 0; saved = { code: null, cards: [] }; keep(); show(); note('Kaarten en code zijn gewist op deze gsm.'); };
    if (saved.cards.length) scan().catch(() => {});   // works without a tap once permission was given
  }
  // true = this phone takes care of the card, the lamp's reader is not needed
  // called on the Start tap, so Chrome may ask for NFC permission right away
  const start = () => { if ('NDEFReader' in window && saved.cards.length) scan().catch(() => {}); };
  return { init, start, make() { if (!('NDEFReader' in window)) return false; make(); return true; } };
})();
