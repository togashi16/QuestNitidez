'use strict';

// Pruebas de la logica sin ventana: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const View = require('../src/renderer/view.js');
const Capture = require('../src/renderer/capture.js');

const dev = (kind, label, groupId = '', deviceId = label) => ({ kind, label, groupId, deviceId });

test('elige la capturadora y no la camara web', () => {
  const videos = [
    dev('videoinput', 'Integrated Camera'),
    dev('videoinput', 'USB3 Video (534d:2109)'),
    dev('videoinput', 'OBS Virtual Camera'),
  ];
  assert.equal(Capture.pickVideo(videos, '').label, 'USB3 Video (534d:2109)');
  assert.equal(Capture.pickVideo([dev('videoinput', 'HD Pro Webcam C920'), dev('videoinput', 'Game Capture 4K60 S+')], '').label, 'Game Capture 4K60 S+');
  assert.equal(Capture.pickVideo([dev('videoinput', 'Elgato 4K X'), dev('videoinput', 'Logitech BRIO')], '').label, 'Elgato 4K X');
  assert.equal(Capture.pickVideo([dev('videoinput', 'AVerMedia Live Gamer ULTRA 2.1'), dev('videoinput', 'HP HD Camera')], '').label, 'AVerMedia Live Gamer ULTRA 2.1');
  // la que eligio el usuario manda
  assert.equal(Capture.pickVideo(videos, 'Integrated Camera').label, 'Integrated Camera');
  assert.equal(Capture.pickVideo([], ''), null);
});

test('empareja el audio HDMI de la capturadora', () => {
  const audios = [
    dev('audioinput', 'Micrófono (Realtek(R) Audio)', 'g1'),
    dev('audioinput', 'Digital Audio Interface (2- USB3 Video)', 'g2'),
    dev('audioinput', 'Microphone (Logitech BRIO)', 'g3'),
  ];
  // por groupId (mismo aparato USB)
  assert.equal(Capture.pickAudio(audios, dev('videoinput', 'Capturadora', 'g2'), '').label, 'Digital Audio Interface (2- USB3 Video)');
  // por nombre entre parentesis
  assert.equal(Capture.pickAudio(audios, dev('videoinput', 'USB3 Video (534d:2109)', 'x'), '').label, 'Digital Audio Interface (2- USB3 Video)');
  // por palabras en comun
  assert.equal(
    Capture.pickAudio([dev('audioinput', 'Micrófono (Realtek(R) Audio)'), dev('audioinput', 'Game Capture 4K60 S+ Audio')], dev('videoinput', 'Game Capture 4K60 S+'), '').label,
    'Game Capture 4K60 S+ Audio',
  );
  // nunca el microfono de la PC por su cuenta
  assert.equal(Capture.pickAudio([dev('audioinput', 'Micrófono (Realtek(R) Audio)')], dev('videoinput', 'USB Video'), ''), null);
  // elegido por el usuario / sin audio
  assert.equal(Capture.pickAudio(audios, dev('videoinput', 'USB Video'), 'Micrófono (Realtek(R) Audio)').label, 'Micrófono (Realtek(R) Audio)');
  assert.equal(Capture.pickAudio(audios, dev('videoinput', 'USB Video', 'g2'), 'none'), null);
});

test('la camara web no se escucha sola (evita acoples)', () => {
  assert.ok(Capture.score('HD Pro Webcam C920') < 0);
  assert.ok(Capture.score('Integrated Camera') < 0);
  assert.ok(Capture.score('USB3 Video') > 0);
  assert.ok(Capture.score('Cam Link 4K') > 0);
});

test('modos ofrecidos segun la capturadora', () => {
  const track = (maxW, maxH, maxF, cur) => ({
    getCapabilities: () => ({ width: { max: maxW }, height: { max: maxH }, frameRate: { max: maxF } }),
    getSettings: () => cur,
  });
  const k = (l) => l.map(Capture.modeKey);
  assert.deepEqual(k(Capture.modesFor(track(1920, 1080, 60, { width: 1920, height: 1080, frameRate: 60 }))), ['1920x1080@60', '1920x1080@30', '1280x720@60', '1280x720@30']);
  const m4k = k(Capture.modesFor(track(3840, 2160, 60, { width: 3840, height: 2160, frameRate: 60 })));
  assert.equal(m4k[0], '3840x2160@60');
  // un modo raro de la capturadora tambien aparece
  assert.ok(k(Capture.modesFor(track(1920, 1200, 60, { width: 1920, height: 1200, frameRate: 60 }))).includes('1920x1200@60'));
});

test('vista: ajustar, llenar, zoom y pixeles 1:1', () => {
  // 4K en una ventana 1280x760: ajustar deja bordes arriba y abajo
  const fit = View.rect(1280, 760, 3840, 2160, View.FIT, 1, 0, 0);
  assert.equal(fit.sx, 1);
  assert.ok(Math.abs(fit.sy - 720 / 760) < 1e-9);
  const fill = View.rect(1280, 760, 3840, 2160, View.FILL, 1, 0, 0);
  assert.ok(fill.sx > 1 && fill.sy === 1);
  // 1 pixel del video = 1 pixel de un monitor 1920x1080
  assert.equal(View.pixelExactZoom(1920, 1080, 3840, 2160, View.FIT), 2);
  // el desplazamiento no deja salir la imagen de la ventana
  const r = View.rect(1920, 1080, 3840, 2160, View.FIT, 2, 5, -5);
  assert.deepEqual([r.cx, r.cy], [1, -1]);
  const box = View.cssBox(1280, 760, fit);
  assert.deepEqual([box.left, box.top, box.width, box.height], [0, 20, 1280, 720]);
});
