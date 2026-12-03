/* FrameMotion — core: state, layers, shapes, rendering, history */
'use strict';

/* ---------------- state ---------------- */
const S = {
  width: 0, height: 0,
  frames: [],          // [{id, delay(ms)}]
  layers: [],          // bottom → top. bitmap: {id,name,type:'bitmap',kind:'media'|'draw',visible,locked,opacity,bitmaps:Map}
                       //               shape:  {id,name,type:'shape',visible,locked,opacity,shape:{...}}
  cur: 0,
  activeLayerId: null,
  selectedShapeId: null,
  nextId: 1,
};
const uid = () => S.nextId++;

const V = {   // view settings (persisted in localStorage)
  zoom: 1, panX: 0, panY: 0,
  bgChecker: true, bgColor: '#00ff00',
  onion: false, onionBefore: 1, onionAfter: 1, onionOpacity: 0.35, onionTint: true,
};

const P = { playing: false, loop: true, pingpong: false, speed: 1, dir: 1, acc: 0, last: 0 };

const T = {   // tool settings
  tool: 'caneta',
  color: '#ff3b6bff',
  recent: ['#000000ff', '#ffffffff', '#ff3b6bff', '#ffd23fff', '#3ddc97ff', '#3a86ffff'],
  sizes: { caneta: 6, lapis: 1, pincel: 30, marcador: 14, caligrafia: 16, spray: 40, eraser: 24 },
  opacity: 1, hardness: 0.6, smoothing: 2, pressure: true,
  eraserStrength: 1, eraserHardness: 0.9, eraserPixel: false,
  fillTolerance: 24, fillContiguous: true, fillSample: 'layer',
  pickSample: 'all',
  shapeType: 'circle', shapeStyle: 'fill', shapeAllFrames: true, shapeStroke: '#ffffffff', shapeStrokeWidth: 6,
  editScope: 'all',
};

const BRUSH_TOOLS = ['caneta', 'lapis', 'pincel', 'marcador', 'caligrafia', 'spray'];

/* ---------------- helpers ---------------- */
function newCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; }
function cloneCanvas(src) { const c = newCanvas(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0); return c; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function hexToRgba(h) {
  h = String(h || '').trim().replace('#', '');
  if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
  if (h.length === 6) h += 'ff';
  if (!/^[0-9a-fA-F]{8}$/.test(h)) return null;
  const n = parseInt(h, 16);
  return { r: Math.floor(n / 16777216) & 255, g: (n >>> 16) & 255, b: (n >>> 8) & 255, a: n & 255 };
}
const hx = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
function rgbaToHex(c) { return '#' + hx(c.r) + hx(c.g) + hx(c.b) + hx(c.a === undefined ? 255 : c.a); }
function cssColor(hex8) { const c = hexToRgba(hex8) || { r: 0, g: 0, b: 0, a: 255 }; return `rgba(${c.r},${c.g},${c.b},${(c.a / 255).toFixed(4)})`; }
function opaqueCss(hex8) { const c = hexToRgba(hex8) || { r: 0, g: 0, b: 0 }; return `rgb(${c.r},${c.g},${c.b})`; }

const curFrame = () => S.frames[S.cur];
const layerById = (id) => S.layers.find(l => l.id === id);
const activeLayer = () => layerById(S.activeLayerId);
const selectedShapeLayer = () => { const l = layerById(S.selectedShapeId); return l && l.type === 'shape' ? l : null; };

function getBitmap(layer, frameId, create) {
  let c = layer.bitmaps.get(frameId);
  if (!c && create) { c = newCanvas(S.width, S.height); layer.bitmaps.set(frameId, c); }
  return c;
}

/* ---------------- layers ---------------- */
function makeBitmapLayer(name, kind = 'draw') {
  return { id: uid(), name, type: 'bitmap', kind, visible: true, locked: false, opacity: 1, bitmaps: new Map() };
}
function makeShapeLayer(name, shape) {
  return { id: uid(), name, type: 'shape', visible: true, locked: false, opacity: 1, shape };
}
function insertLayerAbove(layer, refId) {
  const i = S.layers.findIndex(l => l.id === refId);
  if (i < 0) S.layers.push(layer); else S.layers.splice(i + 1, 0, layer);
}

/* ---------------- shapes ---------------- */
const SHAPE_TYPES = [
  ['square', 'Quadrado'], ['rect', 'Retângulo'], ['roundrect', 'Ret. arredondado'],
  ['circle', 'Círculo'], ['ellipse', 'Oval'], ['semicircle', 'Semicírculo'], ['ring', 'Anel'],
  ['triangle', 'Triângulo'], ['rtriangle', 'Triângulo retângulo'], ['diamond', 'Losango'],
  ['polygon', 'Polígono'], ['star', 'Estrela'],
];
const SHAPE_NAME = Object.fromEntries(SHAPE_TYPES);
const LOCK_ASPECT = new Set(['square', 'circle']);

function defaultShape(type, x, y, w, h) {
  const style = T.shapeStyle;
  return {
    type, x, y, w, h, rot: 0,
    fillType: style === 'stroke' ? 'none' : 'solid',
    fill: T.color, fill2: '#ffffffff',
    stroke: T.shapeStroke, strokeWidth: style === 'fill' ? 0 : T.shapeStrokeWidth, dash: false,
    radius: type === 'roundrect' ? 24 : 0, inner: type === 'ring' ? 0.55 : 0.45, sides: type === 'star' ? 5 : 6,
    opacity: 1,
    allFrames: T.shapeAllFrames, frameId: T.shapeAllFrames ? null : (curFrame() && curFrame().id),
    overrides: {},
  };
}

/** Resolved props of a shape for a frame, or null if not shown there. */
function shapeProps(layer, frameId) {
  const s = layer.shape;
  if (!s.allFrames) return s.frameId === frameId ? s : null;
  const o = s.overrides[frameId];
  const p = o ? Object.assign({}, s, o) : s;
  return p.hidden ? null : p;
}
function shapePropsRaw(layer, frameId) { // ignores hidden
  const s = layer.shape; const o = s.allFrames ? s.overrides[frameId] : null;
  return o ? Object.assign({}, s, o) : s;
}
function setShapeProps(layer, props, scope = T.editScope) {
  const s = layer.shape; const f = curFrame();
  if (s.allFrames && scope === 'frame' && f) {
    s.overrides[f.id] = Object.assign({}, s.overrides[f.id], props);
  } else Object.assign(s, props);
}

function shapePath(p) {
  const path = new Path2D();
  const w = Math.abs(p.w), h = Math.abs(p.h), hw = w / 2, hh = h / 2;
  switch (p.type) {
    case 'square': case 'rect': case 'roundrect': {
      const r = Math.min(p.radius || 0, hw, hh);
      if (r > 0 && path.roundRect) path.roundRect(-hw, -hh, w, h, r); else path.rect(-hw, -hh, w, h);
      break;
    }
    case 'circle': case 'ellipse': path.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2); break;
    case 'semicircle': path.moveTo(-hw, hh); path.ellipse(0, hh, hw, h, 0, Math.PI, Math.PI * 2); path.closePath(); break;
    case 'ring': {
      path.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2); path.closePath();
      const k = clamp(p.inner || 0.55, 0.05, 0.95);
      path.moveTo(hw * k, 0); path.ellipse(0, 0, hw * k, hh * k, 0, 0, Math.PI * 2); path.closePath();
      break;
    }
    case 'triangle': path.moveTo(0, -hh); path.lineTo(hw, hh); path.lineTo(-hw, hh); path.closePath(); break;
    case 'rtriangle': path.moveTo(-hw, -hh); path.lineTo(hw, hh); path.lineTo(-hw, hh); path.closePath(); break;
    case 'diamond': path.moveTo(0, -hh); path.lineTo(hw, 0); path.lineTo(0, hh); path.lineTo(-hw, 0); path.closePath(); break;
    case 'polygon': {
      const n = clamp(Math.round(p.sides || 6), 3, 24);
      for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + i * Math.PI * 2 / n; const x = Math.cos(a) * hw, y = Math.sin(a) * hh; i ? path.lineTo(x, y) : path.moveTo(x, y); }
      path.closePath(); break;
    }
    case 'star': {
      const n = clamp(Math.round(p.sides || 5), 3, 24); const k = clamp(p.inner || 0.45, 0.05, 0.95);
      for (let i = 0; i < n * 2; i++) {
        const a = -Math.PI / 2 + i * Math.PI / n; const r = i % 2 ? k : 1;
        const x = Math.cos(a) * hw * r, y = Math.sin(a) * hh * r; i ? path.lineTo(x, y) : path.moveTo(x, y);
      }
      path.closePath(); break;
    }
    default: path.rect(-hw, -hh, w, h);
  }
  return path;
}

function drawShape(ctx, p) {
  ctx.save();
  ctx.translate(p.x, p.y); ctx.rotate((p.rot || 0) * Math.PI / 180);
  ctx.globalAlpha *= (p.opacity === undefined ? 1 : p.opacity);
  const path = shapePath(p);
  const rule = p.type === 'ring' ? 'evenodd' : 'nonzero';
  const hw = Math.abs(p.w) / 2, hh = Math.abs(p.h) / 2;
  if (p.fillType && p.fillType !== 'none') {
    let fs = cssColor(p.fill);
    if (p.fillType === 'linear') {
      const g = ctx.createLinearGradient(0, -hh, 0, hh); g.addColorStop(0, cssColor(p.fill)); g.addColorStop(1, cssColor(p.fill2)); fs = g;
    } else if (p.fillType === 'radial') {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(hw, hh, 1)); g.addColorStop(0, cssColor(p.fill)); g.addColorStop(1, cssColor(p.fill2)); fs = g;
    }
    ctx.fillStyle = fs; ctx.fill(path, rule);
  }
  if (p.strokeWidth > 0) {
    ctx.lineWidth = p.strokeWidth; ctx.strokeStyle = cssColor(p.stroke); ctx.lineJoin = 'round';
    ctx.setLineDash(p.dash ? [p.strokeWidth * 2.2, p.strokeWidth * 1.6] : []);
    ctx.stroke(path);
  }
  ctx.restore();
}

/* ---------------- rendering ---------------- */
let structVer = 0;                  // bumps on any non-bitmap change
const frameVer = new Map();         // frameId → version (bitmap edits)
const bitmapVer = new Map();        // "layer:frame" → version (for autosave)
let live = null;                    // in-progress stroke {layer, frameId, buffer, alpha, op}
let liveTmp = null;

/** Draw the composite (no view background) of frame index into ctx (already transformed to project space). */
function renderFrameTo(ctx, idx, opts = {}) {
  const f = S.frames[idx]; if (!f) return;
  for (const L of S.layers) {
    if (!L.visible) continue;
    if (opts.onlyLayer && opts.onlyLayer !== L) continue;
    ctx.globalAlpha = L.opacity;
    if (L.type === 'bitmap') {
      let c = L.bitmaps.get(f.id);
      if (live && live.layer === L && live.frameId === f.id) c = composeLive(c);
      if (c) ctx.drawImage(c, 0, 0);
    } else {
      const p = shapeProps(L, f.id); if (p) drawShape(ctx, p);
    }
  }
  ctx.globalAlpha = 1;
}
function composeLive(c) {
  if (!liveTmp || liveTmp.width !== S.width || liveTmp.height !== S.height) liveTmp = newCanvas(S.width, S.height);
  const x = liveTmp.getContext('2d');
  x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
  x.clearRect(0, 0, S.width, S.height);
  if (c) x.drawImage(c, 0, 0);
  x.globalAlpha = live.alpha; x.globalCompositeOperation = live.op;
  x.drawImage(live.buffer, 0, 0);
  x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  return liveTmp;
}

// cache composites for onion skin
const compCache = new Map();
function compositeOf(idx) {
  const f = S.frames[idx];
  const key = structVer + ':' + (frameVer.get(f.id) || 0);
  let e = compCache.get(f.id);
  if (!e) { e = { canvas: newCanvas(S.width, S.height), key: null }; compCache.set(f.id, e); }
  if (e.canvas.width !== S.width || e.canvas.height !== S.height) { e.canvas.width = S.width; e.canvas.height = S.height; e.key = null; }
  if (e.key !== key) {
    const x = e.canvas.getContext('2d'); x.clearRect(0, 0, S.width, S.height); renderFrameTo(x, idx); e.key = key;
  }
  return e.canvas;
}
function tinted(src, color, key) {
  let e = compCache.get('tint:' + key);
  if (!e) { e = { canvas: newCanvas(S.width, S.height) }; compCache.set('tint:' + key, e); }
  const c = e.canvas; if (c.width !== S.width || c.height !== S.height) { c.width = S.width; c.height = S.height; }
  const x = c.getContext('2d'); x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, c.width, c.height);
  x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-atop'; x.globalAlpha = 0.55; x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  return c;
}

let stage, sctx, compCanvas, checkerPattern, renderQueued = false, overlayHook = null;
function requestRender() { if (!renderQueued) { renderQueued = true; requestAnimationFrame(drawStage); } }

function makeChecker(ctx) {
  const c = newCanvas(16, 16); const x = c.getContext('2d');
  x.fillStyle = '#cfcfd4'; x.fillRect(0, 0, 16, 16); x.fillStyle = '#9d9da6'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
  return ctx.createPattern(c, 'repeat');
}

function drawStage() {
  renderQueued = false;
  if (!stage) return;
  const dpr = window.devicePixelRatio || 1;
  const W = stage.clientWidth, H = stage.clientHeight;
  if (stage.width !== Math.round(W * dpr) || stage.height !== Math.round(H * dpr)) { stage.width = Math.round(W * dpr); stage.height = Math.round(H * dpr); }
  const ctx = sctx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!S.frames.length) return;
  const z = V.zoom, ox = V.panX, oy = V.panY;
  const pw = S.width * z, ph = S.height * z;
  // background (view only)
  ctx.save();
  ctx.beginPath(); ctx.rect(ox, oy, pw, ph); ctx.clip();
  if (V.bgChecker) {
    if (!checkerPattern) checkerPattern = makeChecker(ctx);
    ctx.fillStyle = checkerPattern; ctx.translate(ox, oy); ctx.fillRect(0, 0, pw, ph); ctx.translate(-ox, -oy);
  } else { ctx.fillStyle = V.bgColor; ctx.fillRect(ox, oy, pw, ph); }
  ctx.restore();

  ctx.save();
  ctx.translate(ox, oy); ctx.scale(z, z);
  ctx.imageSmoothingEnabled = z < 1;
  // onion skin
  if (V.onion && !P.playing && S.frames.length > 1) {
    const keep = new Set();
    for (let k = V.onionBefore; k >= 1; k--) {
      const i = S.cur - k; if (i < 0) continue;
      const f = S.frames[i]; keep.add(f.id); keep.add('tint:b' + k);
      const src = compositeOf(i);
      ctx.globalAlpha = V.onionOpacity * (1 - (k - 1) / (V.onionBefore + 1));
      ctx.drawImage(V.onionTint ? tinted(src, '#ff3355', 'b' + k) : src, 0, 0);
    }
    for (let k = 1; k <= V.onionAfter; k++) {
      const i = S.cur + k; if (i >= S.frames.length) continue;
      const f = S.frames[i]; keep.add(f.id); keep.add('tint:a' + k);
      const src = compositeOf(i);
      ctx.globalAlpha = V.onionOpacity * (1 - (k - 1) / (V.onionAfter + 1));
      ctx.drawImage(V.onionTint ? tinted(src, '#22d38a', 'a' + k) : src, 0, 0);
    }
    ctx.globalAlpha = 1;
    for (const k of [...compCache.keys()]) if (!keep.has(k)) compCache.delete(k);
  }
  // current frame composite
  if (!compCanvas || compCanvas.width !== S.width || compCanvas.height !== S.height) compCanvas = newCanvas(S.width, S.height);
  const cx = compCanvas.getContext('2d');
  cx.clearRect(0, 0, S.width, S.height);
  renderFrameTo(cx, S.cur);
  ctx.drawImage(compCanvas, 0, 0);
  ctx.restore();

  // frame border
  ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(ox) - 0.5, Math.round(oy) - 0.5, Math.round(pw) + 1, Math.round(ph) + 1);
  if (overlayHook) overlayHook(ctx);
}

function fitView() {
  if (!stage || !S.width) return;
  const W = stage.clientWidth, H = stage.clientHeight, pad = 40;
  let z = Math.min((W - pad) / S.width, (H - pad) / S.height);
  if (z > 1) z = Math.floor(z); // integer zoom when upscaling: crisp pixels
  V.zoom = clamp(z, 0.02, 64);
  V.panX = Math.round((W - S.width * V.zoom) / 2); V.panY = Math.round((H - S.height * V.zoom) / 2);
  requestRender(); if (typeof updateZoomLabel === 'function') updateZoomLabel();
}
function zoomAt(factor, sx, sy) {
  const nz = clamp(V.zoom * factor, 0.02, 64);
  const px = (sx - V.panX) / V.zoom, py = (sy - V.panY) / V.zoom;
  V.zoom = nz; V.panX = sx - px * nz; V.panY = sy - py * nz;
  requestRender(); if (typeof updateZoomLabel === 'function') updateZoomLabel();
}
const toProject = (sx, sy) => ({ x: (sx - V.panX) / V.zoom, y: (sy - V.panY) / V.zoom });
const toScreen = (x, y) => ({ x: x * V.zoom + V.panX, y: y * V.zoom + V.panY });

/* ---------------- change tracking ---------------- */
const thumbDirty = new Set(); let thumbAllTimer = null;
function touch(opts = {}) {
  structVer++;
  clearTimeout(thumbAllTimer);
  thumbAllTimer = setTimeout(() => { for (const f of S.frames) thumbDirty.add(f.id); if (typeof pumpThumbs === 'function') pumpThumbs(); }, 250);
  if (typeof scheduleSave === 'function') scheduleSave();
  requestRender();
  if (!opts.silent && typeof refreshUI === 'function') refreshUI();
}
function markBitmap(layerId, frameId) {
  const k = layerId + ':' + frameId;
  bitmapVer.set(k, (bitmapVer.get(k) || 0) + 1);
  frameVer.set(frameId, (frameVer.get(frameId) || 0) + 1);
  thumbDirty.add(frameId);
  if (typeof pumpThumbs === 'function') pumpThumbs();
  if (typeof scheduleSave === 'function') scheduleSave();
  requestRender();
}

/* ---------------- history ---------------- */
const Hist = { undo: [], redo: [], limit: 80, pending: null };
function cloneLayer(L) {
  const c = Object.assign({}, L);
  if (L.shape) c.shape = JSON.parse(JSON.stringify(L.shape));
  return c;
}
function snapshot() {
  return {
    frames: S.frames.map(f => Object.assign({}, f)),
    layers: S.layers.map(cloneLayer),
    activeLayerId: S.activeLayerId, selectedShapeId: S.selectedShapeId, cur: S.cur,
  };
}
function restore(snap) {
  S.frames = snap.frames.map(f => Object.assign({}, f));
  S.layers = snap.layers.map(cloneLayer);
  S.activeLayerId = snap.activeLayerId; S.selectedShapeId = snap.selectedShapeId;
  S.cur = clamp(snap.cur, 0, Math.max(0, S.frames.length - 1));
  if (typeof selFrames !== 'undefined') { selFrames.clear(); }
  for (const f of S.frames) frameVer.set(f.id, (frameVer.get(f.id) || 0) + 1);
}
function pushHist(e) {
  Hist.undo.push(e); if (Hist.undo.length > Hist.limit) Hist.undo.shift();
  Hist.redo.length = 0;
  if (typeof updateUndoButtons === 'function') updateUndoButtons();
}
function beginChange() { if (!Hist.pending) Hist.pending = snapshot(); }
function commitChange() {
  if (!Hist.pending) return;
  pushHist({ kind: 'state', before: Hist.pending, after: snapshot() });
  Hist.pending = null;
}
function change(fn, opts) { beginChange(); fn(); commitChange(); touch(opts); }
function applyHist(e, which) {
  if (e.kind === 'bitmap') {
    e.canvas.getContext('2d').putImageData(e[which], e.x, e.y);
    markBitmap(e.layerId, e.frameId);
  } else if (e.kind === 'swap') {
    // whole-canvas replacement on many frames (e.g. background removal): swap the canvas objects back
    const L = S.layers.find(l => l.id === e.layerId);
    if (L) for (const it of e.items) { L.bitmaps.set(it.frameId, it[which]); markBitmap(e.layerId, it.frameId); }
    touch();
  } else { restore(e[which]); touch(); }
}
function undo() {
  if (typeof cancelInteraction === 'function') cancelInteraction();
  commitChange();
  const e = Hist.undo.pop(); if (!e) return;
  applyHist(e, 'before'); Hist.redo.push(e);
  updateUndoButtons(); refreshUI();
}
function redo() {
  if (typeof cancelInteraction === 'function') cancelInteraction();
  const e = Hist.redo.pop(); if (!e) return;
  applyHist(e, 'after'); Hist.undo.push(e);
  updateUndoButtons(); refreshUI();
}
function clearHistory() { Hist.undo.length = 0; Hist.redo.length = 0; Hist.pending = null; if (typeof updateUndoButtons === 'function') updateUndoButtons(); }

/* ---------------- frames ops ---------------- */
function duplicateFrameData(srcFrame) {
  const nf = { id: uid(), delay: srcFrame.delay };
  for (const L of S.layers) {
    if (L.type === 'bitmap') { const c = L.bitmaps.get(srcFrame.id); if (c) L.bitmaps.set(nf.id, cloneCanvas(c)); }
    else if (L.shape.overrides[srcFrame.id]) L.shape.overrides[nf.id] = JSON.parse(JSON.stringify(L.shape.overrides[srcFrame.id]));
  }
  return nf;
}

/** Sequence of frame indices for playback/export, honoring ping-pong. */
function playSequence() {
  const n = S.frames.length; const seq = [];
  for (let i = 0; i < n; i++) seq.push(i);
  if (P.pingpong && n > 2) for (let i = n - 2; i >= 1; i--) seq.push(i);
  return seq;
}
