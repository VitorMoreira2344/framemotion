/* FrameMotion — import, export, autosave */
'use strict';

/* =================== IndexedDB autosave =================== */
const DB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('framemotion', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('meta'); r.result.createObjectStore('bitmaps'); };
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => rej(r.error);
    });
  },
  async op(store, mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const tx = db.transaction(store, mode); const st = tx.objectStore(store);
      const req = fn(st);
      tx.oncomplete = () => res(req && req.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
    });
  },
  put(store, key, val) { return this.op(store, 'readwrite', s => s.put(val, key)); },
  get(store, key) { return this.op(store, 'readonly', s => s.get(key)); },
  del(store, key) { return this.op(store, 'readwrite', s => s.delete(key)); },
  clear(store) { return this.op(store, 'readwrite', s => s.clear()); },
};

const savedVer = new Map(); // "layer:frame" → saved bitmap version
let saveTimer = null, saving = false, saveAgain = false, dbBroken = false;

function scheduleSave() {
  if (dbBroken || !S.frames.length) return;
  setSaveStatus('pending');
  clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 1200);
}
function canvasToBlob(c, type = 'image/png') { return new Promise(res => c.toBlob(res, type)); }

async function saveNow() {
  if (dbBroken || !S.frames.length) return;
  if (saving || stroke) { saveAgain = true; return; }
  saving = true; setSaveStatus('saving');
  try {
    const meta = {
      v: 1, width: S.width, height: S.height, nextId: S.nextId, cur: S.cur, activeLayerId: S.activeLayerId,
      frames: S.frames, pingpong: P.pingpong, loop: P.loop,
      layers: S.layers.map(L => { const o = Object.assign({}, L); delete o.bitmaps; return o; }),
    };
    await DB.put('meta', 'project', meta);
    const referenced = new Set();
    for (const L of S.layers) {
      if (L.type !== 'bitmap') continue;
      for (const f of S.frames) {
        const c = L.bitmaps.get(f.id); if (!c) continue;
        const key = L.id + ':' + f.id; referenced.add(key);
        const ver = bitmapVer.get(key) || 0;
        if (savedVer.get(key) === ver) continue;
        const blob = await canvasToBlob(c);
        await DB.put('bitmaps', key, blob);
        savedVer.set(key, ver);
      }
    }
    for (const k of [...savedVer.keys()]) if (!referenced.has(k)) { await DB.del('bitmaps', k); savedVer.delete(k); }
    setSaveStatus(saveAgain ? 'pending' : 'saved');
  } catch (err) {
    console.error(err); setSaveStatus('error');
    if (String(err).includes('Quota')) toast('Sem espaço para salvar automaticamente no navegador');
  } finally {
    saving = false;
    if (saveAgain) { saveAgain = false; saveTimer = setTimeout(saveNow, 400); }
  }
}

async function loadSaved() {
  try {
    const meta = await DB.get('meta', 'project');
    if (!meta || !meta.frames || !meta.frames.length) return false;
    showBusy('Restaurando seu último projeto…');
    S.width = meta.width; S.height = meta.height; S.nextId = meta.nextId; S.frames = meta.frames;
    S.cur = clamp(meta.cur || 0, 0, S.frames.length - 1); S.activeLayerId = meta.activeLayerId; S.selectedShapeId = null;
    P.pingpong = !!meta.pingpong; P.loop = meta.loop !== false;
    S.layers = meta.layers.map(L => L.type === 'bitmap' ? Object.assign(L, { bitmaps: new Map() }) : L);
    let n = 0; const total = S.layers.filter(l => l.type === 'bitmap').length * S.frames.length;
    for (const L of S.layers) {
      if (L.type !== 'bitmap') continue;
      for (const f of S.frames) {
        const key = L.id + ':' + f.id;
        const blob = await DB.get('bitmaps', key);
        n++; if (n % 10 === 0) setBusyProgress(n / total);
        if (!blob) continue;
        const bmp = await createImageBitmap(blob);
        const c = newCanvas(S.width, S.height); c.getContext('2d').drawImage(bmp, 0, 0); bmp.close && bmp.close();
        L.bitmaps.set(f.id, c); savedVer.set(key, 0); bitmapVer.set(key, 0);
      }
    }
    hideBusy();
    return true;
  } catch (err) {
    console.error(err); hideBusy(); dbBroken = !window.indexedDB; return false;
  }
}
async function clearSaved() { try { await DB.clear('meta'); await DB.clear('bitmaps'); } catch (e) { } savedVer.clear(); }

/* =================== import =================== */
function fileKind(file) {
  const n = file.name.toLowerCase(), t = file.type;
  if (t === 'image/gif' || n.endsWith('.gif')) return 'gif';
  if (t.startsWith('video/') || /\.(webm|mov|mp4|m4v|mkv|ogv)$/.test(n)) return 'video';
  if (t.startsWith('image/') || /\.(png|webp|jpe?g|bmp|avif)$/.test(n)) return 'image';
  return null;
}

async function handleFiles(fileList) {
  const files = [...fileList].filter(f => fileKind(f));
  if (!files.length) { toast('Formato não suportado. Use GIF, WebM, MOV ou imagens PNG'); return; }
  const images = files.filter(f => fileKind(f) === 'image');
  const media = files.find(f => fileKind(f) !== 'image');
  if (media) return importMedia(media);
  return importImages(images.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
}

/** Ask how to import into an existing project. Returns 'replace' | 'layer' | null */
function askImportMode(extra = '') {
  return new Promise(res => {
    if (!S.frames.length) return res('replace');
    openModal('Importar', `
      ${extra}
      <p>Você já tem um projeto aberto. O que fazer com este arquivo?</p>
      <div class="choice-list">
        <button class="choice" data-v="layer"><b>Adicionar como nova camada</b><span>Mantém tudo e coloca o arquivo por cima, frame a frame</span></button>
        <button class="choice" data-v="replace"><b>Começar um projeto novo</b><span>Substitui o projeto atual (pode desfazer só até aqui)</span></button>
      </div>`, [{ label: 'Cancelar', value: null }], v => res(v));
    document.querySelectorAll('#modal .choice').forEach(b => b.onclick = () => { closeModal(); res(b.dataset.v); });
  });
}

/** frames: [{canvas, delay}] all with same size w×h */
function installFrames(frames, w, h, name, mode, kind = 'media') {
  if (mode === 'replace') {
    clearHistory(); savedVer.clear(); bitmapVer.clear(); frameVer.clear(); compCache.clear();
    S.width = w; S.height = h; S.frames = []; S.layers = []; S.nextId = 1; S.cur = 0; S.selectedShapeId = null;
    const media = makeBitmapLayer(name, kind);
    for (const fr of frames) { const f = { id: uid(), delay: fr.delay }; S.frames.push(f); media.bitmaps.set(f.id, fr.canvas); }
    const draw = makeBitmapLayer('Desenho 1', 'draw');
    S.layers.push(media, draw); S.activeLayerId = draw.id;
    P.pingpong = false;
    clearSaved().then(() => { touch(); saveNow(); });
    fitView(); touch(); rebuildTimeline(true);
    return;
  }
  change(() => {
    const L = makeBitmapLayer(name, kind);
    while (S.frames.length < frames.length) {
      const f = { id: uid(), delay: frames[S.frames.length].delay }; S.frames.push(f);
    }
    frames.forEach((fr, i) => {
      const f = S.frames[i];
      if (fr.canvas.width === S.width && fr.canvas.height === S.height) { L.bitmaps.set(f.id, fr.canvas); return; }
      const c = newCanvas(S.width, S.height); const k = Math.min(S.width / fr.canvas.width, S.height / fr.canvas.height);
      const dw = fr.canvas.width * k, dh = fr.canvas.height * k;
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
      x.drawImage(fr.canvas, (S.width - dw) / 2, (S.height - dh) / 2, dw, dh); L.bitmaps.set(f.id, c);
    });
    insertLayerAbove(L, S.activeLayerId); S.activeLayerId = L.id;
  });
  rebuildTimeline(true);
}

function scaleCanvas(src, scale) {
  if (scale === 1) return src;
  const c = newCanvas(Math.round(src.width * scale), Math.round(src.height * scale));
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height); return c;
}

function hasTransparency(canvases) {
  for (const c of canvases.slice(0, 6)) {
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4 * 7) if (d[i] < 250) return true;
  }
  return false;
}

async function importMedia(file) {
  const kind = fileKind(file);
  if (kind === 'gif') {
    showBusy('Lendo GIF…');
    let dec;
    try { dec = GIFCodec.decode(await file.arrayBuffer()); }
    catch (err) { hideBusy(); toast('Não consegui ler este GIF: ' + err.message); return; }
    hideBusy();
    const opts = await importOptionsDialog({ name: file.name, width: dec.width, height: dec.height, frames: dec.frames.length, isGif: true });
    if (!opts) return;
    showBusy('Separando frames do GIF…');
    const frames = [];
    for (let i = 0; i < dec.frames.length; i++) {
      const fr = dec.frames[i];
      const c = newCanvas(dec.width, dec.height);
      c.getContext('2d').putImageData(new ImageData(fr.data, dec.width, dec.height), 0, 0);
      frames.push({ canvas: scaleCanvas(c, opts.scale), delay: fr.delay });
      if (i % 8 === 0) { setBusyProgress(i / dec.frames.length); await tick(); }
    }
    hideBusy();
    installFrames(frames, frames[0].canvas.width, frames[0].canvas.height, file.name.replace(/\.[^.]+$/, ''), opts.mode);
    toast(`${frames.length} frames importados do GIF`);
    return;
  }
  // video
  showBusy('Abrindo vídeo…');
  let probe;
  try { probe = await probeVideo(file); }
  catch (err) {
    hideBusy();
    const isMov = /\.mov$/i.test(file.name);
    openModal('Não foi possível abrir o vídeo', `
      <p>O navegador não conseguiu decodificar <b>${escapeHtml(file.name)}</b>.</p>
      ${isMov ? `<p>Arquivos <b>MOV com transparência</b> normalmente usam o codec <b>ProRes 4444</b> ou <b>HEVC com alpha</b>, que o Chrome não lê.</p>` : ''}
      <p>Converta para <b>WebM VP9 com transparência</b> (funciona perfeitamente aqui). Com o <a href="https://ffmpeg.org/download.html" target="_blank">ffmpeg</a>:</p>
      <pre class="code">ffmpeg -i "${escapeHtml(file.name)}" -c:v libvpx-vp9 -pix_fmt yuva420p -b:v 0 -crf 18 saida.webm</pre>
      <p class="muted">Ou exporte direto do seu editor de vídeo como WebM (VP9, canal alfa).</p>`, [{ label: 'Ok', value: true, primary: true }]);
    return;
  }
  hideBusy();
  const opts = await importOptionsDialog({ name: file.name, width: probe.width, height: probe.height, duration: probe.duration, fps: probe.fps });
  if (!opts) { probe.dispose(); return; }
  showBusy('Separando frames do vídeo…', () => { probe.cancelled = true; });
  try {
    const frames = await extractVideo(probe, opts);
    hideBusy();
    if (!frames.length) { toast('Nenhum frame extraído'); return; }
    if (!hasTransparency(frames.map(f => f.canvas))) {
      toast(/\.(mp4|m4v)$/i.test(file.name) ? 'Atenção: MP4 não tem transparência, o fundo veio junto' : 'Atenção: este vídeo não parece ter fundo transparente', 6000);
    }
    installFrames(frames, frames[0].canvas.width, frames[0].canvas.height, file.name.replace(/\.[^.]+$/, ''), opts.mode);
    toast(`${frames.length} frames extraídos do vídeo`);
  } catch (err) { hideBusy(); if (!probe.cancelled) toast('Erro ao extrair frames: ' + err.message); }
  finally { probe.dispose(); }
}

async function importImages(files) {
  if (!files.length) return;
  const mode = await askImportMode(files.length > 1 ? `<p><b>${files.length} imagens</b> serão usadas como sequência de frames (ordem alfabética).</p>` : '');
  if (!mode) return;
  showBusy('Carregando imagens…');
  const frames = [];
  for (let i = 0; i < files.length; i++) {
    try {
      const bmp = await createImageBitmap(files[i]);
      const c = newCanvas(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0);
      frames.push({ canvas: c, delay: 1000 / 12 });
    } catch (e) { }
    setBusyProgress(i / files.length);
  }
  hideBusy();
  if (!frames.length) { toast('Não consegui ler as imagens'); return; }
  const w = frames[0].canvas.width, h = frames[0].canvas.height;
  installFrames(frames.map(f => f.canvas.width === w && f.canvas.height === h ? f : { canvas: fitInto(f.canvas, w, h), delay: f.delay }), w, h, files.length > 1 ? 'Sequência' : files[0].name.replace(/\.[^.]+$/, ''), mode);
}
function fitInto(src, w, h) {
  const c = newCanvas(w, h); const k = Math.min(w / src.width, h / src.height);
  c.getContext('2d').drawImage(src, (w - src.width * k) / 2, (h - src.height * k) / 2, src.width * k, src.height * k); return c;
}

const tick = () => new Promise(r => setTimeout(r, 0));

/* ---------- video ---------- */
async function probeVideo(file) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous';
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;';
  document.body.appendChild(v);
  const dispose = () => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); URL.revokeObjectURL(url); };
  try {
    await new Promise((res, rej) => {
      v.onloadeddata = res; v.onerror = () => rej(new Error('codec não suportado'));
      setTimeout(() => rej(new Error('tempo esgotado')), 15000);
      v.src = url;
    });
    if (!v.videoWidth) throw new Error('sem imagem');
    let duration = v.duration;
    if (!isFinite(duration)) { // MediaRecorder WebM without duration
      await new Promise(res => { v.ondurationchange = () => { if (isFinite(v.duration)) res(); }; v.currentTime = 1e7; setTimeout(res, 3000); });
      duration = isFinite(v.duration) ? v.duration : v.currentTime;
      await seekTo(v, 0);
    }
    const fps = await detectFps(v);
    return { v, url, width: v.videoWidth, height: v.videoHeight, duration, fps, dispose, cancelled: false };
  } catch (err) { dispose(); throw err; }
}

async function detectFps(v) {
  if (!v.requestVideoFrameCallback) return 30;
  const times = [];
  try {
    await new Promise(res => {
      let done = false;
      const finish = () => { if (!done) { done = true; res(); } };
      const cb = (now, meta) => { times.push(meta.mediaTime); if (times.length < 14 && !done) v.requestVideoFrameCallback(cb); else finish(); };
      v.requestVideoFrameCallback(cb);
      v.play().catch(finish);
      setTimeout(finish, 1500);
    });
  } catch (e) { }
  v.pause(); await seekTo(v, 0);
  const diffs = [];
  for (let i = 1; i < times.length; i++) { const d = times[i] - times[i - 1]; if (d > 0.002) diffs.push(d); }
  if (diffs.length < 3) return 30;
  diffs.sort((a, b) => a - b);
  const fps = 1 / diffs[0];
  const common = [12, 15, 20, 23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60];
  let best = common[0]; for (const c of common) if (Math.abs(c - fps) < Math.abs(best - fps)) best = c;
  return Math.abs(best - fps) / fps < 0.015 ? best : Math.round(fps * 10) / 10;
}

function seekTo(v, t) {
  return new Promise(res => {
    let done = false;
    const fin = () => { if (done) return; done = true; v.removeEventListener('seeked', onSeeked); res(); };
    const onSeeked = () => {
      if (v.requestVideoFrameCallback) { v.requestVideoFrameCallback(() => fin()); setTimeout(fin, 120); } else fin();
    };
    v.addEventListener('seeked', onSeeked);
    v.currentTime = t;
    setTimeout(fin, 4000);
  });
}

async function extractVideo(probe, opts) {
  const { v } = probe;
  const fps = opts.fps, start = opts.start, end = Math.min(opts.end, probe.duration);
  const count = Math.max(1, Math.floor((end - start) * fps + 1e-6));
  const w = Math.max(1, Math.round(probe.width * opts.scale)), h = Math.max(1, Math.round(probe.height * opts.scale));
  const frames = [];
  for (let i = 0; i < count; i++) {
    if (probe.cancelled) throw new Error('cancelado');
    const t = Math.min(start + (i + 0.5) / fps, probe.duration - 0.001);
    await seekTo(v, t);
    const c = newCanvas(w, h); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.drawImage(v, 0, 0, w, h);
    frames.push({ canvas: c, delay: 1000 / fps });
    setBusyProgress((i + 1) / count, `Frame ${i + 1} de ${count}`);
  }
  return frames;
}

function importOptionsDialog(info) {
  return new Promise(res => {
    const hasProject = S.frames.length > 0;
    const isGif = !!info.isGif;
    const dur = info.duration || 0;
    openModal('Importar ' + (isGif ? 'GIF' : 'vídeo'), `
      <p class="muted">${escapeHtml(info.name)} · ${info.width}×${info.height}${isGif ? ` · ${info.frames} frames` : ` · ${dur.toFixed(2)}s · ~${info.fps} fps detectado`}</p>
      <div class="form-grid">
        ${isGif ? '' : `
        <label>Frames por segundo <input type="number" id="impFps" min="1" max="120" step="0.1" value="${info.fps}"></label>
        <label>Início (s) <input type="number" id="impStart" min="0" max="${dur}" step="0.01" value="0"></label>
        <label>Fim (s) <input type="number" id="impEnd" min="0" max="${dur}" step="0.01" value="${dur.toFixed(2)}"></label>`}
        <label>Tamanho
          <select id="impScale">
            <option value="1">100% (${info.width}×${info.height})</option>
            <option value="0.75">75% (${Math.round(info.width * .75)}×${Math.round(info.height * .75)})</option>
            <option value="0.5">50% (${Math.round(info.width * .5)}×${Math.round(info.height * .5)})</option>
            <option value="0.25">25% (${Math.round(info.width * .25)}×${Math.round(info.height * .25)})</option>
          </select>
        </label>
        ${hasProject ? `<label>Destino
          <select id="impMode"><option value="replace">Projeto novo (substitui o atual)</option><option value="layer">Nova camada no projeto atual</option></select></label>` : ''}
      </div>
      <p class="muted" id="impEst"></p>`,
      [{ label: 'Cancelar', value: null }, { label: 'Importar', value: 'ok', primary: true }],
      v => {
        if (!v) return res(null);
        const g = id => document.getElementById(id);
        res({
          fps: isGif ? 0 : clamp(+g('impFps').value || 30, 1, 120),
          start: isGif ? 0 : clamp(+g('impStart').value || 0, 0, dur),
          end: isGif ? 0 : clamp(+g('impEnd').value || dur, 0, dur),
          scale: +g('impScale').value || 1,
          mode: hasProject ? g('impMode').value : 'replace',
        });
      }, true);
    const est = () => {
      const g = id => document.getElementById(id); if (!g('impScale')) return;
      const sc = +g('impScale').value;
      const n = isGif ? info.frames : Math.max(1, Math.floor(((+g('impEnd').value) - (+g('impStart').value)) * (+g('impFps').value)));
      const mb = n * info.width * sc * info.height * sc * 4 / 1048576;
      g('impEst').innerHTML = `≈ <b>${n}</b> frames · memória ≈ <b>${mb > 1024 ? (mb / 1024).toFixed(1) + ' GB' : Math.round(mb) + ' MB'}</b>` + (mb > 1500 ? ' <span class="warn">— muito grande, reduza o tamanho ou o trecho</span>' : '');
    };
    document.querySelectorAll('#modal input, #modal select').forEach(el => el.addEventListener('input', est)); est();
  });
}

/* =================== export =================== */
function renderExportFrame(ctx, idx, scale) {
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.imageSmoothingQuality = 'high';
  renderFrameTo(ctx, idx);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function exportDialog() {
  if (!S.frames.length) { toast('Importe ou crie um projeto primeiro'); return; }
  const seqLen = playSequence().length;
  openModal('Exportar', `
    <div class="choice-list" id="expFormats">
      <button class="choice sel" data-f="gif"><b>GIF transparente</b><span>Funciona em qualquer lugar. Bordas suaves viram serrilhadas (o GIF não tem semitransparência)</span></button>
      <button class="choice" data-f="webm"><b>WebM transparente</b><span>Qualidade alta com bordas perfeitas (VP9 com alpha)</span></button>
      <button class="choice" data-f="zip"><b>Sequência de PNGs (.zip)</b><span>Qualidade máxima, cada frame em PNG transparente</span></button>
      <button class="choice" data-f="png"><b>Só o frame atual (PNG)</b><span>Frame ${S.cur + 1}</span></button>
    </div>
    <div class="form-grid">
      <label>Tamanho <select id="expScale"><option value="1">100% (${S.width}×${S.height})</option><option value="0.75">75%</option><option value="0.5">50%</option><option value="0.25">25%</option><option value="2">200%</option></select></label>
      <label class="chk"><input type="checkbox" id="expPP" ${P.pingpong ? 'checked' : ''}> Loop ida e volta (${S.frames.length} → ${S.frames.length > 2 ? S.frames.length * 2 - 2 : S.frames.length} frames)</label>
      <label class="gifopt">Corte de transparência <input type="range" id="expThr" min="1" max="254" value="128"><span class="muted" id="expThrV">128</span></label>
      <label class="gifopt chk"><input type="checkbox" id="expMatteOn"> Suavizar bordas contra a cor <input type="color" id="expMatte" value="#ffffff"></label>
      <label class="webmopt" hidden>Qualidade <select id="expQ"><option value="4">Normal</option><option value="8" selected>Alta</option><option value="16">Máxima</option></select></label>
    </div>
    <p class="muted">O fundo de visualização (xadrez/cor) <b>não</b> vai para o arquivo. As formas e os desenhos vão.</p>`,
    [{ label: 'Cancelar', value: null }, { label: 'Exportar', value: 'ok', primary: true }],
    v => {
      if (!v) return;
      const g = id => document.getElementById(id);
      const fmt = document.querySelector('#expFormats .choice.sel').dataset.f;
      const o = {
        fmt, scale: +g('expScale').value, pingpong: g('expPP').checked, thr: +g('expThr').value,
        matte: g('expMatteOn').checked ? hexToRgba(g('expMatte').value) : null, q: +g('expQ').value,
      };
      runExport(o);
    }, true);
  const sync = () => {
    const f = document.querySelector('#expFormats .choice.sel').dataset.f;
    document.querySelectorAll('#modal .gifopt').forEach(e => e.hidden = f !== 'gif');
    document.querySelectorAll('#modal .webmopt').forEach(e => e.hidden = f !== 'webm');
    document.getElementById('expPP').closest('label').hidden = f === 'png';
  };
  document.querySelectorAll('#expFormats .choice').forEach(b => b.onclick = () => {
    document.querySelectorAll('#expFormats .choice').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); sync();
  });
  document.getElementById('expThr').oninput = e => document.getElementById('expThrV').textContent = e.target.value;
  sync();
}

async function runExport(o) {
  const ppSave = P.pingpong; P.pingpong = o.pingpong;
  const seq = playSequence(); P.pingpong = ppSave;
  const W = Math.max(1, Math.round(S.width * o.scale)), H = Math.max(1, Math.round(S.height * o.scale));
  const base = 'framemotion';
  let cancelled = false;
  showBusy('Exportando…', () => { cancelled = true; });
  try {
    if (o.fmt === 'png') {
      const c = newCanvas(W, H); renderExportFrame(c.getContext('2d'), S.cur, o.scale);
      download(await canvasToBlob(c), `${base}_frame${String(S.cur + 1).padStart(3, '0')}.png`);
    } else if (o.fmt === 'zip') {
      const c = newCanvas(W, H); const x = c.getContext('2d'); const files = [];
      for (let i = 0; i < seq.length; i++) {
        if (cancelled) throw new Error('cancelado');
        renderExportFrame(x, seq[i], o.scale);
        const blob = await canvasToBlob(c);
        files.push({ name: `frame_${String(i + 1).padStart(4, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
        setBusyProgress((i + 1) / seq.length, `Frame ${i + 1} de ${seq.length}`);
      }
      download(new Blob(ZipStore.zip(files), { type: 'application/zip' }), `${base}_frames.zip`);
    } else if (o.fmt === 'gif') {
      await exportGif(seq, W, H, o, () => cancelled);
    } else if (o.fmt === 'webm') {
      await exportWebM(seq, W, H, o, () => cancelled);
    }
    hideBusy(); if (!cancelled) toast('Exportação concluída ✔');
  } catch (err) {
    hideBusy(); if (!cancelled) { console.error(err); toast('Erro ao exportar: ' + err.message, 6000); }
  }
}

async function exportGif(seq, W, H, o, isCancelled) {
  const c = newCanvas(W, H); const x = c.getContext('2d', { willReadFrequently: true });
  const pb = GIFCodec.createPaletteBuilder(o.thr, o.matte ? [o.matte.r, o.matte.g, o.matte.b] : null);
  const uniq = [...new Set(seq)];
  for (let i = 0; i < uniq.length; i++) {
    if (isCancelled()) throw new Error('cancelado');
    renderExportFrame(x, uniq[i], o.scale); pb.add(x.getImageData(0, 0, W, H).data);
    setBusyProgress(i / uniq.length * 0.3, 'Analisando cores…'); if (i % 4 === 0) await tick();
  }
  const pal = pb.build();
  const enc = GIFCodec.createEncoder(W, H, pal.palette, true);
  const cacheIdx = new Map();
  for (let i = 0; i < seq.length; i++) {
    if (isCancelled()) throw new Error('cancelado');
    let idx = cacheIdx.get(seq[i]);
    if (!idx) {
      renderExportFrame(x, seq[i], o.scale);
      idx = GIFCodec.toIndices(x.getImageData(0, 0, W, H).data, pb, pal, o.thr);
      if (W * H * seq.length < 60e6) cacheIdx.set(seq[i], idx);
    }
    enc.addFrame(idx, S.frames[seq[i]].delay);
    setBusyProgress(0.3 + (i + 1) / seq.length * 0.7, `Codificando frame ${i + 1} de ${seq.length}`);
    await tick();
  }
  download(new Blob([enc.finish()], { type: 'image/gif' }), 'framemotion.gif');
}

async function exportWebM(seq, W, H, o, isCancelled) {
  const w = W + (W & 1), h = H + (H & 1);
  const c = newCanvas(w, h); const x = c.getContext('2d');
  const bitrate = Math.round(w * h * 30 * 0.1 * o.q);
  if (window.VideoEncoder && window.VideoFrame) {
    const configs = [
      { codec: 'vp09.00.10.08', width: w, height: h, bitrate, framerate: 30, alpha: 'keep', latencyMode: 'quality' },
      { codec: 'vp8', width: w, height: h, bitrate, framerate: 30, alpha: 'keep', latencyMode: 'quality' },
    ];
    let cfg = null;
    for (const cf of configs) { try { const s = await VideoEncoder.isConfigSupported(cf); if (s.supported) { cfg = cf; break; } } catch (e) { } }
    if (cfg) {
      const chunks = []; let encErr = null; let gotAlpha = false;
      const enc = new VideoEncoder({
        output: (chunk, meta) => {
          const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
          let alpha = null;
          const a = meta && meta.alphaSideData;
          if (a) { alpha = ArrayBuffer.isView(a) ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength).slice() : new Uint8Array(a).slice(); gotAlpha = true; }
          chunks.push({ data, alpha, ts: chunk.timestamp / 1000, dur: (chunk.duration || 0) / 1000, key: chunk.type === 'key' });
        },
        error: e => { encErr = e; },
      });
      enc.configure(cfg);
      let t = 0;
      for (let i = 0; i < seq.length; i++) {
        if (isCancelled()) { enc.close(); throw new Error('cancelado'); }
        if (encErr) throw encErr;
        renderExportFrame(x, seq[i], o.scale);
        const d = S.frames[seq[i]].delay;
        const vf = new VideoFrame(c, { timestamp: Math.round(t * 1000), duration: Math.round(d * 1000), alpha: 'keep' });
        enc.encode(vf, { keyFrame: i % 60 === 0 }); vf.close();
        t += d;
        while (enc.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 5));
        setBusyProgress((i + 1) / seq.length, `Codificando frame ${i + 1} de ${seq.length}`);
        if (i % 3 === 0) await tick();
      }
      await enc.flush(); enc.close();
      if (encErr) throw encErr;
      chunks.sort((a, b) => a.ts - b.ts);
      const parts = WebMMuxer.mux({ width: w, height: h, frames: chunks, durationMs: t, codec: cfg.codec === 'vp8' ? 'V_VP8' : 'V_VP9' });
      download(new Blob(parts, { type: 'video/webm' }), 'framemotion.webm');
      if (!gotAlpha) toast('Seu navegador gerou o WebM sem canal de transparência. Atualize o Chrome ou use PNG/GIF', 7000);
      return;
    }
  }
  // fallback: MediaRecorder (real time)
  if (!window.MediaRecorder) throw new Error('navegador sem suporte a WebM');
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
  const stream = c.captureStream(0); const track = stream.getVideoTracks()[0];
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
  const parts = []; rec.ondataavailable = e => e.data.size && parts.push(e.data);
  const stopped = new Promise(r => rec.onstop = r);
  rec.start();
  for (let i = 0; i < seq.length; i++) {
    if (isCancelled()) break;
    renderExportFrame(x, seq[i], o.scale); track.requestFrame();
    setBusyProgress((i + 1) / seq.length, `Gravando frame ${i + 1} de ${seq.length} (tempo real)`);
    await new Promise(r => setTimeout(r, S.frames[seq[i]].delay));
  }
  rec.stop(); await stopped;
  if (isCancelled()) throw new Error('cancelado');
  download(new Blob(parts, { type: 'video/webm' }), 'framemotion.webm');
}
