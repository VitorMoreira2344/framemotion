/* FrameMotion — UI: panels, layers, timeline, playback, keyboard, dialogs */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ---------------- toast / busy / modal ---------------- */
let toastTimer;
function toast(msg, ms = 2600) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}
let busyCancel = null;
function showBusy(text, onCancel) {
  $('#busy').hidden = false; $('#busyText').textContent = text; $('#busySub').textContent = '';
  $('#busyBar').style.width = '0%'; busyCancel = onCancel || null; $('#busyCancel').hidden = !onCancel;
}
function setBusyProgress(f, sub) { $('#busyBar').style.width = Math.round(clamp(f, 0, 1) * 100) + '%'; if (sub) $('#busySub').textContent = sub; }
function hideBusy() { $('#busy').hidden = true; busyCancel = null; }

let modalCb = null;
function openModal(title, html, buttons = [{ label: 'Ok', value: true, primary: true }], cb) {
  modalCb = cb || null;
  $('#modalTitle').textContent = title; $('#modalBody').innerHTML = html;
  const foot = $('#modalFoot'); foot.innerHTML = '';
  for (const b of buttons) foot.append(h('button', { class: b.primary ? 'primary' : '', onclick: () => finishModal(b.value) }, b.label));
  $('#modal').hidden = false;
  const first = $('#modalBody input, #modalBody select'); if (first) setTimeout(() => first.focus(), 30);
}
function finishModal(v) { const cb = modalCb; modalCb = null; if (cb) cb(v); closeModal(); }
function closeModal() { $('#modal').hidden = true; modalCb = null; }

function setSaveStatus(s) {
  const el = $('#saveStatus');
  el.dataset.s = s;
  el.textContent = { pending: 'Alterações não salvas', saving: 'Salvando…', saved: 'Salvo no navegador ✓', error: 'Erro ao salvar' }[s] || '';
}
function updateUndoButtons() {
  $('#btnUndo').disabled = $('#fabUndo').disabled = !Hist.undo.length;
  $('#btnRedo').disabled = $('#fabRedo').disabled = !Hist.redo.length;
}
/* mobile: the side panel is a drawer */
const MOBILE_MQ = '(max-width: 760px), (max-height: 500px)';
const isNarrow = () => window.matchMedia(MOBILE_MQ).matches;
function setPanelOpen(open) {
  $('#app').classList.toggle('panel-open', open);
  $('#fabPanel').classList.toggle('on', open);
}
function updateZoomLabel() { $('#zoomLabel').textContent = Math.round(V.zoom * 100) + '%'; }

/* ---------------- settings persistence ---------------- */
let settingsTimer;
function saveSettings() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => {
    try {
      const v = Object.assign({}, V); delete v.zoom; delete v.panX; delete v.panY;
      localStorage.setItem('fm-settings', JSON.stringify({ V: v, T, P: { loop: P.loop, speed: P.speed } }));
    } catch (e) { }
  }, 300);
}
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem('fm-settings') || 'null'); if (!s) return;
    Object.assign(V, s.V || {});
    const t = s.T || {}; const sizes = Object.assign({}, T.sizes, t.sizes || {});
    Object.assign(T, t); T.sizes = sizes; T.tool = T.tool === 'picker' ? 'caneta' : T.tool;
    if (s.P) { P.loop = s.P.loop !== false; P.speed = s.P.speed || 1; }
  } catch (e) { }
}

/* ---------------- icons ---------------- */
const ICONS = {
  move: '<path d="M5 3l11 6.5-5 1.2 3 5.3-2.2 1.2-3-5.3L5 15z"/>',
  caneta: '<path d="M14.5 3.5l2 2L7 15l-3 1 1-3z"/><path d="M12.5 5.5l2 2" />',
  lapis: '<rect x="3" y="3" width="4" height="4"/><rect x="7" y="7" width="4" height="4"/><rect x="11" y="11" width="4" height="4"/><rect x="11" y="3" width="4" height="4" opacity=".35"/>',
  pincel: '<path d="M16 3c-3 2-6 5-8 8l1.5 1.5c3-2 6-5 8-8z"/><path d="M7.5 12.5C5 12.5 4 14 4 16.5c2.5 0 4-1 4-3.5z"/>',
  marcador: '<path d="M12 3l5 5-7 7H5v-5z"/><path d="M5 15l-1.5 2.5h5L10 15"/>',
  caligrafia: '<path d="M10 2l4 7-4 9-4-9z"/><circle cx="10" cy="9" r="1.3"/>',
  spray: '<rect x="4" y="8" width="7" height="10" rx="1.5"/><path d="M6 8V5.5h3V8"/><circle cx="14" cy="5" r=".9"/><circle cx="16.5" cy="7.5" r=".9"/><circle cx="16" cy="3" r=".9"/><circle cx="17.8" cy="4.8" r=".9"/>',
  eraser: '<path d="M3 13l7-7 6 6-5 5H7z"/><path d="M7 17h10"/><path d="M6.5 9.5l6 6"/>',
  fill: '<path d="M9 3l7 7-6 6-7-7z"/><path d="M3 9h13"/><path d="M17 12s2 2.5 2 3.7A2 2 0 0117 18a2 2 0 01-2-2.3c0-1.2 2-3.7 2-3.7z"/>',
  picker: '<path d="M14 3l3 3-2 2-3-3z"/><path d="M12 5l3 3-7.5 7.5L4 17l1.5-3.5z"/>',
  shape: '<rect x="3" y="3" width="8" height="8" rx="1"/><circle cx="13.5" cy="13.5" r="4"/>',
  hand: '<path d="M7 10V4.5a1.2 1.2 0 012.4 0V9M9.4 9V3.5a1.2 1.2 0 012.4 0V9M11.8 9V4.5a1.2 1.2 0 012.4 0V10M14.2 10V7a1.2 1.2 0 012.4 0v5c0 3.5-2.5 6-6 6-2.4 0-3.6-1-5-3l-2.3-3.4a1.2 1.2 0 012-1.3L7 12"/>',
};
const svg = (k, size = 20) => `<svg viewBox="0 0 20 20" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">${ICONS[k]}</svg>`;

const TOOL_DEFS = [
  ['move', 'Mover / selecionar formas', 'V'],
  ['caneta', 'Caneta', 'B'], ['lapis', 'Lápis pixel (sem suavização)', 'N'], ['pincel', 'Pincel suave', 'Y'],
  ['marcador', 'Marcador', 'M'], ['caligrafia', 'Caligrafia', 'C'], ['spray', 'Spray', 'A'],
  ['eraser', 'Borracha', 'E'], ['fill', 'Balde de tinta', 'G'], ['picker', 'Conta-gotas', 'I'],
  ['shape', 'Formas', 'U'], ['hand', 'Mão (ou segure Espaço)', 'H'],
];
const TOOL_KEYS = Object.fromEntries(TOOL_DEFS.map(([k, , key]) => [key.toLowerCase(), k]));

function buildToolbar() {
  const bar = $('#toolbar'); bar.innerHTML = '';
  TOOL_DEFS.forEach(([k, label, key], i) => {
    if (i === 1 || i === 7 || i === 10) bar.append(h('div', { class: 'tsep' }));
    bar.append(h('button', { class: 'tool', 'data-tool': k, title: `${label} (${key})`, html: svg(k, 22), onclick: () => setTool(k) }));
  });
}
function setTool(t) {
  if (t !== 'picker' && pickTarget && pickTarget.restoreTool !== t) pickTarget = null;
  T.tool = t;
  $$('#toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  renderToolOptions(); saveSettings();
  if (stage) stage.style.cursor = stageCursor();
  requestRender();
}

/* ---------------- small controls ---------------- */
function slider(label, value, min, max, step, onInput, fmt = v => v) {
  const out = h('span', { class: 'val' }, fmt(value));
  const inp = h('input', { type: 'range', min, max, step, value });
  inp.addEventListener('input', () => { out.textContent = fmt(+inp.value); onInput(+inp.value, false); });
  inp.addEventListener('change', () => onInput(+inp.value, true));
  return h('label', { class: 'row slider' }, h('span', { class: 'lbl' }, label), inp, out);
}
function check(label, value, onChange) {
  const inp = h('input', { type: 'checkbox' }); inp.checked = !!value;
  inp.addEventListener('change', () => onChange(inp.checked));
  return h('label', { class: 'row chk' }, inp, h('span', {}, label));
}
function segCtl(options, value, onChange, cls = '') {
  return h('div', { class: 'seg ' + cls }, options.map(([v, label, title]) =>
    h('button', { class: v === value ? 'on' : '', title: title || label, onclick: () => onChange(v) }, label)));
}
function selectEl(options, value, onChange) {
  const s = h('select', {}, options.map(([v, l]) => { const o = h('option', { value: v }, l); if (v === value) o.selected = true; return o; }));
  s.addEventListener('change', () => onChange(s.value)); return s;
}
/** Color field with alpha + hex + eyedropper. onChange(hex, final) */
function colorField(hex, onChange, title = 'cor') {
  const c = hexToRgba(hex) || { r: 0, g: 0, b: 0, a: 255 };
  const sw = h('span', { class: 'cswatch' }); const swi = h('i'); sw.append(swi);
  const picker = h('input', { type: 'color', value: rgbaToHex(c).slice(0, 7) });
  sw.append(picker);
  const alpha = h('input', { type: 'range', min: 0, max: 255, value: c.a, title: 'Transparência (alfa)', class: 'alpha' });
  const text = h('input', { type: 'text', value: rgbaToHex(c).toUpperCase(), class: 'hex', spellcheck: 'false', title: 'Código da cor (#RRGGBB ou #RRGGBBAA)' });
  const cur = () => rgbaToHex(Object.assign(hexToRgba(picker.value + 'ff'), { a: +alpha.value }));
  const paint = () => { const v = cur(); swi.style.background = cssColor(v); text.value = (+alpha.value === 255 ? v.slice(0, 7) : v).toUpperCase(); alpha.style.setProperty('--c', opaqueCss(v)); };
  paint();
  picker.addEventListener('input', () => { paint(); onChange(cur(), false); });
  picker.addEventListener('change', () => { paint(); onChange(cur(), true); });
  alpha.addEventListener('input', () => { paint(); onChange(cur(), false); });
  alpha.addEventListener('change', () => { paint(); onChange(cur(), true); });
  text.addEventListener('change', () => {
    const v = hexToRgba(text.value); if (!v) { paint(); return; }
    picker.value = rgbaToHex(v).slice(0, 7); alpha.value = v.a; paint(); onChange(cur(), true);
  });
  const dropper = h('button', {
    class: 'icon', title: 'Conta-gotas: clique no desenho para copiar a cor exata', html: svg('picker', 16), onclick: () => {
      const prev = T.tool === 'picker' ? 'caneta' : T.tool;
      pickTarget = { restoreTool: prev, apply: (hx_) => { const v = hexToRgba(hx_); picker.value = rgbaToHex(v).slice(0, 7); alpha.value = v.a; paint(); onChange(cur(), true); } };
      T.tool = 'picker'; $$('#toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === 'picker'));
      stage.style.cursor = 'crosshair'; toast('Clique no desenho para copiar a cor (' + title + ')');
      if (isNarrow()) setPanelOpen(false); // the drawer would cover the canvas
    }
  });
  return h('div', { class: 'cfield' }, sw, h('div', { class: 'cfield-r' }, h('div', { class: 'cfield-top' }, text, dropper), alpha));
}

/* ---------------- color card ---------------- */
function setColor(hex, addRecent) {
  T.color = hex;
  if (addRecent) { T.recent = [hex, ...T.recent.filter(x => x !== hex)].slice(0, 18); }
  renderColorCard(); saveSettings();
}
function renderColorCard() {
  const card = $('#colorCard'); card.innerHTML = '';
  card.append(h('div', { class: 'card-h' }, 'Cor'));
  card.append(colorField(T.color, (v, final) => { T.color = v; if (final) setColor(v, true); }, 'cor principal'));
  const rec = h('div', { class: 'recent' });
  for (const c of T.recent) rec.append(h('button', { class: 'rc', title: c.toUpperCase(), style: `--c:${cssColor(c)}`, onclick: () => setColor(c, true) }));
  card.append(rec);
}

/* ---------------- tool options ---------------- */
function renderToolOptions() {
  const card = $('#toolOptions'); card.innerHTML = '';
  const t = T.tool; const def = TOOL_DEFS.find(d => d[0] === t);
  card.append(h('div', { class: 'card-h' }, def ? def[1] : ''));
  const sizeCtl = (k) => slider('Tamanho', T.sizes[k], 1, k === 'lapis' ? 32 : 300, 1, v => { T.sizes[k] = v; saveSettings(); requestRender(); }, v => v + 'px');
  if (BRUSH_TOOLS.includes(t)) {
    card.append(sizeCtl(t));
    card.append(slider('Opacidade', Math.round(T.opacity * 100), 1, 100, 1, v => { T.opacity = v / 100; saveSettings(); }, v => v + '%'));
    if (t === 'pincel') card.append(slider('Dureza', Math.round(T.hardness * 100), 0, 100, 1, v => { T.hardness = v / 100; saveSettings(); }, v => v + '%'));
    if (t !== 'lapis' && t !== 'spray') card.append(slider('Suavização', T.smoothing, 0, 10, 1, v => { T.smoothing = v; saveSettings(); }));
    if (['caneta', 'pincel', 'caligrafia'].includes(t)) card.append(check('Pressão da mesa digitalizadora', T.pressure, v => { T.pressure = v; saveSettings(); }));
    card.append(h('p', { class: 'hint' }, t === 'lapis' ? 'Pinta pixels exatos, sem borda suave. Ideal para consertar falhas do recorte.' : 'Shift+clique: linha reta a partir do último traço · Alt+clique: conta-gotas'));
  } else if (t === 'eraser') {
    card.append(sizeCtl('eraser'));
    card.append(slider('Força', Math.round(T.eraserStrength * 100), 1, 100, 1, v => { T.eraserStrength = v / 100; saveSettings(); }, v => v + '%'));
    if (!T.eraserPixel) card.append(slider('Dureza', Math.round(T.eraserHardness * 100), 0, 100, 1, v => { T.eraserHardness = v / 100; saveSettings(); }, v => v + '%'));
    card.append(check('Modo pixel (apaga pixels exatos)', T.eraserPixel, v => { T.eraserPixel = v; saveSettings(); renderToolOptions(); }));
    card.append(h('p', { class: 'hint' }, 'Apaga na camada ativa, inclusive no próprio vídeo.'));
  } else if (t === 'fill') {
    card.append(slider('Tolerância', T.fillTolerance, 0, 255, 1, v => { T.fillTolerance = v; saveSettings(); }));
    card.append(slider('Opacidade', Math.round(T.opacity * 100), 1, 100, 1, v => { T.opacity = v / 100; saveSettings(); }, v => v + '%'));
    card.append(check('Só a área conectada', T.fillContiguous, v => { T.fillContiguous = v; saveSettings(); }));
    card.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Detectar área em'),
      segCtl([['layer', 'Camada ativa'], ['all', 'Tudo visível']], T.fillSample, v => { T.fillSample = v; saveSettings(); renderToolOptions(); })));
  } else if (t === 'picker') {
    card.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Copiar de'),
      segCtl([['all', 'Tudo visível'], ['layer', 'Camada ativa']], T.pickSample, v => { T.pickSample = v; pickCache.key = null; saveSettings(); renderToolOptions(); })));
    card.append(h('p', { class: 'hint' }, 'Copia a cor exata do pixel clicado, inclusive a transparência. O fundo de visualização é ignorado. Atalho em qualquer pincel: Alt+clique.'));
  } else if (t === 'shape') {
    const grid = h('div', { class: 'shape-grid' });
    for (const [k, label] of SHAPE_TYPES) {
      const b = h('button', { class: 'sbtn' + (T.shapeType === k ? ' on' : ''), title: label, onclick: () => { T.shapeType = k; saveSettings(); renderToolOptions(); } });
      b.append(shapeIcon(k)); grid.append(b);
    }
    card.append(grid);
    card.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Estilo'),
      segCtl([['fill', 'Preenchida'], ['stroke', 'Contorno'], ['both', 'Ambos']], T.shapeStyle, v => { T.shapeStyle = v; saveSettings(); renderToolOptions(); })));
    if (T.shapeStyle !== 'fill') {
      card.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Cor do contorno')));
      card.append(colorField(T.shapeStroke, v => { T.shapeStroke = v; saveSettings(); }, 'contorno'));
      card.append(slider('Espessura', T.shapeStrokeWidth, 1, 100, 1, v => { T.shapeStrokeWidth = v; saveSettings(); }, v => v + 'px'));
    }
    card.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Novas formas aparecem'),
      segCtl([[true, 'Em todos os frames'], [false, 'Só neste frame']], T.shapeAllFrames, v => { T.shapeAllFrames = v; saveSettings(); renderToolOptions(); })));
    card.append(h('p', { class: 'hint' }, 'Arraste para desenhar. Shift: proporção 1:1 · Alt: a partir do centro. O preenchimento usa a cor principal.'));
  } else if (t === 'move') {
    card.append(h('p', { class: 'hint' }, 'Clique numa forma para selecioná-la. Arraste para mover, use as alças para redimensionar e a bolinha de cima para girar (Shift trava em 15°). Setas movem 1px (Shift: 10px).'));
  } else if (t === 'hand') {
    card.append(h('p', { class: 'hint' }, 'Arraste para mover a tela. Roda do mouse: zoom.'));
  }
}
function shapeIcon(type) {
  const c = newCanvas(28, 28); const x = c.getContext('2d');
  const p = { type, x: 14, y: 14, w: type === 'rect' || type === 'roundrect' || type === 'ellipse' ? 24 : 20, h: type === 'rect' || type === 'roundrect' || type === 'ellipse' ? 15 : 20, rot: 0, fillType: 'solid', fill: '#c9cbd6ff', strokeWidth: 0, radius: 5, inner: type === 'ring' ? 0.55 : 0.45, sides: type === 'star' ? 5 : 6, opacity: 1 };
  if (type === 'semicircle') p.h = 11;
  drawShape(x, p); return c;
}

/* ---------------- shape properties ---------------- */
function shapeEdit(L, props, final, scope) {
  beginChange(); setShapeProps(L, props, scope); touch({ silent: true });
  if (final) { commitChange(); refreshUI(); }
}
function renderShapePanel() {
  const card = $('#shapeProps'); const L = selectedShapeLayer();
  card.hidden = !L; card.innerHTML = '';
  if (!L) return;
  const s = L.shape; const f = curFrame(); if (!f) return;
  const p = shapePropsRaw(L, f.id);
  const hasOverride = s.allFrames && s.overrides[f.id] && Object.keys(s.overrides[f.id]).length > 0;
  const hiddenHere = s.allFrames && s.overrides[f.id] && s.overrides[f.id].hidden;
  card.append(h('div', { class: 'card-h' }, 'Forma: ' + L.name, h('button', { class: 'icon x', title: 'Desselecionar (Esc)', onclick: () => selectShape(null) }, '×')));

  // frames scope
  card.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Aparece em'),
    segCtl([[true, 'Todos os frames'], [false, 'Só um frame']], s.allFrames, v => change(() => {
      s.allFrames = v; if (!v) s.frameId = f.id;
    }))));
  if (!s.allFrames) {
    const fi = S.frames.findIndex(x => x.id === s.frameId);
    card.append(h('div', { class: 'note' }, fi >= 0 ? `Só aparece no frame ${fi + 1}. ` : 'O frame desta forma foi apagado. ',
      fi >= 0 && fi !== S.cur ? h('button', { class: 'link', onclick: () => gotoFrame(fi) }, 'Ir para ele') : null,
      fi !== S.cur ? h('button', { class: 'link', onclick: () => change(() => { s.frameId = f.id; }) }, 'Mover para este frame') : null));
  } else {
    card.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Alterações valem para'),
      segCtl([['all', 'Todos os frames'], ['frame', 'Só este frame']], T.editScope, v => { T.editScope = v; saveSettings(); renderShapePanel(); }, 'scope')));
    if (T.editScope === 'frame') card.append(h('div', { class: 'note accent' }, `Editando só o frame ${S.cur + 1}. Os outros frames não mudam.`));
    if (hasOverride) card.append(h('div', { class: 'note' }, `O frame ${S.cur + 1} tem ajuste próprio. `,
      h('button', { class: 'link', onclick: () => change(() => { delete s.overrides[f.id]; }) }, 'Remover ajuste deste frame')));
    card.append(check('Esconder neste frame', hiddenHere, v => change(() => {
      if (v) s.overrides[f.id] = Object.assign({}, s.overrides[f.id], { hidden: true });
      else if (s.overrides[f.id]) { delete s.overrides[f.id].hidden; if (!Object.keys(s.overrides[f.id]).length) delete s.overrides[f.id]; }
    })));
  }

  const ed = (props, final) => shapeEdit(L, props, final);
  card.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Tipo'),
    selectEl(SHAPE_TYPES, p.type, v => ed({ type: v, ...(v === 'star' && p.type !== 'star' ? { sides: 5 } : {}), ...(v === 'polygon' && p.type !== 'polygon' ? { sides: 6 } : {}) }, true))));
  card.append(h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Preenchimento'),
    selectEl([['none', 'Nenhum'], ['solid', 'Cor sólida'], ['linear', 'Degradê linear'], ['radial', 'Degradê radial']], p.fillType || 'solid', v => ed({ fillType: v }, true))));
  if (p.fillType !== 'none') {
    card.append(colorField(p.fill, (v, fin) => ed({ fill: v }, fin), 'preenchimento'));
    if (p.fillType === 'linear' || p.fillType === 'radial') card.append(colorField(p.fill2, (v, fin) => ed({ fill2: v }, fin), 'segunda cor do degradê'));
  }
  card.append(slider('Contorno', p.strokeWidth || 0, 0, 100, 1, (v, fin) => ed({ strokeWidth: v }, fin), v => v ? v + 'px' : 'nenhum'));
  if (p.strokeWidth > 0) {
    card.append(colorField(p.stroke, (v, fin) => ed({ stroke: v }, fin), 'contorno'));
    card.append(check('Tracejado', p.dash, v => ed({ dash: v }, true)));
  }
  if (['square', 'rect', 'roundrect'].includes(p.type)) card.append(slider('Arredondar cantos', p.radius || 0, 0, Math.round(Math.min(Math.abs(p.w), Math.abs(p.h)) / 2), 1, (v, fin) => ed({ radius: v }, fin), v => v + 'px'));
  if (p.type === 'ring') card.append(slider('Furo do anel', Math.round((p.inner || 0.55) * 100), 5, 95, 1, (v, fin) => ed({ inner: v / 100 }, fin), v => v + '%'));
  if (p.type === 'star') card.append(slider('Profundidade', Math.round((1 - (p.inner || 0.45)) * 100), 5, 95, 1, (v, fin) => ed({ inner: 1 - v / 100 }, fin), v => v + '%'));
  if (p.type === 'star' || p.type === 'polygon') card.append(slider(p.type === 'star' ? 'Pontas' : 'Lados', p.sides || 5, 3, 24, 1, (v, fin) => ed({ sides: v }, fin)));
  card.append(slider('Opacidade', Math.round((p.opacity === undefined ? 1 : p.opacity) * 100), 0, 100, 1, (v, fin) => ed({ opacity: v / 100 }, fin), v => v + '%'));
  const num = (label, key, step = 1) => {
    const inp = h('input', { type: 'number', step, value: Math.round(p[key] * 10) / 10 });
    inp.addEventListener('change', () => { const v = parseFloat(inp.value); if (isFinite(v)) ed({ [key]: key === 'w' || key === 'h' ? Math.max(1, v) : v }, true); });
    return h('label', { class: 'num' }, h('span', {}, label), inp);
  };
  card.append(h('div', { class: 'nums' }, num('X', 'x'), num('Y', 'y'), num('L', 'w'), num('A', 'h'), num('Giro°', 'rot')));
  card.append(h('div', { class: 'btnrow' },
    h('button', { onclick: () => ed({ x: S.width / 2, y: S.height / 2 }, true) }, 'Centralizar'),
    h('button', { onclick: () => duplicateLayer(L) }, 'Duplicar'),
    h('button', { class: 'danger', onclick: () => deleteLayer(L) }, 'Excluir')));
}

/* ---------------- layers ---------------- */
function layerIcon(L) {
  if (L.type === 'shape') return '◆';
  return L.kind === 'media' ? '🎞' : '✎';
}
let dragLayerId = null;
function renderLayers() {
  const list = $('#layerList'); list.innerHTML = '';
  for (let i = S.layers.length - 1; i >= 0; i--) {
    const L = S.layers[i];
    const isActive = L.id === S.activeLayerId;
    let badge = null;
    if (L.type === 'shape') {
      if (!L.shape.allFrames) { const fi = S.frames.findIndex(f => f.id === L.shape.frameId); badge = h('span', { class: 'badge', title: 'Só aparece neste frame' }, 'F' + (fi + 1)); }
      else if (Object.keys(L.shape.overrides).length) badge = h('span', { class: 'badge', title: 'Tem ajustes em alguns frames' }, '±' + Object.keys(L.shape.overrides).length);
    }
    const name = h('span', { class: 'lname', title: 'Duplo clique para renomear' }, L.name);
    name.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const inp = h('input', { class: 'lrename', value: L.name });
      name.replaceWith(inp); inp.focus(); inp.select();
      const done = () => { const v = inp.value.trim(); if (v && v !== L.name) change(() => { L.name = v; }); else renderLayers(); };
      inp.addEventListener('blur', done); inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') inp.blur(); if (ev.key === 'Escape') { inp.value = L.name; inp.blur(); } });
    });
    const row = h('div', {
      class: 'layer' + (isActive ? ' active' : '') + (L.id === S.selectedShapeId ? ' sel' : '') + (!L.visible ? ' hiddenL' : ''),
      draggable: 'true',
      onclick: () => {
        S.activeLayerId = L.id;
        S.selectedShapeId = L.type === 'shape' ? L.id : null;
        if (L.type === 'shape' && !['move', 'shape'].includes(T.tool)) setTool('move');
        if (L.type === 'bitmap' && T.tool === 'move') setTool('caneta');
        refreshUI(); requestRender(); saveSettings();
      },
    },
      h('button', { class: 'licon eye' + (L.visible ? '' : ' off'), title: L.visible ? 'Ocultar' : 'Mostrar', onclick: (e) => { e.stopPropagation(); change(() => { L.visible = !L.visible; }); } }, L.visible ? '👁' : '—'),
      h('button', { class: 'licon lock' + (L.locked ? ' on' : ''), title: L.locked ? 'Destravar' : 'Travar', onclick: (e) => { e.stopPropagation(); change(() => { L.locked = !L.locked; }); } }, L.locked ? '🔒' : '🔓'),
      h('span', { class: 'ltype' }, layerIcon(L)),
      name, badge);
    row.addEventListener('dragstart', (e) => { dragLayerId = L.id; e.dataTransfer.effectAllowed = 'move'; row.classList.add('dragging'); });
    row.addEventListener('dragend', () => { dragLayerId = null; row.classList.remove('dragging'); $$('.layer').forEach(r => r.classList.remove('dropA', 'dropB')); });
    row.addEventListener('dragover', (e) => {
      if (!dragLayerId) return; e.preventDefault();
      const r = row.getBoundingClientRect(); const above = e.clientY < r.top + r.height / 2;
      row.classList.toggle('dropA', above); row.classList.toggle('dropB', !above);
    });
    row.addEventListener('dragleave', () => row.classList.remove('dropA', 'dropB'));
    row.addEventListener('drop', (e) => {
      e.preventDefault(); if (!dragLayerId || dragLayerId === L.id) return;
      const r = row.getBoundingClientRect(); const above = e.clientY < r.top + r.height / 2;
      const moving = layerById(dragLayerId);
      change(() => {
        S.layers.splice(S.layers.indexOf(moving), 1);
        const ti = S.layers.indexOf(L);
        S.layers.splice(above ? ti + 1 : ti, 0, moving); // list is reversed visually
      });
    });
    list.append(row);
  }
  const A = activeLayer();
  const op = $('#layerOpacity'); op.innerHTML = '';
  if (A) op.append(slider('Opacidade da camada', Math.round(A.opacity * 100), 0, 100, 1, (v, fin) => {
    beginChange(); A.opacity = v / 100; touch({ silent: true }); if (fin) { commitChange(); refreshUI(); }
  }, v => v + '%'));
}
function addDrawLayer() {
  change(() => {
    const n = S.layers.filter(l => l.type === 'bitmap' && l.kind === 'draw').length + 1;
    const L = makeBitmapLayer('Desenho ' + n, 'draw'); insertLayerAbove(L, S.activeLayerId);
    S.activeLayerId = L.id; S.selectedShapeId = null;
  });
  if (!BRUSH_TOOLS.includes(T.tool) && T.tool !== 'eraser' && T.tool !== 'fill') setTool('caneta');
}
function duplicateLayer(L) {
  if (!L) return;
  change(() => {
    const c = cloneLayer(L); c.id = uid(); c.name = L.name + ' cópia';
    if (L.type === 'bitmap') { c.bitmaps = new Map(); for (const [k, v] of L.bitmaps) c.bitmaps.set(k, cloneCanvas(v)); }
    insertLayerAbove(c, L.id); S.activeLayerId = c.id; S.selectedShapeId = c.type === 'shape' ? c.id : null;
  });
}
function deleteLayer(L) {
  if (!L) return;
  change(() => {
    const i = S.layers.indexOf(L); S.layers.splice(i, 1);
    if (!S.layers.some(l => l.type === 'bitmap')) S.layers.push(makeBitmapLayer('Desenho 1', 'draw'));
    if (S.selectedShapeId === L.id) S.selectedShapeId = null;
    if (S.activeLayerId === L.id) { const n = S.layers[Math.min(i, S.layers.length - 1)] || S.layers[0]; S.activeLayerId = n.id; }
  });
}
function moveLayer(L, dir) {
  if (!L) return; const i = S.layers.indexOf(L), j = i + dir;
  if (j < 0 || j >= S.layers.length) return;
  change(() => { S.layers.splice(i, 1); S.layers.splice(j, 0, L); });
}

/* ---------------- timeline ---------------- */
const selFrames = new Set(); // frame ids (multi-selection); empty = current only
let timelineSig = '';
function selectedIdx() {
  const ids = selFrames.size ? selFrames : new Set([curFrame() && curFrame().id]);
  return S.frames.map((f, i) => ids.has(f.id) ? i : -1).filter(i => i >= 0);
}
function thumbSize() {
  const hgt = window.matchMedia('(max-height: 500px)').matches ? 38 : 54; let w = Math.round(hgt * S.width / Math.max(1, S.height));
  w = clamp(w, 30, 110); return [w, Math.round(w * S.height / Math.max(1, S.width))];
}
function rebuildTimeline(force) {
  const sig = S.frames.map(f => f.id).join(',') + '|' + S.width + 'x' + S.height;
  if (!force && sig === timelineSig) { updateTimeline(); return; }
  timelineSig = sig;
  const strip = $('#frames'); strip.innerHTML = '';
  const [tw, th] = thumbSize();
  S.frames.forEach((f, i) => {
    const c = newCanvas(tw, th); c.className = 'thumb';
    const el = h('div', { class: 'frame', 'data-id': f.id }, h('div', { class: 'tw' }, c), h('div', { class: 'fmeta' }, h('span', { class: 'fn' }, i + 1), h('span', { class: 'fd' }, Math.round(f.delay) + 'ms')));
    el.addEventListener('mousedown', (e) => onFrameClick(e, f.id));
    strip.append(el); thumbDirty.add(f.id);
  });
  pumpThumbs(); updateTimeline();
}
function onFrameClick(e, id) {
  const i = S.frames.findIndex(f => f.id === id); if (i < 0) return;
  if (P.playing) togglePlay(false);
  if (e.shiftKey) {
    const a = Math.min(S.cur, i), b = Math.max(S.cur, i);
    if (!selFrames.size) selFrames.add(curFrame().id);
    for (let k = a; k <= b; k++) selFrames.add(S.frames[k].id);
    updateTimeline(); return;
  }
  if (e.ctrlKey || e.metaKey) {
    if (!selFrames.size) selFrames.add(curFrame().id);
    if (selFrames.has(id) && selFrames.size > 1) selFrames.delete(id); else selFrames.add(id);
    gotoFrame(i, true); return;
  }
  selFrames.clear(); gotoFrame(i);
}
function updateTimeline() {
  const strip = $('#frames'); const items = strip.children;
  const L = selectedShapeLayer();
  for (let i = 0; i < items.length; i++) {
    const f = S.frames[i]; if (!f) continue; const el = items[i];
    el.classList.toggle('cur', i === S.cur);
    el.classList.toggle('sel', selFrames.has(f.id));
    el.querySelector('.fn').textContent = i + 1;
    el.querySelector('.fd').textContent = Math.round(f.delay) + 'ms';
    const mark = L && ((L.shape.allFrames && L.shape.overrides[f.id]) || (!L.shape.allFrames && L.shape.frameId === f.id));
    el.classList.toggle('mark', !!mark);
  }
  $('#frameLabel').textContent = S.frames.length ? `${S.cur + 1} / ${S.frames.length}` : '0 / 0';
  const f = curFrame();
  if (f && document.activeElement !== $('#delayInput')) $('#delayInput').value = Math.round(f.delay);
  if (f && document.activeElement !== $('#fpsInput')) $('#fpsInput').value = Math.round(1000 / f.delay * 10) / 10;
  $('#btnLoop').classList.toggle('on', P.loop);
  $('#btnPingPong').classList.toggle('on', P.pingpong);
  $('#btnPlay').innerHTML = P.playing ? '⏸' : '▶';
  $('#btnPlay').classList.toggle('on', P.playing);
  const strip2 = $('#frames'); strip2.dataset.bg = V.bgChecker ? 'checker' : 'color'; strip2.style.setProperty('--bg', V.bgColor);
  const cur = items[S.cur];
  if (cur) {
    const sr = strip.getBoundingClientRect(), cr = cur.getBoundingClientRect();
    if (cr.left < sr.left + 10) strip.scrollLeft += cr.left - sr.left - 40;
    else if (cr.right > sr.right - 10) strip.scrollLeft += cr.right - sr.right + 40;
  }
}
let thumbTimer = null;
function pumpThumbs() {
  if (thumbTimer) return;
  thumbTimer = setTimeout(function run() {
    thumbTimer = null;
    const t0 = performance.now();
    const strip = $('#frames');
    for (const id of [...thumbDirty]) {
      thumbDirty.delete(id);
      const i = S.frames.findIndex(f => f.id === id); if (i < 0) continue;
      const el = strip.children[i]; if (!el) continue;
      const c = el.querySelector('canvas'); const x = c.getContext('2d');
      x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height);
      x.imageSmoothingQuality = 'medium';
      x.setTransform(c.width / S.width, 0, 0, c.height / S.height, 0, 0);
      if (!(live && live.frameId === id)) renderFrameTo(x, i);
      if (performance.now() - t0 > 12) break;
    }
    if (thumbDirty.size) thumbTimer = setTimeout(run, 16);
  }, 30);
}
function gotoFrame(i, keepSel) {
  if (!S.frames.length) return;
  if (!keepSel) selFrames.clear();
  S.cur = clamp(i, 0, S.frames.length - 1);
  lastStrokeEnd = null;
  updateTimeline(); renderShapePanel(); requestRender();
}

/* frame operations */
function addBlankFrame() {
  change(() => { const f = { id: uid(), delay: curFrame().delay }; S.frames.splice(S.cur + 1, 0, f); S.cur++; });
  rebuildTimeline();
}
function duplicateFrames() {
  const idx = selectedIdx(); if (!idx.length) return;
  change(() => {
    const newIds = [];
    for (let k = idx.length - 1; k >= 0; k--) {
      const i = idx[k]; const nf = duplicateFrameData(S.frames[i]); S.frames.splice(i + 1, 0, nf); newIds.push(nf.id);
    }
    S.cur = S.frames.findIndex(f => f.id === newIds[0]);
    selFrames.clear();
  });
  rebuildTimeline(); toast(idx.length > 1 ? `${idx.length} frames duplicados` : 'Frame duplicado');
}
function deleteFrames() {
  const idx = selectedIdx(); if (!idx.length) return;
  if (idx.length >= S.frames.length) { toast('O projeto precisa ter pelo menos 1 frame'); return; }
  change(() => {
    for (let k = idx.length - 1; k >= 0; k--) S.frames.splice(idx[k], 1);
    S.cur = clamp(idx[0], 0, S.frames.length - 1); selFrames.clear();
  });
  rebuildTimeline(); toast(idx.length > 1 ? `${idx.length} frames excluídos` : 'Frame excluído');
}
function moveFrames(dir) {
  const idx = selectedIdx(); if (!idx.length) return;
  if (dir < 0 && idx[0] === 0) return; if (dir > 0 && idx[idx.length - 1] === S.frames.length - 1) return;
  const curId = curFrame().id;
  change(() => {
    const order = dir < 0 ? idx : [...idx].reverse();
    for (const i of order) { const [f] = S.frames.splice(i, 1); S.frames.splice(i + dir, 0, f); }
    S.cur = S.frames.findIndex(f => f.id === curId);
  });
  rebuildTimeline();
}
function reverseFrames() {
  const idx = selectedIdx(); const range = idx.length > 1 ? idx : S.frames.map((_, i) => i);
  const curId = curFrame().id;
  change(() => {
    const fs = range.map(i => S.frames[i]).reverse(); range.forEach((i, k) => S.frames[i] = fs[k]);
    S.cur = S.frames.findIndex(f => f.id === curId);
  });
  rebuildTimeline(); toast(range.length === S.frames.length ? 'Ordem dos frames invertida' : 'Frames selecionados invertidos');
}
function bakePingPong() {
  const n = S.frames.length; if (n < 3) { toast('Precisa de pelo menos 3 frames'); return; }
  change(() => {
    const added = [];
    for (let i = n - 2; i >= 1; i--) added.push(duplicateFrameData(S.frames[i]));
    S.frames.push(...added); P.pingpong = false;
  });
  rebuildTimeline(); toast(`Agora são ${S.frames.length} frames reais (ida e volta). Você pode editar a volta separadamente`, 5000);
}
function setDelaySelected(ms) {
  ms = clamp(ms, 10, 10000); const idx = selectedIdx();
  change(() => { for (const i of idx) S.frames[i].delay = ms; }, { silent: true });
  updateTimeline();
}
function setFpsAll(fps) {
  fps = clamp(fps, 0.1, 100);
  change(() => { for (const f of S.frames) f.delay = 1000 / fps; }, { silent: true });
  updateTimeline();
}

/* ---------------- playback ---------------- */
function togglePlay(force) {
  const on = force === undefined ? !P.playing : force;
  if (on === P.playing) return;
  if (on) {
    if (S.frames.length < 2) return;
    if (stroke) endStroke();
    P.playing = true; P.acc = 0; P.last = performance.now(); P.dir = 1;
    if (!P.loop && !P.pingpong && S.cur === S.frames.length - 1) S.cur = 0;
    requestAnimationFrame(playTick);
  } else P.playing = false;
  updateTimeline(); requestRender();
}
function playTick(now) {
  if (!P.playing) return;
  P.acc += Math.min(1000, now - P.last) * P.speed; P.last = now;
  let changed = false, guard = 0;
  while (P.playing && P.acc >= S.frames[S.cur].delay && guard++ < 200) {
    P.acc -= S.frames[S.cur].delay; advanceFrame(); changed = true;
  }
  if (changed) { updateTimeline(); requestRender(); }
  if (P.playing) requestAnimationFrame(playTick); else updateTimeline();
}
function advanceFrame() {
  const n = S.frames.length;
  if (P.pingpong && n > 2) {
    let nx = S.cur + P.dir;
    if (nx >= n) { P.dir = -1; nx = n - 2; }
    if (nx < 0) { if (!P.loop) { P.playing = false; return; } P.dir = 1; nx = 1; }
    if (nx === 0 && P.dir === -1 && !P.loop) { S.cur = 0; P.playing = false; return; }
    S.cur = nx;
  } else {
    let nx = S.cur + 1;
    if (nx >= n) { if (!P.loop) { P.playing = false; return; } nx = 0; }
    S.cur = nx;
  }
}

/* ---------------- top bar ---------------- */
function updateTopbar() {
  $('#bgChecker').classList.toggle('on', V.bgChecker);
  $('#bgColorWrap').classList.toggle('on', !V.bgChecker);
  $('#bgColor').value = V.bgColor; $('#bgColorWrap i').style.background = V.bgColor;
  $('#btnOnion').classList.toggle('on', V.onion);
  $('#app').classList.toggle('empty', !S.frames.length);
}

function refreshUI() {
  updateTopbar(); renderLayers(); renderShapePanel(); rebuildTimeline(); updateUndoButtons();
}

/* ---------------- dialogs ---------------- */
function newProjectDialog() {
  openModal('Novo projeto em branco', `
    <div class="form-grid">
      <label>Largura (px) <input type="number" id="npW" min="1" max="4096" value="${S.width || 512}"></label>
      <label>Altura (px) <input type="number" id="npH" min="1" max="4096" value="${S.height || 512}"></label>
      <label>Frames <input type="number" id="npN" min="1" max="1000" value="12"></label>
      <label>FPS <input type="number" id="npF" min="1" max="60" value="12"></label>
    </div>
    ${S.frames.length ? '<p class="warn">O projeto atual será substituído.</p>' : ''}`,
    [{ label: 'Cancelar', value: null }, { label: 'Criar', value: 'ok', primary: true }], v => {
      if (!v) return;
      const g = id => +document.getElementById(id).value;
      const w = clamp(g('npW') || 512, 1, 4096), hh = clamp(g('npH') || 512, 1, 4096), n = clamp(g('npN') || 1, 1, 1000), fps = clamp(g('npF') || 12, 1, 60);
      const frames = []; for (let i = 0; i < n; i++) frames.push({ canvas: newCanvas(w, hh), delay: 1000 / fps });
      installFrames(frames, w, hh, 'Fundo', 'replace', 'draw');
      S.layers[0].name = 'Desenho 1'; S.layers[1].name = 'Desenho 2'; S.activeLayerId = S.layers[0].id; refreshUI();
    });
}
function helpDialog() {
  const rows = [
    ['V', 'Mover / selecionar formas'], ['B · N · Y', 'Caneta · Lápis pixel · Pincel suave'], ['M · C · A', 'Marcador · Caligrafia · Spray'],
    ['E · G · I', 'Borracha · Balde · Conta-gotas'], ['U', 'Formas'], ['Espaço (segurar) / H', 'Mover a tela'],
    ['Alt + clique', 'Conta-gotas rápido com qualquer pincel'], ['Shift + clique', 'Linha reta desde o último traço'],
    ['[ e ]', 'Diminuir / aumentar o pincel'], ['← → ou , .', 'Frame anterior / próximo'], ['Home / End', 'Primeiro / último frame'],
    ['Enter', 'Play / pause'], ['O', 'Liga/desliga onion skin'], ['X', 'Alterna fundo xadrez / cor'],
    ['Ctrl+Z / Ctrl+Y', 'Desfazer / refazer'], ['Ctrl+D', 'Duplicar frame'], ['Shift+Delete', 'Excluir frame'],
    ['Delete', 'Excluir forma selecionada'], ['0 / 1', 'Ajustar à tela / zoom 100%'], ['Ctrl+S', 'Salvar agora'], ['Ctrl+E', 'Exportar'],
  ];
  openModal('Atalhos e dicas', `
    <table class="keys">${rows.map(([k, d]) => `<tr><td><kbd>${k}</kbd></td><td>${d}</td></tr>`).join('')}</table>
    <p class="muted">Tudo fica salvo automaticamente no seu navegador. Ao abrir o site de novo, o último projeto volta sozinho.</p>
    <p class="muted"><b>Loop ida e volta:</b> o botão ↔ na timeline toca o vídeo até o fim e depois de trás para frente, sem repetir o primeiro e o último frame. Ele vale para o play e para a exportação. Para editar os frames da volta separadamente, use <i>Tornar permanente</i>.</p>`);
}
function onionPopover(anchor) {
  const pop = $('#onionPop');
  if (!pop.hidden) { pop.hidden = true; return; }
  pop.innerHTML = '';
  const upd = () => { saveSettings(); requestRender(); };
  pop.append(h('div', { class: 'card-h' }, 'Onion skin'));
  pop.append(check('Ativado', V.onion, v => { V.onion = v; updateTopbar(); upd(); }));
  pop.append(slider('Frames antes', V.onionBefore, 0, 5, 1, v => { V.onionBefore = v; upd(); }));
  pop.append(slider('Frames depois', V.onionAfter, 0, 5, 1, v => { V.onionAfter = v; upd(); }));
  pop.append(slider('Opacidade', Math.round(V.onionOpacity * 100), 5, 90, 1, v => { V.onionOpacity = v / 100; upd(); }, v => v + '%'));
  pop.append(check('Colorir (vermelho = antes, verde = depois)', V.onionTint, v => { V.onionTint = v; upd(); }));
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, r.left - 120) + 'px'; pop.style.top = (r.bottom + 6) + 'px';
  pop.hidden = false;
}

/* ---------------- keyboard ---------------- */
function isTyping(e) { const t = e.target; return t && (t.tagName === 'INPUT' && !['range', 'checkbox', 'color'].includes(t.type) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
function onKeyDown(e) {
  if (!$('#modal').hidden) {
    if (e.key === 'Escape') finishModal(null);
    if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { const p = $('#modalFoot .primary'); if (p) { e.preventDefault(); p.click(); } }
    return;
  }
  if (!$('#busy').hidden) return;
  if (isTyping(e)) { if (e.key === 'Escape') e.target.blur(); return; }
  const k = e.key.toLowerCase(); const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl) {
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
    else if (k === 's') { e.preventDefault(); saveNow().then(() => toast('Projeto salvo no navegador')); }
    else if (k === 'e') { e.preventDefault(); exportDialog(); }
    else if (k === 'o') { e.preventDefault(); $('#fileInput').click(); }
    else if (k === 'd') { e.preventDefault(); if (S.frames.length) duplicateFrames(); }
    return;
  }
  if (e.key === ' ') { e.preventDefault(); if (!spaceDown) { spaceDown = true; if (stage) stage.style.cursor = 'grab'; } return; }
  if (!S.frames.length) return;
  if (e.key === 'Escape') { if (pickTarget) { const r = pickTarget.restoreTool; pickTarget = null; setTool(r); } else if (S.selectedShapeId) selectShape(null); $('#onionPop').hidden = true; return; }
  if (e.key === 'Enter') { e.preventDefault(); togglePlay(); return; }
  const L = selectedShapeLayer();
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') && T.tool === 'move' && L && shapeProps(L, curFrame().id)) {
    e.preventDefault();
    const st = e.shiftKey ? 10 : 1; const p = shapeProps(L, curFrame().id);
    const d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
    shapeEdit(L, { x: p.x + d[0], y: p.y + d[1] }, false);
    clearTimeout(onKeyDown.nudgeT); onKeyDown.nudgeT = setTimeout(() => { commitChange(); refreshUI(); }, 400);
    return;
  }
  if (e.key === 'ArrowLeft' || e.key === ',') { e.preventDefault(); togglePlay(false); gotoFrame(S.cur - 1 < 0 ? S.frames.length - 1 : S.cur - 1); return; }
  if (e.key === 'ArrowRight' || e.key === '.') { e.preventDefault(); togglePlay(false); gotoFrame(S.cur + 1 >= S.frames.length ? 0 : S.cur + 1); return; }
  if (e.key === 'Home') { gotoFrame(0); return; }
  if (e.key === 'End') { gotoFrame(S.frames.length - 1); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (e.shiftKey) { deleteFrames(); return; }
    if (L) { deleteLayer(L); return; }
    return;
  }
  if (e.key === '[' || e.key === ']') {
    const key = T.tool === 'eraser' ? 'eraser' : T.tool;
    if (T.sizes[key] !== undefined) {
      const v = T.sizes[key]; const step = v < 10 ? 1 : v < 50 ? 3 : 10;
      T.sizes[key] = clamp(v + (e.key === ']' ? step : -step), 1, key === 'lapis' ? 32 : 300);
      renderToolOptions(); requestRender(); saveSettings();
    }
    return;
  }
  if (k === 'o') { V.onion = !V.onion; updateTopbar(); requestRender(); saveSettings(); toast(V.onion ? 'Onion skin ligado' : 'Onion skin desligado', 1200); return; }
  if (k === 'x') { V.bgChecker = !V.bgChecker; updateTopbar(); updateTimeline(); requestRender(); saveSettings(); return; }
  if (k === '0') { fitView(); return; }
  if (k === '1') { const r = stage.getBoundingClientRect(); zoomAt(1 / V.zoom, r.width / 2, r.height / 2); return; }
  if (k === '+' || k === '=') { const r = stage.getBoundingClientRect(); zoomAt(1.25, r.width / 2, r.height / 2); return; }
  if (k === '-') { const r = stage.getBoundingClientRect(); zoomAt(0.8, r.width / 2, r.height / 2); return; }
  if (TOOL_KEYS[k]) { setTool(TOOL_KEYS[k]); return; }
}
function onKeyUp(e) {
  if (e.key === ' ') { spaceDown = false; if (stage) stage.style.cursor = stageCursor(); }
}
