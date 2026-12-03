/* FrameMotion — background removal (color key) for videos that arrive without transparency */
'use strict';

const KEY = { color: null, tol: 6, soft: 8, edges: true, despill: true, scope: 'all' };

/** Most common color on the border of a canvas (the background, in a video with a solid background) */
function guessBackground(c) {
  const w = c.width, hh = c.height;
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, hh).data;
  const counts = new Map(); const sums = new Map();
  const add = (x, y) => {
    const k = (y * w + x) * 4; if (d[k + 3] < 200) return;
    const q = (d[k] >> 4) << 8 | (d[k + 1] >> 4) << 4 | (d[k + 2] >> 4);
    counts.set(q, (counts.get(q) || 0) + 1);
    const s = sums.get(q) || [0, 0, 0]; s[0] += d[k]; s[1] += d[k + 1]; s[2] += d[k + 2]; sums.set(q, s);
  };
  const step = Math.max(1, Math.floor(Math.max(w, hh) / 400));
  for (let x = 0; x < w; x += step) { add(x, 0); add(x, hh - 1); }
  for (let y = 0; y < hh; y += step) { add(0, y); add(w - 1, y); }
  let best = null, bn = 0; for (const [q, n] of counts) if (n > bn) { bn = n; best = q; }
  if (best === null) return '#000000ff';
  const s = sums.get(best);
  return rgbaToHex({ r: Math.round(s[0] / bn), g: Math.round(s[1] / bn), b: Math.round(s[2] / bn), a: 255 });
}

/**
 * Returns a new canvas with the key color removed.
 * tol/soft are 0..100 (% of the color distance range). Pixels closer than tol vanish,
 * the next `soft` band fades out (soft edges). With edges=true only background connected
 * to the border of the frame is removed, so dark details inside the subject are kept.
 */
function keyCanvas(src, o) {
  const w = src.width, hh = src.height, n = w * hh;
  const img = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, hh); const d = img.data;
  const k = hexToRgba(o.color); const kr = k.r, kg = k.g, kb = k.b;
  const t = o.tol * 2.55, s = o.soft * 2.55, lim = t + s;
  const dist = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const dr = d[p] - kr, dg = d[p + 1] - kg, db = d[p + 2] - kb;
    dist[i] = d[p + 3] < 8 ? 0 : Math.sqrt(dr * dr + dg * dg + db * db) / 1.7320508;
  }
  let keep = null; // 1 = can be keyed
  if (o.edges) {
    keep = new Uint8Array(n); const stack = new Int32Array(n); let sp = 0;
    const seed = (i) => { if (!keep[i] && dist[i] <= lim) { keep[i] = 1; stack[sp++] = i; } };
    for (let x = 0; x < w; x++) { seed(x); seed((hh - 1) * w + x); }
    for (let y = 0; y < hh; y++) { seed(y * w); seed(y * w + w - 1); }
    while (sp) {
      const i = stack[--sp]; const x = i % w;
      // only keep spreading through pixels that are (almost) background, not through the soft fringe
      if (dist[i] > t + s * 0.5) continue;
      if (x > 0) seed(i - 1); if (x < w - 1) seed(i + 1);
      if (i >= w) seed(i - w); if (i < n - w) seed(i + w);
    }
  }
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (keep && !keep[i]) continue;
    const dd = dist[i]; if (dd >= lim) continue;
    const f = dd <= t || s === 0 ? 0 : (dd - t) / s;
    if (f <= 0) { d[p + 3] = 0; continue; }
    if (o.despill) { // un-mix the background color out of the semi-transparent fringe
      d[p] = clamp(Math.round((d[p] - (1 - f) * kr) / f), 0, 255);
      d[p + 1] = clamp(Math.round((d[p + 1] - (1 - f) * kg) / f), 0, 255);
      d[p + 2] = clamp(Math.round((d[p + 2] - (1 - f) * kb) / f), 0, 255);
    }
    d[p + 3] = Math.round(d[p + 3] * f);
  }
  const out = newCanvas(w, hh); out.getContext('2d').putImageData(img, 0, 0); return out;
}

/** The layer to key: the active one if it's a video/image layer, otherwise the first media layer */
function keyTargetLayer() {
  const A = activeLayer();
  if (A && A.type === 'bitmap' && A.kind !== 'draw') return A;
  return S.layers.find(l => l.type === 'bitmap' && l.kind !== 'draw') || (A && A.type === 'bitmap' ? A : null);
}

function removeBgDialog(L) {
  L = L || keyTargetLayer();
  if (!S.frames.length) return;
  if (!L || L.type !== 'bitmap') { toast('Selecione a camada do vídeo no painel Camadas'); return; }
  if (L.locked) { toast('Esta camada está travada 🔒'); return; }
  const f = curFrame(); const src = getBitmap(L, f.id, true);
  const o = Object.assign({}, KEY, { color: KEY.color || guessBackground(src) });
  openModal('Remover fundo · ' + L.name, `
    <p class="muted small">Toque/clique na prévia para escolher a cor do fundo. Ajuste até sumir o fundo sem comer o desenho.</p>
    <div class="key-prev"><canvas id="kPrev"></canvas></div>
    <div id="kCtl"></div>`,
    [{ label: 'Cancelar', value: null }, { label: 'Remover fundo', value: true, primary: true }],
    (v) => { if (v) applyKey(L, o); });
  const pv = $('#kPrev');
  const maxW = Math.min(480, $('#modalBody').clientWidth - 30), maxH = Math.min(260, window.innerHeight * 0.3);
  const k = Math.min(1, maxW / src.width, maxH / src.height);
  pv.width = Math.max(1, Math.round(src.width * k)); pv.height = Math.max(1, Math.round(src.height * k));
  // work on a reduced copy for a fast live preview
  const small = newCanvas(pv.width, pv.height); small.getContext('2d').drawImage(src, 0, 0, pv.width, pv.height);
  let raf = 0;
  const redraw = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const x = pv.getContext('2d'); x.clearRect(0, 0, pv.width, pv.height);
      x.drawImage(keyCanvas(small, o), 0, 0);
    });
  };
  pv.addEventListener('pointerdown', (e) => {
    const r = pv.getBoundingClientRect();
    const px = Math.floor((e.clientX - r.left) / r.width * src.width), py = Math.floor((e.clientY - r.top) / r.height * src.height);
    const d = src.getContext('2d', { willReadFrequently: true }).getImageData(clamp(px, 0, src.width - 1), clamp(py, 0, src.height - 1), 1, 1).data;
    o.color = rgbaToHex({ r: d[0], g: d[1], b: d[2], a: 255 }); build(); redraw();
  });
  const build = () => {
    const box = $('#kCtl'); box.innerHTML = '';
    box.append(
      h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Cor do fundo'),
        h('span', { class: 'kswatch', style: `background:${o.color.slice(0, 7)}` }),
        h('code', {}, o.color.slice(0, 7).toUpperCase()),
        h('button', { onclick: () => { o.color = guessBackground(src); build(); redraw(); }, title: 'Detectar pela borda do frame' }, 'Detectar')),
      slider('Tolerância', o.tol, 0, 60, 1, (v) => { o.tol = v; redraw(); }, v => v + '%'),
      slider('Borda suave', o.soft, 0, 40, 1, (v) => { o.soft = v; redraw(); }, v => v + '%'),
      check('Só o fundo ligado às bordas (protege partes escuras dentro do desenho, como olhos e contornos)', o.edges, (v) => { o.edges = v; redraw(); }),
      check('Limpar a cor do fundo nas bordas (tira o halo escuro)', o.despill, (v) => { o.despill = v; redraw(); }),
      h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Aplicar em'),
        segCtl([['all', `Todos os ${S.frames.length} frames`], ['frame', 'Só este frame']], o.scope, (v) => { o.scope = v; build(); })),
    );
  };
  build(); redraw();
}

async function applyKey(L, o) {
  Object.assign(KEY, o);
  const frames = o.scope === 'all' ? S.frames.slice() : [curFrame()];
  let cancelled = false;
  showBusy('Removendo o fundo…', () => { cancelled = true; });
  const items = [];
  for (let i = 0; i < frames.length; i++) {
    if (cancelled) break;
    const f = frames[i]; const before = L.bitmaps.get(f.id); if (!before) continue;
    items.push({ frameId: f.id, before, after: keyCanvas(before, o) });
    setBusyProgress((i + 1) / frames.length, `Frame ${i + 1} de ${frames.length}`);
    if (i % 3 === 2) await tick();
  }
  hideBusy();
  if (cancelled) { toast('Cancelado'); return; }
  commitChange();
  for (const it of items) { L.bitmaps.set(it.frameId, it.after); markBitmap(L.id, it.frameId); }
  pushHist({ kind: 'swap', layerId: L.id, items });
  touch(); refreshUI();
  toast(`Fundo removido em ${items.length} frame${items.length > 1 ? 's' : ''}. Ctrl+Z desfaz`, 4000);
}

/** After importing: offer to remove the background when the media came without transparency */
function offerRemoveBg(fileName) {
  const isMp4 = /\.(mp4|m4v)$/i.test(fileName), isMov = /\.mov$/i.test(fileName);
  openModal('O vídeo veio sem transparência', `
    <p>O fundo de <b>${escapeHtml(fileName)}</b> chegou sólido, sem transparência.</p>
    ${isMp4 ? '<p class="muted">MP4 não guarda transparência.</p>' : ''}
    ${isMov ? '<p class="muted">MOV com transparência (ProRes 4444 ou HEVC com alpha) não é lido com transparência pelo Chrome: ele mostra o fundo preto no lugar. Para manter a transparência original, converta para WebM VP9:</p><pre class="code">ffmpeg -i "' + escapeHtml(fileName) + '" -c:v libvpx-vp9 -pix_fmt yuva420p -b:v 0 -crf 18 saida.webm</pre>' : ''}
    <p>Se o fundo é de uma cor só (preto, verde, branco…), dá para <b>remover aqui</b>.</p>`,
    [{ label: 'Deixar assim', value: null }, { label: '✂ Remover fundo', value: true, primary: true }],
    (v) => { if (v) setTimeout(() => removeBgDialog(), 0); });
}
