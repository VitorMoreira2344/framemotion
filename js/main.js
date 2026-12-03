/* FrameMotion — bootstrap */
'use strict';

(async function init() {
  loadSettings();
  stage = $('#stage'); sctx = stage.getContext('2d');
  buildToolbar(); setTool(T.tool); renderColorCard(); initStageEvents();
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', () => { spaceDown = false; });
  new ResizeObserver(() => requestRender()).observe($('#stageWrap'));

  // top bar
  $('#btnNew').onclick = newProjectDialog;
  $('#esNew').onclick = newProjectDialog;
  $('#esImport').onclick = () => $('#fileInput').click();
  $('#fileInput').onchange = (e) => { const f = e.target.files; if (f && f.length) handleFiles(f); e.target.value = ''; };
  $('#btnExport').onclick = exportDialog;
  $('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo;
  $('#fabUndo').onclick = undo; $('#fabRedo').onclick = redo;
  $('#fabPanel').onclick = () => setPanelOpen(!$('#app').classList.contains('panel-open'));
  $('#btnPanelClose').onclick = () => setPanelOpen(false);
  $('#panelBackdrop').onclick = () => setPanelOpen(false);
  window.matchMedia(MOBILE_MQ).addEventListener('change', (e) => { if (!e.matches) setPanelOpen(false); requestRender(); });
  // phone rotated (portrait <-> landscape): smaller thumbnails and refit the canvas to its new shape
  window.matchMedia('(orientation: portrait)').addEventListener('change', () => {
    setTimeout(() => { if (S.frames.length) { rebuildTimeline(true); fitView(); } }, 150);
  });
  $('#bgChecker').onclick = () => { V.bgChecker = !V.bgChecker; updateTopbar(); updateTimeline(); requestRender(); saveSettings(); };
  $('#bgColor').addEventListener('input', (e) => { V.bgColor = e.target.value; V.bgChecker = false; updateTopbar(); updateTimeline(); requestRender(); saveSettings(); });
  $('#bgColor').addEventListener('click', () => { if (V.bgChecker) { V.bgChecker = false; updateTopbar(); updateTimeline(); requestRender(); saveSettings(); } });
  const presets = ['#00ff00', '#0047ff', '#ff00ff', '#000000', '#ffffff', '#ff7a00'];
  for (const c of presets) $('#bgPresets').append(h('button', {
    class: 'pre', style: `background:${c}`, title: 'Fundo ' + c,
    onclick: () => { V.bgColor = c; V.bgChecker = false; updateTopbar(); updateTimeline(); requestRender(); saveSettings(); },
  }));
  $('#btnOnion').onclick = () => { V.onion = !V.onion; updateTopbar(); requestRender(); saveSettings(); };
  $('#btnOnionCfg').onclick = (e) => onionPopover(e.currentTarget);
  document.addEventListener('mousedown', (e) => { const p = $('#onionPop'); if (!p.hidden && !p.contains(e.target) && e.target.id !== 'btnOnionCfg') p.hidden = true; });
  $('#zoomIn').onclick = () => { const r = stage.getBoundingClientRect(); zoomAt(1.25, r.width / 2, r.height / 2); };
  $('#zoomOut').onclick = () => { const r = stage.getBoundingClientRect(); zoomAt(0.8, r.width / 2, r.height / 2); };
  $('#zoomFit').onclick = fitView;
  $('#btnHelp').onclick = helpDialog;
  $('#busyCancel').onclick = () => { if (busyCancel) busyCancel(); hideBusy(); toast('Cancelado'); };

  // layers
  $('#lyKey').onclick = () => { if (!S.frames.length) return; if (isNarrow()) setPanelOpen(false); removeBgDialog(); };
  $('#lyAdd').onclick = () => S.frames.length && addDrawLayer();
  $('#lyDup').onclick = () => duplicateLayer(activeLayer());
  $('#lyDel').onclick = () => { const L = activeLayer(); if (L) deleteLayer(L); };
  $('#lyUp').onclick = () => moveLayer(activeLayer(), 1);
  $('#lyDown').onclick = () => moveLayer(activeLayer(), -1);

  // timeline
  const stop = () => togglePlay(false);
  $('#btnFirst').onclick = () => { stop(); gotoFrame(0); };
  $('#btnLast').onclick = () => { stop(); gotoFrame(S.frames.length - 1); };
  $('#btnPrev').onclick = () => { stop(); gotoFrame(S.cur - 1 < 0 ? S.frames.length - 1 : S.cur - 1); };
  $('#btnNext').onclick = () => { stop(); gotoFrame(S.cur + 1 >= S.frames.length ? 0 : S.cur + 1); };
  $('#btnPlay').onclick = () => togglePlay();
  $('#btnLoop').onclick = () => { P.loop = !P.loop; updateTimeline(); saveSettings(); };
  $('#btnPingPong').onclick = () => {
    P.pingpong = !P.pingpong; P.dir = 1; updateTimeline(); scheduleSave();
    toast(P.pingpong ? 'Ida e volta ligado: no fim o vídeo volta de trás para frente, em loop' : 'Ida e volta desligado', 3000);
  };
  $('#btnBake').onclick = () => S.frames.length && bakePingPong();
  $('#speedSel').value = String(P.speed);
  $('#speedSel').onchange = (e) => { P.speed = +e.target.value; saveSettings(); };
  $('#fpsInput').addEventListener('change', (e) => { const v = +e.target.value; if (v > 0 && S.frames.length) { setFpsAll(v); toast(`Todos os frames agora a ${v} fps`); } });
  $('#delayInput').addEventListener('change', (e) => { const v = +e.target.value; if (v > 0 && S.frames.length) setDelaySelected(v); });
  $('#btnAddFrame').onclick = () => S.frames.length && addBlankFrame();
  $('#btnDupFrame').onclick = () => S.frames.length && duplicateFrames();
  $('#btnDelFrame').onclick = () => S.frames.length && deleteFrames();
  $('#btnMoveL').onclick = () => S.frames.length && moveFrames(-1);
  $('#btnMoveR').onclick = () => S.frames.length && moveFrames(1);
  $('#btnReverse').onclick = () => S.frames.length && reverseFrames();
  $('#frames').addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); e.currentTarget.scrollLeft += e.deltaY; } }, { passive: false });

  // drag & drop
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragDepth++; $('#dropOverlay').classList.add('show'); } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#dropOverlay').classList.remove('show'); });
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    dragDepth = 0; $('#dropOverlay').classList.remove('show');
    if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); handleFiles(e.dataTransfer.files); }
  });

  window.addEventListener('beforeunload', (e) => {
    if ($('#saveStatus').dataset.s === 'pending' || saving) { saveNow(); e.preventDefault(); e.returnValue = ''; }
  });

  updateTopbar(); updateUndoButtons(); updateZoomLabel();
  if (!window.indexedDB) dbBroken = true;
  const restored = dbBroken ? false : await loadSaved();
  if (restored) {
    for (const f of S.frames) frameVer.set(f.id, 1);
    refreshUI(); rebuildTimeline(true); fitView(); setSaveStatus('saved');
    toast('Seu último projeto foi restaurado');
  } else refreshUI();
  requestRender();
})();
