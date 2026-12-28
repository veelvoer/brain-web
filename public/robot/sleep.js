'use strict';
// "Ga maar slapen": Jef is really asleep. Microphone off, no speech recognition, no replies, until you tap him. Kept across a reload.
window.JefSleep = (() => {
  const STORE = 'jef-slaapt', TEXT = 'Ik slaap, mijn microfoon is uit. Tik om me wakker te maken.';
  const NAME = '(?:jef|jeff|jefke|jeffke|jefken|sjef|sjefke|chef|chefke|jetske|efkes)';
  const FILL = new RegExp(`^(?:${NAME}|hey|he|hallo|zeg|oke|ok|nu|maar|even|eventjes|eens|hoor|dan|ja|lekker|gerust|alsjeblieft|alstublieft|bedankt|merci)$`);
  const DO = '(?:slapen|weggaan|stoppen met (?:mee)?luisteren)';
  const P = `(?:(?:stop|hou op) met (?:mee)?luisteren|(?:luister niet|niet) meer(?: luisteren)?|ga weg|ga(?: jij)? slapen|ga (?:naar bed|in slaap|in slaapstand)|slaapwel|slaap wel|slaap|welterusten|wel te rusten|goeienacht|goedenacht|(?:je|jij|ge|gij) (?:mag|moogt|moet|kan|kunt) (?:gaan )?${DO}|ik wil dat (?:je|jij) (?:gaat slapen|weggaat|stopt met luisteren))`;
  const RE = new RegExp(`^${P}(?: ${P})*(?: tot (?:morgen|straks|later))?$`);
  const clean = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w && !FILL.test(w)).join(' ');
  const wants = (t) => clean(t) !== 'niet meer' && RE.test(clean(t));
  let on = false; try { on = localStorage.getItem(STORE) === 'ja'; } catch (_) {}
  let going = 0;
  const keep = () => { try { if (on || going) localStorage.setItem(STORE, 'ja'); else localStorage.removeItem(STORE); } catch (_) {} };
  function micOff() { if (rec) { rec.onend = rec.onresult = null; rec.abort(); rec = null; } }
  function down() {
    clearTimeout(going); going = 0; on = true; keep(); micOff(); noticeId++; hush(); afterTalk = null;
    state = 'idle'; say(TEXT); JefBody.play(['slaperig']);
  }
  function hear(text) {
    if (!wants(text)) return false;
    if (card) cardStop('', null, true);
    cmdStop = true; JefUnlock.cancel(); if (answerYes) answerYes(false);
    going = setTimeout(down, 8000); keep();   // whatever happens to the voice, he goes to sleep
    afterTalk = down; notice('Oké, slaapwel. Tik op mij als je me nodig hebt.', ['slaperig'], true);
    return true;
  }
  function wake() {
    if (!on) return false;
    on = false; keep(); shown = ''; paused = false; say('');
    if (!running) $('go').onclick(); else { state = 'idle'; notice('Ik ben weer wakker.', ['blij'], true); }
    return true;
  }
  function face(f) { f.look = null; f.talk = 0; if (f.name !== 'slaap') { f.set('slaperig'); f.name = 'slaap'; f.goal = { ...f.goal, eh: 0.05, lid: 0, tilt: 0 }; } }
  function note(text) { say(text); setTimeout(() => { if (on) say(TEXT); }, 5000); }
  function boot() { if (on) { $('start').hidden = true; say(TEXT); } }
  return { hear, wants, wake, face, note, boot, get on() { return on; } };
})();
