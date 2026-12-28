'use strict';
// Jef's body: turns his mood into movement and follows your face, over Bluetooth to the lamp (firmware codes "B pan tilt").
window.JefBody = (() => {
  const SERVICE = '7a1e0001-5b0c-4d53-9c1e-3f0b5a7c1000', CMD = '7a1e0002-5b0c-4d53-9c1e-3f0b5a7c1000', EVT = '7a1e0003-5b0c-4d53-9c1e-3f0b5a7c1000';
  // Each gesture is a list of [pan, tilt, milliseconds], relative to where he is looking. + pan = right, + tilt = up.
  const ja = [[0, -12, 220], [0, 8, 220], [0, -12, 220], [0, 0, 250]], nee = [[-18, 0, 240], [18, 0, 320], [-14, 0, 300], [0, 0, 250]];
  const G = {
    ja, nee, links: [[-45, 0, 1800]], rechts: [[45, 0, 1800]], omhoog: [[0, 25, 1800]], omlaag: [[0, -25, 1800]],
    dans: [[-25, 8, 300], [25, -8, 300], [-25, 8, 300], [25, -8, 300], [0, 12, 300], [0, 0, 300]],
    blij: [[0, 12, 250], [0, -4, 220], [0, 8, 250]], heelblij: [[-15, 14, 250], [15, 14, 250], [0, 10, 300]], lachen: [[0, 12, 160], [0, 0, 160], [0, 12, 160], [0, 0, 160], [0, 10, 200]],
    enthousiast: [[0, 18, 200], [-20, 10, 220], [20, 10, 260], [0, 8, 300]], trots: [[0, 20, 1500]], verliefd: [[12, 8, 700], [-12, 8, 900]], dankbaar: ja, schattig: [[14, 6, 1200]],
    verrast: [[0, 22, 900]], geschokt: [[0, 28, 300], [0, 18, 900]], verdrietig: [[0, -26, 2500]], huilen: [[0, -28, 500], [-6, -24, 400], [6, -28, 400], [0, -26, 1500]],
    teleurgesteld: [[-20, -20, 1800]], medelevend: [[10, -10, 2000]], boos: [[0, -12, 250], [-10, -12, 150], [10, -12, 150], [-10, -12, 150], [0, -10, 600]], geirriteerd: [[-25, 6, 1200]],
    bang: [[-22, -12, 150], [-18, -14, 150], [-24, -12, 150], [-20, -14, 900]], nerveus: [[-15, 0, 250], [15, 0, 250], [-10, -5, 250], [10, -5, 250]], verlegen: [[-30, -20, 1800]],
    denken: [[-18, 18, 1500]], verward: [[20, -8, 700], [-20, 8, 900]], nieuwsgierig: [[14, 14, 1200]], ondeugend: [[-20, -8, 500], [20, -8, 700]], knipoog: [[10, -8, 500]], sceptisch: [[22, -10, 1400]],
    serieus: [[0, -4, 800]], cool: [[25, 8, 1400]], moe: [[0, -20, 2500]], slaperig: [[0, -28, 4000]], saai: [[35, -6, 1800]], luistert: [[0, 6, 600]], opgelucht: [[0, 14, 600], [0, -8, 1200]],
  };
  const names = ['ja', 'nee', 'links', 'rechts', 'omhoog', 'omlaag', 'dans'];   // movement only, no face
  const clamp = (v, m) => Math.max(-m, Math.min(m, v));
  let cmd = null, onEvent = () => {}, held = false, busy = false, last = '', base = { h: 0, k: 0 }, queue = [], until = 0;
  let linked = null;   // the lamp we keep connected
  async function connect() {
    if (cmd) return;
    await use(await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] }));
  }
  // Without a tap: only a lamp chosen before, and only if Chrome remembers it (chrome://flags, new permissions backend).
  async function auto() {
    if (cmd || linked || !navigator.bluetooth.getDevices) return !!cmd;
    const dev = (await navigator.bluetooth.getDevices())[0];
    if (!dev) return false;
    await use(dev).catch(() => {});
    return !!cmd;
  }
  let timer = 0;
  async function use(dev) {
    const join = async () => {
      const service = await (await dev.gatt.connect()).getPrimaryService(SERVICE), c = await service.getCharacteristic(CMD);
      try {   // messages from the lamp; without them he can still move
        const evt = await service.getCharacteristic(EVT);
        evt.oncharacteristicvaluechanged = (e) => onEvent(new TextDecoder().decode(e.target.value).trim());
        await evt.startNotifications();
      } catch (_) {}
      last = ''; cmd = c;
    };
    // keep trying until the lamp is back (switched off, out of range, restarted)
    const again = () => { clearTimeout(timer); timer = setTimeout(() => join().catch(again), 3000); };
    if (linked !== dev) { linked = dev; dev.addEventListener('gattserverdisconnected', () => { cmd = null; onEvent('WEG'); again(); }); }
    await join().catch((e) => { again(); throw e; });
  }
  // One command outside the movements (waits for a movement command that is still being sent).
  async function send(line) {
    while (busy) await new Promise((r) => setTimeout(r, 20));
    if (!cmd) throw new Error('not connected');
    busy = true;
    try { await cmd.writeValueWithResponse(new TextEncoder().encode(line)); } finally { busy = false; }
  }
  // Keep still: the card reader only works well while nothing moves.
  function hold(on) { held = on; queue = []; cur = null; until = 0; }
  // moods: names from the answer; they play one after the other.
  function play(moods) { queue = (moods || []).flatMap((m) => G[m] || []); until = 0; }
  let cur = null, at = [0, 0];
  // How long the servos need for a move (firmware limits: speed and acceleration), so no gesture gets cut off.
  const travel = (d, v, a) => 1000 * (d < v * v / a ? 2 * Math.sqrt(d / a) : d / v + v / a);
  // Called often. face = {x, y} in -1..1 (or null); the camera sits on the head, so following is a small correction each step.
  function step(face, now = performance.now()) {
    if (held) return last;
    if (now >= until) {
      cur = queue.shift() || null;
      if (cur) {
        const to = [clamp(base.h + cur[0], 60), clamp(base.k + cur[1], 30)];
        until = now + Math.max(cur[2], travel(Math.abs(to[0] - at[0]), 90, 180) + 60, travel(Math.abs(to[1] - at[1]), 60, 120) + 60);
        at = to;
      }
      else if (face) {
        if (Math.abs(face.x) > 0.15) base.h = clamp(base.h + face.x * 2.5, 60);
        if (Math.abs(face.y) > 0.15) base.k = clamp(base.k - face.y * 1.8, 30);
      }
    }
    const h = Math.round(clamp(base.h + (cur ? cur[0] : 0), 60)), k = Math.round(clamp(base.k + (cur ? cur[1] : 0), 30)), line = `B${h} ${k}`;
    if (!cur) at = [h, k];
    if (!cmd || busy || line === last) return line;
    busy = true;
    cmd.writeValueWithResponse(new TextEncoder().encode(line)).then(() => { last = line; }, () => {}).finally(() => { busy = false; });
    return line;
  }
  return { connect, auto, send, hold, set onEvent(f) { onEvent = f; }, play, step, names, gestures: G, get connected() { return !!cmd; } };
})();
