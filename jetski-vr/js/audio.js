// Sonido sintetizado con WebAudio: motor del jugador, rivales con sonido 3D, agua, viento y pitidos.
export function createAudio() {
  let ctx = null, master, eng, rivals = [], water, wind, muted = false;

  function noiseBuffer(c) {
    const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      last = last * 0.96 + w * 0.04;
      d[i] = w * 0.6 + last * 2.5;
    }
    return b;
  }

  function engineVoice(c, out, base) {
    const o1 = c.createOscillator(), o2 = c.createOscillator();
    o1.type = 'sawtooth'; o2.type = 'square';
    const f = c.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 3;
    const g = c.createGain(); g.gain.value = 0;
    const g2 = c.createGain(); g2.gain.value = 0.35;
    o1.connect(f); o2.connect(g2).connect(f); f.connect(g).connect(out);
    o1.frequency.value = base; o2.frequency.value = base * 0.5;
    o1.start(); o2.start();
    return { o1, o2, f, g };
  }

  function init() {
    if (ctx) { ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
    eng = engineVoice(ctx, master, 60);
    const nb = noiseBuffer(ctx);
    const mk = (type, freq, q) => {
      const s = ctx.createBufferSource(); s.buffer = nb; s.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      s.connect(f).connect(g).connect(master); s.start();
      return { f, g };
    };
    water = mk('bandpass', 1400, 0.6);
    wind = mk('highpass', 2500, 0.4);
    for (let i = 0; i < 5; i++) {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = 6; p.rolloffFactor = 1.3; p.maxDistance = 400;
      p.connect(master);
      rivals.push({ v: engineVoice(ctx, p, 70 + i * 6), p });
    }
  }

  function t() { return ctx.currentTime; }

  function update(player, others, listener, active) {
    if (!ctx) return;
    const now = t();
    const sp = player.speed;
    const rpm = active ? 55 + sp * 2.4 + player.throttle * 38 + (player.turboOn ? 25 : 0) + (player.inWater ? 0 : 30) : 0;
    eng.o1.frequency.setTargetAtTime(Math.max(30, rpm), now, 0.06);
    eng.o2.frequency.setTargetAtTime(Math.max(15, rpm * 0.5), now, 0.06);
    eng.f.frequency.setTargetAtTime(500 + player.throttle * 1800 + sp * 20, now, 0.08);
    eng.g.gain.setTargetAtTime(active ? 0.06 + player.throttle * 0.12 : 0, now, 0.1);
    water.g.gain.setTargetAtTime(active && player.inWater ? Math.min(0.35, sp * 0.012) : 0, now, 0.1);
    water.f.frequency.setTargetAtTime(900 + sp * 25, now, 0.1);
    wind.g.gain.setTargetAtTime(active ? Math.min(0.18, sp * sp * 0.00008) : 0, now, 0.2);
    // oyente
    const L = ctx.listener;
    if (L.positionX) {
      L.positionX.value = listener.x; L.positionY.value = listener.y; L.positionZ.value = listener.z;
      L.forwardX.value = listener.fx; L.forwardY.value = 0; L.forwardZ.value = listener.fz;
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else if (L.setPosition) {
      L.setPosition(listener.x, listener.y, listener.z);
      L.setOrientation(listener.fx, 0, listener.fz, 0, 1, 0);
    }
    rivals.forEach((r, i) => {
      const c = others[i];
      if (!c) { r.v.g.gain.value = 0; return; }
      if (r.p.positionX) { r.p.positionX.value = c.x; r.p.positionY.value = c.y + 0.5; r.p.positionZ.value = c.z; }
      else r.p.setPosition(c.x, c.y + 0.5, c.z);
      const f = 60 + c.speed * 2.3 + c.throttle * 30;
      r.v.o1.frequency.setTargetAtTime(f, now, 0.1);
      r.v.o2.frequency.setTargetAtTime(f * 0.5, now, 0.1);
      r.v.f.frequency.setTargetAtTime(400 + c.throttle * 1400, now, 0.1);
      r.v.g.gain.setTargetAtTime(active ? 0.05 + c.throttle * 0.07 : 0, now, 0.15);
    });
  }

  function beep(freq = 660, dur = 0.18, vol = 0.25) {
    if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t());
    g.gain.exponentialRampToValueAtTime(0.001, t() + dur);
    o.connect(g).connect(master);
    o.start(); o.stop(t() + dur + 0.02);
  }

  function splash(power = 1) {
    if (!ctx) return;
    const s = ctx.createBufferSource();
    s.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1200;
    const g = ctx.createGain();
    const v = Math.min(0.6, 0.15 + power * 0.08);
    g.gain.setValueAtTime(v, t());
    g.gain.exponentialRampToValueAtTime(0.001, t() + 0.6);
    s.connect(f).connect(g).connect(master);
    s.start(); s.stop(t() + 0.7);
  }

  function setMuted(m) {
    muted = m;
    if (master) master.gain.value = m ? 0 : 0.55;
  }

  return { init, update, beep, splash, setMuted, get muted() { return muted; } };
}
