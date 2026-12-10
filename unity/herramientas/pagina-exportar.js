// Se inyecta en la pagina del juego web ya cargado (calidad baja) y vuelca la escena de three.js
// a un formato propio que el proyecto de Unity reconstruye al arrancar:
//  - escena.json: materiales, texturas, nodos (jerarquia de las motos, manos, boyas...) y datos del juego
//  - escena.bytes: geometria y texturas de datos en binario
//  - texturas PNG de los lienzos (decoracion de las motos, asiento, carbono, pancartas...)
// Todo se guarda en el espacio de three.js (mano derecha); Unity lo convierte al cargar (z -> -z).
window.__exportar = async function () {
  const THREE = await import('three');
  const g = window.__game, X = window.__extra, P = window.__props;
  const scene = g.scene;
  scene.updateMatrixWorld(true);

  // ---------------- binario ----------------
  const chunks = [];
  let offset = 0;
  function put(typed) {
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); offset += pad; }
    const at = offset;
    chunks.push(bytes.slice());
    offset += bytes.byteLength;
    return at;
  }

  // ---------------- color ----------------
  const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  const col3 = (c) => (c ? [c.r, c.g, c.b] : null);

  // ---------------- texturas ----------------
  const texList = [];
  const texByUuid = new Map();
  const pngs = {}; // nombre -> dataURL
  const srcFiles = {}; // nombre -> ruta original en textures/
  const dyn = new Map(); // textura -> nombre de lienzo dinamico
  const reg = (t, name) => { if (t) dyn.set(t, name); };
  reg(g.player.parts.dash && g.player.parts.dash.texture, 'tablero');
  if (X.hud) {
    reg(X.hud.main.material.map, 'hud');
    reg(X.hud.msg.material.map, 'mensaje');
    reg(X.hud.board.material.map, 'pizarra');
  }
  const wrapName = (w) => (w === THREE.RepeatWrapping ? 'r' : w === THREE.MirroredRepeatWrapping ? 'm' : 'c');
  function readRT(rt) {
    const w = rt.width, h = rt.height;
    const half = rt.texture.type === THREE.HalfFloatType;
    const out = half ? new Uint16Array(w * h * 4) : new Uint8Array(w * h * 4);
    g.renderer.readRenderTargetPixels(rt, 0, 0, w, h, out);
    return { data: out, w, h, half };
  }
  function texRef(t) {
    if (!t) return -1;
    if (texByUuid.has(t.uuid)) return texByUuid.get(t.uuid);
    const id = texList.length;
    const e = {
      id, srgb: t.colorSpace === THREE.SRGBColorSpace, wrapS: wrapName(t.wrapS), wrapT: wrapName(t.wrapT),
      repeat: [t.repeat.x, t.repeat.y], offset: [t.offset.x, t.offset.y], rotation: t.rotation,
      flipY: t.flipY, aniso: t.anisotropy, mips: t.generateMipmaps !== false,
      linearMag: t.magFilter !== THREE.NearestFilter,
    };
    texList.push(e);
    texByUuid.set(t.uuid, id);
    const img = t.image;
    if (dyn.has(t)) {
      e.kind = 'dinamica'; e.name = dyn.get(t); e.w = img.width; e.h = img.height;
    } else if (img && img.width === 96 && img.height === 112 && img.getContext) {
      e.kind = 'dinamica'; e.name = 'reloj'; e.w = 96; e.h = 112;
    } else if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
      const file = decodeURIComponent(img.src.split('/').pop());
      const isJpg = /\.jpe?g$/i.test(file);
      e.kind = 'png'; e.w = img.naturalWidth; e.h = img.naturalHeight;
      e.file = 'tex_' + id + '_' + (e.srgb ? 's' : 'l') + e.wrapS + (isJpg ? '.jpg' : '.png');
      if (isJpg) srcFiles[e.file] = file;
      else {
        const c = document.createElement('canvas'); c.width = e.w; c.height = e.h;
        c.getContext('2d').drawImage(img, 0, 0);
        pngs[e.file] = c.toDataURL('image/png');
      }
    } else if (img && img.getContext) {
      // lienzo estatico: PNG tal cual (fila de arriba = v 1, igual que en Unity)
      e.kind = 'png'; e.w = img.width; e.h = img.height;
      e.file = 'tex_' + id + '_' + (e.srgb ? 's' : 'l') + e.wrapS + '.png';
      pngs[e.file] = img.toDataURL('image/png');
    } else if (t.isDataTexture || t.isDataArrayTexture) {
      // datos crudos de abajo arriba (fila 0 = v 0)
      e.kind = 'raw'; e.w = img.width; e.h = img.height;
      const d = img.data;
      e.format = t.format === THREE.RGFormat ? 'rg' : t.format === THREE.RedFormat ? 'r' : 'rgba';
      e.type = t.type === THREE.HalfFloatType ? 'half' : t.type === THREE.FloatType ? 'float' : 'u8';
      let arr = d;
      if (t.flipY) {
        const ch = e.format === 'rg' ? 2 : e.format === 'r' ? 1 : 4;
        arr = new d.constructor(d.length);
        const row = e.w * ch;
        for (let y = 0; y < e.h; y++) arr.set(d.subarray((e.h - 1 - y) * row, (e.h - y) * row), y * row);
      }
      e.off = put(arr); e.len = arr.byteLength;
    } else if (t.userData && t.userData.rt) {
      e.kind = 'raw';
      const r = readRT(t.userData.rt);
      e.w = r.w; e.h = r.h; e.format = 'rgba'; e.type = r.half ? 'half' : 'u8';
      e.off = put(r.data); e.len = r.data.byteLength;
    } else {
      e.kind = 'desconocida';
      console.warn('textura sin exportar', t);
    }
    return id;
  }
  function rtTex(rt, extra) {
    const id = texList.length;
    const r = readRT(rt);
    const e = Object.assign({ id, kind: 'raw', w: r.w, h: r.h, format: 'rgba', type: r.half ? 'half' : 'u8', srgb: false, wrapS: 'c', wrapT: 'c', mips: false, linearMag: true }, extra || {});
    e.off = put(r.data); e.len = r.data.byteLength;
    texList.push(e);
    return id;
  }
  // texturas de la naturaleza que usan los materiales con shader propio
  function fileTex(name, srgb, wrap) {
    const id = texList.length;
    const isJpg = /\.jpe?g$/i.test(name);
    const e = { id, kind: 'png', srgb, wrapS: wrap, wrapT: wrap, repeat: [1, 1], offset: [0, 0], rotation: 0, flipY: true, aniso: 8, mips: true, linearMag: true };
    e.file = 'tex_' + id + '_' + (srgb ? 's' : 'l') + wrap + (isJpg ? '.jpg' : '.png');
    if (isJpg) srcFiles[e.file] = name;
    texList.push(e);
    return { id, e };
  }

  // ---------------- materiales ----------------
  const matList = [];
  const matByUuid = new Map();
  const nature = {};
  function natureTex() {
    if (nature.done) return nature;
    nature.done = true;
    nature.canopy = fileTex('dosel.jpg', true, 'r').id;
    nature.sand = fileTex('arena.jpg', false, 'r').id;
    nature.rock = fileTex('roca.jpg', false, 'r').id;
    nature.rockN = fileTex('roca_n.jpg', false, 'r').id;
    return nature;
  }
  const rockHex = 0x9a9284;
  function matRef(m, mesh, instanced) {
    const key = m.uuid + (instanced ? '|i' : '');
    if (matByUuid.has(key)) return matByUuid.get(key);
    const id = matList.length;
    const e = {
      id, type: m.type, name: m.name || '',
      color: col3(m.color), opacity: m.opacity, transparent: !!m.transparent, alphaTest: m.alphaTest || 0,
      side: m.side === THREE.DoubleSide ? 2 : m.side === THREE.BackSide ? 1 : 0,
      depthWrite: m.depthWrite !== false, depthTest: m.depthTest !== false,
      blending: m.blending === THREE.AdditiveBlending ? 'add' : m.blending === THREE.NoBlending ? 'none' : 'normal',
      toneMapped: m.toneMapped !== false, fog: m.fog !== false,
      vertexColors: !!m.vertexColors || !!(mesh && mesh.isInstancedMesh && mesh.instanceColor),
      alphaToCoverage: !!m.alphaToCoverage,
      map: texRef(m.map),
    };
    if (m.isMeshStandardMaterial) {
      Object.assign(e, {
        roughness: m.roughness, metalness: m.metalness, envMapIntensity: m.envMapIntensity, hasEnv: !!m.envMap,
        emissive: col3(m.emissive), emissiveIntensity: m.emissiveIntensity, emissiveMap: texRef(m.emissiveMap),
        roughnessMap: texRef(m.roughnessMap), metalnessMap: texRef(m.metalnessMap),
        normalMap: texRef(m.normalMap), normalScale: [m.normalScale.x, m.normalScale.y],
        aoMap: texRef(m.aoMap), alphaMap: texRef(m.alphaMap), flatShading: !!m.flatShading,
      });
      if (m.isMeshPhysicalMaterial) console.warn('material fisico no soportado', m);
    }
    if (m.isMeshPhongMaterial) Object.assign(e, { shininess: m.shininess, specular: col3(m.specular), emissive: col3(m.emissive) });
    if (m.isMeshLambertMaterial) Object.assign(e, { emissive: col3(m.emissive) });
    if (m.isMeshLambertMaterial || m.isMeshPhongMaterial) {
      e.baked = !!(m.userData && m.userData.bakedLight);
      e.translucent = (m.alphaTest || 0) > 0;
      if (mesh && mesh.name === 'terreno') { e.kind = 'terreno'; Object.assign(e, natureTex()); }
      else if (m.onBeforeCompile && m.isMeshLambertMaterial && m.alphaTest > 0) e.kind = 'follaje';
      else if (m.isMeshLambertMaterial && m.color.getHex() === rockHex && !m.map && m.vertexColors) { e.kind = 'roca'; Object.assign(e, natureTex()); }
    }
    matList.push(e);
    matByUuid.set(key, id);
    return id;
  }

  // ---------------- geometria ----------------
  const geoList = [];
  const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _m3 = new THREE.Matrix3(), _c = new THREE.Color();
  // Construye la geometria de salida a partir de varias piezas (geometria + matriz + color de instancia).
  function buildGeo(pieces, opts = {}) {
    const first = pieces[0].geo;
    const has = (n) => pieces.every((p) => !!p.geo.attributes[n]);
    const hasUv = has('uv'), hasNor = has('normal');
    const hasCol = pieces.some((p) => !!p.geo.attributes.color || p.icol);
    const hasSkin = has('skinIndex');
    const extra = opts.extra || []; // atributos propios -> uv2
    let total = 0;
    for (const p of pieces) total += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count;
    // primero en bruto, sin indices (un vertice por esquina) y luego se sueldan
    const pos = new Float32Array(total * 3);
    const nor = hasNor ? new Int16Array(total * 3) : null;
    const uv = hasUv ? new Float32Array(total * 2) : null;
    const uv2 = extra.length ? new Float32Array(total * 2) : null;
    const col = hasCol ? new Uint8Array(total * 4) : null;
    const si = hasSkin ? new Uint8Array(total * 4) : null;
    const sw = hasSkin ? new Uint16Array(total * 4) : null;
    let k = 0;
    for (const p of pieces) {
      const G = p.geo, A = G.attributes;
      const M = p.matrix || null;
      if (M) _m3.getNormalMatrix(M);
      const n = G.index ? G.index.count : A.position.count;
      for (let t = 0; t < n; t++) {
        const i = G.index ? G.index.getX(t) : t;
        _v.fromBufferAttribute(A.position, i);
        if (M) _v.applyMatrix4(M);
        pos[k * 3] = _v.x; pos[k * 3 + 1] = _v.y; pos[k * 3 + 2] = _v.z;
        if (nor) {
          _n.fromBufferAttribute(A.normal, i);
          if (M) _n.applyMatrix3(_m3);
          _n.normalize();
          nor[k * 3] = Math.round(_n.x * 32767); nor[k * 3 + 1] = Math.round(_n.y * 32767); nor[k * 3 + 2] = Math.round(_n.z * 32767);
        }
        if (uv) { uv[k * 2] = A.uv.getX(i); uv[k * 2 + 1] = A.uv.getY(i); }
        if (uv2) for (let e = 0; e < extra.length; e++) uv2[k * 2 + e] = A[extra[e]].getX(i);
        if (col) {
          let r = 1, gg = 1, b = 1, a = 1;
          if (A.color) { r = A.color.getX(i); gg = A.color.getY(i); b = A.color.getZ(i); if (A.color.itemSize > 3) a = A.color.getW(i); }
          if (p.icol) { r *= p.icol.r; gg *= p.icol.g; b *= p.icol.b; }
          col[k * 4] = Math.round(toSrgb(Math.min(Math.max(r, 0), 1)) * 255);
          col[k * 4 + 1] = Math.round(toSrgb(Math.min(Math.max(gg, 0), 1)) * 255);
          col[k * 4 + 2] = Math.round(toSrgb(Math.min(Math.max(b, 0), 1)) * 255);
          col[k * 4 + 3] = Math.round(Math.min(Math.max(a, 0), 1) * 255);
        }
        if (si) {
          for (let c = 0; c < 4; c++) {
            si[k * 4 + c] = A.skinIndex.getComponent(i, c);
            sw[k * 4 + c] = Math.round(A.skinWeight.getComponent(i, c) * 65535);
          }
        }
        k++;
      }
    }
    // soldar vertices identicos
    const map = new Map();
    const remap = new Uint32Array(total);
    const keep = [];
    const parts = [pos, nor, uv, uv2, col, si, sw].filter(Boolean);
    const sizes = [3, nor ? 3 : 0, uv ? 2 : 0, uv2 ? 2 : 0, col ? 4 : 0, si ? 4 : 0, sw ? 4 : 0].filter((s) => s);
    for (let i = 0; i < total; i++) {
      let key = '';
      for (let a = 0; a < parts.length; a++) {
        const arr = parts[a], s = sizes[a];
        for (let c = 0; c < s; c++) key += arr[i * s + c] + ',';
      }
      let j = map.get(key);
      if (j === undefined) { j = keep.length; map.set(key, j); keep.push(i); }
      remap[i] = j;
    }
    const nv = keep.length;
    const pick = (arr, s) => {
      if (!arr) return null;
      const out = new arr.constructor(nv * s);
      for (let j = 0; j < nv; j++) for (let c = 0; c < s; c++) out[j * s + c] = arr[keep[j] * s + c];
      return out;
    };
    const e = { id: geoList.length, nv, ni: total };
    e.pos = put(pick(pos, 3));
    if (nor) e.nor = put(pick(nor, 3));
    if (uv) e.uv = put(pick(uv, 2));
    if (uv2) e.uv2 = put(pick(uv2, 2));
    if (col) e.col = put(pick(col, 4));
    if (si) { e.si = put(pick(si, 4)); e.sw = put(pick(sw, 4)); }
    if (nv <= 65535) { e.idx = put(Uint16Array.from(remap)); e.idx16 = true; } else e.idx = put(remap);
    // caja envolvente (para los trozos del mundo)
    const bb = new THREE.Box3();
    for (let i = 0; i < total; i++) bb.expandByPoint(_v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
    e.min = bb.min.toArray(); e.max = bb.max.toArray();
    geoList.push(e);
    return e.id;
  }

  // ---------------- nodos ----------------
  const nodes = [];
  const skins = [];
  function addNode(o, parent, opts = {}) {
    const id = nodes.length;
    const n = {
      id, name: o.name || '', parent,
      p: o.position.toArray(), q: o.quaternion.toArray(), s: o.scale.toArray(),
      visible: o.visible,
    };
    nodes.push(n);
    if (o.isMesh && !opts.skipMesh) {
      n.geo = buildGeo([{ geo: o.geometry }], { extra: [] });
      n.mat = matRef(o.material, o, false);
      n.order = o.renderOrder;
      n.cast = o.castShadow; n.recv = o.receiveShadow;
      if (o.isSkinnedMesh) skins.push({ node: id, mesh: o });
    }
    if (o.isBone) n.bone = true;
    for (const c of o.children) {
      if (opts.skip && opts.skip(c)) continue;
      addNode(c, id, opts);
    }
    return id;
  }
  function finishSkins(map) {
    for (const s of skins) {
      if (s.done) continue;
      s.done = true;
      const sk = s.mesh.skeleton;
      const node = nodes[s.node];
      node.skin = {
        bones: sk.bones.map((b) => map.get(b)),
        bind: sk.boneInverses.map((bi) => new THREE.Matrix4().multiplyMatrices(bi, s.mesh.bindMatrix).toArray()),
      };
    }
  }
  function indexTree(root, startId) {
    const map = new Map();
    let i = startId;
    (function walk(o, skip) {
      map.set(o, i++);
      for (const c of o.children) { if (skip && skip(c)) continue; walk(c, skip); }
    })(root, indexTree.skip);
    return map;
  }
  // exporta un arbol completo con su raiz en el origen
  function exportTree(root, name, skip) {
    const start = nodes.length;
    const saved = [root.position.clone(), root.quaternion.clone(), root.scale.clone(), root.parent];
    root.position.set(0, 0, 0); root.quaternion.identity(); root.scale.set(1, 1, 1);
    root.updateMatrixWorld(true);
    indexTree.skip = skip;
    const map = indexTree(root, start);
    const nm = root.name;
    root.name = name;
    addNode(root, -1, { skip });
    root.name = nm;
    finishSkins(map);
    root.position.copy(saved[0]); root.quaternion.copy(saved[1]); root.scale.copy(saved[2]);
    root.updateMatrixWorld(true);
    return start;
  }

  // ---------------- manos: poses del agarre ----------------
  function handPose(api) {
    const bones = [];
    api.mesh.skeleton.bones.forEach((b) => bones.push(b));
    api.setGrip(0, 0);
    const q0 = bones.map((b) => b.quaternion.toArray());
    api.setGrip(1, 1);
    const q1 = bones.map((b) => b.quaternion.toArray());
    return { bones, q0, q1 };
  }

  // ---------------- marcar piezas ----------------
  const crafts = g.crafts;
  crafts.forEach((c, i) => {
    const p = c.parts;
    p.root.name = 'moto';
    p.body.name = 'cuerpo';
    p.bars.name = 'manillar';
    p.gripAnchors.right.name = 'punoDer';
    p.gripAnchors.left.name = 'punoIzq';
    if (p.rider) p.rider.name = 'piloto';
    if (p.mirror) p.mirror.name = 'espejos';
  });
  if (X.playerRider) X.playerRider.name = 'pilotoJugador';
  if (X.hud) { X.hud.main.name = 'hud'; X.hud.msg.name = 'mensaje'; X.hud.board.name = 'pizarra'; }

  // manos sobre el manillar: se apartan de la moto del jugador y se exportan aparte con sus poses
  const handOut = {};
  for (const side of ['right', 'left']) {
    const h = X.barHands && X.barHands[side];
    if (!h) continue;
    h.group.name = side === 'right' ? 'manoBarraDer' : 'manoBarraIzq';
  }

  // ---------------- exportar arboles dinamicos ----------------
  const roots = {};
  const isHand = (o) => o.name === 'manoBarraDer' || o.name === 'manoBarraIzq';
  crafts.forEach((c, i) => {
    roots['moto' + i] = exportTree(c.parts.root, 'moto' + i, isHand);
  });
  for (const side of ['right', 'left']) {
    const tag = side === 'right' ? 'Der' : 'Izq';
    const hb = X.barHands && X.barHands[side];
    if (hb) {
      const pose = handPose(hb);
      const parentPos = hb.group.position.clone(), parentQ = hb.group.quaternion.clone();
      const start = exportTree(hb.group, 'manoBarra' + tag);
      nodes[start].p = parentPos.toArray(); nodes[start].q = parentQ.toArray();
      handOut['barra' + tag] = { root: start, bones: pose.bones.map((b) => nodes.findIndex((n, k) => k >= start && n.name === b.name && n.bone)), q0: pose.q0, q1: pose.q1, names: pose.bones.map((b) => b.name) };
      hb.setGrip(1, 1);
    }
    const hv = X.handsVR && X.handsVR[side];
    if (hv) {
      const pose = handPose(hv);
      const start = exportTree(hv.group, 'manoVR' + tag);
      handOut['vr' + tag] = { root: start, bones: pose.bones.map((b) => nodes.findIndex((n, k) => k >= start && n.name === b.name && n.bone)), q0: pose.q0, q1: pose.q1, names: pose.bones.map((b) => b.name) };
      hv.setGrip(1, 1);
    }
  }

  // ---------------- mundo estatico ----------------
  const skipWorld = new Set();
  crafts.forEach((c) => skipWorld.add(c.parts.root));
  if (X.dome) skipWorld.add(X.dome);
  skipWorld.add(g.water.mesh);
  skipWorld.add(g.spray.mesh);
  if (X.wakes) skipWorld.add(X.wakes.mesh);
  if (X.hud) { skipWorld.add(X.hud.msg); skipWorld.add(X.hud.board); }
  if (P) { skipWorld.add(P.yMesh); skipWorld.add(P.rMesh); P.lights.forEach((l) => skipWorld.add(l)); }
  const { x0, z0, S } = g.terrain.bounds;
  const CELL = 362.5; // 8 x 8 trozos sobre la isla
  const buckets = new Map();
  const statics = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    for (let p = o; p; p = p.parent) if (skipWorld.has(p)) return;
    if (o.material.isShaderMaterial) { console.warn('ShaderMaterial sin exportar', o.name); return; }
    if (o.isInstancedMesh) {
      const mi = new THREE.Matrix4(), mw = new THREE.Matrix4();
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, mi);
        mw.multiplyMatrices(o.matrixWorld, mi);
        const ex = mw.elements[12], ez = mw.elements[14];
        const cx = Math.max(0, Math.min(7, Math.floor((ex - x0) / CELL))), cz = Math.max(0, Math.min(7, Math.floor((ez - z0) / CELL)));
        let icol = null;
        if (o.instanceColor) { icol = new THREE.Color(); o.getColorAt(i, icol); }
        const key = o.uuid + '|' + cx + '|' + cz;
        if (!buckets.has(key)) buckets.set(key, { o, pieces: [] });
        buckets.get(key).pieces.push({ geo: o.geometry, matrix: mw.clone(), icol });
      }
    } else {
      statics.push(o);
    }
  });
  const world = [];
  for (const o of statics) {
    const extra = o.name === 'terreno' ? ['aForest', 'aRock'] : [];
    world.push({
      name: o.name || o.parent?.name || '', geo: buildGeo([{ geo: o.geometry, matrix: o.matrixWorld }], { extra }),
      mat: matRef(o.material, o, false), order: o.renderOrder, cast: false, recv: false,
    });
  }
  for (const [, b] of buckets) {
    world.push({ name: b.o.name || 'instancias', geo: buildGeo(b.pieces), mat: matRef(b.o.material, b.o, true), order: b.o.renderOrder });
  }

  // ---------------- boyas, semaforo ----------------
  let buoys = null;
  if (P) {
    buoys = {
      geoY: buildGeo([{ geo: P.yMesh.geometry }]), geoR: buildGeo([{ geo: P.rMesh.geometry }]),
      mat: matRef(P.yMesh.material, P.yMesh, false),
      list: P.buoyList.map((b) => ({ type: b.type, bx: b.bx, bz: b.bz, ph: b.ph })),
    };
    const lights = P.lights.map((l) => {
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      l.matrixWorld.decompose(p, q, s);
      return { p: p.toArray(), q: q.toArray(), s: s.toArray(), geo: buildGeo([{ geo: l.geometry }]) };
    });
    buoys.lights = lights;
    buoys.lightMat = matRef(P.lights[0].material, P.lights[0], false);
  }
  const colliders = P ? P.colliders.map((c) => ({ x: c.x, z: c.z, r: c.r, buoy: c.buoy ? P.buoyList.indexOf(c.buoy) : -1 })) : [];

  // ---------------- cupula del cielo ----------------
  const domeGeo = X.dome ? buildGeo([{ geo: X.dome.geometry }]) : -1;

  // ---------------- datos del juego ----------------
  const T = g.track;
  const track = {
    N: T.N, length: T.length, seg: T.seg, px: Array.from(T.px), pz: Array.from(T.pz), tx: Array.from(T.tx), tz: Array.from(T.tz),
    curv: Array.from(T.curv || []), gates: Array.from(T.gates), bounds: T.bounds, center: [T.center.x, T.center.y],
  };
  const tr = g.terrain;
  const terr = { x0: tr.bounds.x0, z0: tr.bounds.z0, S: tr.bounds.S, islet: tr.islet };
  // muestreo del relieve en su propia malla (para las fisicas)
  {
    const N = tr.mesh.geometry.attributes.position.count;
    const V = Math.round(Math.sqrt(N));
    const H = new Float32Array(V * V);
    const P0 = tr.mesh.geometry.attributes.position;
    for (let i = 0; i < V * V; i++) H[i] = P0.getY(i);
    terr.V = V; terr.N = V - 1; terr.step = tr.bounds.S / (V - 1);
    terr.H = put(H);
    // costa (coastAt) en la misma malla
    const C = new Float32Array(V * V);
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) C[j * V + i] = tr.coastAt(terr.x0 + i * terr.step, terr.z0 + j * terr.step);
    terr.C = put(C);
  }
  const hf = g.hf;
  const hfData = { res: hf.res, rect: hf.rect.toArray(), ground: put(hf.ground), top: put(hf.top) };

  // texturas de datos del agua y del paisaje
  const W = g.water.uniforms;
  const tex = {
    hf: texRef(hf.tex), light: texRef(g.islandLight.tex.userData.rt ? g.islandLight.tex : null),
    normal: texRef(W.uNormalMap.value), caus: texRef(W.uCaus.value), foam: texRef(W.uFoam.value),
  };
  if (tex.light < 0) tex.light = rtTex(g.islandLight.rt, { linearMag: true });
  tex.top = rtTex(W.uAlb.value.userData.rt, { mips: true });
  // tabla DFG de three.js (16x16, RG de media precision)
  {
    let lut = null;
    g.renderer.properties && scene.traverse((o) => {
      if (lut || !o.isMesh || !o.material || !o.material.isMeshStandardMaterial) return;
      const u = g.renderer.properties.get(o.material);
      const prog = u && u.uniforms && u.uniforms.dfgLUT;
      if (prog && prog.value) lut = prog.value;
    });
    if (lut) tex.dfg = texRef(lut);
  }

  const out = {
    version: 1, quality: 0.5,
    textures: texList, materials: matList, geometries: geoList, nodes, roots, hands: handOut, world,
    buoys, colliders, domeGeo, track, terrain: terr, hf: hfData, tex,
    craftColors: X.craftColors || null,
  };

  // binario a base64
  const blob = new Blob(chunks);
  const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result.split(',')[1]); fr.readAsDataURL(blob); });
  return { json: JSON.stringify(out), bin: b64, pngs, srcFiles, size: offset };
};

// Atlas de letras de los lienzos dinamicos (HUD, mensajes, pizarra, pantalla del tablero y reloj):
// cada fuente se rasteriza con el mismo navegador para que el texto se vea igual.
window.__fuentes = function () {
  const HUD = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';
  const DASH = 'system-ui, Arial';
  const specs = [
    ['700 40px', HUD], ['800 128px', HUD], ['700 34px', HUD], ['800 44px', HUD], ['600 32px', HUD], ['700 36px', HUD], ['800 86px', HUD],
    ['900 140px', HUD], ['900 92px', HUD], ['700 50px', HUD], ['900 76px', HUD], ['600 42px', HUD], ['700 38px', HUD],
    ['800 15px', DASH], ['800 20px', DASH], ['italic 900 74px', DASH], ['800 17px', DASH], ['800 30px', DASH],
    ['italic 900 40px', DASH], ['700 17px', DASH],
  ];
  let chars = '';
  for (let c = 32; c < 127; c++) chars += String.fromCharCode(c);
  chars += 'ÁÉÍÓÚÜÑáéíóúüñ¡¿º·';
  const out = [];
  for (const [spec, fam] of specs) {
    const font = spec + ' ' + fam;
    const size = parseFloat(spec.match(/(\d+)px/)[1]);
    const m = document.createElement('canvas').getContext('2d');
    m.font = font;
    m.textBaseline = 'alphabetic';
    let asc = 0, desc = 0, maxW = 0, padL = 0, padR = 0;
    const glyphs = [];
    for (const ch of chars) {
      const t = m.measureText(ch);
      asc = Math.max(asc, t.actualBoundingBoxAscent);
      desc = Math.max(desc, t.actualBoundingBoxDescent);
      padL = Math.max(padL, t.actualBoundingBoxLeft);
      padR = Math.max(padR, t.actualBoundingBoxRight - t.width);
      maxW = Math.max(maxW, t.width);
      glyphs.push({ c: ch.charCodeAt(0), adv: t.width });
    }
    const fm = m.measureText('Hg');
    m.textBaseline = 'middle';
    const mid = m.measureText('Hg').alphabeticBaseline; // distancia de la linea media a la base
    m.textBaseline = 'alphabetic';
    const pad = 2;
    const cw = Math.ceil(maxW + Math.max(0, padL) + Math.max(0, padR)) + pad * 2;
    const chh = Math.ceil(asc + desc) + pad * 2;
    const cols = Math.max(1, Math.floor(2048 / cw));
    const rows = Math.ceil(glyphs.length / cols);
    const c = document.createElement('canvas');
    c.width = cols * cw; c.height = rows * chh;
    const gc = c.getContext('2d');
    gc.font = font;
    gc.textBaseline = 'alphabetic';
    gc.textAlign = 'left';
    gc.fillStyle = '#ffffff';
    const ox = pad + Math.ceil(Math.max(0, padL)), oy = pad + Math.ceil(asc);
    glyphs.forEach((gl, i) => {
      const x = (i % cols) * cw, y = Math.floor(i / cols) * chh;
      gc.fillText(String.fromCharCode(gl.c), x + ox, y + oy);
    });
    out.push({
      spec, size, italic: spec.startsWith('italic'), cw, ch: chh, cols, ox, oy, mid,
      ascent: fm.fontBoundingBoxAscent, descent: fm.fontBoundingBoxDescent,
      glyphs, png: c.toDataURL('image/png'), w: c.width, h: c.height,
    });
  }
  return out;
};
