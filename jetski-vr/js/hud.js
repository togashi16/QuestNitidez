// HUD holografico sobre el tablero (como en la imagen): velocidad, turbo, vuelta, posicion y minimapa.
import * as THREE from 'three';

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

const CYAN = '#5fe3ff';
const FONT = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';

function panelMesh(w, h, cw, ch) {
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.renderOrder = 20;
  return { c, g: c.getContext('2d'), tex, mesh };
}

export function createHUD(track) {
  const main = panelMesh(0.62, 0.188, 1024, 310);
  main.mesh.position.set(0, 1.33, -0.9);
  main.mesh.rotation.x = -0.1;
  const msg = panelMesh(1.6, 0.4, 1024, 256);
  msg.mesh.position.set(0, 2.15, -2.6);
  msg.mesh.rotation.x = 0.02;
  msg.mesh.visible = false;
  const board = panelMesh(1.3, 0.95, 1024, 750);
  board.mesh.position.set(0, 2.0, -2.3);
  board.mesh.visible = false;

  // minimapa precalculado
  const b = track.bounds;
  const mm = { x: 832, y: 50, w: 160, h: 210 };
  const sc = Math.min(mm.w / (b.maxX - b.minX), mm.h / (b.maxZ - b.minZ)) * 0.86;
  const ox = mm.x + mm.w / 2 - ((b.minX + b.maxX) / 2) * sc;
  const oz = mm.y + mm.h / 2 - ((b.minZ + b.maxZ) / 2) * sc;
  const mx = (x) => ox + x * sc, mz = (z) => oz + z * sc;

  let last = '';
  function draw(s) {
    const key = [Math.round(s.mph), Math.round(s.turbo * 20), s.lap, s.laps, s.pos, s.total, Math.floor(s.time * 10), s.turboOn, s.mode,
      ...s.dots.map((d) => Math.round(d.x / 6) + ',' + Math.round(d.z / 6))].join('|');
    if (key === last) return;
    last = key;
    const g = main.g, W = 1024, H = 310;
    g.clearRect(0, 0, W, H);
    // panel
    const grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, 'rgba(40,190,255,0.30)');
    grd.addColorStop(1, 'rgba(10,90,160,0.16)');
    rr(g, 8, 8, W - 16, H - 16, 46);
    g.fillStyle = grd;
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(120,235,255,0.95)';
    g.shadowColor = CYAN;
    g.shadowBlur = 18;
    g.stroke();
    g.shadowBlur = 0;
    // divisores
    g.strokeStyle = 'rgba(120,235,255,0.5)';
    g.lineWidth = 3;
    for (const x of [372, 648]) { g.beginPath(); g.moveTo(x, 40); g.lineTo(x, H - 40); g.stroke(); }

    g.fillStyle = '#e9fbff';
    g.shadowColor = CYAN;
    g.shadowBlur = 12;
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.font = `700 40px ${FONT}`;
    g.fillText('VELOCIDAD', 46, 82);
    g.font = `800 128px ${FONT}`;
    const sp = String(Math.round(s.mph));
    g.fillText(sp, 40, 236);
    const spW = g.measureText(sp).width;
    g.font = `700 40px ${FONT}`;
    g.fillText('MPH', 40 + spW + 14, 236);

    // turbo, posicion y tiempo
    g.textAlign = 'center';
    g.font = `700 34px ${FONT}`;
    g.fillText(s.turboOn ? '¡TURBO!' : 'TURBO', 510, 82);
    const segs = 10;
    for (let i = 0; i < segs; i++) {
      const on = s.turbo * segs > i + 0.25;
      g.fillStyle = on ? (s.turboOn ? '#ffe36b' : '#6ff0ff') : 'rgba(120,200,255,0.22)';
      rr(g, 392 + i * 24, 108, 17, 56, 5);
      g.fill();
    }
    g.fillStyle = '#e9fbff';
    g.font = `800 44px ${FONT}`;
    if (s.mode === 'race') g.fillText(`${s.pos}º / ${s.total}`, 510, 228);
    g.font = `600 32px ${FONT}`;
    if (s.mode === 'race') g.fillText(fmtTime(s.time), 510, 272);

    // vuelta
    g.textAlign = 'left';
    if (s.mode === 'race') {
      g.font = `700 36px ${FONT}`;
      g.fillText('VUELTA', 676, 110);
      g.font = `800 86px ${FONT}`;
      g.fillText(`${Math.max(1, Math.min(s.lap, s.laps))}/${s.laps}`, 670, 214);
    } else {
      g.font = `700 34px ${FONT}`;
      g.fillText('PASEO', 676, 140);
      g.fillText('LIBRE', 676, 184);
    }
    // minimapa
    g.shadowBlur = 8;
    g.strokeStyle = 'rgba(160,240,255,0.9)';
    g.lineWidth = 6;
    g.beginPath();
    for (let i = 0; i <= track.N; i += 4) {
      const k = i % track.N;
      const x = mx(track.px[k]), y = mz(track.pz[k]);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.stroke();
    for (const d of s.dots) {
      g.fillStyle = d.player ? '#ffffff' : d.color;
      g.beginPath();
      g.arc(mx(d.x), mz(d.z), d.player ? 11 : 7, 0, Math.PI * 2);
      g.fill();
      if (d.player) { g.strokeStyle = CYAN; g.lineWidth = 4; g.stroke(); }
    }
    g.shadowBlur = 0;
    main.tex.needsUpdate = true;
  }

  let msgTimer = 0;
  function message(text, sub = '', dur = 2, color = '#ffffff') {
    const g = msg.g;
    g.clearRect(0, 0, 1024, 256);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,30,60,0.9)';
    g.shadowBlur = 24;
    g.fillStyle = color;
    g.font = `900 ${text.length > 12 ? 92 : 140}px ${FONT}`;
    g.fillText(text, 512, sub ? 105 : 128);
    if (sub) {
      g.font = `700 50px ${FONT}`;
      g.fillStyle = '#e9fbff';
      g.fillText(sub, 512, 206);
    }
    msg.tex.needsUpdate = true;
    msg.mesh.visible = true;
    msgTimer = dur;
  }

  function showBoard(title, lines, foot) {
    const g = board.g, W = 1024, H = 750;
    g.clearRect(0, 0, W, H);
    rr(g, 10, 10, W - 20, H - 20, 40);
    g.fillStyle = 'rgba(4,30,52,0.82)';
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(120,235,255,0.95)';
    g.stroke();
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.font = `900 76px ${FONT}`;
    g.fillText(title, W / 2, 110);
    g.font = `600 42px ${FONT}`;
    g.textAlign = 'left';
    lines.forEach((l, i) => {
      g.fillStyle = l.hi ? '#7ff0ff' : '#e9fbff';
      g.fillText(l.text, 80, 200 + i * 62);
      if (l.right) { g.textAlign = 'right'; g.fillText(l.right, W - 80, 200 + i * 62); g.textAlign = 'left'; }
    });
    if (foot) {
      g.textAlign = 'center';
      g.fillStyle = '#ffe36b';
      g.font = `700 38px ${FONT}`;
      foot.split('\n').forEach((f, i) => g.fillText(f, W / 2, H - 90 + i * 48));
    }
    board.tex.needsUpdate = true;
    board.mesh.visible = true;
  }

  function update(dt) {
    if (msgTimer > 0) {
      msgTimer -= dt;
      if (msgTimer <= 0) msg.mesh.visible = false;
    }
  }

  return {
    main: main.mesh, msg: msg.mesh, board: board.mesh,
    draw, message, showBoard, hideBoard: () => (board.mesh.visible = false), update,
    hideMessage: () => { msg.mesh.visible = false; msgTimer = 0; },
  };
}

export function fmtTime(t) {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
