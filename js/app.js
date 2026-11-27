/**
 * DocScan Studio — Main Application Controller
 * Manages page uploads, drag-and-drop ordering, real-time scanner filters,
 * keyboard shortcuts, and PDF export.
 */
(function (global) {
  'use strict';

  const state = {
    pages: [],
    selectedPageId: null,
    draggedPageId: null,
    gridSize: 'medium',
    pdfOptions: {
      pageSize: 'a4',
      orientation: 'auto',
      marginMm: 8,
      quality: 'balanced',
      pageNumbers: false
    }
  };

  let idCounter = 1;
  let previewDebounceTimer = null;
  let thumbDebounceTimer = null;
  let globalDragDepth = 0;

  // DOM Cache
  const els = {};

  function cacheDom() {
    const ids = [
      'fileInput', 'cameraFileInput', 'docTitleInput', 'pageCountPill', 'pageCountText',
      'themeToggleBtn', 'headerAddBtn', 'headerExportBtn', 'emptyState', 'heroDropZone',
      'heroSelectBtn', 'heroCameraBtn', 'heroDemoBtn', 'pagesWorkspace', 'stageAddBtn',
      'stageCameraBtn', 'reverseOrderBtn', 'sortNameBtn', 'clearAllBtn', 'pagesGrid',
      'tabFilterBtn', 'tabPdfBtn', 'filterTabContent', 'pdfTabContent', 'noSelectionNotice',
      'filterControls', 'selectedPageLabel', 'holdOriginalBtn', 'openCompareBtn',
      'inspectorPreviewCanvas', 'previewModeBadge', 'presetGrid', 'resetFilterBtn',
      'sliderCleanup', 'valCleanup', 'sliderSharpness', 'valSharpness',
      'sliderContrast', 'valContrast', 'sliderBrightness', 'valBrightness',
      'rotateLeftBtn', 'rotateRightBtn', 'flipHBtn', 'openCropBtn', 'applyAllBtn',
      'pdfPageSizeGroup', 'pdfOrientSection', 'pdfOrientGroup', 'pdfMarginSection',
      'pdfMarginGroup', 'pdfQualityGroup', 'togglePageNumbers', 'previewPdfBtn',
      'sidebarExportBtn', 'globalDropOverlay', 'progressOverlay', 'progressTitle',
      'progressSub', 'progressFill', 'toastStack'
    ];
    ids.forEach((id) => { els[id] = document.getElementById(id); });
  }

  // =========================================================================
  // Helpers & Feedback
  // =========================================================================
  function showToast(message, isError) {
    const toast = document.createElement('div');
    toast.className = `toast${isError ? ' toast-error' : ''}`;
    toast.textContent = message;
    els.toastStack.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'all 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 3000);
  }

  function showProgress(title, sub, pct) {
    els.progressTitle.textContent = title || 'Processando...';
    els.progressSub.textContent = sub || '';
    els.progressFill.style.width = `${Math.max(4, Math.min(100, pct || 10))}%`;
    els.progressOverlay.classList.remove('hidden');
  }

  function hideProgress() {
    els.progressOverlay.classList.add('hidden');
  }

  function getSelectedPage() {
    return state.pages.find((p) => p.id === state.selectedPageId) || null;
  }

  function formatSigned(v) {
    const n = Number(v);
    return n > 0 ? `+${n}` : String(n);
  }

  // =========================================================================
  // Page Creation & Rendering
  // =========================================================================
  function generateThumbnailUrl(page) {
    const canvas = global.ScannerEngine.renderPageToCanvas(page, { maxDim: 460, skipFilter: false });
    return canvas.toDataURL('image/jpeg', 0.84);
  }

  function createPageObject(item) {
    const page = {
      id: `page_${idCounter++}`,
      name: item.name || `Página_${idCounter}`,
      sourceImage: item.image,
      rotation: 0,
      flipH: false,
      crop: { x: 0, y: 0, w: 1, h: 1 },
      settings: global.ScannerEngine.getDefaultSettings('magic'),
      thumbUrl: ''
    };
    page.thumbUrl = generateThumbnailUrl(page);
    return page;
  }

  function addImportedItems(items) {
    if (!items || !items.length) return;
    const created = items.map(createPageObject);
    state.pages.push(...created);
    if (!state.selectedPageId && created.length) {
      state.selectedPageId = created[0].id;
    } else if (created.length === 1) {
      state.selectedPageId = created[0].id;
    }
    syncWorkspaceVisibility();
    renderGrid();
    syncInspector();
    showToast(`${created.length} ${created.length === 1 ? 'página adicionada' : 'páginas adicionadas'} com filtro Scanner Mágico!`);
  }

  async function handleFileUpload(fileList) {
    if (!fileList || !fileList.length) return;
    try {
      showProgress('Importando arquivos...', 'Preparando imagens e páginas', 25);
      const items = await global.PdfService.importFiles(fileList, (msg) => {
        showProgress('Importando arquivos...', msg, 62);
      });
      hideProgress();
      if (!items.length) {
        showToast('Nenhum arquivo de imagem ou PDF válido foi encontrado.', true);
        return;
      }
      addImportedItems(items);
    } catch (err) {
      hideProgress();
      console.error(err);
      showToast(err.message || 'Erro ao importar arquivo.', true);
    }
  }

  // =========================================================================
  // Workspace Visibility & Grid Rendering
  // =========================================================================
  function syncWorkspaceVisibility() {
    const count = state.pages.length;
    const hasPages = count > 0;

    els.emptyState.classList.toggle('hidden', hasPages);
    els.pagesWorkspace.classList.toggle('hidden', !hasPages);

    els.pageCountText.textContent = `${count} ${count === 1 ? 'página' : 'páginas'}`;
    els.pageCountPill.classList.toggle('has-pages', hasPages);

    els.headerExportBtn.disabled = !hasPages;
    els.sidebarExportBtn.disabled = !hasPages;
    els.previewPdfBtn.disabled = !hasPages;
  }

  function updateCardThumbnailDOM(page) {
    const card = els.pagesGrid.querySelector(`[data-page-id="${page.id}"]`);
    if (!card) return;
    const img = card.querySelector('.card-thumb-img');
    const badge = card.querySelector('.card-badge-filter');
    if (img) img.src = page.thumbUrl;
    if (badge) {
      const preset = global.ScannerEngine.PRESETS[page.settings.preset] || global.ScannerEngine.PRESETS.magic;
      badge.textContent = preset.shortName;
    }
  }

  function renderGrid() {
    els.pagesGrid.innerHTML = '';

    state.pages.forEach((page, index) => {
      const preset = global.ScannerEngine.PRESETS[page.settings.preset] || global.ScannerEngine.PRESETS.magic;
      const numLabel = String(index + 1).padStart(2, '0');

      const card = document.createElement('article');
      card.className = `page-card${page.id === state.selectedPageId ? ' selected' : ''}`;
      card.dataset.pageId = page.id;
      card.draggable = true;
      card.setAttribute('role', 'listitem');

      card.innerHTML = `
        <div class="card-thumb-wrap">
          <img class="card-thumb-img" src="${page.thumbUrl}" alt="Prévia da página ${numLabel}" draggable="false" />
          <span class="card-badge-order" title="Arraste para reordenar">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></svg>
            ${numLabel}
          </span>
          <span class="card-badge-filter">${preset.shortName}</span>
          <button class="card-zoom-btn" type="button" data-action="compare" title="Comparar Antes / Depois">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>
          </button>
        </div>
        <div class="card-footer">
          <div class="card-name" title="${escapeHtml(page.name)}">${escapeHtml(page.name)}</div>
          <div class="card-actions">
            <div class="card-action-group">
              <button class="card-mini-btn" type="button" data-action="move-left" title="Mover para antes" ${index === 0 ? 'disabled' : ''}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><polyline points="15 18 9 12 15 6"/></svg>
              </button>
              <button class="card-mini-btn" type="button" data-action="move-right" title="Mover para depois" ${index === state.pages.length - 1 ? 'disabled' : ''}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><polyline points="9 18 15 12 9 6"/></svg>
              </button>
            </div>
            <div class="card-action-group">
              <button class="card-mini-btn" type="button" data-action="rotate" title="Girar 90°">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
              </button>
              <button class="card-mini-btn" type="button" data-action="duplicate" title="Duplicar página">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              </button>
              <button class="card-mini-btn danger" type="button" data-action="delete" title="Remover página">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
              </button>
            </div>
          </div>
        </div>
      `;

      // Selection & Card Actions
      card.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('[data-action]');
        if (actionBtn) {
          e.stopPropagation();
          handleCardAction(page.id, actionBtn.dataset.action);
          return;
        }
        selectPage(page.id);
      });

      // Drag-and-Drop Reordering
      card.addEventListener('dragstart', (e) => {
        state.draggedPageId = page.id;
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', page.id);
      });

      card.addEventListener('dragover', (e) => {
        if (!state.draggedPageId || state.draggedPageId === page.id) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        card.classList.add('drag-over');
      });

      card.addEventListener('dragleave', () => {
        card.classList.remove('drag-over');
      });

      card.addEventListener('drop', (e) => {
        if (!state.draggedPageId) return;
        e.preventDefault();
        e.stopPropagation();
        card.classList.remove('drag-over');
        reorderPages(state.draggedPageId, page.id);
      });

      card.addEventListener('dragend', () => {
        state.draggedPageId = null;
        card.classList.remove('dragging');
        els.pagesGrid.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
      });

      els.pagesGrid.appendChild(card);
    });
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (m) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function selectPage(pageId) {
    state.selectedPageId = pageId;
    els.pagesGrid.querySelectorAll('.page-card').forEach((c) => {
      c.classList.toggle('selected', c.dataset.pageId === pageId);
    });
    syncInspector();
  }

  function reorderPages(draggedId, targetId) {
    const fromIdx = state.pages.findIndex((p) => p.id === draggedId);
    const toIdx = state.pages.findIndex((p) => p.id === targetId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

    const [moved] = state.pages.splice(fromIdx, 1);
    state.pages.splice(toIdx, 0, moved);
    renderGrid();
    syncInspectorHeaderOnly();
  }

  function movePageByDelta(pageId, delta) {
    const idx = state.pages.findIndex((p) => p.id === pageId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= state.pages.length) return;
    const [moved] = state.pages.splice(idx, 1);
    state.pages.splice(targetIdx, 0, moved);
    renderGrid();
    syncInspectorHeaderOnly();
  }

  function handleCardAction(pageId, action) {
    const idx = state.pages.findIndex((p) => p.id === pageId);
    if (idx < 0) return;
    const page = state.pages[idx];

    if (action === 'move-left') {
      movePageByDelta(pageId, -1);
    } else if (action === 'move-right') {
      movePageByDelta(pageId, 1);
    } else if (action === 'rotate') {
      page.rotation = (page.rotation + 90) % 360;
      page.thumbUrl = generateThumbnailUrl(page);
      updateCardThumbnailDOM(page);
      if (state.selectedPageId === page.id) renderInspectorPreview(page, false);
    } else if (action === 'duplicate') {
      const clone = {
        ...page,
        id: `page_${idCounter++}`,
        name: `${page.name} (cópia)`,
        crop: { ...page.crop },
        settings: { ...page.settings }
      };
      state.pages.splice(idx + 1, 0, clone);
      syncWorkspaceVisibility();
      renderGrid();
      showToast('Página duplicada.');
    } else if (action === 'delete') {
      state.pages.splice(idx, 1);
      if (state.selectedPageId === pageId) {
        const next = state.pages[Math.min(idx, state.pages.length - 1)];
        state.selectedPageId = next ? next.id : null;
      }
      syncWorkspaceVisibility();
      renderGrid();
      syncInspector();
    } else if (action === 'compare') {
      selectPage(page.id);
      global.ModalTools.openCompareModal(page, (newPresetId) => {
        applyPresetToPage(page, newPresetId);
      });
    }
  }

  // =========================================================================
  // Inspector Sync & Live Scanner Rendering
  // =========================================================================
  function syncInspectorHeaderOnly() {
    const page = getSelectedPage();
    if (!page) return;
    const idx = state.pages.findIndex((p) => p.id === page.id);
    els.selectedPageLabel.textContent = `Página ${String(idx + 1).padStart(2, '0')}`;
  }

  function renderInspectorPreview(page, skipFilter) {
    if (!page) return;
    const rendered = global.ScannerEngine.renderPageToCanvas(page, { maxDim: 680, skipFilter });
    const canvas = els.inspectorPreviewCanvas;
    canvas.width = rendered.width;
    canvas.height = rendered.height;
    canvas.getContext('2d').drawImage(rendered, 0, 0);

    if (skipFilter) {
      els.previewModeBadge.textContent = 'Foto Original';
    } else {
      const preset = global.ScannerEngine.PRESETS[page.settings.preset] || global.ScannerEngine.PRESETS.magic;
      els.previewModeBadge.textContent = preset.name;
    }
  }

  function syncInspector() {
    const page = getSelectedPage();
    const hasSelection = Boolean(page);
    els.noSelectionNotice.classList.toggle('hidden', hasSelection);
    els.filterControls.classList.toggle('hidden', !hasSelection);
    if (!hasSelection) return;

    syncInspectorHeaderOnly();

    // Update Preset Buttons
    els.presetGrid.querySelectorAll('.preset-card').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.preset === page.settings.preset);
    });

    // Update Sliders
    els.sliderCleanup.value = page.settings.cleanup;
    els.valCleanup.textContent = `${page.settings.cleanup}%`;

    els.sliderSharpness.value = page.settings.sharpness;
    els.valSharpness.textContent = `${page.settings.sharpness}%`;

    els.sliderContrast.value = page.settings.contrast;
    els.valContrast.textContent = formatSigned(page.settings.contrast);

    els.sliderBrightness.value = page.settings.brightness;
    els.valBrightness.textContent = formatSigned(page.settings.brightness);

    renderInspectorPreview(page, false);
  }

  function applyPresetToPage(page, presetId) {
    page.settings = global.ScannerEngine.getDefaultSettings(presetId);
    page.thumbUrl = generateThumbnailUrl(page);
    updateCardThumbnailDOM(page);
    syncInspector();
  }

  function scheduleSliderReprocess(page) {
    clearTimeout(previewDebounceTimer);
    clearTimeout(thumbDebounceTimer);

    previewDebounceTimer = setTimeout(() => {
      renderInspectorPreview(page, false);
    }, 35);

    thumbDebounceTimer = setTimeout(() => {
      page.thumbUrl = generateThumbnailUrl(page);
      updateCardThumbnailDOM(page);
    }, 140);
  }

  async function applyCurrentFilterToAll() {
    const current = getSelectedPage();
    if (!current || state.pages.length === 0) return;

    showProgress('Aplicando filtro...', 'Atualizando todas as páginas do documento', 20);
    for (let i = 0; i < state.pages.length; i++) {
      const p = state.pages[i];
      p.settings = { ...current.settings };
      showProgress('Aplicando filtro...', `Página ${i + 1} de ${state.pages.length}`, ((i + 1) / state.pages.length) * 100);
      await new Promise((r) => setTimeout(r, 12));
      p.thumbUrl = generateThumbnailUrl(p);
      updateCardThumbnailDOM(p);
    }
    hideProgress();
    showToast(`Filtro aplicado em todas as ${state.pages.length} páginas!`);
  }

  // =========================================================================
  // PDF Generation (Download & Preview)
  // =========================================================================
  async function runPdfExport(previewOnly) {
    if (!state.pages.length) {
      showToast('Adicione pelo menos uma página para gerar o PDF.', true);
      return;
    }

    const opts = {
      ...state.pdfOptions,
      filename: els.docTitleInput.value || 'Documento_Escaneado'
    };

    try {
      showProgress('Gerando PDF escaneado...', 'Inicializando motor PDF...', 8);
      const result = await global.PdfService.generatePdf(state.pages, opts, (cur, total, msg) => {
        showProgress('Gerando PDF escaneado...', msg, Math.round((cur / total) * 95));
      });
      hideProgress();

      if (previewOnly) {
        global.ModalTools.openPdfPreviewModal(result, state.pages.length);
      } else {
        const a = document.createElement('a');
        a.href = result.url;
        a.download = result.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(result.url), 15000);
        showToast(`PDF baixado! (${result.filename} • ${global.PdfService.formatBytes(result.sizeBytes)})`);
      }
    } catch (err) {
      hideProgress();
      console.error(err);
      showToast(err.message || 'Erro ao gerar PDF.', true);
    }
  }

  // =========================================================================
  // Theme & Segmented Controls
  // =========================================================================
  function initTheme() {
    const saved = localStorage.getItem('docscan-theme');
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.setAttribute('data-theme', saved);
    }
    els.themeToggleBtn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('docscan-theme', next);
    });
  }

  function wireSegmentedGroup(container, onChange) {
    container.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-value]');
      if (!btn) return;
      container.querySelectorAll('[data-value]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      onChange(btn.dataset.value);
    });
  }

  function switchInspectorTab(tab) {
    const isFilter = tab === 'filter';
    els.tabFilterBtn.classList.toggle('active', isFilter);
    els.tabFilterBtn.setAttribute('aria-selected', String(isFilter));
    els.tabPdfBtn.classList.toggle('active', !isFilter);
    els.tabPdfBtn.setAttribute('aria-selected', String(!isFilter));
    els.filterTabContent.classList.toggle('hidden', !isFilter);
    els.pdfTabContent.classList.toggle('hidden', isFilter);
  }

  // =========================================================================
  // Event Binding
  // =========================================================================
  function bindEvents() {
    // Upload Triggers
    const openPicker = () => {
      els.fileInput.value = '';
      els.fileInput.click();
    };
    const openCamera = () => {
      global.ModalTools.openCameraModal((captured) => {
        addImportedItems([captured]);
      });
    };

    els.headerAddBtn.addEventListener('click', openPicker);
    els.stageAddBtn.addEventListener('click', openPicker);
    els.heroSelectBtn.addEventListener('click', (e) => { e.stopPropagation(); openPicker(); });
    els.heroCameraBtn.addEventListener('click', (e) => { e.stopPropagation(); openCamera(); });
    els.stageCameraBtn.addEventListener('click', openCamera);

    els.heroDropZone.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      openPicker();
    });
    els.heroDropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPicker();
      }
    });

    els.fileInput.addEventListener('change', (e) => handleFileUpload(e.target.files));
    els.cameraFileInput.addEventListener('change', (e) => handleFileUpload(e.target.files));

    // Demo Sample Pages
    els.heroDemoBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      showProgress('Criando documentos de exemplo...', 'Simulando fotos de papel com sombra', 45);
      try {
        const samples = await global.PdfService.createSamplePages();
        hideProgress();
        addImportedItems(samples);
      } catch (err) {
        hideProgress();
        showToast('Erro ao gerar exemplos.', true);
      }
    });

    // Global Drag & Drop for External Files (ignores internal page-card drag)
    window.addEventListener('dragenter', (e) => {
      if (state.draggedPageId) return;
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
        globalDragDepth++;
        els.globalDropOverlay.classList.remove('hidden');
      }
    });
    window.addEventListener('dragover', (e) => {
      if (state.draggedPageId) return;
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
        e.preventDefault();
      }
    });
    window.addEventListener('dragleave', () => {
      if (state.draggedPageId) return;
      globalDragDepth = Math.max(0, globalDragDepth - 1);
      if (globalDragDepth === 0) els.globalDropOverlay.classList.add('hidden');
    });
    window.addEventListener('drop', (e) => {
      if (state.draggedPageId) return;
      globalDragDepth = 0;
      els.globalDropOverlay.classList.add('hidden');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        e.preventDefault();
        handleFileUpload(e.dataTransfer.files);
      }
    });

    // Clipboard Paste (Ctrl+V)
    document.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      const files = [];
      for (const item of items) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        handleFileUpload(files);
      }
    });

    // Stage Toolbar Actions
    els.reverseOrderBtn.addEventListener('click', () => {
      if (state.pages.length < 2) return;
      state.pages.reverse();
      renderGrid();
      syncInspectorHeaderOnly();
      showToast('Ordem das páginas invertida.');
    });

    els.sortNameBtn.addEventListener('click', () => {
      if (state.pages.length < 2) return;
      state.pages.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
      renderGrid();
      syncInspectorHeaderOnly();
      showToast('Páginas ordenadas de A a Z.');
    });

    els.clearAllBtn.addEventListener('click', () => {
      if (!state.pages.length) return;
      if (!confirm('Remover todas as páginas anexadas?')) return;
      state.pages = [];
      state.selectedPageId = null;
      syncWorkspaceVisibility();
      renderGrid();
      syncInspector();
      showToast('Documento limpo.');
    });

    // Grid Size Toggle
    document.querySelectorAll('[data-grid-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-grid-size]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.gridSize = btn.dataset.gridSize;
        els.pagesGrid.className = `pages-grid size-${state.gridSize}`;
      });
    });

    // Inspector Tabs
    els.tabFilterBtn.addEventListener('click', () => switchInspectorTab('filter'));
    els.tabPdfBtn.addEventListener('click', () => switchInspectorTab('pdf'));

    // Hold to See Original
    const showOriginal = () => {
      const page = getSelectedPage();
      if (page) renderInspectorPreview(page, true);
    };
    const showFiltered = () => {
      const page = getSelectedPage();
      if (page) renderInspectorPreview(page, false);
    };
    els.holdOriginalBtn.addEventListener('pointerdown', showOriginal);
    els.holdOriginalBtn.addEventListener('pointerup', showFiltered);
    els.holdOriginalBtn.addEventListener('pointerleave', showFiltered);
    els.holdOriginalBtn.addEventListener('pointercancel', showFiltered);

    // Open Fullscreen Compare Modal
    els.openCompareBtn.addEventListener('click', () => {
      const page = getSelectedPage();
      if (!page) return;
      global.ModalTools.openCompareModal(page, (newPresetId) => {
        applyPresetToPage(page, newPresetId);
      });
    });

    // Presets
    els.presetGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-preset]');
      const page = getSelectedPage();
      if (!btn || !page) return;
      applyPresetToPage(page, btn.dataset.preset);
    });

    // Sliders
    const bindSlider = (inputEl, valEl, key, formatter) => {
      inputEl.addEventListener('input', () => {
        const page = getSelectedPage();
        if (!page) return;
        const val = Number(inputEl.value);
        page.settings[key] = val;
        valEl.textContent = formatter(val);
        scheduleSliderReprocess(page);
      });
    };
    bindSlider(els.sliderCleanup, els.valCleanup, 'cleanup', (v) => `${v}%`);
    bindSlider(els.sliderSharpness, els.valSharpness, 'sharpness', (v) => `${v}%`);
    bindSlider(els.sliderContrast, els.valContrast, 'contrast', formatSigned);
    bindSlider(els.sliderBrightness, els.valBrightness, 'brightness', formatSigned);

    els.resetFilterBtn.addEventListener('click', () => {
      const page = getSelectedPage();
      if (!page) return;
      applyPresetToPage(page, page.settings.preset);
      showToast('Ajustes do filtro restaurados.');
    });

    // Geometry Buttons
    els.rotateLeftBtn.addEventListener('click', () => {
      const page = getSelectedPage();
      if (!page) return;
      page.rotation = (page.rotation + 270) % 360;
      page.thumbUrl = generateThumbnailUrl(page);
      updateCardThumbnailDOM(page);
      renderInspectorPreview(page, false);
    });

    els.rotateRightBtn.addEventListener('click', () => {
      const page = getSelectedPage();
      if (!page) return;
      page.rotation = (page.rotation + 90) % 360;
      page.thumbUrl = generateThumbnailUrl(page);
      updateCardThumbnailDOM(page);
      renderInspectorPreview(page, false);
    });

    els.flipHBtn.addEventListener('click', () => {
      const page = getSelectedPage();
      if (!page) return;
      page.flipH = !page.flipH;
      page.thumbUrl = generateThumbnailUrl(page);
      updateCardThumbnailDOM(page);
      renderInspectorPreview(page, false);
    });

    els.openCropBtn.addEventListener('click', () => {
      const page = getSelectedPage();
      if (!page) return;
      global.ModalTools.openCropModal(page, (newCrop) => {
        page.crop = newCrop;
        page.thumbUrl = generateThumbnailUrl(page);
        updateCardThumbnailDOM(page);
        renderInspectorPreview(page, false);
        showToast('Recorte aplicado!');
      });
    });

    els.applyAllBtn.addEventListener('click', applyCurrentFilterToAll);

    // PDF Configuration Controls
    wireSegmentedGroup(els.pdfPageSizeGroup, (val) => {
      state.pdfOptions.pageSize = val;
      const isFit = val === 'fit';
      els.pdfOrientSection.classList.toggle('hidden', isFit);
      els.pdfMarginSection.classList.toggle('hidden', isFit);
    });
    wireSegmentedGroup(els.pdfOrientGroup, (val) => { state.pdfOptions.orientation = val; });
    wireSegmentedGroup(els.pdfMarginGroup, (val) => { state.pdfOptions.marginMm = Number(val); });
    wireSegmentedGroup(els.pdfQualityGroup, (val) => { state.pdfOptions.quality = val; });

    els.togglePageNumbers.addEventListener('change', (e) => {
      state.pdfOptions.pageNumbers = e.target.checked;
    });

    // Export / Preview PDF Buttons
    els.headerExportBtn.addEventListener('click', () => runPdfExport(false));
    els.sidebarExportBtn.addEventListener('click', () => runPdfExport(false));
    els.previewPdfBtn.addEventListener('click', () => runPdfExport(true));

    // Guard against accidentally closing tab with unsaved scanned pages
    window.addEventListener('beforeunload', (e) => {
      if (state.pages.length > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  // =========================================================================
  // Bootstrap
  // =========================================================================
  document.addEventListener('DOMContentLoaded', () => {
    cacheDom();
    initTheme();
    global.ModalTools.initModals();
    bindEvents();
    syncWorkspaceVisibility();
    syncInspector();
  });
})(window);
