'use strict';
// One screen that shows what is connected and helps with the first thing that is not: "verbinden" (voice) or the menu.
// Also turns the PC on by voice. The box that wakes the PC belongs to wol.js; without that file this page just says it is not there yet.
window.JefLink = (() => {
  const $ = (id) => document.getElementById(id), pause = (ms) => new Promise((f) => setTimeout(f, ms));
  const FILL = /^(?:hey|he|hee|hallo|jef|jeff|jefke|jeffke|zeg|oke|ok|eens|even|nu|maar|alsjeblieft|alstublieft|aub|graag|voor|mij|me|terug|weer|al|de|het|een|mijn|mijne|m|n|je|jij|gij|ge|kan|kun|kunt|wil|wilt|mag|zou)$/;
  const core = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\bp\.? c\b\.?/g, 'pc').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((x) => x && !FILL.test(x)).join(' ');
  const P = '(?:pc|computer|laptop|desktop)';
  const ON = new RegExp(`^(?:(?:doe|zet|maak|schakel|start) )?${P} (?:aan|wakker|op)$|^${P} (?:aan ?zetten|aan ?doen|aan ?schakelen|op ?starten|starten|wakker maken|wekken)$|^(?:start|wek) ${P}(?: op)?$`);
  const OPEN = new RegExp(`^(?:(?:open|toon|start|ga naar) )?(?:verbind|verbinden|verbinding|verbindingen|koppel|koppelen|koppelingen|verbindscherm|instellingen|setup)(?: (?:met|${P}|lamp|gsm|telefoon|alles|wekkastje|kastje|tonen|openen))*$`);
  const SHUT = /^(?:sluit|sluiten|dicht|klaar|weg)(?: (?:scherm|dit|venster))*$/;

  // ---------- turning the PC on ----------
  let waking = false;
  // Something to tell by himself: never through a talk that is going on.
  async function tell(text, moods) {
    for (let i = 0; i < 120 && (!(state === 'idle' && !rec) || answerYes || card || pcBusy || JefStem.busy); i++) await pause(250);
    notice(text, moods);
  }
  async function wakePc(more) {   // more: he asked for something else too, which can only happen once the PC is on
    const ask = more ? ' Wat moet ik daar nog op doen?' : '';
    if (waking) return tell('Ik ben er al mee bezig. Ik zeg het als je pc er is.', ['nieuwsgierig']);
    waking = true;
    try {
      const now = JefNet.code ? await JefNet.ask() : null;
      if (now) return void tell(now.state === 'slot' ? 'Je pc staat al aan. Hij is op slot.' : 'Je pc staat al aan.', ['knipoog']);
      if (!window.JefWol || typeof JefWol.wake !== 'function') return void tell('Dat kan ik nog niet. Het kastje dat je pc aanzet is er nog niet.', ['verlegen']);
      const r = await Promise.race([Promise.resolve(JefWol.wake()).catch(() => null), pause(35000)]);
      if (!r || !r.ok) { if (r && (r.result === 'geen' || r.result === 'adres')) open(false, 'wek'); return void tell((r && r.text) || 'Je pc aanzetten is niet gelukt. Probeer het zo nog eens.', ['verward']); }
      if (!JefNet.code) return void tell('Ik heb het weksignaal gestuurd. Ik kan niet zien of je pc opstart, want hij is nog niet gekoppeld.', ['nieuwsgierig']);
      tell('Ik maak je pc wakker. Ik zeg het als hij er is.', ['blij']);
      for (const end = Date.now() + 180000; Date.now() < end;) {
        await pause(2500);
        const a = JefNet.online || await JefNet.ask(); if (!a) continue;
        return void tell((JefNet.state === 'slot' ? 'Je pc staat aan. Hij is nog op slot.' : 'Je pc staat aan.') + ask, ['heelblij']);
      }
      tell('Je pc antwoordt na drie minuten nog niet. Kijk even of hij echt aan is. Zolang je niet bent aangemeld, kan ik hem niet zien.', ['verward']);
    } catch (_) { tell('Je pc aanzetten is niet gelukt. Probeer het zo nog eens.', ['verward']); } finally { waking = false; }
  }

  // ---------- the screen ----------
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
  const btn = (text, icon, f) => { const b = el('button', text); b.dataset.i = icon; b.onclick = f; return b; };
  const steps = (...t) => { const o = el('ol'); for (const x of t) { const li = el('li'); for (const [i, s] of x.split('`').entries()) li.append(i % 2 ? el('code', s) : s); o.append(li); } return o; };
  const perm = (name) => navigator.permissions.query({ name }).then((p) => p.state, () => 'prompt');
  const app = () => !!window.JefNative || ['fullscreen', 'standalone', 'minimal-ui'].some((m) => matchMedia(`(display-mode: ${m})`).matches);
  let install = null; addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install = e; if (!$('kpaneel').hidden) look(); }); addEventListener('appinstalled', () => { install = null; if (!$('kpaneel').hidden) look(); });
  const msg = {}; let wolCode = '', rows = null, timer = 0, chosen = null, first = '', wasOk = null;
  const MANUAL = 'jef-gsm-klaar'; let manual = false; try { manual = localStorage.getItem(MANUAL) === 'ja'; } catch (_) {}

  // look(): [status, what it says]. status: ok | doe (the next thing to do) | wacht (nothing to do, just not there now) | extra (only if you want it)
  const ROWS = [
    { id: 'brein', title: 'Ingelogd', async look() {
      const r = await fetch('/api/me', { headers: { 'X-Requested-With': 'brain' } }).then((x) => x.status, () => 0);
      this.a.hidden = r !== 401; return r === 200 ? ['ok', 'Je bent ingelogd.'] : r === 401 ? ['doe', 'Log één keer in. Dat blijft 30 dagen goed.'] : ['wacht', 'Geen internet op je gsm.'];
    }, build(b) { this.a = el('a', 'Log in op je brain'); this.a.href = '/'; b.append(this.a); } },
    { id: 'oren', title: 'Microfoon en camera', async look() {
      const [m, c] = [await perm('microphone'), await perm('camera')]; this.b.hidden = m === 'granted' && c === 'granted' || m === 'denied' || c === 'denied'; this.h.hidden = m !== 'denied' && c !== 'denied';
      return m === 'granted' && c === 'granted' ? ['ok', JefSleep.works ? 'Ik hoor en zie je.' : 'Toegestaan, maar ik hoor “hey Jefke” nu niet. Tik op mijn gezicht.'] : this.h.hidden ? ['doe', 'Geef mij één keer toestemming.'] : ['doe', 'Je gsm blokkeert dit.'];
    }, build(b) { this.b = btn('Toestaan', 'mic', () => navigator.mediaDevices.getUserMedia({ audio: true, video: true }).then((s) => s.getTracks().forEach((t) => t.stop()), () => {}).then(look)); this.h = window.JefNative ? btn('Open de machtigingen', 'mic', () => JefNative.settings()) : steps('Tik op het icoontje links van het adres.', 'Kies Rechten en zet Microfoon en Camera aan.', 'Herlaad de pagina.'); b.append(this.b, this.h); } },
    { id: 'pc', title: 'Je pc', async look() {
      const s = JefNet.state; this.f.hidden = !!JefNet.code;
      return !JefNet.code ? ['doe', 'Nog niet gekoppeld.'] : s === 'open' ? ['ok', 'Verbonden. Je pc is open.'] : s === 'slot' ? ['ok', 'Verbonden. Je pc is op slot.'] : s === 'onbekend' ? ['ok', 'Verbonden.'] : s === 'laden' ? ['wacht', 'Ik zoek je pc…'] : s === 'offline' ? ['wacht', 'Gekoppeld, maar je pc staat uit of je bent er nog niet aangemeld.'] : ['wacht', s === 'login' ? 'Log eerst in.' : 'Geen internet op je gsm.'];
    }, build(b) {
      const i = el('input'); Object.assign(i, { id: 'kcode', placeholder: 'XXXX-XXXX-XXXX-XXXX', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxLength: 24 }); i.setAttribute('aria-label', 'Koppelcode van je pc');
      const go = async () => {
        const c = JefNet.clean(i.value); if (!c) { msg.pc = 'Die code klopt niet. Ze heeft 16 tekens, in groepjes van vier.'; return look(); }
        i.value = ''; i.blur(); msg.pc = 'Ik zoek je pc…'; JefNet.setCode(c); look();
        for (let n = 0; n < 12 && !JefNet.online && JefNet.code === c; n++) { await pause(1500); if (!JefNet.online) await JefNet.ask(); }
        msg.pc = JefNet.online ? '' : 'De code is bewaard, maar je pc antwoordt niet. Staat hij aan en klopt de code? Opnieuw beginnen kan bij Pc & kaarten in het menu.'; look();
      };
      i.onkeydown = (e) => { if (e.key === 'Enter') go(); };
      this.f = el('div', '', 'vak'); this.f.append(steps('Open op je pc een terminal.', 'Typ `jef-nfc koppel` en druk op Enter.', 'Vul hier de code in die je ziet.'), i, btn('Koppel mijn pc', 'link', go)); b.append(this.f);
    } },
    { id: 'wek', title: 'Je pc aanzetten', async look() {
      const W = window.JefWol; this.k.hidden = this.p.hidden = this.n.hidden = true;
      if (window.JefNative) { const s = await JefNative.state(); this.n.hidden = false; this.n.textContent = s.adres ? 'Adres wijzigen of testen' : 'Adres invullen'; return !s.adres ? ['doe', 'Vul één keer het netwerkadres van je pc in.'] : s.wifi ? ['ok', 'Je gsm wekt je pc zelf. Zeg: zet mijn pc aan.'] : ['wacht', 'Je gsm zit niet op je wifi thuis.']; }
      if (!W || !W.status) return ['extra', 'Nog niet beschikbaar.'];
      const s = await W.status(); if (s.paired === null) return ['wacht', s.text];
      if (s.paired && wolCode && !s.code) wolCode = '';
      this.k.hidden = s.paired || !!wolCode; this.p.hidden = !wolCode; this.c.textContent = wolCode;
      return s.paired ? (s.online ? ['ok', 'Het wekkastje staat klaar. Zeg: zet mijn pc aan.'] : ['wacht', s.text]) : ['extra', wolCode ? 'Ik wacht op het kastje…' : 'Hiervoor heb je thuis een klein kastje nodig (een losse ESP32). Dat koppel je één keer.'];
    }, build(b) {
      this.k = btn('Toon koppelcode', 'link', async () => { const a = await JefWol.code(); if (a.error) msg.wek = JefWol.TEXT[a.error] || 'Dat ging mis.'; else { msg.wek = ''; wolCode = a.code; } look(); });
      this.p = el('div', '', 'vak'); this.c = el('strong', '', 'code'); this.p.append(steps('Steek de losse ESP32 met een usb-kabel in je pc.', 'Open op je pc een terminal in de map jef-pc-alles en typ `bash installeer.sh --kastje`.', 'Steek het kastje daarna in een lader bij je router.', 'Dit is de code die het vraagt:'), this.c); this.n = btn('', 'power', () => JefNative.address().then(look)); b.append(this.k, this.p, this.n);
    } },
    { id: 'app', title: 'Starten zonder tik', async look() {
      const ok = app(); this.b.hidden = ok || !install; this.h.hidden = ok || !!install;
      return ok ? ['ok', 'Jefke staat als app op je gsm en start vanzelf.'] : ['doe', 'Zet Jefke op je startscherm. Dan start hij vanzelf als je hem opent.'];
    }, build(b) { this.b = btn('Zet op startscherm', 'plus', async () => { const p = install; install = null; await p.prompt(); look(); }); this.h = steps('Tik in Chrome rechtsboven op de drie puntjes.', 'Kies Toevoegen aan startscherm, dan Installeren.', 'Open Jefke voortaan met dat icoon.', 'Zie je alleen “Brain openen”? Verwijder de Brain-app, installeer eerst Jefke en zet Brain er daarna terug op.'); b.append(this.b, this.h); } },
    { id: 'gsm', title: 'Scherm van je gsm', async look() { if (window.JefNative) { this.b.hidden = this.s.hidden = true; return ['ok', 'De app houdt het scherm aan en zet het op vol als ik lamp ben.']; } this.b.hidden = manual; return manual ? ['ok', 'Ingesteld, volgens jou.'] : ['doe', 'Dit kan alleen jij instellen, één keer.']; },
      build(b) { this.b = btn('Gedaan', 'check', () => { manual = true; try { localStorage.setItem(MANUAL, 'ja'); } catch (_) {} look(); }); b.append(this.s = steps('Veeg van boven naar beneden en zet de helderheid op maximum.', 'Zet Automatische helderheid of Adaptieve helderheid uit.', 'Zet Blauwlichtfilter en Energiebesparing uit.', 'Laat de gsm aan de lader.'), this.b); } },
    { id: 'lijf', title: 'Bewegende lamp', async look() { this.b.hidden = !navigator.bluetooth || JefBody.connected; return JefBody.connected ? ['ok', 'Verbonden.'] : ['extra', navigator.bluetooth ? 'Alleen als je de robotlamp hebt. Na een herstart vraagt Chrome hier opnieuw een tik.' : window.JefNative ? 'De app kan de robotlamp nog niet bewegen. Daarvoor heb je Chrome nodig.' : 'Deze browser heeft geen Bluetooth.']; },
      build(b) { this.b = btn('Verbind', 'lamp', () => JefBody.connect().then(() => { msg.lijf = ''; }, () => { msg.lijf = 'Niet gelukt. Staat de lamp aan?'; }).then(look)); b.append(this.b); } },
  ];
  function build() {
    rows = new Map();
    for (const r of ROWS) {
      const li = el('li'), head = el('button', '', 'kop'), t = el('span'), name = el('b', r.title), st = el('span', 'Even kijken…'), body = el('div', '', 'vak'), m = el('p', '', 'melding');
      head.type = 'button'; t.append(name, st); head.append(el('i'), t); r.build(body); body.append(m); li.append(head, body); $('klijst').append(li);
      head.onclick = () => { chosen = chosen === r.id ? '' : r.id; paint(); }; rows.set(r.id, { r, li, st, body, m, head, s: 'wacht' });
    }
  }
  function paint() {
    const now = chosen === null ? first : chosen;
    for (const [id, x] of rows) {
      x.li.dataset.s = x.s; x.m.textContent = msg[id] || ''; x.m.hidden = !msg[id];
      const more = [...x.body.children].some((c) => !c.hidden); x.head.disabled = !more; x.body.hidden = !(more && id === now); x.head.setAttribute('aria-expanded', String(!x.body.hidden));
    }
  }
  let looking = null, lookAgain = false;
  async function look() {
    if (looking) { lookAgain = true; return looking; }
    clearTimeout(timer); if (!rows) build();
    looking = (async () => {
      do { lookAgain = false; await Promise.all([...rows.values()].map(async (x) => { const [s, t] = await x.r.look().catch(() => ['wacht', 'Dat kan ik nu niet nakijken.']); x.s = s; x.st.textContent = t; })); } while (lookAgain);
    })(); await looking; looking = null;
    const todo = [...rows].filter(([, x]) => x.s === 'doe'), away = [...rows].filter(([, x]) => x.s === 'wacht'); first = todo.length ? todo[0][0] : '';
    $('kkop').textContent = todo.length ? (todo.length === 1 ? 'Nog 1 stap.' : `Nog ${todo.length} stappen. Begin bij de bovenste.`) : away.length ? 'Alles is ingesteld.' : 'Alles werkt.';
    const pc = rows.get('pc').s === 'ok'; if (pc && wasOk === false && !$('kpaneel').hidden) { chosen = null; tell('Gelukt, je pc is verbonden.', ['heelblij']); } wasOk = pc;
    paint(); if (!$('kpaneel').hidden) timer = setTimeout(look, 3000);
  }
  async function open(spoken, row = null) {
    chosen = row; $('kpaneel').hidden = false; await look(); if (!spoken) return;
    const SAY = { brein: 'Je bent niet ingelogd. Tik op de link om in te loggen.', oren: 'Ik mag je microfoon en camera nog niet gebruiken. Tik op Toestaan.', wek: 'Ik ken het adres van je pc nog niet. Tik op Adres invullen.', pc: 'Je pc is nog niet gekoppeld. Typ op je pc: jef-nfc koppel. Vul dan hier de code in.', app: 'Zet mij op je startscherm, dan start ik voortaan vanzelf.', gsm: 'Zet de helderheid van je gsm nog op maximum. Dat kan ik niet zelf.' };
    tell(first ? SAY[first] : rows.get('pc').s === 'ok' ? 'Alles is verbonden.' : 'Alles is ingesteld, maar ik bereik je pc nu niet.', [first ? 'nieuwsgierig' : 'blij']);
  }
  function close() { clearTimeout(timer); $('kpaneel').hidden = true; wolCode = ''; }
  $('kdicht').onclick = close; $('verbind').onclick = () => open();

  // -> 'pc' | 'scherm' | 'dicht' | null
  const match = (t) => { const c = core(t); return !c ? null : ON.test(c) || (window.JefWol && JefWol.wants && JefWol.wants(t)) ? 'pc' : OPEN.test(c) ? 'scherm' : !$('kpaneel').hidden && SHUT.test(c) ? 'dicht' : null; };
  function hear(t) {
    const m = match(t); if (!m) return false;
    if (m === 'pc') wakePc(); else if (m === 'scherm') open(true); else close();
    return true;
  }
  return { match, hear, open, close, wakePc, app };
})();
