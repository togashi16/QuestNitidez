"use strict";
/* AnimaPrompt · interfaz */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = x => (Math.round((x || 0) * 10) / 10).toFixed(1);
const ACTIVE = ["en_cola", "en_curso"];

const S = {
  meta: null, settings: null, projects: [], p: null, sel: null, jobs: [], jobStatus: {},
  view: "scene", show: "video", zoom: 28, region: false, brush: "brush", scope: null,
  renderSel: null, viewerKey: "", filmKey: "", dragSid: null, pending: {}, pendingSid: null, saveTimer: null,
  mobile: false, mtab: "ver",
};

// ------------------------------------------------------------------ utilidades
async function api(method, url, body, form = false) {
  const opt = { method, headers: {} };
  if (body !== undefined) {
    if (form) opt.body = body;
    else { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  }
  const r = await fetch(url, opt);
  let data = null;
  try { data = await r.json(); } catch { /* sin cuerpo */ }
  if (!r.ok) {
    const d = data && data.detail;
    throw new Error(typeof d === "string" ? d : d ? JSON.stringify(d) : `Error ${r.status}`);
  }
  return data;
}

function toast(msg, kind = "", action = null, ms = 4500) {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  if (action) {
    const b = document.createElement("button");
    b.className = "btn sm ghost"; b.style.marginLeft = "10px"; b.textContent = action.label;
    b.onclick = () => { action.fn(); el.remove(); };
    el.appendChild(b);
  }
  $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), kind === "err" ? 9000 : ms);
}

async function guard(fn) {
  try { return await fn(); } catch (e) { toast(e.message, "err"); return undefined; }
}

const media = rel => (rel && S.p ? `/media/${S.p.id}/${rel}` : "");
const scene = () => S.p?.scenes.find(s => s.id === S.sel) || null;
const activeVer = s => s?.versions?.find(v => v.id === s.active_version) || null;
function verRange(v) {
  const d = v.duration || 0, a = v.trim_in || 0;
  let b = v.trim_out ?? d;
  if (d) b = Math.min(b, d);
  return [a, Math.max(a, b)];
}
function playDur(s) {
  const v = activeVer(s);
  if (!v) return s.duration || 0;
  const [a, b] = verRange(v);
  return (b - a) / (s.speed || 1);
}
const jobFor = sid => S.jobs.find(j => j.scene_id === sid && ACTIVE.includes(j.status));
const sceneUrl = (sid, tail = "") => `/api/projects/${S.p.id}/scenes/${sid}${tail}`;

// ------------------------------------------------------------------ arranque
// ------------------------------------------------------------------ versión PC / celular
const PHONE_MQ = matchMedia("(max-width: 820px), (max-height: 500px) and (pointer: coarse)");
const vistaPref = () => localStorage.getItem("ap_vista") || "auto";

function applyLayout() {
  const pref = vistaPref();
  const mobile = pref === "movil" || (pref === "auto" && PHONE_MQ.matches);
  const phone = Math.min(screen.width, screen.height) < 600;
  const vp = $('meta[name="viewport"]');
  const want = pref === "pc" && phone ? "width=1280" : "width=device-width, initial-scale=1, viewport-fit=cover";
  if (vp.content !== want) vp.content = want;
  const changed = mobile !== S.mobile;
  S.mobile = mobile;
  document.documentElement.classList.toggle("mobile", mobile);
  $$(".vista-seg button").forEach(b => b.classList.toggle("active", b.dataset.vista === pref));
  if (changed && S.p) {
    if (mobile) setMTab(S.view === "film" ? "pelicula" : "ver");
    renderTimeline();
    requestAnimationFrame(() => S.region && layoutMask());
  }
}

function setVista(pref) {
  localStorage.setItem("ap_vista", pref);
  applyLayout();
  toast(pref === "movil" ? "Vista de celular" : pref === "pc" ? "Vista de PC" : "Vista automática según la pantalla");
}

function setMTab(t) {
  S.mtab = t;
  document.body.dataset.mtab = t;
  $$(".mnav button").forEach(b => b.classList.toggle("active", b.dataset.mtab === t));
  if (t === "pelicula" && S.view !== "film") setView("film");
  if (t === "ver" && S.view !== "scene") setView("scene");
  if (t === "ver") requestAnimationFrame(() => S.region && layoutMask());
}

function bindMobile() {
  PHONE_MQ.addEventListener("change", applyLayout);
  $$(".mnav button[data-mtab]").forEach(b => b.onclick = () => setMTab(b.dataset.mtab));
  const menu = $("#mMenuBack");
  $("#mProjectSelect").onchange = e => { menu.classList.add("hidden"); openProject(e.target.value); };
  $("#btnMenu").onclick = $("#mNavMenu").onclick = () => { $("#mProjectTitle").value = S.p?.title || ""; menu.classList.remove("hidden"); };
  menu.addEventListener("pointerdown", e => { if (e.target === menu) menu.classList.add("hidden"); });
  $$(".vista-seg button").forEach(b => b.onclick = () => { menu.classList.add("hidden"); setVista(b.dataset.vista); });
  let titleTimer;
  $("#mProjectTitle").addEventListener("input", e => {
    $("#projectTitle").value = e.target.value;
    clearTimeout(titleTimer);
    titleTimer = setTimeout(() => saveProjectTitle(e.target.value), 600);
  });
  // botones genéricos: data-click="id" pulsa ese botón; data-go="pestaña" cambia de pantalla
  document.addEventListener("click", e => {
    const c = e.target.closest("[data-click]");
    if (c) { menu.classList.add("hidden"); $("#" + c.dataset.click)?.click(); return; }
    const g = e.target.closest("[data-go]");
    if (g) { setMTab(g.dataset.go); if (g.dataset.go === "editar") openTab("escena"); }
  });
}

// ------------------------------------------------------------------ app de Android
const ANDROID = window.AnimaAndroid || null;

// Botón «atrás» del teléfono (lo llama la app): cierra lo que esté abierto.
// Devuelve false si no había nada que cerrar (entonces la app pasa a segundo plano).
window.apBack = () => {
  if (!$("#modalBack").classList.contains("hidden")) { closeModal(); return true; }
  if (!$("#mMenuBack").classList.contains("hidden")) { $("#mMenuBack").classList.add("hidden"); return true; }
  if (S.region) { closeRegion(); return true; }
  if (S.mobile && S.mtab && S.mtab !== "ver") { setMTab("ver"); return true; }
  return false;
};

function bindAndroid() {
  if (!ANDROID) return;
  document.documentElement.classList.add("android");
  const dl = $("#filmDownload");
  const name = () => dl.download || "animacion.mp4";
  dl.textContent = "💾 Guardar en el teléfono";
  dl.addEventListener("click", e => {
    e.preventDefault();
    ANDROID.saveVideo(dl.getAttribute("href"), name());
    toast("Guardando en Películas/AnimaPrompt…");
  });
  $("#filmShare").onclick = () => ANDROID.shareVideo(dl.getAttribute("href"), name());
}

async function init() {
  applyLayout();
  if (S.mobile) setMTab("ver");
  S.meta = await api("GET", "/api/meta");
  S.settings = await api("GET", "/api/settings");
  fillStaticSelects();
  bindUI();
  bindAndroid();
  $("#btnPhone").classList.toggle("hidden", !S.meta.local);
  $("#mPhoneItem").classList.toggle("hidden", !S.meta.local);
  await loadProjects();
  const last = localStorage.getItem("ap_project");
  let pid = S.projects.find(p => p.id === last)?.id || S.projects[0]?.id;
  if (!pid) {
    pid = (await api("POST", "/api/projects", { title: "Mi animación" })).id;
    await loadProjects();
  }
  await openProject(pid);
  pollLoop();
}

function fillStaticSelects() {
  const opts = (obj, first) => (first || "") + Object.entries(obj).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("");
  $("#sceneCamera").innerHTML = opts(S.meta.cameras);
  $("#sceneGrade").innerHTML = `<option value="auto">Automático (según el estilo)</option>` + opts(S.meta.grades);
  $("#transType").innerHTML = opts(S.meta.transitions);
  renderProviderPill();
}

function renderProviderPill() {
  const prov = S.meta.active_providers?.i2v || "demo";
  const pill = $("#providerPill");
  pill.textContent = "Vídeo: " + (S.meta.providers[prov]?.label || prov);
  pill.className = "pill " + (prov === "demo" ? "demo" : "live");
  const mp = $("#mProviderPill");
  mp.textContent = pill.textContent; mp.className = pill.className;
}

async function loadProjects() {
  S.projects = await api("GET", "/api/projects");
  $("#projectSelect").innerHTML = $("#mProjectSelect").innerHTML =
    S.projects.map(p => `<option value="${p.id}">${esc(p.title)} (${p.scenes})</option>`).join("");
  if (S.p) $("#projectSelect").value = $("#mProjectSelect").value = S.p.id;
}

async function openProject(pid) {
  await flushScene();
  S.p = await api("GET", `/api/projects/${pid}`);
  localStorage.setItem("ap_project", pid);
  S.sel = S.p.scenes[0]?.id || null;
  S.renderSel = null; S.viewerKey = ""; S.filmKey = ""; S.jobStatus = {};
  $("#projectSelect").value = $("#mProjectSelect").value = pid;
  closeRegion();
  renderAll(true);
}

async function reloadProject() {
  if (!S.p) return;
  const p = await api("GET", `/api/projects/${S.p.id}`);
  // conserva cambios locales aún no guardados
  if (S.pendingSid) {
    const s = p.scenes.find(x => x.id === S.pendingSid);
    if (s) Object.assign(s, S.pending);
  }
  S.p = p;
  if (!S.p.scenes.find(s => s.id === S.sel)) S.sel = S.p.scenes[0]?.id || null;
  renderAll(false);
}

function renderAll(force) {
  if (document.activeElement !== $("#projectTitle")) $("#projectTitle").value = S.p.title;
  document.documentElement.style.setProperty("--ar", (S.p.aspect || "16:9").replace(":", " / "));
  renderTimeline();
  syncInspector(force);
  renderViewer(force);
  renderFilm();
}

// ------------------------------------------------------------------ guardado de escena
function patchScene(fields, delay = 450) {
  const s = scene();
  if (!s) return;
  if (S.pendingSid && S.pendingSid !== s.id) flushScene();
  S.pendingSid = s.id;
  Object.assign(S.pending, fields);
  for (const [k, v] of Object.entries(fields)) {
    s[k] = (k === "text" && typeof v === "object") ? { ...(s.text || {}), ...v } : v;
  }
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(flushScene, delay);
}

async function flushScene() {
  clearTimeout(S.saveTimer);
  const sid = S.pendingSid, body = S.pending;
  S.pending = {}; S.pendingSid = null;
  if (!sid || !Object.keys(body).length) return;
  const updated = await guard(() => api("PUT", sceneUrl(sid), body));
  if (updated && S.p) {
    const i = S.p.scenes.findIndex(s => s.id === sid);
    if (i >= 0) {
      // no pises lo que el usuario sigue escribiendo
      if (S.pendingSid === sid) Object.assign(updated, S.pending);
      S.p.scenes[i] = updated;
    }
    renderTimeline();
  }
}

// ------------------------------------------------------------------ línea de tiempo
const JOIN_ICON = { corte: "│", fade: "◐", fadeblack: "●", fadewhite: "○", dissolve: "░", circleopen: "◎", circleclose: "◉", pixelize: "▦", zoomin: "⊕" };

function renderTimeline() {
  if (!S.p || S.dragSid) return;
  const parts = [];
  let total = 0;
  S.p.scenes.forEach((s, i) => {
    if (i > 0) {
      const t = S.p.scenes[i - 1].transition || { type: "corte" };
      parts.push(`<div class="join ${t.type === "corte" ? "cut" : ""}" data-join="${S.p.scenes[i - 1].id}"
        title="Transición: ${esc(S.meta.transitions[t.type] || t.type)} (${fmt(t.duration)} s) — clic para cambiar">
        <span>${JOIN_ICON[t.type] || "⟩"}</span></div>`);
      if (t.type !== "corte") total -= Math.min(t.duration || 0, playDur(s));
    }
    const v = activeVer(s);
    const thumb = v?.thumb || s.keyframe;
    const d = playDur(s);
    total += d;
    const w = S.mobile ? Math.max(104, Math.min(190, d * 20)) : Math.max(124, d * S.zoom);
    const job = jobFor(s.id);
    let badge = "";
    if (job) badge = `<span class="badge run">${job.status === "en_cola" ? "en cola" : Math.round(job.progress * 100) + "%"}</span>`;
    else if (s.status === "running" || s.status === "queued") badge = `<span class="badge run">${s.status === "queued" ? "en cola" : "generando…"}</span>`;
    else if (s.status === "error") badge = `<span class="badge err" title="${esc(s.error)}">error</span>`;
    else if (!v && s.keyframe) badge = `<span class="badge">imagen</span>`;
    else if (!v) badge = `<span class="badge">vacía</span>`;
    else if (s.versions.length > 1) badge = `<span class="badge">v${s.versions.indexOf(v) + 1}/${s.versions.length}</span>`;
    const cont = (s.continuity_prev ? "🔗" : "") + (s.characters?.length ? "👤" : "") + (s.text?.content ? "💬" : "");
    parts.push(`<div class="card ${s.id === S.sel ? "sel" : ""}" draggable="true" data-sid="${s.id}" style="width:${w}px">
      ${thumb ? `<div class="thumb" style="background-image:url('${media(thumb)}')"></div>` : `<div class="thumb ph">${i + 1}</div>`}
      <div class="shade"></div><span class="num">${i + 1}</span>${cont ? `<span class="cont">${cont}</span>` : ""}${badge}
      <div class="info"><b>${esc(s.title || "Escena")}</b><span>${fmt(d)} s · ${esc(S.meta.cameras[s.camera] || "")}</span></div>
      <div class="bar" style="width:${job ? Math.max(3, job.progress * 100) : 0}%"></div>
    </div>`);
  });
  parts.push(`<div class="add-card" data-add="1" title="Añadir escena al final">＋</div>`);
  $("#track").innerHTML = parts.join("");
  $("#tlInfo").textContent = `${S.p.scenes.length} escenas · ${fmt(Math.max(0, total))} s`;
}

function updateProgress() {
  for (const card of $$("#track .card")) {
    const job = jobFor(card.dataset.sid);
    const bar = $(".bar", card);
    if (bar) bar.style.width = job ? Math.max(3, job.progress * 100) + "%" : "0";
    const b = $(".badge.run", card);
    if (b && job) b.textContent = job.status === "en_cola" ? "en cola" : Math.round(job.progress * 100) + "%";
  }
  updateBusy();
}

function bindTimeline() {
  const track = $("#track");
  track.addEventListener("click", e => {
    const card = e.target.closest(".card");
    if (card) return selectScene(card.dataset.sid);
    const join = e.target.closest(".join");
    if (join) {
      selectScene(join.dataset.join);
      if (S.mobile) setMTab("editar");
      openTab("edicion");
      const t = $("#transTitle");
      t.scrollIntoView({ behavior: "smooth", block: "center" });
      t.classList.remove("flash"); void t.offsetWidth; t.classList.add("flash");
      return;
    }
    if (e.target.closest("[data-add]")) addScene();
  });
  track.addEventListener("dragstart", e => {
    const card = e.target.closest(".card");
    if (!card) return;
    S.dragSid = card.dataset.sid;
    e.dataTransfer.effectAllowed = "move";
  });
  track.addEventListener("dragover", e => {
    const card = e.target.closest(".card");
    if (!card || !S.dragSid) return;
    e.preventDefault();
    $$(".card.drag-over").forEach(c => c.classList.remove("drag-over"));
    card.classList.add("drag-over");
  });
  track.addEventListener("dragend", () => { S.dragSid = null; renderTimeline(); });
  track.addEventListener("drop", async e => {
    const card = e.target.closest(".card");
    const from = S.dragSid;
    S.dragSid = null;
    if (!card || !from || card.dataset.sid === from) return renderTimeline();
    e.preventDefault();
    const r = card.getBoundingClientRect();
    const after = e.clientX > r.left + r.width / 2;
    const ids = S.p.scenes.map(s => s.id).filter(id => id !== from);
    let idx = ids.indexOf(card.dataset.sid) + (after ? 1 : 0);
    ids.splice(idx, 0, from);
    S.p.scenes.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    renderTimeline();
    await guard(() => api("POST", `/api/projects/${S.p.id}/scenes/reorder`, { order: ids }));
    await reloadProject();
  });
}

async function selectScene(sid) {
  if (sid === S.sel) return;
  await flushScene();
  S.sel = sid;
  closeRegion();
  S.viewerKey = "";
  renderTimeline();
  syncInspector(true);
  renderViewer(true);
  if (S.view !== "scene") setView("scene");
}

async function addScene(after = null) {
  await flushScene();
  const r = await guard(() => api("POST", `/api/projects/${S.p.id}/scenes`, after ? { after } : {}));
  if (!r) return;
  S.p = r.project || S.p;
  await reloadProject();
  await selectScene(r.id);
  if (S.mobile) setMTab("editar");
  openTab("escena");
  $("#scenePrompt").focus();
}

// ------------------------------------------------------------------ visor
const player = () => $("#player");
const still = () => $("#stillImg");

function displayTime() {
  const s = scene(), v = activeVer(s);
  if (!v || S.show !== "video") return 0;
  const [a] = verRange(v);
  return Math.max(0, (player().currentTime - a) / (s.speed || 1));
}

function renderViewer(force) {
  const s = scene();
  const pl = player(), im = still();
  const v = activeVer(s);
  const avail = { video: !!v, keyframe: !!s?.keyframe, end_frame: !!s?.end_frame };
  if (!avail[S.show]) S.show = avail.video ? "video" : avail.keyframe ? "keyframe" : avail.end_frame ? "end_frame" : "video";
  const nAvail = Object.values(avail).filter(Boolean).length;
  $("#showToggle").classList.toggle("hidden", nAvail < 2 || S.view !== "scene");
  $$("#showToggle button").forEach(b => {
    b.classList.toggle("hidden", !avail[b.dataset.show]);
    b.classList.toggle("active", b.dataset.show === S.show);
  });
  let src = "", kind = "none";
  if (s && S.show === "video" && v) { src = media(v.video); kind = "video"; }
  else if (s && S.show !== "video" && s[S.show]) { src = media(s[S.show]); kind = "img"; }
  const key = `${s?.id}|${kind}|${src}`;
  if (force || key !== S.viewerKey) {
    S.viewerKey = key;
    if (kind === "video") {
      im.classList.add("hidden"); pl.classList.remove("hidden");
      if (pl.getAttribute("src") !== src) { pl.src = src; pl.load(); }
    } else {
      pl.pause(); pl.classList.add("hidden"); pl.removeAttribute("src"); pl.load();
      if (kind === "img") { im.src = src; im.classList.remove("hidden"); } else { im.classList.add("hidden"); im.removeAttribute("src"); }
    }
    $("#stageEmpty").classList.toggle("hidden", kind !== "none");
  }
  if (kind === "video") {
    pl.playbackRate = Math.min(16, Math.max(0.0625, s.speed || 1));
  }
  $("#controls").classList.toggle("hidden", kind !== "video");
  $("#btnRegion").disabled = !(s && (v || s.keyframe));
  updateTimeLabel();
  updateBusy();
  if (S.region) { renderScopes(); requestAnimationFrame(layoutMask); }
}

function updateBusy() {
  const s = scene();
  const job = s && jobFor(s.id);
  const inBatch = !job && s && (s.status === "running" || s.status === "queued");
  $("#stageBusy").classList.toggle("hidden", !job && !inBatch);
  if (job) $("#stageBusyText").textContent = `${job.label} · ${job.status === "en_cola" ? "en cola" : Math.round(job.progress * 100) + "%"}\n${job.message || ""}`;
  else if (inBatch) $("#stageBusyText").textContent = s.message || "Generando…";
}

function updateTimeLabel() {
  const s = scene();
  if (!s) return;
  const d = playDur(s), t = displayTime();
  $("#timeLabel").textContent = `${fmt(t)} / ${fmt(d)} s`;
  if (!S.scrubbing) $("#scrub").value = d ? Math.round((t / d) * 1000) : 0;
  $("#btnPlay").textContent = player().paused ? "▶" : "❚❚";
}

function bindPlayer() {
  const pl = player();
  pl.addEventListener("loadedmetadata", () => {
    const v = activeVer(scene());
    if (v) pl.currentTime = verRange(v)[0];
    if (S.region) layoutMask();
    updateTimeLabel();
  });
  pl.addEventListener("seeked", updateTimeLabel);
  const tick = () => {
    const s = scene(), v = activeVer(s);
    if (v && S.show === "video") {
      const [a, b] = verRange(v);
      if (pl.currentTime >= b - 0.02) {
        if ($("#loopChk").checked && !pl.paused) pl.currentTime = a;
        else { pl.pause(); pl.currentTime = Math.max(a, b - 0.04); }
      } else if (pl.currentTime < a - 0.05) pl.currentTime = a;
    }
    updateTimeLabel();
    if (!pl.paused) requestAnimationFrame(tick);
  };
  pl.addEventListener("play", () => requestAnimationFrame(tick));
  pl.addEventListener("pause", updateTimeLabel);
  $("#btnPlay").onclick = togglePlay;
  const scrub = $("#scrub");
  scrub.addEventListener("input", () => {
    S.scrubbing = true;
    const s = scene(), v = activeVer(s);
    if (!v) return;
    const [a] = verRange(v);
    pl.currentTime = a + (scrub.value / 1000) * playDur(s) * (s.speed || 1);
    updateTimeLabel();
  });
  scrub.addEventListener("change", () => { S.scrubbing = false; });
  $$("#showToggle button").forEach(b => b.onclick = () => { S.show = b.dataset.show; S.viewerKey = ""; renderViewer(true); });
  window.addEventListener("resize", () => S.region && layoutMask());
  still().addEventListener("load", () => S.region && layoutMask());
}

function togglePlay() {
  const pl = player();
  if (S.show !== "video" || !pl.src) return;
  if (pl.paused) {
    const v = activeVer(scene());
    if (v) { const [a, b] = verRange(v); if (pl.currentTime >= b - 0.05) pl.currentTime = a; }
    pl.play();
  } else pl.pause();
}

function setView(view) {
  S.view = view;
  $$(".viewer-tabs .tab").forEach(t => t.classList.toggle("active", t.dataset.view === view));
  $("#sceneView").classList.toggle("hidden", view !== "scene");
  $("#filmView").classList.toggle("hidden", view !== "film");
  $("#showToggle").classList.toggle("hidden", view !== "scene");
  if (view === "film") { player().pause(); renderFilm(); } else { $("#filmPlayer").pause(); renderViewer(false); }
  if (S.mobile) {
    const want = view === "film" ? "pelicula" : S.mtab === "pelicula" ? "ver" : S.mtab;
    if (want !== S.mtab) setMTab(want);
  }
}

// ------------------------------------------------------------------ edición por región (máscara)
const maskEl = () => $("#maskCanvas");

function openRegion() {
  const s = scene();
  if (!s || !(activeVer(s) || s.keyframe)) return;
  if (S.show === "end_frame") { S.show = s.keyframe ? "keyframe" : "video"; renderViewer(true); }
  S.region = true;
  document.body.classList.add("region");
  if (S.mobile && S.mtab !== "ver") setMTab("ver");
  player().pause();
  $("#regionPanel").classList.remove("hidden");
  maskEl().classList.add("on");
  $("#btnRegion").classList.add("primary");
  renderScopes();
  requestAnimationFrame(layoutMask);
  if (!S.mobile) $("#regionInstruction").focus();
}

function closeRegion() {
  S.region = false;
  document.body.classList.remove("region");
  $("#regionPanel").classList.add("hidden");
  maskEl().classList.remove("on");
  $("#btnRegion").classList.remove("primary");
}

function renderScopes() {
  const s = scene();
  const onVideo = S.show === "video" && activeVer(s);
  const scopes = onVideo ? [
    ["reanimar", "Reanimar toda la escena", "El fotograma editado pasa a ser el inicio y se vuelve a animar."],
    ["desde_aqui", "Solo desde este momento", "Divide la escena aquí y regenera solo lo que viene después."],
    ["video", "Todo el clip (vídeo→vídeo)", "Edita el clip entero y mezcla solo la zona pintada."],
    ["imagen", "Solo guardar la imagen", "Guarda el fotograma editado como imagen clave, sin animar."],
  ] : [
    ["imagen", "Solo la imagen clave", "Cambia la imagen; luego puedes pulsar Animar."],
    ["reanimar", "Imagen y animar", "Cambia la imagen clave y anima la escena."],
  ];
  if (!scopes.find(x => x[0] === S.scope)) S.scope = scopes[0][0];
  $("#regionScopes").innerHTML = scopes.map(([k, t, d]) => `<label class="scope ${k === S.scope ? "on" : ""}" title="${esc(d)}">
    <input type="radio" name="scope" value="${k}" ${k === S.scope ? "checked" : ""}><span>${t}</span></label>`).join("") +
    `<div class="scope-desc">${esc(scopes.find(x => x[0] === S.scope)[2])}</div>`;
  $$("#regionScopes input").forEach(r => r.onchange = () => { S.scope = r.value; renderScopes(); });
  $("#regionSourceHint").textContent = onVideo
    ? `Se edita el fotograma del segundo ${fmt(displayTime())} (mueve el visor para elegir otro).`
    : "Se edita la imagen clave.";
}

function layoutMask() {
  const c = maskEl();
  const onVideo = S.show === "video";
  const el = onVideo ? player() : still();
  const nw = onVideo ? el.videoWidth : el.naturalWidth;
  const nh = onVideo ? el.videoHeight : el.naturalHeight;
  if (!nw || !nh) return;
  if (c.width !== nw || c.height !== nh) { c.width = nw; c.height = nh; }
  const r = el.getBoundingClientRect(), sr = $("#stage").getBoundingClientRect();
  Object.assign(c.style, { left: `${r.left - sr.left}px`, top: `${r.top - sr.top}px`, width: `${r.width}px`, height: `${r.height}px` });
}

function bindMask() {
  const c = maskEl();
  const ctx = c.getContext("2d");
  let drawing = false, last = null;
  const pt = e => {
    const r = c.getBoundingClientRect();
    return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height, c.width / r.width];
  };
  const stroke = (a, b) => {
    ctx.globalCompositeOperation = S.brush === "erase" ? "destination-out" : "source-over";
    ctx.strokeStyle = "rgb(255,64,170)"; ctx.fillStyle = "rgb(255,64,170)";
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.lineWidth = $("#brushSize").value * b[2];
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  };
  c.addEventListener("pointerdown", e => { drawing = true; c.setPointerCapture(e.pointerId); last = pt(e); stroke(last, last); });
  c.addEventListener("pointermove", e => { if (!drawing) return; const p = pt(e); stroke(last, p); last = p; });
  const end = () => { drawing = false; };
  c.addEventListener("pointerup", end);
  c.addEventListener("pointercancel", end);
  $$("#brushMode button").forEach(b => b.onclick = () => {
    S.brush = b.dataset.mode;
    $$("#brushMode button").forEach(x => x.classList.toggle("active", x === b));
  });
  $("#btnMaskClear").onclick = () => ctx.clearRect(0, 0, c.width, c.height);
  $("#btnMaskInvert").onclick = () => {
    const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const on = d[i + 3] > 20; d[i] = 255; d[i + 1] = 64; d[i + 2] = 170; d[i + 3] = on ? 0 : 255; }
    ctx.putImageData(img, 0, 0);
  };
}

function maskPainted() {
  const c = maskEl();
  if (!c.width) return false;
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 16) if (d[i] > 20) return true;
  return false;
}

function maskBlob() {
  const c = maskEl();
  const out = document.createElement("canvas");
  out.width = c.width; out.height = c.height;
  const src = c.getContext("2d").getImageData(0, 0, c.width, c.height);
  const o = out.getContext("2d"), dst = o.createImageData(c.width, c.height);
  for (let i = 0; i < src.data.length; i += 4) {
    const v = src.data[i + 3] > 20 ? 255 : 0;
    dst.data[i] = dst.data[i + 1] = dst.data[i + 2] = v; dst.data[i + 3] = 255;
  }
  o.putImageData(dst, 0, 0);
  return new Promise(r => out.toBlob(r, "image/png"));
}

async function applyRegion() {
  const s = scene();
  const instruction = $("#regionInstruction").value.trim();
  if (!instruction) return toast("Escribe qué quieres cambiar", "err");
  await flushScene();
  const fd = new FormData();
  fd.append("instruction", instruction);
  fd.append("scope", S.scope);
  fd.append("source", S.show === "video" ? "video" : "keyframe");
  fd.append("time", String(displayTime()));
  if (maskPainted()) fd.append("mask", await maskBlob(), "mask.png");
  const job = await guard(() => api("POST", sceneUrl(s.id, "/edit_region"), fd, true));
  if (job) {
    toast("Edición en marcha…");
    maskEl().getContext("2d").clearRect(0, 0, maskEl().width, maskEl().height);
    closeRegion();
    trackJob(job);
  }
}

// ------------------------------------------------------------------ inspector
function openTab(name) {
  $$(".insp-tabs .tab").forEach(t => t.classList.toggle("active", t.dataset.tab === name));
  $$(".tab-body").forEach(b => b.classList.toggle("hidden", b.dataset.body !== name));
}

function setVal(sel, val) {
  const el = $(sel);
  if (!el || document.activeElement === el) return;
  if (el.type === "checkbox") el.checked = !!val;
  else el.value = val ?? "";
}

function renderSummary() {
  const s = scene(), el = $("#mSummary");
  if (!s) { el.innerHTML = `<p class="hint">Añade una escena con «＋ Escena».</p>`; return; }
  const i = S.p.scenes.findIndex(x => x.id === s.id);
  const style = S.meta.styles[s.style || S.p.style]?.name || "";
  const chars = (S.p.characters || []).filter(c => s.characters?.includes(c.id)).map(c => "👤 " + c.name);
  const tags = [`${fmt(playDur(s))} s`, S.meta.cameras[s.camera], style, ...chars, s.text?.content ? "💬 texto" : ""].filter(Boolean);
  el.innerHTML = `<div class="row"><b>${i + 1}. ${esc(s.title || "Escena")}</b><span class="spacer"></span><span class="hint">✏️ Editar</span></div>
    <p>${s.prompt ? esc(s.prompt) : `<span class="hint">Sin descripción todavía. Toca aquí para escribir qué pasa en la escena.</span>`}</p>
    <div class="tags">${tags.map(t => `<span>${esc(t)}</span>`).join("")}</div>`;
}

function syncInspector(force) {
  renderSummary();
  const s = scene();
  $("#inspEmpty").classList.toggle("hidden", !!s);
  $("#inspBody").classList.toggle("hidden", !s);
  if (!s) return;
  const p = S.p;
  const styleName = S.meta.styles[p.style]?.name || p.style;
  if (document.activeElement !== $("#sceneStyle")) {
    $("#sceneStyle").innerHTML = `<option value="">Del proyecto (${esc(styleName)})</option>` +
      Object.entries(S.meta.styles).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join("");
  }
  setVal("#sceneTitle", s.title);
  setVal("#scenePrompt", s.prompt);
  setVal("#sceneStyle", s.style || "");
  setVal("#sceneCamera", s.camera);
  setVal("#sceneDuration", s.duration);
  $("#durVal").textContent = `${fmt(s.duration)} s`;
  setVal("#sceneMotion", s.motion);
  $("#motionVal").textContent = ["Muy sutil", "Suave", "Natural", "Intenso"][Math.min(3, Math.floor((s.motion ?? 0.5) * 4))];
  $$("#sceneMode button").forEach(b => b.classList.toggle("active", b.dataset.mode === (s.mode || "auto")));
  setVal("#contPrev", s.continuity_prev);
  setVal("#contNext", s.continuity_next);
  setVal("#sceneNegative", s.negative_prompt);
  setVal("#sceneSeed", s.seed ?? "");
  const idx = S.p.scenes.findIndex(x => x.id === s.id);
  $("#sceneNum").textContent = `${idx + 1}/${S.p.scenes.length}`;
  $("#btnPrevScene").disabled = $("#btnMoveLeft").disabled = idx <= 0;
  $("#btnNextScene").disabled = $("#btnMoveRight").disabled = idx >= S.p.scenes.length - 1;
  const st = $("#sceneStatus");
  const job = jobFor(s.id);
  const label = job ? (job.status === "en_cola" ? "en cola" : "generando") :
    { done: "lista", error: "error", idle: activeVer(s) ? "lista" : "sin generar" }[s.status] || s.status;
  st.textContent = label;
  st.className = "status " + (job ? "running" : s.status === "error" ? "error" : activeVer(s) ? "done" : "");
  st.title = s.error || "";
  // personajes
  const chars = p.characters || [];
  $("#sceneChars").innerHTML = chars.length ? chars.map(c => `<span class="chip ${s.characters?.includes(c.id) ? "on" : ""}" data-cid="${c.id}">
      ${c.image ? `<img src="${media(c.image)}">` : `<span class="ph">👤</span>`}${esc(c.name)}</span>`).join("")
    : `<span class="hint">Aún no hay personajes. Créalos en «👤 Personajes» para mantenerlos iguales en todas las escenas.</span>`;
  // imágenes
  $("#kfSlot").innerHTML = s.keyframe ? `<img src="${media(s.keyframe)}">` : "Sin imagen clave";
  $("#efSlot").innerHTML = s.end_frame ? `<img src="${media(s.end_frame)}">` : "Sin imagen final";
  $("#kfHistory").innerHTML = (s.keyframes || []).slice().reverse().map(k =>
    `<img src="${media(k)}" data-kf="${k}" class="${k === s.keyframe ? "on" : ""}" title="Usar esta imagen clave">`).join("");
  // edición
  const v = activeVer(s);
  if (v) {
    setVal("#trimIn", fmt(v.trim_in || 0));
    setVal("#trimOut", v.trim_out == null ? "" : fmt(v.trim_out));
  } else { setVal("#trimIn", ""); setVal("#trimOut", ""); }
  ["#trimIn", "#trimOut", "#btnMarkIn", "#btnMarkOut", "#btnTrimReset", "#btnSplit", "#btnExtend"].forEach(x => $(x).disabled = !v);
  setVal("#sceneSpeed", s.speed ?? 1);
  $("#speedVal").textContent = `${(s.speed ?? 1).toFixed(2)}×`;
  setVal("#sceneFit", s.fit || "cover");
  setVal("#sceneReverse", s.reverse);
  setVal("#sceneGrade", s.grade || "auto");
  const t = s.text || {};
  setVal("#textContent", t.content);
  setVal("#textPos", t.position || "bottom");
  setVal("#textSize", t.size ?? 5);
  setVal("#textColor", t.color || "#ffffff");
  setVal("#textStart", t.start ?? 0);
  setVal("#textEnd", t.end ?? "");
  const tr = s.transition || { type: "fade", duration: 0.5 };
  setVal("#transType", tr.type);
  setVal("#transDur", tr.duration);
  $("#transDurVal").textContent = `${fmt(tr.duration)} s`;
  const isLast = S.p.scenes[S.p.scenes.length - 1]?.id === s.id;
  $("#btnAiTransition").disabled = isLast;
  $("#transTitle").textContent = isLast ? "Transición (última escena: no se usa)" : "Transición a la siguiente escena";
  // versiones
  $("#verCount").textContent = s.versions.length || "";
  $("#versionList").innerHTML = s.versions.length ? s.versions.slice().reverse().map(x => {
    const n = s.versions.indexOf(x) + 1;
    const date = new Date(x.created * 1000).toLocaleString();
    return `<div class="ver ${x.id === s.active_version ? "on" : ""}">
      <img src="${media(x.thumb)}" alt="">
      <div class="meta"><b>v${n} · ${esc(x.kind)}</b> · ${fmt(x.duration)} s${x.seed ? ` · semilla ${x.seed}` : ""}<br>
        ${esc(x.provider)} ${x.model ? "· " + esc(x.model) : ""}<div class="p" title="${esc(x.prompt)}">${esc(x.prompt || "")}</div>
        <div class="row">${x.id === s.active_version ? `<span class="ok-txt">● En uso</span>` :
          `<button class="btn sm" data-use="${x.id}">Usar</button>`}
          <button class="btn sm ghost danger" data-delver="${x.id}">Borrar</button><span class="hint">${date}</span></div></div></div>`;
  }).join("") : `<p class="hint">Todavía no hay versiones. Genera la escena o importa un vídeo.</p>`;
}

function bindInspector() {
  $$(".insp-tabs .tab").forEach(t => t.onclick = () => openTab(t.dataset.tab));
  const on = (sel, ev, fn) => $(sel).addEventListener(ev, fn);
  on("#sceneTitle", "input", e => patchScene({ title: e.target.value }));
  on("#scenePrompt", "input", e => patchScene({ prompt: e.target.value }));
  on("#sceneStyle", "change", e => patchScene({ style: e.target.value || null }, 0));
  on("#sceneCamera", "change", e => patchScene({ camera: e.target.value }, 0));
  on("#sceneDuration", "input", e => { $("#durVal").textContent = `${fmt(+e.target.value)} s`; patchScene({ duration: +e.target.value }); });
  on("#sceneMotion", "input", e => { patchScene({ motion: +e.target.value }); syncInspector(); });
  $$("#sceneMode button").forEach(b => b.onclick = () => { patchScene({ mode: b.dataset.mode }, 0); syncInspector(); });
  on("#contPrev", "change", e => patchScene({ continuity_prev: e.target.checked }, 0));
  on("#contNext", "change", e => patchScene({ continuity_next: e.target.checked }, 0));
  on("#sceneNegative", "input", e => patchScene({ negative_prompt: e.target.value }));
  on("#sceneSeed", "input", e => patchScene({ seed: e.target.value === "" ? null : parseInt(e.target.value, 10) }));
  on("#btnSeedRandom", "click", () => { patchScene({ seed: null }, 0); setVal("#sceneSeed", ""); });
  on("#btnSeedFromVersion", "click", () => {
    const v = activeVer(scene());
    if (!v?.seed) return toast("La versión actual no tiene semilla registrada", "err");
    patchScene({ seed: v.seed }, 0); setVal("#sceneSeed", v.seed); toast(`Semilla fijada: ${v.seed}`);
  });
  $("#sceneChars").addEventListener("click", e => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    const s = scene();
    const set = new Set(s.characters || []);
    set.has(chip.dataset.cid) ? set.delete(chip.dataset.cid) : set.add(chip.dataset.cid);
    patchScene({ characters: [...set] }, 0);
    syncInspector();
  });
  // acciones IA
  const run = (tail, msg) => async () => {
    await flushScene();
    const s = scene();
    const job = await guard(() => api("POST", sceneUrl(s.id, tail)));
    if (job) { toast(msg); trackJob(job); if (S.mobile) setMTab("ver"); }
  };
  on("#btnKeyframe", "click", run("/keyframe", "Creando imagen clave…"));
  on("#btnKfGen", "click", run("/keyframe", "Creando imagen clave…"));
  on("#btnAnimate", "click", run("/animate", "Animando escena…"));
  on("#btnGenerate", "click", run("/generate", "Generando escena…"));
  on("#btnEnhance", "click", enhancePrompt);
  // imágenes
  const upload = (target) => async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    const fd = new FormData();
    fd.append("file", f); fd.append("target", target);
    toast(target === "video" ? "Importando vídeo…" : "Subiendo imagen…");
    const r = await guard(() => api("POST", sceneUrl(S.sel, "/upload"), fd, true));
    if (r) {
      if (target === "video") S.show = "video"; else S.show = target;
      await reloadProject();
      toast("Listo", "ok");
    }
  };
  on("#kfUpload", "change", upload("keyframe"));
  on("#efUpload", "change", upload("end_frame"));
  on("#videoUpload", "change", upload("video"));
  const fromFrame = target => async () => {
    const s = scene();
    if (!activeVer(s)) return toast("La escena no tiene vídeo", "err");
    const r = await guard(() => api("POST", sceneUrl(s.id, "/frame_to_image"), { time: displayTime(), target }));
    if (r) { await reloadProject(); toast(`Fotograma del segundo ${fmt(displayTime())} guardado`, "ok"); }
  };
  on("#btnKfFromFrame", "click", fromFrame("keyframe"));
  on("#btnEfFromFrame", "click", fromFrame("end_frame"));
  on("#btnKfRemove", "click", () => { patchScene({ keyframe: null }, 0); S.viewerKey = ""; syncInspector(); renderViewer(true); renderTimeline(); });
  on("#btnEfRemove", "click", () => { patchScene({ end_frame: null }, 0); S.viewerKey = ""; syncInspector(); renderViewer(true); });
  on("#btnKfEdit", "click", () => {
    if (!scene()?.keyframe) return toast("Primero crea o sube una imagen clave", "err");
    setView("scene"); S.show = "keyframe"; renderViewer(true); openRegion();
  });
  $("#kfHistory").addEventListener("click", e => {
    const k = e.target.dataset?.kf;
    if (!k) return;
    patchScene({ keyframe: k }, 0); syncInspector(); S.viewerKey = ""; renderViewer(true); renderTimeline();
  });
  // edición
  const putVersion = async body => {
    const s = scene(), v = activeVer(s);
    if (!v) return;
    const r = await guard(() => api("PUT", sceneUrl(s.id, `/versions/${v.id}`), body));
    if (r) { await reloadProject(); }
  };
  on("#trimIn", "change", e => putVersion({ trim_in: +e.target.value || 0 }));
  on("#trimOut", "change", e => putVersion({ trim_out: e.target.value === "" ? null : +e.target.value }));
  on("#btnMarkIn", "click", () => putVersion({ trim_in: player().currentTime }));
  on("#btnMarkOut", "click", () => putVersion({ trim_out: player().currentTime }));
  on("#btnTrimReset", "click", () => putVersion({ trim_in: 0, trim_out: null }));
  on("#sceneSpeed", "input", e => {
    const v = +e.target.value;
    $("#speedVal").textContent = `${v.toFixed(2)}×`;
    patchScene({ speed: v }); player().playbackRate = v; renderTimeline();
  });
  on("#sceneFit", "change", e => patchScene({ fit: e.target.value }, 0));
  on("#sceneReverse", "change", e => { patchScene({ reverse: e.target.checked }, 0); if (e.target.checked) toast("La reversa se ve en «👁 Vista previa» y en el render"); });
  on("#sceneGrade", "change", e => patchScene({ grade: e.target.value }, 0));
  on("#textContent", "input", e => patchScene({ text: { content: e.target.value } }));
  on("#textPos", "change", e => patchScene({ text: { position: e.target.value } }, 0));
  on("#textSize", "input", e => patchScene({ text: { size: +e.target.value } }));
  on("#textColor", "input", e => patchScene({ text: { color: e.target.value } }));
  on("#textStart", "change", e => patchScene({ text: { start: +e.target.value || 0 } }, 0));
  on("#textEnd", "change", e => patchScene({ text: { end: e.target.value === "" ? null : +e.target.value } }, 0));
  const transPatch = () => {
    const type = $("#transType").value, duration = +$("#transDur").value;
    $("#transDurVal").textContent = `${fmt(duration)} s`;
    patchScene({ transition: { type, duration: type === "corte" ? 0 : (duration || 0.5) } }, 200);
  };
  on("#transType", "change", () => { transPatch(); setTimeout(syncInspector, 250); });
  on("#transDur", "input", transPatch);
  on("#btnSplit", "click", async () => {
    await flushScene();
    const s = scene();
    const r = await guard(() => api("POST", sceneUrl(s.id, "/split"), { time: displayTime() }));
    if (r) { await reloadProject(); toast("Escena dividida. Selecciona una parte para regenerarla o editarla.", "ok"); }
  });
  on("#btnExtend", "click", () => promptModal("➕ Extender escena",
    "Crea una escena nueva que continúa desde el último fotograma. ¿Qué pasa a continuación? (vacío = misma descripción)",
    "Ej.: ahora se gira hacia la cámara y desenvaina su espada", async (text) => {
      await flushScene();
      const r = await guard(() => api("POST", sceneUrl(S.sel, "/extend"), { prompt: text }));
      if (r) { await reloadProject(); trackJob(r.job); await selectScene(r.id); }
    }));
  on("#btnAiTransition", "click", () => promptModal("🔀 Transición con IA",
    "Genera un plano que empieza en el final de esta escena y termina en el inicio de la siguiente. Describe cómo (opcional):",
    "Ej.: la cámara atraviesa las nubes y aparece la ciudad", async (text) => {
      await flushScene();
      const r = await guard(() => api("POST", sceneUrl(S.sel, "/transition"), { prompt: text, duration: 3 }));
      if (r) { await reloadProject(); trackJob(r.job); await selectScene(r.id); }
    }));
  on("#btnPreview", "click", async () => {
    await flushScene();
    const job = await guard(() => api("POST", sceneUrl(S.sel, "/preview")));
    if (job) { toast("Preparando vista previa con efectos…"); trackJob(job); }
  });
  const stepScene = dir => {
    const i = S.p.scenes.findIndex(x => x.id === S.sel), t = S.p.scenes[i + dir];
    if (t) selectScene(t.id);
  };
  on("#btnPrevScene", "click", () => stepScene(-1));
  on("#btnNextScene", "click", () => stepScene(1));
  const moveScene = async dir => {
    await flushScene();
    const ids = S.p.scenes.map(x => x.id), i = ids.indexOf(S.sel), j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await guard(() => api("POST", `/api/projects/${S.p.id}/scenes/reorder`, { order: ids }));
    await reloadProject();
    syncInspector(true);
  };
  on("#btnMoveLeft", "click", () => moveScene(-1));
  on("#btnMoveRight", "click", () => moveScene(1));
  on("#btnDuplicate", "click", async () => {
    await flushScene();
    const r = await guard(() => api("POST", sceneUrl(S.sel, "/duplicate")));
    if (r) { await reloadProject(); await selectScene(r.id); }
  });
  on("#btnDelete", "click", async () => {
    const s = scene();
    if (!confirm(`¿Eliminar «${s.title}»?`)) return;
    await flushScene();
    const ok = await guard(() => api("DELETE", sceneUrl(s.id)));
    if (ok) { S.sel = null; await reloadProject(); }
  });
  $("#versionList").addEventListener("click", async e => {
    const use = e.target.dataset.use, del = e.target.dataset.delver;
    const s = scene();
    if (use) { await guard(() => api("PUT", sceneUrl(s.id, `/versions/${use}`), { activate: true })); S.show = "video"; await reloadProject(); }
    if (del && confirm("¿Borrar esta versión?")) { await guard(() => api("DELETE", sceneUrl(s.id, `/versions/${del}`))); await reloadProject(); }
  });
}

async function enhancePrompt() {
  await flushScene();
  const s = scene();
  if (!(s.prompt || "").trim()) return toast("Escribe primero una descripción", "err");
  const btn = $("#btnEnhance");
  btn.textContent = "✨ Pensando…"; btn.disabled = true;
  const old = s.prompt;
  const r = await guard(() => api("POST", sceneUrl(s.id, "/enhance"), { prompt: s.prompt }));
  btn.textContent = "✨ Mejorar con IA"; btn.disabled = false;
  if (!r) return;
  patchScene({ prompt: r.prompt }, 0);
  setVal("#scenePrompt", r.prompt);
  toast("Prompt mejorado. Puedes editarlo.", "ok", { label: "Deshacer", fn: () => { patchScene({ prompt: old }, 0); setVal("#scenePrompt", old); } }, 9000);
}

// ------------------------------------------------------------------ película
function renderFilm() {
  if (!S.p) return;
  const renders = S.p.renders || [];
  if (!renders.find(r => r.id === S.renderSel)) S.renderSel = renders[0]?.id || null;
  const r = renders.find(x => x.id === S.renderSel);
  $("#filmEmpty").classList.toggle("hidden", !!r);
  const fp = $("#filmPlayer");
  fp.classList.toggle("hidden", !r);
  const src = r ? media(r.file) : "";
  if (src !== S.filmKey) { S.filmKey = src; if (src) { fp.src = src; } else { fp.removeAttribute("src"); } fp.load(); }
  const dl = $("#filmDownload");
  dl.classList.toggle("hidden", !r);
  $("#filmShare").classList.toggle("hidden", !r || !ANDROID);
  if (r) { dl.href = src; dl.download = `${(S.p.title || "animacion").replace(/[^\w\- ]+/g, "")}.mp4`; }
  $("#renderList").innerHTML = renders.map(x => `<div class="render-card ${x.id === S.renderSel ? "on" : ""}" data-rid="${x.id}">
    <img src="${media(x.thumb)}"><button class="del" data-delr="${x.id}" title="Borrar">✕</button>
    <div><b>${x.partial ? "Vista previa" : x.quality === "borrador" ? "Borrador" : "Final"}</b> · ${fmt(x.duration)} s · ${x.size}<br>${new Date(x.created * 1000).toLocaleString()}</div></div>`).join("");
}

function bindFilm() {
  $$(".viewer-tabs .tab").forEach(t => t.onclick = () => setView(t.dataset.view));
  const render = q => async () => {
    await flushScene();
    const job = await guard(() => api("POST", `/api/projects/${S.p.id}/render`, { quality: q }));
    if (job) { toast(q === "borrador" ? "Render borrador en marcha…" : "Render final en marcha…"); trackJob(job); }
  };
  $("#btnRenderDraft").onclick = render("borrador");
  $("#btnRenderFinal").onclick = render("final");
  $("#btnRenderTl").onclick = () => { setView("film"); render("final")(); };
  $("#renderList").addEventListener("click", async e => {
    const del = e.target.dataset.delr;
    if (del) {
      if (!confirm("¿Borrar este render?")) return;
      await guard(() => api("DELETE", `/api/projects/${S.p.id}/renders/${del}`));
      return reloadProject();
    }
    const card = e.target.closest(".render-card");
    if (card) { S.renderSel = card.dataset.rid; renderFilm(); $("#filmPlayer").play(); }
  });
}

// ------------------------------------------------------------------ trabajos
function trackJob(job) {
  if (!job) return;
  S.jobs = [job, ...S.jobs.filter(j => j.id !== job.id)];
  S.jobStatus[job.id] = job.status;
  renderJobs();
  updateProgress();
  syncInspector();
  pollSoon();
}

let pollWake = null;
function pollSoon() { if (pollWake) pollWake(); }

async function pollLoop() {
  for (;;) {
    try { await pollJobs(); } catch { /* servidor ocupado */ }
    const active = S.jobs.some(j => ACTIVE.includes(j.status));
    await new Promise(r => { pollWake = r; setTimeout(r, active ? 900 : 4000); });
  }
}

async function pollJobs() {
  if (!S.p) return;
  const jobs = await api("GET", `/api/jobs?project=${S.p.id}`);
  let changed = false;
  for (const j of jobs) {
    const prev = S.jobStatus[j.id];
    if (prev !== j.status) {
      if (prev && !ACTIVE.includes(j.status)) {
        if (j.status === "listo") toast(`✔ ${j.label}`, "ok");
        else if (j.status === "error") toast(`✖ ${j.label}: ${j.error}`, "err");
        if (j.kind === "render" && j.status === "listo" && j.result) {
          S.renderSel = j.result.id; S.filmKey = "";
          setView("film");
        }
      }
      changed = true;
      S.jobStatus[j.id] = j.status;
    }
  }
  S.jobs = jobs;
  renderJobs();
  // trabajos de proyecto (generar todo, guion, render): refresca para ver el avance escena a escena
  const projectLevel = jobs.some(j => ACTIVE.includes(j.status) && !j.scene_id);
  S.pollCount = (S.pollCount || 0) + 1;
  if (changed || (projectLevel && S.pollCount % 3 === 0)) await reloadProject();
  else { updateProgress(); }
}

function renderJobs() {
  const dock = $("#jobsDock");
  const recent = S.jobs.filter(j => ACTIVE.includes(j.status) || (Date.now() / 1000 - (j.finished || 0)) < 600).slice(0, 8);
  const nActive = S.jobs.filter(j => ACTIVE.includes(j.status)).length;
  dock.classList.toggle("empty", !recent.length);
  dock.classList.toggle("busy", nActive > 0);
  $("#jobsCount").textContent = nActive ? `${nActive}` : "";
  const sceneName = id => { const i = S.p.scenes.findIndex(s => s.id === id); return i >= 0 ? ` · ${S.p.scenes[i].title || "Escena " + (i + 1)}` : ""; };
  $("#mJobsCount").textContent = nActive ? `${nActive}` : "";
  $("#jobsList").innerHTML = $("#mJobsList").innerHTML = recent.map(j => `<div class="job ${j.status}">
    <div class="top"><b>${esc(j.label)}${esc(sceneName(j.scene_id))}</b>
      ${ACTIVE.includes(j.status) ? `<button class="btn sm ghost" data-cancel="${j.id}">Cancelar</button>` : `<span class="hint">${{ listo: "✔", error: "✖", cancelado: "—" }[j.status] || ""}</span>`}</div>
    <div class="msg" title="${esc(j.message)}">${esc(j.message)}</div>
    ${ACTIVE.includes(j.status) ? `<div class="pbar"><i style="width:${Math.max(2, j.progress * 100)}%"></i></div>` : ""}
    ${j.error ? `<div class="err">${esc(j.error)}</div>` : ""}
    ${j.logs?.length ? `<details><summary class="hint">Registro</summary><pre>${esc(j.logs.join("\n"))}</pre></details>` : ""}
  </div>`).join("");
}

function bindJobs() {
  $("#jobsHead").onclick = e => { e.stopPropagation(); $("#jobsDock").classList.toggle("collapsed"); };
  document.addEventListener("pointerdown", e => { if (!e.target.closest("#jobsDock")) $("#jobsDock").classList.add("collapsed"); });
  const cancel = async e => {
    const id = e.target.dataset.cancel;
    if (id) { await guard(() => api("POST", `/api/jobs/${id}/cancel`)); pollSoon(); }
  };
  $("#jobsList").addEventListener("click", cancel);
  $("#mJobsList").addEventListener("click", cancel);
}

// ------------------------------------------------------------------ modales
function openModal(title, html, buttons = []) {
  $("#modalTitle").textContent = title;
  const body = $("#modalBody");
  body.innerHTML = html;
  const foot = $("#modalFoot");
  foot.innerHTML = "";
  for (const b of buttons) {
    const el = document.createElement("button");
    el.className = `btn ${b.cls || ""}`;
    el.textContent = b.label;
    el.onclick = b.onClick;
    foot.appendChild(el);
  }
  $("#modalBack").classList.remove("hidden");
  return body;
}
const closeModal = () => $("#modalBack").classList.add("hidden");

function promptModal(title, text, placeholder, onOk) {
  const body = openModal(title, `<p class="hint">${esc(text)}</p><textarea id="pmText" rows="3" placeholder="${esc(placeholder)}"></textarea>`, [
    { label: "Cancelar", onClick: closeModal },
    { label: "Crear", cls: "primary", onClick: () => { const v = $("#pmText").value; closeModal(); onOk(v); } },
  ]);
  $("#pmText", body).focus();
}

function projectModal() {
  const p = S.p;
  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(typeof v === "string" ? v : v.name)}</option>`).join("");
  const list = (arr, cur) => arr.map(k => `<option ${k === cur ? "selected" : ""}>${k}</option>`).join("");
  openModal("🎨 Proyecto", `
    <label class="lbl">Título<input id="pjTitle" value="${esc(p.title)}"></label>
    <div class="grid2">
      <label class="lbl">Estilo visual por defecto<select id="pjStyle">${opt(S.meta.styles, p.style)}</select></label>
      <label class="lbl">Formato<select id="pjAspect">${list(S.meta.aspects, p.aspect)}</select></label>
    </div>
    <div class="grid2">
      <label class="lbl">Resolución<select id="pjRes">${list(S.meta.resolutions, p.resolution)}</select></label>
      <label class="lbl">Fotogramas por segundo<select id="pjFps">${list(["12", "16", "24", "30"], String(p.fps))}</select></label>
    </div>
    <label class="lbl">Mundo / contexto común (se añade a todas las escenas)
      <textarea id="pjGlobal" rows="3" placeholder="Ej.: fantasía medieval, otoño, luz dorada, colores cálidos">${esc(p.global_prompt)}</textarea></label>
    <label class="lbl">Evitar en todo el proyecto (negativo)<input id="pjNeg" value="${esc(p.negative_prompt)}"></label>
    <div class="row wrap" style="margin-top:14px">
      <button class="btn sm" id="pjDup">⧉ Duplicar proyecto</button>
      <button class="btn sm danger" id="pjDel">🗑 Eliminar proyecto</button>
    </div>`, [
    { label: "Cancelar", onClick: closeModal },
    { label: "Guardar", cls: "primary", onClick: async () => {
      const r = await guard(() => api("PUT", `/api/projects/${p.id}`, {
        title: $("#pjTitle").value, style: $("#pjStyle").value, aspect: $("#pjAspect").value,
        resolution: $("#pjRes").value, fps: +$("#pjFps").value, global_prompt: $("#pjGlobal").value,
        negative_prompt: $("#pjNeg").value,
      }));
      if (r) { closeModal(); await reloadProject(); await loadProjects(); toast("Proyecto guardado", "ok"); }
    } },
  ]);
  $("#pjDup").onclick = async () => {
    const r = await guard(() => api("POST", `/api/projects/${p.id}/duplicate`));
    if (r) { closeModal(); await loadProjects(); await openProject(r.id); toast("Proyecto duplicado", "ok"); }
  };
  $("#pjDel").onclick = async () => {
    if (!confirm(`¿Eliminar el proyecto «${p.title}» y todos sus archivos?`)) return;
    await guard(() => api("DELETE", `/api/projects/${p.id}`));
    closeModal();
    S.p = null;
    await loadProjects();
    if (S.projects[0]) await openProject(S.projects[0].id);
    else { const n = await api("POST", "/api/projects", { title: "Mi animación" }); await loadProjects(); await openProject(n.id); }
  };
}

function charactersModal() {
  const draw = () => {
    const chars = S.p.characters || [];
    $("#charList").innerHTML = chars.length ? chars.map(c => `<div class="char">
      ${c.image ? `<img src="${media(c.image)}">` : `<div class="ph">👤</div>`}
      <div class="body"><b>${esc(c.name)}</b><p>${esc(c.description)}</p>
      <div class="row"><button class="btn sm" data-edit="${c.id}">Editar</button><button class="btn sm ghost danger" data-del="${c.id}">Borrar</button></div></div></div>`).join("")
      : `<p class="hint">Sin personajes todavía.</p>`;
  };
  openModal("👤 Personajes", `
    <p class="hint">Define a tus personajes una vez. Al marcarlos en una escena, su descripción se añade al prompt y su imagen
    se usa como referencia para que se vean igual en todas las escenas.</p>
    <div class="char-list" id="charList"></div>
    <div class="box">
      <h4 id="chFormTitle">Nuevo personaje</h4>
      <input type="hidden" id="chId">
      <div class="grid2">
        <label class="lbl">Nombre<input id="chName" placeholder="Ej.: Aiko"></label>
        <label class="lbl">Imagen de referencia (opcional)<input type="file" id="chImg" accept="image/*"></label>
      </div>
      <label class="lbl">Descripción visual (en inglés funciona mejor)
        <textarea id="chDesc" rows="2" placeholder="Ej.: teenage girl, long silver hair, red scarf, blue school uniform, amber eyes"></textarea></label>
      <div class="row" style="margin-top:8px"><div class="spacer"></div>
        <button class="btn ghost" id="chReset">Limpiar</button><button class="btn primary" id="chSave">Guardar personaje</button></div>
    </div>`);
  draw();
  const reset = () => { $("#chId").value = ""; $("#chName").value = ""; $("#chDesc").value = ""; $("#chImg").value = ""; $("#chFormTitle").textContent = "Nuevo personaje"; };
  $("#chReset").onclick = reset;
  $("#chSave").onclick = async () => {
    const name = $("#chName").value.trim();
    if (!name) return toast("Ponle un nombre", "err");
    const fd = new FormData();
    fd.append("name", name); fd.append("description", $("#chDesc").value); fd.append("cid", $("#chId").value);
    if ($("#chImg").files[0]) fd.append("image", $("#chImg").files[0]);
    const r = await guard(() => api("POST", `/api/projects/${S.p.id}/characters`, fd, true));
    if (r) { await reloadProject(); draw(); reset(); toast("Personaje guardado", "ok"); }
  };
  $("#charList").onclick = async e => {
    const id = e.target.dataset.edit || e.target.dataset.del;
    if (!id) return;
    const c = S.p.characters.find(x => x.id === id);
    if (e.target.dataset.del) {
      if (!confirm(`¿Borrar a ${c.name}?`)) return;
      await guard(() => api("DELETE", `/api/projects/${S.p.id}/characters/${id}`));
      await reloadProject(); draw();
    } else {
      $("#chId").value = c.id; $("#chName").value = c.name; $("#chDesc").value = c.description || "";
      $("#chFormTitle").textContent = `Editar: ${c.name}`;
    }
  };
}

function musicModal() {
  const draw = () => {
    const m = S.p.music;
    openModal("🎵 Música de fondo", `
      ${m ? `<div class="box"><b>${esc(m.name || m.file)}</b><audio controls src="${media(m.file)}" style="width:100%;margin-top:8px"></audio></div>` : `<p class="hint">Sin música. Sube un MP3, WAV, OGG o M4A.</p>`}
      <label class="btn">⬆ ${m ? "Cambiar" : "Subir"} música<input type="file" id="muFile" accept="audio/*" hidden></label>
      ${m ? `<div class="grid2">
        <label class="lbl">Volumen <span class="val" id="muVolV">${Math.round(m.volume * 100)}%</span><input type="range" id="muVol" min="0" max="1.5" step="0.05" value="${m.volume}"></label>
        <label class="lbl">Entrada gradual (s)<input type="number" id="muIn" min="0" step="0.5" value="${m.fade_in}"></label>
      </div>
      <div class="grid2">
        <label class="lbl">Salida gradual (s)<input type="number" id="muOut" min="0" step="0.5" value="${m.fade_out}"></label>
        <label class="chk" style="margin-top:30px"><input type="checkbox" id="muLoop" ${m.loop ? "checked" : ""}> Repetir si es más corta</label>
      </div>` : ""}`, m ? [
      { label: "Quitar música", cls: "danger", onClick: async () => { await guard(() => api("DELETE", `/api/projects/${S.p.id}/music`)); await reloadProject(); draw(); } },
      { label: "Guardar", cls: "primary", onClick: async () => {
        await guard(() => api("PUT", `/api/projects/${S.p.id}`, { music: { volume: +$("#muVol").value, fade_in: +$("#muIn").value, fade_out: +$("#muOut").value, loop: $("#muLoop").checked } }));
        await reloadProject(); closeModal(); toast("Música guardada", "ok");
      } },
    ] : []);
    $("#muFile").onchange = async e => {
      const f = e.target.files[0];
      if (!f) return;
      const fd = new FormData(); fd.append("file", f);
      const r = await guard(() => api("POST", `/api/projects/${S.p.id}/music`, fd, true));
      if (r) { await reloadProject(); draw(); }
    };
    const vol = $("#muVol");
    if (vol) vol.oninput = () => { $("#muVolV").textContent = Math.round(vol.value * 100) + "%"; };
  };
  draw();
}

function storyboardModal() {
  const hasClaude = S.meta.claude;
  openModal("📝 Guion con IA", `
    <p class="hint">Escribe tu idea y se convertirá en escenas con descripción, cámara, duración, texto y transiciones.
    Después puedes generar todas de una vez con «⚡ Generar pendientes».</p>
    <label class="lbl">Idea / historia<textarea id="sbIdea" rows="6" placeholder="Ej.: Una joven hechicera descubre un dragón bebé en un bosque encantado. Lo protege de unos cazadores y al final vuelan juntos sobre el castillo al atardecer."></textarea></label>
    <div class="grid3">
      <label class="lbl">Nº de escenas<input type="number" id="sbN" min="1" max="40" value="6"></label>
      <label class="lbl">Duración media (s)<input type="number" id="sbDur" min="2" max="10" step="0.5" value="5"></label>
      <label class="lbl">Escenas actuales<select id="sbReplace"><option value="0">Añadir al final</option><option value="1">Reemplazar todas</option></select></label>
    </div>
    <label class="chk"><input type="checkbox" id="sbClaude" ${hasClaude ? "checked" : ""}> Usar Claude para escribir el guion
      ${hasClaude ? "" : `<span class="hint">(configura la clave en ⚙ Ajustes IA → Claude; sin Claude se divide tu texto por frases)</span>`}</label>`, [
    { label: "Cancelar", onClick: closeModal },
    { label: "Crear escenas", cls: "primary", onClick: async () => {
      const replace = $("#sbReplace").value === "1";
      if (replace && !confirm("Se borrarán las escenas actuales del proyecto. ¿Seguir?")) return;
      const job = await guard(() => api("POST", `/api/projects/${S.p.id}/storyboard`, {
        idea: $("#sbIdea").value, n: +$("#sbN").value, duration: +$("#sbDur").value, replace, use_claude: $("#sbClaude").checked,
      }));
      if (job) { closeModal(); toast("Escribiendo el guion…"); trackJob(job); }
    } },
  ]);
  $("#sbIdea").focus();
}

function settingsModal() {
  const st = S.settings;
  const provOpts = cur => Object.entries(S.meta.providers).map(([k, v]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(v.label)}</option>`).join("");
  const keyField = (id, sec, key, label, placeholder) => {
    const set = st[sec][key + "_set"], env = st[sec][key + "_from_env"];
    return `<label class="lbl">${label} ${set ? `<span class="ok-txt">● ${env ? "tomada de variable de entorno" : "guardada"}</span>` : ""}
      <div class="row tight"><input id="${id}" type="password" autocomplete="off" placeholder="${set ? "•••••• (déjalo vacío para mantenerla)" : placeholder}">
      ${set && !env ? `<button class="btn sm ghost danger" data-clear="${id}">Borrar</button>` : ""}</div></label>`;
  };
  const modelGrid = (sec) => `<div class="model-grid"><span class="h">Paso</span><span class="h">ID del modelo</span><span class="h">Parámetros extra (JSON)</span>
    ${Object.entries(S.meta.tasks).map(([t, name]) => `<span>${esc(name.split(" (")[0])}</span>
      <input data-model="${sec}.${t}" value="${esc(st[sec].models[t] || "")}" placeholder="owner/modelo">
      <input data-extra="${sec}.${t}" value="${esc(Object.keys(st[sec].extra?.[t] || {}).length ? JSON.stringify(st[sec].extra[t]) : "")}" placeholder="{}">`).join("")}</div>`;
  openModal("⚙ Ajustes de IA", `
    <div class="box"><h4>¿Qué servicio hace cada paso?</h4>
      <p class="hint">Empieza en «Demo» para probar gratis. Cuando quieras resultados reales, elige Replicate o fal.ai (pago por uso, en la nube)
      o ComfyUI (gratis con tu propia GPU).</p>
      ${Object.entries(S.meta.tasks).map(([t, name]) => `<div class="task-row"><span class="t">${esc(name)}</span>
        <select data-prov="${t}">${provOpts(st.providers[t])}</select></div>`).join("")}
    </div>
    <div class="box"><h4>Replicate</h4>
      <p class="hint">Token en replicate.com → Account → API tokens. Puedes poner cualquier modelo (ej. <code>kwaivgi/kling-v2.1</code>,
      <code>wan-video/wan-2.7-i2v</code>); el programa lee su esquema y adapta los parámetros solo.</p>
      ${keyField("kRep", "replicate", "api_token", "Token de API", "r8_…")}
      ${modelGrid("replicate")}
    </div>
    <div class="box"><h4>fal.ai</h4>
      <p class="hint">Clave en fal.ai → Dashboard → Keys. Ej. de modelos: <code>fal-ai/wan/v2.7/image-to-video</code>, <code>fal-ai/flux-pro/kontext</code>.</p>
      ${keyField("kFal", "fal", "api_key", "Clave de API", "key_id:secret")}
      ${modelGrid("fal")}
    </div>
    <div class="box"><h4>ComfyUI (local)</h4>
      <p class="hint">Exporta cada workflow con «Export (API)» a la carpeta <code>workflows/</code> y usa marcadores como
      <code>"{{prompt}}"</code>, <code>"{{image}}"</code>, <code>"{{seed}}"</code> (ver workflows/LEEME.md).</p>
      <label class="lbl">Dirección<input id="cfUrl" value="${esc(st.comfyui.url)}"></label>
      <div class="model-grid" style="grid-template-columns:120px 1fr">${Object.entries(S.meta.tasks).map(([t, name]) =>
        `<span>${esc(name.split(" (")[0])}</span><input data-wf="${t}" value="${esc(st.comfyui.workflows[t] || "")}">`).join("")}</div>
    </div>
    <div class="box"><h4>Claude (guion y mejora de prompts)</h4>
      <p class="hint">Opcional. Clave en console.anthropic.com, o inicia sesión en tu PC con <code>ant auth login</code>.</p>
      ${keyField("kCl", "claude", "api_key", "Clave de API de Anthropic", "sk-ant-…")}
      <div class="grid2">
        <label class="lbl">Modelo<input id="clModel" list="clModels" value="${esc(st.claude.model)}">
          <datalist id="clModels"><option value="claude-opus-5-5"><option value="claude-sonnet-5-5"><option value="claude-haiku-5-5"></datalist></label>
        <label class="lbl">Esfuerzo<select id="clEffort">${["low", "medium", "high"].map(e => `<option ${e === st.claude.effort ? "selected" : ""}>${e}</option>`).join("")}</select></label>
      </div>
    </div>
    <div class="box"><h4>General</h4>
      <div class="grid2">
        <label class="lbl">Trabajos a la vez (requiere reiniciar)<input type="number" id="gPar" min="1" max="8" value="${st.general.parallel_jobs}"></label>
        <label class="lbl">Espera máxima por generación (min)<input type="number" id="gMax" min="1" max="120" value="${st.general.max_poll_minutes}"></label>
      </div>
    </div>`, [
    { label: "Cancelar", onClick: closeModal },
    { label: "Guardar", cls: "primary", onClick: saveSettings },
  ]);
  $$("[data-clear]").forEach(b => b.onclick = () => { $("#" + b.dataset.clear).value = "__borrar__"; b.textContent = "Se borrará"; });
}

async function saveSettings() {
  const body = { providers: {}, replicate: { models: {}, extra: {} }, fal: { models: {}, extra: {} }, comfyui: { url: $("#cfUrl").value, workflows: {} },
    claude: { model: $("#clModel").value, effort: $("#clEffort").value }, general: { parallel_jobs: +$("#gPar").value, max_poll_minutes: +$("#gMax").value } };
  $$("[data-prov]").forEach(s => body.providers[s.dataset.prov] = s.value);
  $$("[data-model]").forEach(i => { const [sec, t] = i.dataset.model.split("."); body[sec].models[t] = i.value.trim(); });
  $$("[data-extra]").forEach(i => { const [sec, t] = i.dataset.extra.split("."); body[sec].extra[t] = i.value.trim(); });
  $$("[data-wf]").forEach(i => body.comfyui.workflows[i.dataset.wf] = i.value.trim());
  const k = (id) => $("#" + id).value.trim();
  if (k("kRep")) body.replicate.api_token = k("kRep");
  if (k("kFal")) body.fal.api_key = k("kFal");
  if (k("kCl")) body.claude.api_key = k("kCl");
  const r = await guard(() => api("PUT", "/api/settings", body));
  if (r) {
    S.settings = r;
    S.meta = await api("GET", "/api/meta");
    renderProviderPill();
    closeModal();
    toast("Ajustes guardados", "ok");
  }
}

async function saveProjectTitle(title) {
  if (!S.p) return;
  const r = await guard(() => api("PUT", `/api/projects/${S.p.id}`, { title }));
  if (r) { S.p.title = title; loadProjects(); }
}

// ------------------------------------------------------------------ usar desde el celular (solo en la PC)
async function phoneModal(action) {
  const st = await guard(() => action ? api("POST", "/api/lan", { action }) : api("GET", "/api/lan"));
  if (!st) return;
  const pref = vistaPref();
  const vista = `<div class="row wrap"><span class="hint">Vista en esta pantalla:</span>
    <div class="seg vista-seg">${[["auto", "Automática"], ["movil", "📱 Celular"], ["pc", "🖥 PC"]].map(([k, t]) =>
      `<button data-vista="${k}" class="${k === pref ? "active" : ""}">${t}</button>`).join("")}</div></div>`;
  let html, buttons;
  if (st.running) {
    html = `
      <div class="qr-wrap">
        ${st.qr ? `<div class="qr">${st.qr}</div>` : ""}
        <div style="flex:1;min-width:220px">
          <ol class="steps">
            <li>Conecta el celular a la <b>misma red Wi‑Fi</b> que esta PC.</li>
            <li>Abre la <b>cámara</b> del celular y apunta al código QR (o escribe la dirección en su navegador).</li>
            <li>Opcional: en el menú del navegador elige <b>«Añadir a pantalla de inicio»</b> para tenerlo como una app.</li>
          </ol>
          <div class="url-list">${st.urls.length ? st.urls.map(u => `<code>${esc(u)}</code>`).join("") :
            `<p class="hint">No encontré la dirección de red de esta PC. ¿Está conectada al Wi‑Fi o por cable?</p>`}</div>
          ${st.urls.length > 1 ? `<p class="hint">Si la primera no abre, prueba las otras.</p>` : ""}
        </div>
      </div>
      <div class="box"><p class="hint" style="margin:0">La PC tiene que seguir encendida con AnimaPrompt abierto: los proyectos y la IA siguen
      aquí y el celular solo es la pantalla. El código del QR es secreto: quien lo tenga puede entrar mientras esté en tu red.
      Si Windows pregunta por el firewall, marca <b>«Redes privadas»</b> y pulsa <b>Permitir</b>.</p></div>
      ${vista}`;
    buttons = [
      { label: "Cambiar código", cls: "ghost", onClick: () => { if (confirm("Los celulares conectados tendrán que volver a escanear el QR. ¿Seguir?")) phoneModal("regenerate"); } },
      { label: "Desactivar", cls: "danger", onClick: () => phoneModal("disable") },
      { label: "Cerrar", cls: "primary", onClick: closeModal },
    ];
  } else {
    html = `
      <p>Usa AnimaPrompt desde el navegador de tu celular, con una pantalla adaptada al teléfono:
      escenas, edición por zonas con el dedo, película y trabajos.</p>
      <ol class="steps">
        <li>El celular y esta PC deben estar en la <b>misma red Wi‑Fi</b>.</li>
        <li>Pulsa <b>Activar</b> y escanea el código QR que aparecerá.</li>
        <li>Si Windows pregunta por el firewall, marca <b>«Redes privadas»</b> y pulsa <b>Permitir</b>.</li>
      </ol>
      ${st.error ? `<p class="hint" style="color:var(--err)">${esc(st.error)}</p>` : ""}
      <p class="hint">Solo entra quien tenga el código secreto del QR. Puedes desactivarlo cuando quieras.</p>
      ${vista}`;
    buttons = [
      { label: "Cerrar", onClick: closeModal },
      { label: "📱 Activar acceso desde el celular", cls: "primary", onClick: () => phoneModal("enable") },
    ];
  }
  openModal("📱 Usar desde el celular", html, buttons);
  $$("#modalBody .vista-seg button").forEach(b => b.onclick = () => { closeModal(); setVista(b.dataset.vista); });
}

// ------------------------------------------------------------------ enlaces generales
function bindUI() {
  bindTimeline();
  bindPlayer();
  bindMask();
  bindInspector();
  bindFilm();
  bindJobs();
  bindMobile();
  $("#projectSelect").onchange = e => openProject(e.target.value);
  $("#btnNewProject").onclick = async () => {
    const title = prompt("Nombre del nuevo proyecto:", "Mi animación");
    if (title === null) return;
    const p = await guard(() => api("POST", "/api/projects", { title: title || "Mi animación", style: S.p?.style }));
    if (p) { await loadProjects(); await openProject(p.id); }
  };
  let titleTimer;
  $("#projectTitle").addEventListener("input", e => {
    clearTimeout(titleTimer);
    titleTimer = setTimeout(() => saveProjectTitle(e.target.value), 600);
  });
  $("#btnProject").onclick = projectModal;
  $("#btnCharacters").onclick = charactersModal;
  $("#btnMusic").onclick = musicModal;
  $("#btnStoryboard").onclick = storyboardModal;
  $("#btnSettings").onclick = settingsModal;
  $("#btnPhone").onclick = () => phoneModal();
  $("#modalClose").onclick = closeModal;
  $("#modalBack").addEventListener("pointerdown", e => { if (e.target.id === "modalBack") closeModal(); });
  $("#btnAddScene").onclick = () => addScene(S.sel);
  $("#btnGenAll").onclick = async () => {
    await flushScene();
    const job = await guard(() => api("POST", `/api/projects/${S.p.id}/generate_all`, { only_missing: true }));
    if (job) { toast("Generando escenas pendientes en orden…"); trackJob(job); }
  };
  $("#btnZoomIn").onclick = () => { S.zoom = Math.min(120, S.zoom * 1.3); renderTimeline(); };
  $("#btnZoomOut").onclick = () => { S.zoom = Math.max(10, S.zoom / 1.3); renderTimeline(); };
  $("#btnRegion").onclick = () => (S.region ? closeRegion() : openRegion());
  $("#btnRegionCancel").onclick = closeRegion;
  $("#btnRegionApply").onclick = applyRegion;
  document.addEventListener("keydown", e => {
    const tag = (e.target.tagName || "").toLowerCase();
    if (["input", "textarea", "select"].includes(tag)) return;
    if (e.code === "Space" && S.view === "scene") { e.preventDefault(); togglePlay(); }
    if (e.key === "Escape") { closeModal(); closeRegion(); $("#mMenuBack").classList.add("hidden"); }
  });
  window.addEventListener("beforeunload", () => { if (S.pendingSid) flushScene(); });
}

init().catch(e => { console.error(e); toast("No se pudo iniciar: " + e.message, "err"); });
