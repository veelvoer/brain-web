'use strict';
// Turns the PC on by voice. In the Android app the phone itself sends the signal over the Wi-Fi at home (app.js). Otherwise, and from elsewhere, through the small ESP32 at home (see wol.js on the server; pairing: wol.html).
//   JefWol.wake()    -> { ok, text, result }   result: ok | aan | adres | wifi | geen | offline | stil | fout | login | weg | druk. Never rejects; text is Dutch, ready to speak.
//   JefWol.status()  -> { ok, text, paired, online }
//   JefWol.awake(ms) -> true as soon as the PC itself answers (it is on and signed in), false after ms
//   JefWol.wants(t)  -> true when a spoken sentence asks to turn the PC on
window.JefWol = (() => {
  const TEXT = {
    ok: 'Het weksignaal is verstuurd. Geef je pc even om op te starten.',
    aan: 'Je pc staat al aan.',
    geen: 'Het wekkastje is nog niet gekoppeld.',
    offline: 'Het wekkastje thuis is niet bereikbaar. Zit het in het stopcontact en werkt je wifi?',
    stil: 'Het wekkastje antwoordde niet, dus ik weet niet of je pc wakker wordt.',
    fout: 'Het wekkastje kon het signaal niet versturen. Probeer het nog eens.',
    login: 'Je bent niet meer ingelogd. Log opnieuw in op je brain.',
    weg: 'Ik kan de server niet bereiken. Kijk je internet na.',
    adres: 'Ik ken het adres van je pc nog niet. Tik op Adres invullen.',
    wifi: 'Je gsm zit niet op je wifi thuis. Daarom kan ik je pc niet wekken.',
    druk: 'Dat is te vaak na elkaar. Wacht een minuutje.',
  };
  const say = (result) => ({ ok: result === 'ok' || result === 'aan', text: result === 'zelf' ? 'Ik kon het signaal niet versturen. Kijk je wifi na.' : TEXT[result] || TEXT.fout, result });
  async function post(body, ms) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms);
    try {
      const r = await fetch('/api/wol', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'brain' }, body: JSON.stringify(body), signal: stop.signal });
      if (r.status === 401) return { error: 'login' };
      if (r.status === 429) return { error: 'druk' };
      return r.ok ? await r.json() : { error: 'weg' };
    } catch (_) { return { error: 'weg' }; } finally { clearTimeout(timer); }
  }
  const pcOn = () => !!(window.JefNet && JefNet.online);
  async function wake() {
    if (pcOn()) return say('aan');
    const own = window.JefNative ? await JefNative.wake() : '';
    if (own === 'ok') return say('ok');
    const a = await post({ t: 'wek' }, 26000), r = a.error || a.uitslag;
    return say(own && r !== 'ok' && r !== 'aan' ? (own === 'fout' ? 'zelf' : own) : r);   // no box either: say what the phone itself is missing
  }
  async function status() {
    const a = await post({ t: 'status' }, 8000);
    if (a.error) return { ...say(a.error), paired: null, online: false, code: false };
    return { ok: a.online, paired: a.gekoppeld, online: a.online, code: a.code, text: !a.gekoppeld ? TEXT.geen : a.online ? 'Het wekkastje staat klaar.' : TEXT.offline };
  }
  async function awake(ms = 120000) {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) if (pcOn()) return true;
    return pcOn();
  }
  const PC = "(?:mijn |mijne |m'n |de )?(?:pc|computer|desktop)", FILL = '(?: (?:eens|even|maar|nu|al|terug|weer|alsjeblieft))*';
  const START = "(?:(?:hey |hé |hee )?jef(?:ke)?,? )?(?:(?:kan|kun|wil|zou) (?:je|jij|ge|gij) )?";
  const ASKS = [
    `(?:zet|doe|start|maak) ${PC}${FILL} (?:aan|op|wakker)${FILL}`,
    `(?:wek|start) ${PC}${FILL}`,
    `${PC}${FILL} (?:aan ?zetten|aan ?doen|op ?starten|starten|wakker maken|wekken)${FILL}`,
    `${PC} aan`,
  ].map((a) => new RegExp(`^${START}${a}$`));
  const wants = (t) => { const s = String(t || '').toLowerCase().replace(/[’`]/g, "'").replace(/[.!?]/g, '').replace(/\s+/g, ' ').trim(); return ASKS.some((a) => a.test(s)); };
  return { wake, status, awake, wants, code: () => post({ t: 'code' }, 8000), forget: () => post({ t: 'vergeet' }, 8000), TEXT };
})();
