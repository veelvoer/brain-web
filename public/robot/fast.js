"use strict";
// Fixed requests that need no thinking: recognised here, then handled exactly like an answer of the brain (same list, same questions, same checks on the PC).
// Only a sentence that is completely one of these counts; everything else goes to the brain.
window.JefFast = (() => {
  const FILL = /^(?:hey|he|hallo|jef|jefke|jeffke|zeg|oke|ok|eens|even|nu|maar|alsjeblieft|alstublieft|aub|graag|voor|mij|me|kan|kun|kunt|wil|je|jij|gij|ge|mijn|m|n|de|het|een|op|pc|computer|laptop)$/;
  const plain = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9%\s.-]/g, ' ').replace(/[.]+(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
  const core = (t) => plain(t).split(' ').filter((w) => !FILL.test(w)).join(' ');
  // the action of the PC -> what you say, without the little words above
  const SAY = {
    pause: /^(?:pauze|pauzeer|(?:pauzeer|stop) (?:muziek|spotify|liedje|nummer|video|filmpje)|(?:zet )?(?:muziek|spotify|liedje|nummer|video|filmpje) (?:pauze|stop|uit|stil)|zet (?:pauze )?(?:muziek|spotify) (?:pauze|uit|stop)|muziek pauzeren)$/,
    play: /^(?:(?:speel|start|hervat) (?:muziek|spotify)(?: verder| af)?|(?:zet )?muziek (?:aan|verder|terug aan)|speel verder|muziek hervatten)$/,
    next: /^(?:(?:speel |zet )?(?:volgend|volgende) (?:nummer|liedje|lied|song|track)(?: aan)?|sla (?:dit )?(?:nummer|liedje|lied) over|skip(?: (?:dit )?(?:nummer|liedje))?)$/,
    previous: /^(?:speel |zet )?(?:vorig|vorige) (?:nummer|liedje|lied|song|track)(?: aan)?$/,
    'volume-up': /^(?:harder|luider|(?:zet |maak )?(?:geluid|volume|muziek) (?:wat |beetje |iets )?(?:harder|luider|omhoog|hoger))$/,
    'volume-down': /^(?:zachter|stiller|(?:zet |maak )?(?:geluid|volume|muziek) (?:wat |beetje |iets )?(?:zachter|stiller|omlaag|lager))$/,
    mute: /^(?:demp|dempen|(?:zet |demp )?geluid (?:uit|dempen|gedempt)|demp geluid)$/,
  };
  // these have "pc" in them, or they would mean something else
  const PC = [
    ['lock', /^(?:(?:kan|kun|wil) (?:je|jij) )?(?:zet |doe |maak )?(?:mijn|m'?n|de) (?:pc|computer|laptop) (?:op slot|dicht)(?: (?:zetten|doen))?$/], ['lock', /^(?:vergrendel|lock) (?:mijn |de )?(?:pc|computer|laptop)$/],
    ['unlock', /^(?:ontgrendel|open|unlock) (?:mijn |de )?(?:pc|computer|laptop)$/], ['unlock', /^(?:doe |maak )(?:mijn |de )(?:pc|computer|laptop) open$/],
    ['suspend', /^(?:zet |doe )?(?:mijn |de )(?:pc|computer|laptop) in slaapstand(?: zetten)?$/],
  ];
  const TIME = /^(?:hoe laat is het|wat is het uur|hoe laat is t|welk uur is het)$/, DAY = /^(?:welke dag is het(?: vandaag)?|de hoeveelste is het(?: vandaag)?|wat is de datum(?: van vandaag)?|welke datum is het(?: vandaag)?)$/;
  // -> { say } | { ids } | { cmd, answer } | null
  function match(text) {
    const p = plain(text).replace(/^(?:hey |he )?(?:jef|jefke|jeffke) /, '').replace(/ (?:alsjeblieft|alstublieft|aub|nu|eens)$/, ''), c = core(text);
    if (TIME.test(p)) { const d = new Date(), m = d.getMinutes(); return { say: `Het is ${d.getHours()} uur${m ? ' ' + m : ''}.` }; }
    if (DAY.test(p)) return { say: `Het is ${new Date().toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long' })}.` };
    if (!JefNet.code || !c) return null;
    const pc = PC.find(([, r]) => r.test(p)); if (pc) return JefActs.find(pc[0]) ? { ids: [pc[0]] } : null;
    for (const id in SAY) if (SAY[id].test(c)) return JefActs.find(id) ? { ids: [id] } : id === 'pause' && JefActs.find('play-pause') ? { ids: ['play-pause'] } : null;
    const own = JefNet.actions.filter((a) => !['lock', 'unlock', 'toggle'].includes(a.id) && core(a.label) === c); if (own.length === 1) return { ids: [own[0].id] };
    const f = JefNet.free; if (!f || !f.box) return null;
    const vol = /^(?:zet )?(?:geluid|volume) (?:naar )?(\d{1,2}|100) ?(?:%|procent)?$/.exec(c); if (vol) return { cmd: `wpctl set-volume @DEFAULT_AUDIO_SINK@ ${+vol[1]}%`, answer: `Het geluid staat op ${+vol[1]} procent.` };
    const app = /^(?:open|start) ([a-z0-9 .+-]{2,40})$/.exec(c); if (!app) return null;
    if (app[1] === 'terminal') return f.term ? { cmd: f.term, answer: 'Ik open een terminal.' } : null;
    const hits = f.apps.filter((a) => [a.toLowerCase(), a.toLowerCase().split('.').pop()].some((n) => n === app[1] || n === app[1].replace(/ /g, '-') || n === app[1].replace(/ /g, '')));
    return hits.length === 1 ? { cmd: hits[0], answer: `Ik open ${app[1][0].toUpperCase() + app[1].slice(1)}.` } : null;
  }
  // Harmless and complete: no need to wait whether more words follow.
  const sure = (text) => { const m = match(text); return !!m && (!!m.say || !!m.cmd || JefActs.plain(m.ids)); };
  return { match, sure };
})();
