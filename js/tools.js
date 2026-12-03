/* FrameMotion — tools: brushes, eraser, fill, eyedropper, shapes, move, pan */
'use strict';

let stroke = null;        // active brush stroke
let drag = null;          // active non-brush interaction
let spaceDown = false;
let lastStrokeEnd = null; // for shift-click straight lines
let pointerPos = null;    // last screen position over stage {x,y}
let pickTarget = null;    // {apply(hex), restoreTool} when picking for a specific field
let strokeBuffer = null;
const touches = new Map(); // active touch pointers on the stage: id -> {x, y}
let pinch = null;          // two-finger zoom/pan gesture
let lastPointerType = 'mouse';

/* ---------- pressure / points ---------- */
function evPoint(e) {
  const r = stage.getBoundingClientRect();
  const p = toProject(e.clientX - r.left, e.clientY - r.top);
  p.pr = (e.pointerType === 'pen' && T.pressure && e.pressure > 0) ? clamp(e.pressure, 0.05, 1) : 1;
  return p;
}

/* ---------- stamps ---------- */
const stampCache = { key: null, canvas: null };
function softStamp(size, color, hardness) {
  const key = size + '|' + color + '|' + hardness;
  if (stampCache.key === key) return stampCache.canvas;
  const D = Math.max(2, Math.ceil(size) + 2); const c = newCanvas(D, D); const x = c.getContext('2d');
  const r = size / 2, m = D / 2;
  const g = x.createRadialGradient(m, m, 0, m, m, Math.max(0.5, r));
  const rgb = hexToRgba(color);
  const solid = `rgba(${rgb.r},${rgb.g},${rgb.b},1)`, clear = `rgba(${rgb.r},${rgb.g},${rgb.b},0)`;
  g.addColorStop(0, solid); g.addColorStop(clamp(hardness, 0, 0.98), solid); g.addColorStop(1, clear);
  x.fillStyle = g; x.beginPath(); x.arc(m, m, Math.max(0.5, r), 0, Math.PI * 2); x.fill();
  stampCache.key = key; stampCache.canvas = c; return c;
}

/* ---------- brush engine ---------- */
function startStroke(e, p, tool) {
  const L = activeLayer();
  if (!L || L.type !== 'bitmap') { toast('Selecione uma camada de desenho ou de vídeo no painel Camadas'); return; }
  if (L.locked) { toast('Esta camada está travada 🔒'); return; }
  if (!L.visible) { toast('Esta camada está oculta'); return; }
  const f = curFrame();
  if (!strokeBuffer || strokeBuffer.width !== S.width || strokeBuffer.height !== S.height) strokeBuffer = newCanvas(S.width, S.height);
  const bctx = strokeBuffer.getContext('2d');
  bctx.setTransform(1, 0, 0, 1, 0, 0); bctx.globalCompositeOperation = 'source-over'; bctx.globalAlpha = 1;
  bctx.clearRect(0, 0, S.width, S.height);
  const erasing = tool === 'eraser';
  const type = erasing ? (T.eraserPixel ? 'lapis' : 'pincel') : tool;
  const color = erasing ? '#000000ff' : T.color;
  const rgba = hexToRgba(color);
  const size = T.sizes[erasing ? 'eraser' : tool];
  const target = getBitmap(L, f.id, true);
  stroke = {
    L, f, target, backup: cloneCanvas(target), type, size, color, ctx: bctx,
    css: `rgb(${rgba.r},${rgba.g},${rgba.b})`,
    hard: erasing ? T.eraserHardness : (type === 'pincel' ? T.hardness : 1),
    bbox: [Infinity, Infinity, -Infinity, -Infinity], rest: 0, last: null, sm: { x: p.x, y: p.y, pr: p.pr }, raw: p, erasing,
    pointerId: e.pointerId,
  };
  live = {
    layer: L, frameId: f.id, buffer: strokeBuffer,
    alpha: erasing ? T.eraserStrength : T.opacity * (rgba.a / 255),
    op: erasing ? 'destination-out' : 'source-over',
  };
  if (e.shiftKey && lastStrokeEnd && lastStrokeEnd.layerId === L.id && lastStrokeEnd.frameId === f.id) {
    const a = { x: lastStrokeEnd.x, y: lastStrokeEnd.y, pr: p.pr };
    dab(a); seg(a, p); stroke.last = p; stroke.sm = { ...p };
  } else { dab(p); stroke.last = p; }
  if (type === 'spray') stroke.timer = setInterval(() => { if (stroke) { sprayAt(stroke.last); requestRender(); } }, 30);
  requestRender();
}

function growBox(x, y, r) {
  const b = stroke.bbox;
  b[0] = Math.min(b[0], x - r); b[1] = Math.min(b[1], y - r); b[2] = Math.max(b[2], x + r); b[3] = Math.max(b[3], y + r);
}

function dab(p) {
  const st = stroke, x = st.ctx, s = st.size * p.pr;
  growBox(p.x, p.y, st.size + 2);
  switch (st.type) {
    case 'caneta': x.fillStyle = st.css; x.beginPath(); x.arc(p.x, p.y, Math.max(0.35, s / 2), 0, Math.PI * 2); x.fill(); break;
    case 'lapis': pixelSquare(Math.floor(p.x), Math.floor(p.y)); break;
    case 'pincel': stampSoft(p.x, p.y, p.pr); st.rest = Math.max(1, st.size * 0.1); break;
    case 'marcador': x.fillStyle = st.css; x.fillRect(p.x - s / 2, p.y - s / 2, s, s); st.rest = 1; break;
    case 'caligrafia': nib(p.x, p.y, p.pr); st.rest = 0.75; break;
    case 'spray': sprayAt(p); break;
  }
}
function seg(a, b) {
  const st = stroke, x = st.ctx;
  growBox(b.x, b.y, st.size + 2); growBox(a.x, a.y, st.size + 2);
  switch (st.type) {
    case 'caneta': {
      x.strokeStyle = st.css; x.lineCap = 'round'; x.lineJoin = 'round';
      x.lineWidth = Math.max(0.7, st.size * (a.pr + b.pr) / 2);
      x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke(); break;
    }
    case 'lapis': bresenham(Math.floor(a.x), Math.floor(a.y), Math.floor(b.x), Math.floor(b.y)); break;
    case 'pincel': along(a, b, Math.max(1, st.size * 0.1), (px, py, pr) => stampSoft(px, py, pr)); break;
    case 'marcador': along(a, b, 1, (px, py) => { x.fillStyle = st.css; x.fillRect(px - st.size / 2, py - st.size / 2, st.size, st.size); }); break;
    case 'caligrafia': along(a, b, 0.75, (px, py, pr) => nib(px, py, pr)); break;
    case 'spray': sprayAt(b); break;
  }
}
function along(a, b, step, fn) {
  const st = stroke; const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
  if (d === 0) return;
  let t = st.rest;
  while (t <= d) { const k = t / d; fn(a.x + dx * k, a.y + dy * k, a.pr + (b.pr - a.pr) * k); t += step; }
  st.rest = t - d;
}
function stampSoft(x, y, pr) {
  const st = stroke; const stamp = softStamp(st.size, st.color, st.hard);
  const D = stamp.width * pr;
  st.ctx.drawImage(stamp, x - D / 2, y - D / 2, D, D);
}
function nib(x, y, pr) {
  const st = stroke, c = st.ctx, s = st.size * pr;
  c.save(); c.translate(x, y); c.rotate(-Math.PI / 4);
  c.fillStyle = st.css; c.beginPath(); c.ellipse(0, 0, Math.max(0.5, s / 2), Math.max(0.5, s * 0.11), 0, 0, Math.PI * 2); c.fill(); c.restore();
}
function sprayAt(p) {
  const st = stroke, c = st.ctx, r = st.size / 2;
  const n = Math.max(4, Math.round(st.size * 0.7)); const dot = Math.max(1, Math.round(st.size / 40));
  c.fillStyle = st.css; growBox(p.x, p.y, r + 2);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
    c.fillRect(Math.floor(p.x + Math.cos(a) * d), Math.floor(p.y + Math.sin(a) * d), dot, dot);
  }
}
function pixelSquare(x, y) {
  const st = stroke, n = Math.max(1, Math.round(st.size)), o = Math.floor((n - 1) / 2);
  st.ctx.fillStyle = st.css; st.ctx.fillRect(x - o, y - o, n, n);
}
function bresenham(x0, y0, x1, y1) {
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let guard = 0; guard < 100000; guard++) {
    pixelSquare(x0, y0);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

function moveStroke(e) {
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  const k = 1 - clamp(T.smoothing, 0, 10) / 12;
  for (const ev of (evs.length ? evs : [e])) {
    const raw = evPoint(ev); stroke.raw = raw;
    let p = raw;
    if (stroke.type !== 'lapis' && k < 1) {
      const sm = stroke.sm; sm.x += (raw.x - sm.x) * k; sm.y += (raw.y - sm.y) * k; sm.pr = raw.pr;
      p = { x: sm.x, y: sm.y, pr: sm.pr };
    }
    seg(stroke.last, p); stroke.last = p;
  }
  requestRender();
}

function endStroke() {
  const st = stroke; if (!st) return;
  if (st.timer) clearInterval(st.timer);
  if (st.type !== 'lapis' && st.raw && (st.raw.x !== st.last.x || st.raw.y !== st.last.y)) seg(st.last, st.raw);
  const tctx = st.target.getContext('2d');
  tctx.save(); tctx.globalAlpha = live.alpha; tctx.globalCompositeOperation = live.op;
  tctx.drawImage(strokeBuffer, 0, 0); tctx.restore();
  const b = st.bbox;
  const x0 = clamp(Math.floor(b[0]), 0, S.width), y0 = clamp(Math.floor(b[1]), 0, S.height);
  const x1 = clamp(Math.ceil(b[2]), 0, S.width), y1 = clamp(Math.ceil(b[3]), 0, S.height);
  if (x1 > x0 && y1 > y0) {
    const before = st.backup.getContext('2d').getImageData(x0, y0, x1 - x0, y1 - y0);
    const after = tctx.getImageData(x0, y0, x1 - x0, y1 - y0);
    pushHist({ kind: 'bitmap', canvas: st.target, layerId: st.L.id, frameId: st.f.id, x: x0, y: y0, before, after });
  }
  lastStrokeEnd = { x: st.last.x, y: st.last.y, layerId: st.L.id, frameId: st.f.id };
  stroke = null; live = null;
  markBitmap(st.L.id, st.f.id);
}

// discard the stroke in progress (a second finger touched down: it's a gesture, not a drawing)
function abortStroke() {
  const st = stroke; if (!st) return;
  if (st.timer) clearInterval(st.timer);
  stroke = null; live = null; requestRender();
}

/* ---------- fill bucket ---------- */
function doFill(p) {
  const L = activeLayer();
  if (!L || L.type !== 'bitmap') { toast('O balde pinta numa camada de desenho ou vídeo. Selecione uma no painel Camadas'); return; }
  if (L.locked) { toast('Esta camada está travada 🔒'); return; }
  const x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= S.width || y >= S.height) return;
  const f = curFrame(); const target = getBitmap(L, f.id, true); const tctx = target.getContext('2d');
  const W = S.width, H = S.height;
  const img = tctx.getImageData(0, 0, W, H); const d = img.data; const orig = d.slice();
  let src = orig;
  if (T.fillSample === 'all') {
    const c = newCanvas(W, H); const cx = c.getContext('2d', { willReadFrequently: true }); renderFrameTo(cx, S.cur);
    src = cx.getImageData(0, 0, W, H).data;
  }
  const si = (y * W + x) * 4; const sr = src[si], sg = src[si + 1], sb = src[si + 2], sa = src[si + 3];
  const tol = T.fillTolerance;
  const match = (i) => {
    const k = i * 4;
    if (sa === 0 && src[k + 3] <= tol) return true;
    return Math.abs(src[k] - sr) <= tol && Math.abs(src[k + 1] - sg) <= tol && Math.abs(src[k + 2] - sb) <= tol && Math.abs(src[k + 3] - sa) <= tol;
  };
  const mask = new Uint8Array(W * H);
  if (T.fillContiguous) {
    const stack = [x, y];
    while (stack.length) {
      const py = stack.pop(); let px = stack.pop();
      let i = py * W + px;
      while (px >= 0 && !mask[i] && match(i)) { px--; i--; }
      px++; i++;
      let up = false, down = false;
      while (px < W && !mask[i] && match(i)) {
        mask[i] = 1;
        if (py > 0) { const u = i - W; if (!mask[u] && match(u)) { if (!up) { stack.push(px, py - 1); up = true; } } else up = false; }
        if (py < H - 1) { const dn = i + W; if (!mask[dn] && match(dn)) { if (!down) { stack.push(px, py + 1); down = true; } } else down = false; }
        px++; i++;
      }
    }
  } else for (let i = 0; i < W * H; i++) if (match(i)) mask[i] = 1;
  const c = hexToRgba(T.color); const as = (c.a / 255) * T.opacity;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let i = 0; i < W * H; i++) {
    if (!mask[i]) continue;
    const k = i * 4, ad = d[k + 3] / 255, ao = as + ad * (1 - as);
    if (ao > 0) {
      d[k] = (c.r * as + d[k] * ad * (1 - as)) / ao; d[k + 1] = (c.g * as + d[k + 1] * ad * (1 - as)) / ao; d[k + 2] = (c.b * as + d[k + 2] * ad * (1 - as)) / ao;
    }
    d[k + 3] = ao * 255;
    const px = i % W, py = (i / W) | 0;
    if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
  }
  if (x1 < 0) return;
  tctx.putImageData(img, 0, 0);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const before = new ImageData(w, h);
  for (let r = 0; r < h; r++) before.data.set(orig.subarray(((y0 + r) * W + x0) * 4, ((y0 + r) * W + x0 + w) * 4), r * w * 4);
  pushHist({ kind: 'bitmap', canvas: target, layerId: L.id, frameId: f.id, x: x0, y: y0, before, after: tctx.getImageData(x0, y0, w, h) });
  markBitmap(L.id, f.id);
}

/* ---------- eyedropper ---------- */
const pickCache = { key: null, data: null };
function pickData() {
  const L = activeLayer();
  const key = [structVer, S.cur, frameVer.get(curFrame().id) || 0, T.pickSample, L && L.id].join('|');
  if (pickCache.key === key) return pickCache.data;
  const c = newCanvas(S.width, S.height); const x = c.getContext('2d', { willReadFrequently: true });
  if (T.pickSample === 'layer' && L) renderFrameTo(x, S.cur, { onlyLayer: L }); else renderFrameTo(x, S.cur);
  pickCache.key = key; pickCache.data = x.getImageData(0, 0, S.width, S.height);
  return pickCache.data;
}
function colorAt(p) {
  const x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= S.width || y >= S.height) return null;
  const d = pickData().data, k = (y * S.width + x) * 4;
  return { r: d[k], g: d[k + 1], b: d[k + 2], a: d[k + 3] };
}
function doPick(p) {
  const c = colorAt(p);
  if (!c) return;
  if (c.a === 0) { toast('Pixel transparente: não há cor ali'); return; }
  const hex = rgbaToHex(c);
  if (pickTarget) { const t = pickTarget; pickTarget = null; t.apply(hex); setTool(t.restoreTool); toast('Cor copiada: ' + hex.toUpperCase()); return; }
  setColor(hex, true);
  toast('Cor copiada: ' + hex.slice(0, 7).toUpperCase() + (c.a < 255 ? ` (alfa ${c.a})` : ''));
}

function updateLoupe(screen) {
  const el = document.getElementById('loupe');
  const show = screen && (T.tool === 'picker' || pickTarget) && S.frames.length && (!drag || drag.kind === 'pick');
  if (!show) { el.style.display = 'none'; return; }
  const p = toProject(screen.x, screen.y);
  const x0 = Math.floor(p.x), y0 = Math.floor(p.y);
  if (x0 < 0 || y0 < 0 || x0 >= S.width || y0 >= S.height) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  const rect = stage.getBoundingClientRect();
  let lx = screen.x + 22, ly = screen.y + 22;
  if (lastPointerType === 'touch') {
    // the finger covers the pixel: show the loupe above it
    lx = clamp(screen.x - 70, 4, rect.width - 144); ly = screen.y - 200;
    if (ly < 4) ly = screen.y + 60;
  } else {
    if (lx + 140 > rect.width) lx = screen.x - 152; if (ly + 160 > rect.height) ly = screen.y - 172;
  }
  el.style.left = lx + 'px'; el.style.top = ly + 'px';
  const cv = el.querySelector('canvas'); const N = 11, cell = 12; const cx = cv.getContext('2d');
  cx.clearRect(0, 0, cv.width, cv.height);
  const d = pickData().data;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const px = x0 + i - 5, py = y0 + j - 5;
    const chk = ((i + j) & 1) ? '#bbb' : '#888';
    cx.fillStyle = chk; cx.fillRect(i * cell, j * cell, cell, cell);
    if (px < 0 || py < 0 || px >= S.width || py >= S.height) continue;
    const k = (py * S.width + px) * 4;
    cx.fillStyle = `rgba(${d[k]},${d[k + 1]},${d[k + 2]},${d[k + 3] / 255})`; cx.fillRect(i * cell, j * cell, cell, cell);
  }
  cx.strokeStyle = '#fff'; cx.lineWidth = 2; cx.strokeRect(5 * cell, 5 * cell, cell, cell);
  cx.strokeStyle = '#000'; cx.lineWidth = 1; cx.strokeRect(5 * cell - 1.5, 5 * cell - 1.5, cell + 3, cell + 3);
  const c = colorAt(p);
  el.querySelector('.lbl').textContent = c ? (c.a === 0 ? 'transparente' : rgbaToHex(c).slice(0, 7).toUpperCase() + (c.a < 255 ? ' α' + c.a : '')) : '';
  el.querySelector('.sw').style.background = c ? `rgba(${c.r},${c.g},${c.b},${c.a / 255})` : 'transparent';
}

/* ---------- shapes: geometry & hit testing ---------- */
const hitCtx = newCanvas(1, 1).getContext('2d');
function toLocal(p, s) {
  const a = -(s.rot || 0) * Math.PI / 180, dx = p.x - s.x, dy = p.y - s.y;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}
function localToWorld(lx, ly, s) {
  const a = (s.rot || 0) * Math.PI / 180;
  return { x: s.x + lx * Math.cos(a) - ly * Math.sin(a), y: s.y + lx * Math.sin(a) + ly * Math.cos(a) };
}
function hitShape(p) {
  const f = curFrame();
  for (let i = S.layers.length - 1; i >= 0; i--) {
    const L = S.layers[i];
    if (L.type !== 'shape' || !L.visible || L.locked) continue;
    const s = shapeProps(L, f.id); if (!s) continue;
    const lp = toLocal(p, s); const path = shapePath(s);
    hitCtx.lineWidth = Math.max(s.strokeWidth || 0, 10 / V.zoom);
    if (hitCtx.isPointInPath(path, lp.x, lp.y, s.type === 'ring' ? 'evenodd' : 'nonzero') || hitCtx.isPointInStroke(path, lp.x, lp.y)) return L;
  }
  return null;
}
const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
function handleAt(screen) {
  const L = selectedShapeLayer(); if (!L || L.locked) return null;
  const s = shapeProps(L, curFrame().id); if (!s) return null;
  const hw = Math.abs(s.w) / 2, hh = Math.abs(s.h) / 2;
  const rotOff = 26 / V.zoom;
  const tol = lastPointerType === 'touch' ? 18 : 8; // fingers are less precise than a mouse
  const rp = toScreen(...Object.values(localToWorld(0, -hh - rotOff, s)));
  if (Math.hypot(rp.x - screen.x, rp.y - screen.y) < tol + 1) return { kind: 'rotate' };
  let best = null, bestD = Infinity;
  for (const [hx_, hy_] of HANDLES) {
    const w = localToWorld(hx_ * hw, hy_ * hh, s); const sp = toScreen(w.x, w.y);
    const dx = Math.abs(sp.x - screen.x), dy = Math.abs(sp.y - screen.y);
    if (dx < tol && dy < tol && dx + dy < bestD) { bestD = dx + dy; best = { kind: 'resize', hx: hx_, hy: hy_ }; }
  }
  if (best) return best;
  return null;
}

function drawOverlay(ctx) {
  // selected shape handles
  const L = selectedShapeLayer();
  if (L && S.frames.length) {
    const f = curFrame(); const s = shapeProps(L, f.id) || shapePropsRaw(L, f.id);
    const visibleHere = !!shapeProps(L, f.id);
    const hw = Math.abs(s.w) / 2, hh = Math.abs(s.h) / 2;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const w = localToWorld(a * hw, b * hh, s); return toScreen(w.x, w.y); });
    ctx.save();
    ctx.setLineDash(visibleHere ? [] : [5, 4]);
    ctx.strokeStyle = '#4da3ff'; ctx.lineWidth = 1.5;
    ctx.beginPath(); corners.forEach((c, i) => i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)); ctx.closePath(); ctx.stroke();
    ctx.setLineDash([]);
    if (visibleHere && !L.locked) {
      const top = toScreen(...Object.values(localToWorld(0, -hh, s)));
      const rp = toScreen(...Object.values(localToWorld(0, -hh - 26 / V.zoom, s)));
      ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(rp.x, rp.y); ctx.stroke();
      ctx.fillStyle = '#4da3ff'; ctx.beginPath(); ctx.arc(rp.x, rp.y, 5, 0, Math.PI * 2); ctx.fill();
      for (const [a, b] of HANDLES) {
        const w = localToWorld(a * hw, b * hh, s); const sp = toScreen(w.x, w.y);
        ctx.fillStyle = '#fff'; ctx.fillRect(sp.x - 4, sp.y - 4, 8, 8); ctx.strokeRect(sp.x - 4, sp.y - 4, 8, 8);
      }
    }
    ctx.restore();
  }
  // shape creation preview
  if (drag && drag.kind === 'create' && drag.preview) {
    ctx.save(); ctx.translate(V.panX, V.panY); ctx.scale(V.zoom, V.zoom); drawShape(ctx, drag.preview); ctx.restore();
  }
  // brush cursor
  if (pointerPos && !drag && !spaceDown) {
    const t = T.tool;
    if (BRUSH_TOOLS.includes(t) || t === 'eraser') {
      const size = T.sizes[t === 'eraser' ? 'eraser' : t] * V.zoom;
      ctx.save(); ctx.lineWidth = 1;
      const pixel = t === 'lapis' || (t === 'eraser' && T.eraserPixel);
      if (pixel) {
        const p = toProject(pointerPos.x, pointerPos.y); const n = Math.max(1, Math.round(T.sizes[t])); const o = Math.floor((n - 1) / 2);
        const s = toScreen(Math.floor(p.x) - o, Math.floor(p.y) - o);
        ctx.strokeStyle = '#000'; ctx.strokeRect(s.x - 0.5, s.y - 0.5, n * V.zoom + 1, n * V.zoom + 1);
        ctx.strokeStyle = '#fff'; ctx.strokeRect(s.x + 0.5, s.y + 0.5, n * V.zoom - 1, n * V.zoom - 1);
      } else if (size > 3) {
        ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.beginPath(); ctx.arc(pointerPos.x, pointerPos.y, size / 2 + 0.5, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(pointerPos.x, pointerPos.y, Math.max(0.5, size / 2 - 0.5), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
  }
}

/* ---------- pointer handling ---------- */
function stageCursor() {
  if (spaceDown || T.tool === 'hand') return drag && drag.kind === 'pan' ? 'grabbing' : 'grab';
  if (T.tool === 'picker' || pickTarget) return 'crosshair';
  if (T.tool === 'move') return 'default';
  if (T.tool === 'shape' || T.tool === 'fill') return 'crosshair';
  return 'none';
}

function startPinch() {
  const [a, b] = [...touches.values()];
  const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  pinch = { d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), c0: c, z0: V.zoom, px: V.panX, py: V.panY };
}
function movePinch() {
  const pts = [...touches.values()]; if (pts.length < 2) return;
  const [a, b] = pts;
  const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const nz = clamp(pinch.z0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0, 0.02, 64);
  // keep the project point that was under the initial midpoint under the current midpoint
  const qx = (pinch.c0.x - pinch.px) / pinch.z0, qy = (pinch.c0.y - pinch.py) / pinch.z0;
  V.zoom = nz; V.panX = c.x - qx * nz; V.panY = c.y - qy * nz;
  requestRender(); if (typeof updateZoomLabel === 'function') updateZoomLabel();
}

function onPointerDown(e) {
  if (!S.frames.length) return;
  lastPointerType = e.pointerType || 'mouse';
  stage.focus();
  const r = stage.getBoundingClientRect(); const screen = { x: e.clientX - r.left, y: e.clientY - r.top };
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, screen);
    if (touches.size === 2) {
      // second finger: turn whatever started into a pinch (zoom + pan)
      if (stroke) abortStroke();
      if (drag) { if (drag.kind !== 'pan' && drag.kind !== 'create' && drag.kind !== 'pick') commitChange(); drag = null; }
      updateLoupe(null); startPinch(); pointerPos = null; requestRender(); return;
    }
    if (touches.size > 2 || pinch) return;
  }
  if (P.playing) togglePlay(false);
  if (e.button === 1 || (e.button === 0 && (spaceDown || T.tool === 'hand'))) {
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, px: V.panX, py: V.panY };
    stage.setPointerCapture(e.pointerId); stage.style.cursor = 'grabbing'; e.preventDefault(); return;
  }
  if (e.button !== 0) return;
  const p = evPoint(e);
  if ((pickTarget || T.tool === 'picker') && e.pointerType === 'touch') {
    // touch: drag the loupe around and pick when the finger lifts
    drag = { kind: 'pick', last: p }; stage.setPointerCapture(e.pointerId); updateLoupe(screen); return;
  }
  if (pickTarget || T.tool === 'picker' || (e.altKey && (BRUSH_TOOLS.includes(T.tool) || T.tool === 'fill'))) { doPick(p); updateLoupe(screen); return; }
  const t = T.tool;
  if (BRUSH_TOOLS.includes(t) || t === 'eraser') {
    startStroke(e, p, t); if (stroke) stage.setPointerCapture(e.pointerId); return;
  }
  if (t === 'fill') { doFill(p); return; }
  if (t === 'shape') {
    drag = { kind: 'create', p0: p, moved: false, preview: null, alt: e.altKey };
    stage.setPointerCapture(e.pointerId); return;
  }
  if (t === 'move') {
    const h = handleAt(screen);
    const L0 = selectedShapeLayer();
    if (h && L0) {
      const s0 = Object.assign({}, shapeProps(L0, curFrame().id));
      beginChange();
      drag = { kind: h.kind, L: L0, s0, hx: h.hx, hy: h.hy, p0: p };
      stage.setPointerCapture(e.pointerId); return;
    }
    const L = hitShape(p);
    if (L) {
      selectShape(L);
      beginChange();
      drag = { kind: 'move', L, s0: Object.assign({}, shapeProps(L, curFrame().id)), p0: p };
      stage.setPointerCapture(e.pointerId); return;
    }
    if (S.selectedShapeId) { S.selectedShapeId = null; refreshUI(); requestRender(); }
  }
}

function onPointerMove(e) {
  const r = stage.getBoundingClientRect();
  pointerPos = { x: e.clientX - r.left, y: e.clientY - r.top };
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    touches.set(e.pointerId, pointerPos);
    if (pinch) { pointerPos = null; movePinch(); return; }
  }
  if (stroke) { if (e.pointerId === stroke.pointerId) moveStroke(e); return; }
  if (!drag) { updateLoupe(pointerPos); updateHoverCursor(); requestRender(); return; }
  const p = evPoint(e);
  switch (drag.kind) {
    case 'pan': V.panX = drag.px + e.clientX - drag.sx; V.panY = drag.py + e.clientY - drag.sy; requestRender(); break;
    case 'pick': drag.last = p; updateLoupe(pointerPos); break;
    case 'create': {
      let dx = p.x - drag.p0.x, dy = p.y - drag.p0.y;
      if (Math.abs(dx) + Math.abs(dy) * V.zoom > 2) drag.moved = true;
      if (e.shiftKey || LOCK_ASPECT.has(T.shapeType)) { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * m; dy = Math.sign(dy || 1) * m; }
      const fromCenter = e.altKey;
      const w = fromCenter ? Math.abs(dx) * 2 : Math.abs(dx), h = fromCenter ? Math.abs(dy) * 2 : Math.abs(dy);
      const cx = fromCenter ? drag.p0.x : drag.p0.x + dx / 2, cy = fromCenter ? drag.p0.y : drag.p0.y + dy / 2;
      drag.preview = defaultShape(T.shapeType, cx, cy, Math.max(1, w), Math.max(1, h));
      requestRender(); break;
    }
    case 'move': {
      let dx = p.x - drag.p0.x, dy = p.y - drag.p0.y;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      setShapeProps(drag.L, { x: Math.round((drag.s0.x + dx) * 10) / 10, y: Math.round((drag.s0.y + dy) * 10) / 10 });
      touch({ silent: true }); break;
    }
    case 'rotate': {
      const s = drag.s0; let a = Math.atan2(p.y - s.y, p.x - s.x) * 180 / Math.PI + 90;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      a = ((a % 360) + 360) % 360; if (a > 180) a -= 360;
      setShapeProps(drag.L, { rot: Math.round(a * 10) / 10 }); touch({ silent: true }); break;
    }
    case 'resize': {
      const s = drag.s0; const lp = toLocal(p, s);
      const w0 = Math.abs(s.w), h0 = Math.abs(s.h);
      let nw = w0, nh = h0, cxl = 0, cyl = 0;
      if (drag.hx) { const anchor = -drag.hx * w0 / 2; nw = Math.max(1, (lp.x - anchor) * drag.hx); cxl = anchor + drag.hx * nw / 2; }
      if (drag.hy) { const anchor = -drag.hy * h0 / 2; nh = Math.max(1, (lp.y - anchor) * drag.hy); cyl = anchor + drag.hy * nh / 2; }
      const lock = (e.shiftKey || LOCK_ASPECT.has(s.type)) && drag.hx && drag.hy;
      if (lock) {
        const k = Math.max(nw / w0, nh / h0); nw = w0 * k; nh = h0 * k;
        cxl = -drag.hx * w0 / 2 + drag.hx * nw / 2; cyl = -drag.hy * h0 / 2 + drag.hy * nh / 2;
      }
      if (e.altKey) { cxl = 0; cyl = 0; if (drag.hx) nw = Math.max(1, Math.abs(lp.x) * 2); if (drag.hy) nh = Math.max(1, Math.abs(lp.y) * 2); }
      const c = localToWorld(cxl, cyl, s);
      setShapeProps(drag.L, { x: Math.round(c.x * 10) / 10, y: Math.round(c.y * 10) / 10, w: Math.round(nw * 10) / 10, h: Math.round(nh * 10) / 10 });
      touch({ silent: true }); break;
    }
  }
}

function onPointerUp(e) {
  if (e.pointerType === 'touch') {
    touches.delete(e.pointerId);
    if (pinch) { if (!touches.size) pinch = null; return; } // wait until every finger has lifted
  }
  if (stroke && e.pointerId === stroke.pointerId) { endStroke(); return; }
  if (!drag) return;
  const d = drag; drag = null;
  if (d.kind === 'pan') { stage.style.cursor = stageCursor(); return; }
  if (d.kind === 'pick') { updateLoupe(null); if (e.type !== 'pointercancel') doPick(d.last); return; }
  if (d.kind === 'create') {
    let shape = d.preview;
    if (!d.moved || !shape) shape = defaultShape(T.shapeType, d.p0.x, d.p0.y, Math.max(8, Math.round(Math.min(S.width, S.height) / 4)), Math.max(8, Math.round(Math.min(S.width, S.height) / 4)));
    if (T.shapeType === 'rect' || T.shapeType === 'ellipse') if (!d.moved) shape.h = Math.round(shape.w * 0.6);
    for (const k of ['x', 'y', 'w', 'h']) shape[k] = Math.round(shape[k] * 10) / 10;
    change(() => {
      const count = S.layers.filter(l => l.type === 'shape').length + 1;
      const L = makeShapeLayer(SHAPE_NAME[shape.type] + ' ' + count, shape);
      insertLayerAbove(L, S.activeLayerId);
      S.selectedShapeId = L.id; S.activeLayerId = L.id;
    });
    return;
  }
  commitChange(); touch();
}

function cancelInteraction() {
  if (stroke) endStroke();
  if (drag) { if (drag.kind !== 'pan' && drag.kind !== 'create' && drag.kind !== 'pick') commitChange(); drag = null; requestRender(); }
  touches.clear(); pinch = null;
}

function updateHoverCursor() {
  if (T.tool === 'move' && pointerPos && S.frames.length) {
    const h = handleAt(pointerPos);
    if (h) { stage.style.cursor = h.kind === 'rotate' ? 'grab' : 'nwse-resize'; return; }
    stage.style.cursor = hitShape(toProject(pointerPos.x, pointerPos.y)) ? 'move' : 'default'; return;
  }
  stage.style.cursor = stageCursor();
}

function selectShape(L) {
  S.selectedShapeId = L ? L.id : null;
  if (L) S.activeLayerId = L.id;
  refreshUI(); requestRender();
}

function initStageEvents() {
  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('pointermove', onPointerMove);
  stage.addEventListener('pointerup', onPointerUp);
  stage.addEventListener('pointercancel', onPointerUp);
  stage.addEventListener('pointerleave', () => { pointerPos = null; updateLoupe(null); requestRender(); });
  stage.addEventListener('wheel', (e) => {
    e.preventDefault(); if (!S.frames.length) return;
    const r = stage.getBoundingClientRect();
    if (e.ctrlKey || !e.shiftKey && Math.abs(e.deltaX) < 1) {
      const f = Math.pow(1.0015, -e.deltaY * (e.ctrlKey ? 4 : 1));
      zoomAt(f, e.clientX - r.left, e.clientY - r.top);
    } else { V.panX -= e.deltaX || e.deltaY; requestRender(); }
  }, { passive: false });
  stage.addEventListener('contextmenu', e => e.preventDefault());
  overlayHook = drawOverlay;
}
