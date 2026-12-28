'use strict';
// Jef looks: one small picture from the camera that is already open, only when you ask for it ("wat zie je", "wat hou ik vast", "lees dit").
// It goes to the brain once and is not kept anywhere. The red badge shows the exact picture that is sent.
window.JefVision = (() => {
  const MAX_SIDE = 1024, MAX_TEXT = 380000;
  const END = '( (nu|hier|daar|eens|even|allemaal|precies|eigenlijk|dan|nog|jef|jefke|voor|je|mij|me|op|in|door|met|de|het|mijn|deze|dit|camera|foto|beeld|hand|handen|vast|heb|hou|houd|wat|ik|iets|ding|aub|alsjeblieft))*$';
  const IT = '(dit|deze|hier|hierop|(wat )?(er )?(hier(op)?|op (dit|deze)) (staat|geschreven staat)|wat (er )?hier(op)? staat|wat ik (hier )?(vast ?(heb|hou|houd)|heb|toon|laat zien|(hou|houd) vast)|(het|de|deze|dit) (tekst|briefje|blad|papier|etiket|label|doos|verpakking|bordje|scherm))';
  const ASKS = [
    `wat (zie|ziet) (je|jij|ge|gij)${END}`,
    `(kan|kun|kunt) (je|jij|ge) (mij|me|dit|deze|zien wat)( |$)(.* )?(zien|vast ?heb|vast ?hou|vast ?houd|lezen|voorlezen|herkennen)?${END}`,
    `(zie|herken) (je|jij|ge) (mij|me|dit|deze|wat ik)${END}`,
    `wat (heb|hou|houd|houdt|toon) ik( (hier|nu|dan|eigenlijk|precies))* (vast|omhoog|in mijn (hand|handen)|voor (de|je) (camera|ogen|neus)|aan)${END}`,
    `(wat (je|ge) (nu |hier )?ziet|wat ik (hier |nu )?(vast ?(heb|hou|houd)|in mijn (hand|handen) heb)|wat (dit|hier) is)${END}`,
    `wat is (dit|dat hier)${END}`, `wat (is|zijn) (dit|deze) voor (iets|ding|dingen)${END}`,
    `wat staat (er )?(hier|hierop|op (dit|deze|het|de) (briefje|blad|papier|etiket|label|doos|verpakking|kaartje|bordje|tekst|scherm))( (geschreven|op))?${END}`,
    `(lees|vertaal)( (eens|even|jij|mij|me|voor|nu))* ${IT}( voor)?${END}`,
    `(welke|wat voor) kleur (heeft|is|hebben|zijn) (dit|deze|mijn (trui|shirt|t-shirt|hemd|broek|jas|pet|muts|haar))${END}`,
    `(kijk|bekijk)( (eens|even|nu|jij))* (hier( naar)?|(naar )?(dit|deze|mij|wat ik)|rond|door de camera)${END}`,
    `(maak|neem|trek)( (eens|even))* een foto${END}`,
  ].map((s) => new RegExp('^' + s));
  const LEAD = /^(?:(?:hey|hé|hee|hallo|dag|jef|jefke|zeg|oké|oke|en|maar|dus|nu|eens|vertel|zeg eens|vertel eens|kijk eens)\s+)+/;
  const wants = (text) => {
    const t = text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim(), short = t.replace(LEAD, '');
    return ASKS.some((r) => r.test(t) || r.test(short));
  };

  const badge = document.createElement('div'), label = document.createElement('span');
  badge.id = 'kijk'; badge.hidden = true; badge.setAttribute('role', 'status'); badge.append(label); document.body.append(badge);
  let pic = null;
  const done = () => { badge.hidden = true; if (pic) { pic.width = pic.height = 0; pic.remove(); pic = null; } };
  const wait = (ms) => new Promise((f) => setTimeout(f, ms));
  async function until(f, ms) { const end = performance.now() + ms; while (!f() && performance.now() < end) await wait(60); return f(); }

  // open(): makes sure the shared camera runs; stream(): that camera, or null
  async function shot(open, video, stream) {
    done(); label.textContent = '\u25CF Ik kijk door de camera…'; badge.hidden = false;
    let track = null, sharper = false;
    try {
      await open();
      const s = stream(); track = s && s.getVideoTracks()[0];
      if (!track || !await until(() => track.readyState === 'live' && !track.muted && video.videoWidth && video.readyState >= 2, 3000)) throw new Error('no picture');
      if (Math.max(video.videoWidth, video.videoHeight) < 1000) {   // the same camera, sharper for a moment: small text needs it
        sharper = true;
        const ok = await Promise.race([track.applyConstraints({ facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }).then(() => true, () => false), wait(2000)]);
        if (ok && await until(() => Math.max(video.videoWidth, video.videoHeight) >= 1000, 1200)) await wait(350);   // light settles
      }
      const k = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
      pic = document.createElement('canvas'); pic.width = Math.round(video.videoWidth * k); pic.height = Math.round(video.videoHeight * k);
      pic.getContext('2d').drawImage(video, 0, 0, pic.width, pic.height);
      let data = '';
      for (const q of [0.8, 0.6, 0.4]) { data = pic.toDataURL('image/jpeg', q).split(',')[1] || ''; if (data.length < MAX_TEXT) break; }
      if (!data || data.length >= MAX_TEXT) throw new Error('too big');
      badge.prepend(pic); label.textContent = '\u25CF 1 foto verstuurd';
      return data;
    } catch (_) { done(); return null; }
    finally { if (sharper && track.readyState === 'live' && !JefCam.on) track.applyConstraints({ facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }).catch(() => {}); }
  }
  return { wants, shot, done };
})();
