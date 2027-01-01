'use strict';
// The page where the ESP32 that wakes the PC gets paired (one code) and tried out.
(() => {
  const $ = (id) => document.getElementById(id);
  let coding = false, busy = false;
  async function look() {
    const s = await JefWol.status();
    $('login').hidden = s.result !== 'login';
    if (coding && s.paired !== null && !s.code) coding = false;   // used (or too old): done
    if (!busy) $('stand').textContent = coding ? 'Wachten op het kastje…' : s.text;
    if (s.paired === null) return;
    $('codebox').hidden = !coding;
    $('wek').hidden = !s.paired || coding;
    $('koppel').hidden = coding;
    $('koppel').textContent = s.paired ? 'Ander kastje koppelen' : 'Toon koppelcode';
    $('koppel').className = s.paired ? 'stil' : '';
    $('weg').hidden = !s.paired || coding;
  }
  $('koppel').onclick = async () => {
    const a = await JefWol.code();
    if (a.error) { $('stand').textContent = JefWol.TEXT[a.error]; return; }
    $('code').textContent = a.code; coding = true; look();
  };
  $('wek').onclick = async () => {
    busy = true; $('wek').disabled = true; $('stand').textContent = 'Ik wek je pc…';
    $('stand').textContent = (await JefWol.wake()).text;
    $('wek').disabled = false; setTimeout(() => { busy = false; }, 8000);
  };
  let sure = 0;
  $('weg').onclick = async () => {
    if (Date.now() > sure) { sure = Date.now() + 5000; $('weg').textContent = 'Zeker? Tik nog eens'; setTimeout(() => { $('weg').textContent = 'Vergeet het wekkastje'; }, 5000); return; }
    sure = 0; await JefWol.forget(); look();
  };
  look(); setInterval(() => { if (document.visibilityState === 'visible') look(); }, 4000);
})();
