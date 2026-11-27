/**
 * DocScan Studio — Interactive Modals (Before/After Compare, Crop, Camera, PDF Preview)
 */
(function (global) {
  'use strict';

  let cameraStream = null;
  let lastPdfPreviewUrl = null;
  let activeCropState = null;

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
    if (id === 'cameraModal') stopCamera();
  }

  function closeAllModals() {
    ['compareModal', 'cropModal', 'cameraModal', 'pdfPreviewModal'].forEach(closeModal);
  }

  // =========================================================================
  // 1. Before / After Split Comparison Lightbox
  // =========================================================================
  let compareSplitPct = 50;
  let compareCurrentPage = null;
  let compareOnPresetChange = null;

  function syncCompareLayout() {
    const afterCanvas = document.getElementById('compareAfterCanvas');
    const beforeCanvas = document.getElementById('compareBeforeCanvas');
    const beforeClip = document.getElementById('compareBeforeClip');
    const divider = document.getElementById('compareDivider');
    if (!afterCanvas || !beforeCanvas) return;

    const rect = afterCanvas.getBoundingClientRect();
    if (rect.width > 0) {
      beforeCanvas.style.width = `${rect.width}px`;
      beforeCanvas.style.height = `${rect.height}px`;
    }
    beforeClip.style.width = `${compareSplitPct}%`;
    divider.style.left = `${compareSplitPct}%`;
    divider.setAttribute('aria-valuenow', String(Math.round(compareSplitPct)));
  }

  function renderCompareCanvases(page) {
    const beforeCanvas = document.getElementById('compareBeforeCanvas');
    const afterCanvas = document.getElementById('compareAfterCanvas');
    const filterTag = document.getElementById('compareFilterTag');

    const orig = global.ScannerEngine.renderPageToCanvas(page, { maxDim: 1100, skipFilter: true });
    const filtered = global.ScannerEngine.renderPageToCanvas(page, { maxDim: 1100, skipFilter: false });

    beforeCanvas.width = orig.width;
    beforeCanvas.height = orig.height;
    beforeCanvas.getContext('2d').drawImage(orig, 0, 0);

    afterCanvas.width = filtered.width;
    afterCanvas.height = filtered.height;
    afterCanvas.getContext('2d').drawImage(filtered, 0, 0);

    const preset = global.ScannerEngine.PRESETS[page.settings.preset] || global.ScannerEngine.PRESETS.magic;
    filterTag.textContent = preset.name;

    requestAnimationFrame(syncCompareLayout);
  }

  function buildComparePresetBar(activePresetId) {
    const bar = document.getElementById('comparePresetBar');
    bar.innerHTML = '';
    Object.values(global.ScannerEngine.PRESETS).forEach((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn btn-sm ${p.id === activePresetId ? 'btn-primary' : 'btn-secondary'}`;
      btn.textContent = p.shortName;
      btn.addEventListener('click', () => {
        if (!compareCurrentPage || !compareOnPresetChange) return;
        compareOnPresetChange(p.id);
        renderCompareCanvases(compareCurrentPage);
        buildComparePresetBar(p.id);
      });
      bar.appendChild(btn);
    });
  }

  function openCompareModal(page, onPresetChange) {
    compareCurrentPage = page;
    compareOnPresetChange = onPresetChange;
    compareSplitPct = 50;
    openModal('compareModal');
    renderCompareCanvases(page);
    buildComparePresetBar(page.settings.preset);
  }

  function initCompareEvents() {
    const stage = document.getElementById('compareStage');
    const divider = document.getElementById('compareDivider');
    let dragging = false;

    function updateFromClientX(clientX) {
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      compareSplitPct = Math.max(0, Math.min(100, pct));
      syncCompareLayout();
    }

    stage.addEventListener('pointerdown', (e) => {
      dragging = true;
      stage.setPointerCapture(e.pointerId);
      updateFromClientX(e.clientX);
    });
    stage.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      updateFromClientX(e.clientX);
    });
    stage.addEventListener('pointerup', () => { dragging = false; });
    stage.addEventListener('pointercancel', () => { dragging = false; });

    divider.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') {
        compareSplitPct = Math.max(0, compareSplitPct - 4);
        syncCompareLayout();
      } else if (e.key === 'ArrowRight') {
        compareSplitPct = Math.min(100, compareSplitPct + 4);
        syncCompareLayout();
      }
    });

    window.addEventListener('resize', () => {
      if (!document.getElementById('compareModal').classList.contains('hidden')) {
        syncCompareLayout();
      }
    });
  }

  // =========================================================================
  // 2. Interactive Crop Modal
  // =========================================================================
  function updateCropBoxUI() {
    if (!activeCropState) return;
    const box = document.getElementById('cropOverlayBox');
    const { x, y, w, h } = activeCropState.crop;
    box.style.left = `${x * 100}%`;
    box.style.top = `${y * 100}%`;
    box.style.width = `${w * 100}%`;
    box.style.height = `${h * 100}%`;
  }

  function openCropModal(page, onApplyCrop) {
    const canvas = document.getElementById('cropCanvas');
    const img = page.sourceImage;
    const maxDim = 920;
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const scale = Math.max(srcW, srcH) > maxDim ? maxDim / Math.max(srcW, srcH) : 1;

    canvas.width = Math.round(srcW * scale);
    canvas.height = Math.round(srcH * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const existing = page.crop || { x: 0, y: 0, w: 1, h: 1 };
    activeCropState = {
      crop: { x: existing.x, y: existing.y, w: existing.w, h: existing.h },
      onApplyCrop
    };

    openModal('cropModal');
    requestAnimationFrame(updateCropBoxUI);
  }

  function initCropEvents() {
    const container = document.getElementById('cropContainer');
    const box = document.getElementById('cropOverlayBox');
    let dragMode = null;
    let startX = 0, startY = 0;
    let startCrop = null;

    box.addEventListener('pointerdown', (e) => {
      if (!activeCropState) return;
      e.preventDefault();
      const handle = e.target.closest('[data-handle]');
      dragMode = handle ? handle.dataset.handle : 'move';
      startX = e.clientX;
      startY = e.clientY;
      startCrop = { ...activeCropState.crop };
      box.setPointerCapture(e.pointerId);
    });

    box.addEventListener('pointermove', (e) => {
      if (!dragMode || !activeCropState || !startCrop) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dx = (e.clientX - startX) / rect.width;
      const dy = (e.clientY - startY) / rect.height;
      const minSize = 0.1;

      let { x, y, w, h } = startCrop;

      if (dragMode === 'move') {
        x = Math.max(0, Math.min(1 - w, x + dx));
        y = Math.max(0, Math.min(1 - h, y + dy));
      } else {
        const right = x + w;
        const bottom = y + h;
        if (dragMode.includes('w')) {
          x = Math.max(0, Math.min(right - minSize, x + dx));
          w = right - x;
        }
        if (dragMode.includes('e')) {
          w = Math.max(minSize, Math.min(1 - x, w + dx));
        }
        if (dragMode.includes('n')) {
          y = Math.max(0, Math.min(bottom - minSize, y + dy));
          h = bottom - y;
        }
        if (dragMode.includes('s')) {
          h = Math.max(minSize, Math.min(1 - y, h + dy));
        }
      }

      activeCropState.crop = { x, y, w, h };
      updateCropBoxUI();
    });

    box.addEventListener('pointerup', () => { dragMode = null; });
    box.addEventListener('pointercancel', () => { dragMode = null; });

    document.getElementById('cropResetBtn').addEventListener('click', () => {
      if (!activeCropState) return;
      activeCropState.crop = { x: 0, y: 0, w: 1, h: 1 };
      updateCropBoxUI();
    });

    document.getElementById('cropTrimBtn').addEventListener('click', () => {
      if (!activeCropState) return;
      activeCropState.crop = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
      updateCropBoxUI();
    });

    document.getElementById('cropApplyBtn').addEventListener('click', () => {
      if (activeCropState && activeCropState.onApplyCrop) {
        activeCropState.onApplyCrop({ ...activeCropState.crop });
      }
      closeModal('cropModal');
    });
  }

  // =========================================================================
  // 3. Camera Capture Modal
  // =========================================================================
  let cameraOnCapture = null;

  function stopCamera() {
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
    const video = document.getElementById('cameraVideo');
    if (video) video.srcObject = null;
  }

  async function openCameraModal(onCaptureImage) {
    cameraOnCapture = onCaptureImage;
    const status = document.getElementById('cameraStatusMsg');
    const snapBtn = document.getElementById('cameraSnapBtn');
    const video = document.getElementById('cameraVideo');

    openModal('cameraModal');
    status.textContent = 'Iniciando câmera...';
    snapBtn.disabled = true;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      status.textContent = 'Câmera direta indisponível neste navegador. Clique em "Usar câmera do sistema".';
      return;
    }

    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1440 }
        },
        audio: false
      });
      video.srcObject = cameraStream;
      await video.play();
      status.textContent = 'Câmera pronta! Você pode fotografar várias páginas em sequência.';
      snapBtn.disabled = false;
    } catch (err) {
      status.textContent = 'Não foi possível acessar a câmera. Permita o acesso ou use "Usar câmera do sistema".';
    }
  }

  function initCameraEvents() {
    const snapBtn = document.getElementById('cameraSnapBtn');
    const fallbackBtn = document.getElementById('cameraFallbackBtn');
    const video = document.getElementById('cameraVideo');
    const flash = document.getElementById('cameraFlash');

    snapBtn.addEventListener('click', async () => {
      if (!video.videoWidth || !cameraOnCapture) return;

      flash.classList.add('active');
      setTimeout(() => flash.classList.remove('active'), 180);

      const c = document.createElement('canvas');
      c.width = video.videoWidth;
      c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);

      const dataUrl = c.toDataURL('image/jpeg', 0.93);
      const img = await global.PdfService.loadImageFromUrl(dataUrl);
      const stamp = new Date().toLocaleTimeString('pt-BR', { hour12: false }).replace(/:/g, '-');
      cameraOnCapture({
        name: `Foto_Camera_${stamp}.jpg`,
        image: img,
        width: c.width,
        height: c.height
      });
    });

    fallbackBtn.addEventListener('click', () => {
      closeModal('cameraModal');
      document.getElementById('cameraFileInput').click();
    });
  }

  // =========================================================================
  // 4. PDF Preview Modal
  // =========================================================================
  function openPdfPreviewModal(pdfResult, pageCount) {
    if (lastPdfPreviewUrl) {
      URL.revokeObjectURL(lastPdfPreviewUrl);
    }
    lastPdfPreviewUrl = pdfResult.url;

    const frame = document.getElementById('pdfPreviewFrame');
    const meta = document.getElementById('pdfPreviewMeta');
    const dlBtn = document.getElementById('pdfModalDownloadBtn');

    frame.src = pdfResult.url;
    meta.textContent = `${pdfResult.filename} • ${pageCount} ${pageCount === 1 ? 'página' : 'páginas'} • ${global.PdfService.formatBytes(pdfResult.sizeBytes)}`;
    dlBtn.href = pdfResult.url;
    dlBtn.download = pdfResult.filename;

    openModal('pdfPreviewModal');
  }

  // =========================================================================
  // Shared Modal Wiring
  // =========================================================================
  function initModals() {
    initCompareEvents();
    initCropEvents();
    initCameraEvents();

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop && backdrop.id !== 'progressOverlay') {
          closeModal(backdrop.id);
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllModals();
    });
  }

  global.ModalTools = {
    initModals,
    openCompareModal,
    openCropModal,
    openCameraModal,
    openPdfPreviewModal,
    closeModal
  };
})(window);
