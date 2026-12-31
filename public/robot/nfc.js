'use strict';
// Tap a card on this phone and the PC does what that card is for (one or more actions from the PC's list). Uses the phone's own NFC reader (Chrome on Android).
// Only the card's number is used, nothing is written on it; the phone keeps a hash of it. The PC is reached through net.js, or the lamp.
window.JefNfc = (() => {
  const STORE = 'jef-nfc', AWAY = 2500, MAX = 4, $ = (id) => document.getElementById(id);
  const has = 'NDEFReader' in window;
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (_) {}
  // older versions kept bare hashes
  saved = { cards: (Array.isArray(saved.cards) ? saved.cards : []).map((c, i) => (typeof c === 'string' ? { h: c, name: 'Kaart ' + (i + 1) } : c)).filter((c) => c && typeof c.h === 'string'), toggle: saved.toggle !== false, code: saved.code };
  // cards from before there were actions
  for (const c of saved.cards) c.acts = Array.isArray(c.acts) && c.acts.length ? c.acts.filter((a) => typeof a === 'string').slice(0, MAX) : [saved.toggle ? 'toggle' : 'unlock'];
  const keep = () => localStorage.setItem(STORE, JSON.stringify(saved));
  const hash = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((v) => v.toString(16).padStart(2, '0')).join('');
  let reader = null, starting = null, stop = null, nfc = has ? 'uit' : 'geen', adding = 0, newActs = ['toggle'], busy = false, last = { h: '', at: -1e9 }, tell = () => {}, face = () => {};
  const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch (_) {} };
  const note = (t, moods) => { $('nmsg').textContent = t; if ($('npaneel').hidden) tell(t, moods || ['blij']); };

  // ---------- big sign over the whole screen ----------
  let signTimer = 0;
  function sign(kind, title, text, ms) {
    clearTimeout(signTimer);
    $('tik').hidden = false; $('tik').className = kind; $('tikt').textContent = title; $('tiks').textContent = text || '';
    if (ms) signTimer = setTimeout(() => { $('tik').hidden = true; }, ms);
  }

  // ---------- reader ----------
  function scan() {
    if (!has) return Promise.reject(new Error('geen NFC'));
    if (reader && !starting) return Promise.resolve();
    if (!starting) starting = (async () => {
      const r = new NDEFReader(), ctl = new AbortController();
      r.onreading = (e) => reader === r && read(e).catch((err) => { busy = false; sign('fout', 'Dat ging mis', err.message, 4000); });
      r.onreadingerror = () => { buzz(300); sign('fout', 'Kaart niet leesbaar', 'Hou ze stil tegen de achterkant. Lukt het nooit, dan kan Chrome dit type kaart niet lezen: neem een NTAG-sticker.', 6000); };
      try { reader = r; await r.scan({ signal: ctl.signal }); stop = ctl; nfc = 'aan'; } catch (e) { reader = null; nfc = e.name === 'NotAllowedError' ? 'toestemming' : 'uit'; throw e; } finally { starting = null; show(); }
    })();
    return starting;
  }
  // By itself, without a tap, once Chrome has the permission; keeps trying while NFC is switched off on the phone.
  async function auto() {
    if (!has || reader || starting || document.visibilityState !== 'visible') return;
    try { if ((await navigator.permissions.query({ name: 'nfc' })).state === 'granted') await scan(); else { nfc = 'toestemming'; show(); } } catch (_) {}
  }

  // ---------- a card was held against the phone ----------
  async function read(ev) {
    const now = performance.now(), values = [];
    if (ev.serialNumber) values.push('ID:' + ev.serialNumber);
    for (const r of (ev.message && ev.message.records) || []) if (r.recordType === 'text') values.push(new TextDecoder(r.encoding || 'utf-8').decode(r.data));   // cards written by an older version
    const hs = await Promise.all(values.map(hash)), key = hs[0] || '';
    const again = key === last.h && now - last.at < AWAY;   // still lying there
    last = { h: key, at: now };
    if (again || busy) return;
    const card = saved.cards.find((c) => hs.includes(c.h));
    if (adding) return add(ev.serialNumber, card, hs[0]);
    if (!card) { buzz(300); return sign('fout', 'Onbekende kaart', 'Voeg ze eerst toe met de knop Pc & kaarten.', 3000); }
    busy = true; buzz(40); sign('bezig', card.name, 'Even geduld…');
    try {
      const r = await JefActs.run(card.acts);
      const good = r.ok; buzz(good ? [60, 60, 60] : 400);
      if (good) sign(r.did === 'slot' ? 'slot' : 'open', r.did === 'slot' ? 'Pc op slot' : r.did ? 'Pc open' : JefActs.label(r.last), card.name, 2200); else sign('fout', 'Niet gelukt', r.text, 5000);
      face(good ? (r.did === 'slot' ? 'knipoog' : 'heelblij') : 'verward');
    } finally { busy = false; last.at = performance.now(); }
  }

  // ---------- adding a card ----------
  let clock = 0;
  function stopAdding(text) { adding = 0; clearInterval(clock); if (text !== undefined) $('nmsg').textContent = text; show(); }
  async function add(uid, known, h) {
    const does = newActs.map(JefActs.label).join(', dan ');
    if (known) { known.acts = [...newActs]; keep(); stopAdding(); buzz([60, 60, 60]); last.at += 2500; sign('open', 'Kaart aangepast', `${known.name}: ${does}`, 2500); return note(`${known.name} is aangepast: ${does}.`, ['knipoog']); }
    if (!uid) { buzz(300); return sign('fout', 'Kaart zonder nummer', 'Chrome geeft voor deze kaart geen nummer. Probeer een andere.', 5000); }
    if (/^08(:|$)/i.test(uid) && uid.replace(/:/g, '').length === 8) { buzz(300); return sign('fout', 'Deze kan niet', 'Bankkaarten en gsm’s geven elke keer een ander nummer. Neem een andere kaart.', 6000); }
    if (saved.cards.length >= 20) return stopAdding('Er staan al 20 kaarten in. Verwijder er eerst een.');
    let n = 1; while (saved.cards.some((c) => c.name === 'Kaart ' + n)) n++;
    saved.cards.push({ h, name: 'Kaart ' + n, acts: [...newActs] }); keep(); stopAdding(); buzz([60, 60, 60]);
    sign('open', 'Kaart toegevoegd', `Kaart ${n}: ${does}`, 2500);
    last.at += 2500;
    note('Gelukt, je kaart is klaar! Haal ze weg en hou ze er opnieuw tegen om ze te gebruiken.', ['heelblij']);
  }
  // Only while the PC says (signed) that it is open: otherwise anyone holding the phone could make himself a key.
  async function make(acts) {
    if (!acts.length || acts.some((a) => !JefActs.find(a))) return note('Die actie ken ik niet op je pc.', ['verward']);
    newActs = acts.slice(0, MAX);
    if (!JefNet.code) { open(); return note('Tik eerst je koppelcode in.'); }
    try { await scan(); } catch (_) { open(); return note(nfcText()); }
    const s = await JefUnlock.state();
    if (s !== 'open') return note(s === 'geen' ? 'Je pc is nog niet gekoppeld. Voer daar jef-nfc koppel uit.' : s === null ? 'Ik bereik je pc niet. Staat hij aan?' : 'Ik voeg alleen een kaart toe als je pc open is. Ontgrendel hem eerst.', ['teleurgesteld']);
    adding = performance.now() + 60000; last.h = ''; clearInterval(clock);
    const count = () => { const left = Math.ceil((adding - performance.now()) / 1000); if (left <= 0) { $('tik').hidden = true; return stopAdding('Gestopt: geen kaart gezien.'); } if (!$('tik').className.includes('fout') || $('tik').hidden) sign('bezig', 'Hou je kaart tegen de achterkant', `Nog ${left} s. Tik om te stoppen.`); };
    count(); clock = setInterval(count, 1000); show();
    tell('Hou de kaart maar tegen mijn achterkant.', ['nieuwsgierig']);
  }

  // ---------- panel ----------
  const STATE = { geen: 'Pc niet gekoppeld', laden: 'Pc zoeken…', login: 'Eerst inloggen', weg: 'Geen internet', offline: 'Pc offline', open: 'Pc verbonden: open', slot: 'Pc verbonden: op slot', onbekend: 'Pc verbonden, slot onbekend' };
  const nfcText = () => ({ aan: 'Kaartlezer staat aan.', uit: 'Kaartlezer start niet. Zet NFC aan op je gsm.', toestemming: 'Tik op “Kaartlezer aanzetten” en kies Toestaan.', geen: 'Deze browser kan geen kaarten lezen. Gebruik Chrome op Android.' })[nfc];
  // Choosing what a card does. Changing an existing one needs an open PC, or a music card could be turned into a key.
  function picker(value, none, name) {
    const s = document.createElement('select'); s.setAttribute('aria-label', name);
    if (none) s.add(new Option(none, ''));
    for (const a of JefNet.actions) s.add(new Option(a.label, a.id));
    if (value && !JefActs.find(value)) s.add(new Option(value + ' (niet op je pc)', value));
    s.value = value; return s;
  }
  function pickers(c) {
    const box = document.createElement('div'), full = c.acts.length >= MAX; box.className = 'doet';
    for (let i = 0; i < c.acts.length + (full ? 0 : 1); i++) {
      const s = picker(c.acts[i] || '', i < c.acts.length ? (c.acts.length > 1 ? 'Niets meer' : '') : '+ nog een actie', `${c.name}, actie ${i + 1}`);
      s.onchange = async () => {
        const acts = [...c.acts], v = s.value; if (v) acts[i] = v; else acts.splice(i, 1);
        s.disabled = true; const state = await JefUnlock.state();
        if (state === 'open') { c.acts = acts; keep(); }
        $('nmsg').textContent = state === 'open' ? 'Bewaard.' : state === null ? JefUnlock.unreachable() : 'Ontgrendel eerst je pc, dan kun je een kaart aanpassen.';
        show();
      };
      box.append(s);
    }
    return box;
  }
  function open() { $('npaneel').hidden = false; show(); }
  function show() {
    const code = !!JefNet.code;
    $('ncodebox').hidden = code; $('nbox').hidden = !code; $('nweg').hidden = !code;
    $('nlees').textContent = nfcText(); $('naan').hidden = !has || nfc === 'aan'; $('nmaak').hidden = !has;
    $('nmaak').textContent = adding ? 'Stop' : 'Kaart toevoegen'; $('nmaak').dataset.i = adding ? 'square' : 'plus';
    $('noud').hidden = !(code && JefNet.old);
    const wish = $('nkies').value || 'toggle', chosen = JefActs.find(wish) ? wish : (JefNet.actions[0] || { id: '' }).id; $('nkies').replaceChildren(...picker(chosen, '', '').options); $('nkies').value = chosen; $('nnieuw').hidden = !has || !!adding;
    $('nslot').disabled = JefNet.state !== 'open';
    $('nlijst').replaceChildren(...saved.cards.map((c) => {
      const li = document.createElement('li'), name = document.createElement('input'), del = document.createElement('button');
      name.value = c.name; name.maxLength = 24; name.setAttribute('aria-label', 'Naam van de kaart');
      name.onchange = () => { c.name = name.value.trim().slice(0, 24) || c.name; name.value = c.name; keep(); };
      del.textContent = 'Wis'; del.dataset.i = 'trash-2'; del.setAttribute('aria-label', c.name + ' verwijderen');
      del.onclick = () => { if (del.dataset.sure) { saved.cards = saved.cards.filter((x) => x !== c); keep(); show(); } else { del.dataset.sure = 1; del.textContent = 'Zeker?'; setTimeout(() => { delete del.dataset.sure; del.textContent = 'Wis'; }, 3000); } };
      const top = document.createElement('div'); top.append(name, del); li.append(top, pickers(c)); return li;
    }));
  }
  function init(o) {
    tell = o.tell; face = o.face;
    JefNet.onState((s) => {
      $('pc').textContent = STATE[s]; $('pc').dataset.s = s; $('nstatus').textContent = STATE[s]; $('nslot').disabled = s !== 'open';
      $('nlogin').hidden = s !== 'login';
    });
    $('pc').onclick = $('nfc').onclick = () => { $('nmsg').textContent = JefNet.code ? '' : 'Voer op je pc jef-nfc koppel uit en tik de code hier in. Dat moet maar een keer.'; open(); if (has && JefNet.code) scan().catch(() => {}); };
    $('ndicht').onclick = () => { stopAdding(); $('npaneel').hidden = true; };
    $('tik').onclick = () => { $('tik').hidden = true; if (adding) stopAdding('Gestopt.'); };
    $('naan').onclick = () => scan().then(() => { $('nmsg').textContent = ''; }, () => {});
    $('nmaak').onclick = () => { if (adding) { $('tik').hidden = true; stopAdding('Gestopt.'); } else make([$('nkies').value]); };
    JefNet.onActions(show);
    $('nslot').onclick = async () => { $('nmsg').textContent = 'Even geduld…'; const r = await JefUnlock.act('slot'); buzz(r.ok ? 60 : 400); $('nmsg').textContent = r.text; };
    $('nbewaar').onclick = async () => {
      const c = JefNet.clean($('ncode').value);
      if (!c) { $('nmsg').textContent = 'Die code klopt niet. Ze heeft 16 tekens, in groepjes van vier.'; return; }
      $('ncode').value = ''; $('ncode').blur(); $('nmsg').textContent = 'Je pc zoeken…';
      if (has) scan().catch(() => {});   // on this tap Chrome may ask for the NFC permission
      JefNet.setCode(c); show();
      for (let i = 0; i < 12 && !JefNet.online && JefNet.code === c; i++) { await new Promise((r) => setTimeout(r, 1500)); if (!JefNet.online) await JefNet.ask(); }
      $('nmsg').textContent = JefNet.online ? 'Gekoppeld! Voeg nu een kaart toe.' : 'Code bewaard, maar je pc antwoordt niet. Staat hij aan, en klopt de code?';
    };
    $('nweg').onclick = () => {
      const b = $('nweg'); if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Zeker? Tik nog eens'; setTimeout(() => { delete b.dataset.sure; b.textContent = 'Vergeet pc en kaarten'; }, 3000); return; }
      wipe(); JefUnlock.forget(); JefNet.setCode(null); stopAdding('Koppelcode, kaarten en gezicht zijn gewist op deze gsm.');
    };
    for (const id of ['nfc', 'pc']) $(id).hidden = false;
    show(); auto(); setInterval(auto, 5000); document.addEventListener('visibilitychange', () => {   // a fresh start each time: a reader does not survive NFC being switched off
      if (stop) { stop.abort(); stop = reader = null; }
      auto();
    });
  }
  const wipe = () => { saved.cards = []; delete saved.code; keep(); };   // cards belong to one pairing
  return { init, wipe, start() { if (has && JefNet.code) scan().catch(() => {}); }, make(acts) { if (!has) return false; make(acts); return true; } };
})();
