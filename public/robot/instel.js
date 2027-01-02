'use strict';
// Instellingen: one screen in the menu (hold the face). Every value is kept in this browser and takes effect at once.
// sleep.js reads jef-gevoelig and jef-wekwoord itself; robot.js reads the others through JefInstel.
window.JefInstel = (() => {
  const KEY = { gevoelig: 'jef-gevoelig', wekwoord: 'jef-wekwoord', volume: 'jef-volume', helder: 'jef-helder', volg: 'jef-volg', piep: 'jef-piep' };
  const DEF = { gevoelig: '50', wekwoord: 'aan', volume: '100', helder: '100', volg: '6', piep: 'aan' };
  const get = (k) => { try { const v = localStorage.getItem(KEY[k]); return v === null ? DEF[k] : v; } catch (_) { return DEF[k]; } };
  const set = (k, v) => { try { localStorage.setItem(KEY[k], String(v)); } catch (_) {} dispatchEvent(new Event('jef-instellingen')); };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const api = {
    get: get, set: set,
    volume: () => clamp(+get('volume'), 0, 100) / 100,          // voice volume, 0..1
    follow: () => clamp(+get('volg'), 3, 15) * 1000,            // ms he keeps listening after an answer
    beepOn: () => get('piep') !== 'uit',
    wakeOn: () => get('wekwoord') !== 'uit',
    dimOpacity: () => (100 - clamp(+get('helder'), 0, 100)) / 100 * 0.9,   // only while he sleeps
  };
  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v); for (const c of kids) n.append(c); return n; };
  const row = (label, input, out) => el('label', { class: 'irij' }, el('span', {}, label), input, ...(out ? [out] : []));
  function range(k, min, max, step, unit) {
    const out = el('output', { class: 'waarde' }, get(k) + (unit || ''));
    const r = el('input', { type: 'range', min, max, step, value: get(k), 'aria-label': 'waarde' });
    r.addEventListener('input', () => { out.textContent = r.value + (unit || ''); set(k, r.value); });
    return { r, out };
  }
  function toggle(k, labelOn, labelOff) {
    const b = el('button', { type: 'button', role: 'switch', class: 'schakel' });
    const paint = () => { const on = k === 'wekwoord' ? api.wakeOn() : api.beepOn(); b.textContent = on ? labelOn : labelOff; b.setAttribute('aria-checked', String(on)); };
    b.addEventListener('click', () => { set(k, (k === 'wekwoord' ? api.wakeOn() : api.beepOn()) ? 'uit' : 'aan'); paint(); });
    paint(); return b;
  }
  function build() {
    const p = $('instel'); if (!p) return;
    const sens = range('gevoelig', 0, 100, 1, ''), vol = range('volume', 0, 100, 5, ' %'), hel = range('helder', 0, 100, 5, ' %'), volg = range('volg', 3, 15, 1, ' s');
    const apk = el('a', { class: 'btn wide', href: '/app/Jefke.apk?v=1.1', download: 'Jefke.apk' }, icon('download'), ' App downloaden');
    const close = el('button', { type: 'button', id: 'instelsluit', 'aria-label': 'Sluit' }, icon('x'));
    close.addEventListener('click', () => { p.hidden = true; });
    p.append(
      el('div', { class: 'kop' }, el('h2', {}, 'Instellingen'), close),
      row('Gevoelig voor “hey Jefke”', sens.r, sens.out), el('p', { class: 'klein' }, 'Hoger = hij hoort je sneller, maar ook per ongeluk.'),
      row('Wekwoord “hey Jefke”', toggle('wekwoord', 'Aan', 'Uit')),
      row('Stemvolume', vol.r, vol.out),
      row('Helderheid als hij slaapt', hel.r, hel.out),
      row('Blijft luisteren na een antwoord', volg.r, volg.out),
      row('Piepje bij het luisteren', toggle('piep', 'Aan', 'Uit')),
      apk,
    );
  }
  // icons: same Lucide files as the menu
  function icon(name) { return el('img', { src: 'icons/' + name + '.svg', alt: '', width: 20, height: 20, class: 'ico' }); }
  const dim = el('div', { id: 'dimlaag', 'aria-hidden': 'true' });
  function dimTick() { if (!dim.isConnected) return; dim.style.opacity = (window.JefSleep && JefSleep.on) ? String(api.dimOpacity()) : '0'; }
  function start() {
    document.body.append(dim); build();
    const b = $('instelknop'); if (b) b.addEventListener('click', () => { $('menu').hidden = true; $('instel').hidden = false; });
    setInterval(dimTick, 400);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  return api;
})();
