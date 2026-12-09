// Controles: teclado, pantalla tactil, mando (Gamepad API) y mandos de Meta Quest (WebXR).
import { clamp } from './util.js';

const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);

export function createInput() {
  const keys = new Set();
  const edges = new Set();
  const touch = { left: false, right: false, gas: false, brake: false, turbo: false };
  const prevXR = new Map();
  const prevPad = [];

  addEventListener('keydown', (e) => {
    if (e.repeat) { if (GAME_KEYS.has(e.code)) e.preventDefault(); return; }
    keys.add(e.code);
    edges.add(e.code);
    if (GAME_KEYS.has(e.code)) e.preventDefault();
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  function bindTouch(el, prop) {
    const on = (e) => { e.preventDefault(); touch[prop] = true; el.classList.add('on'); };
    const off = (e) => { e.preventDefault(); touch[prop] = false; el.classList.remove('on'); };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
  }

  // xrSources: session.inputSources (o null)
  function read(xrSources) {
    const out = { throttle: 0, brake: 0, steer: 0, turbo: false, actions: new Set(), squeeze: { left: 0, right: 0 }, trig: { left: 0, right: 0 }, stickUsed: false };
    const k = (c) => keys.has(c);
    // teclado
    if (k('KeyW') || k('ArrowUp')) out.throttle = 1;
    if (k('KeyS') || k('ArrowDown')) out.brake = 1;
    out.steer += (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0);
    if (k('ShiftLeft') || k('ShiftRight') || k('Space')) out.turbo = true;
    const map = { Enter: 'start', KeyC: 'camera', KeyR: 'reset', KeyM: 'mute', Escape: 'menu', KeyF: 'free', KeyP: 'menu' };
    for (const e of edges) if (map[e]) out.actions.add(map[e]);
    edges.clear();
    // tactil
    if (touch.gas) out.throttle = 1;
    if (touch.brake) out.brake = 1;
    if (touch.turbo) out.turbo = true;
    out.steer += (touch.right ? 1 : 0) - (touch.left ? 1 : 0);

    // mandos normales (Gamepad API)
    if (!xrSources && navigator.getGamepads) {
      for (const gp of navigator.getGamepads()) {
        if (!gp || !gp.connected) continue;
        const b = (i) => (gp.buttons[i] ? gp.buttons[i].value || (gp.buttons[i].pressed ? 1 : 0) : 0);
        out.throttle = Math.max(out.throttle, b(7));
        out.brake = Math.max(out.brake, b(6));
        const ax = gp.axes[0] || 0;
        if (Math.abs(ax) > 0.12) out.steer += ax;
        if (b(0) > 0.5 || b(5) > 0.5) out.turbo = true;
        const prev = prevPad[gp.index] || [];
        const edge = (i) => b(i) > 0.5 && !(prev[i] > 0.5);
        if (edge(9)) out.actions.add('start');
        if (edge(3)) out.actions.add('camera');
        if (edge(2)) out.actions.add('reset');
        if (edge(8)) out.actions.add('menu');
        prevPad[gp.index] = gp.buttons.map((x) => x.value || (x.pressed ? 1 : 0));
      }
    }

    // mandos de las gafas
    if (xrSources) {
      for (const src of xrSources) {
        const gp = src.gamepad;
        if (!gp) continue;
        const hand = src.handedness;
        const b = (i) => (gp.buttons[i] ? gp.buttons[i].value || (gp.buttons[i].pressed ? 1 : 0) : 0);
        const prev = prevXR.get(hand) || [];
        const edge = (i) => b(i) > 0.5 && !(prev[i] > 0.5);
        const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] || 0;
        if (Math.abs(ax) > 0.15) { out.steer += ax; out.stickUsed = true; }
        if (hand === 'right') {
          out.throttle = Math.max(out.throttle, b(0));
          out.squeeze.right = b(1);
          out.trig.right = b(0);
          if (b(4) > 0.5) out.turbo = true;
          if (edge(0)) out.actions.add('trigger');
          if (edge(4)) out.actions.add('free');
          if (edge(5)) out.actions.add('recenter');
        } else if (hand === 'left') {
          out.brake = Math.max(out.brake, b(0));
          out.squeeze.left = b(1);
          out.trig.left = b(0);
          if (edge(4)) out.actions.add('menu');
          if (edge(5)) out.actions.add('reset');
          if (b(3) > 0.5) out.turbo = true;
        }
        prevXR.set(hand, gp.buttons.map((x) => x.value || (x.pressed ? 1 : 0)));
      }
    }
    out.steer = clamp(out.steer, -1, 1);
    return out;
  }

  return { read, bindTouch, touch };
}
