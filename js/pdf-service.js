/**
 * DocScan Studio — PDF Import, Export & Sample Document Generator
 */
(function (global) {
  'use strict';

  const QUALITY_PROFILES = {
    high: { maxDim: 2300, jpegQuality: 0.92, label: 'Alta (Impressão)' },
    balanced: { maxDim: 1650, jpegQuality: 0.84, label: 'Equilibrada' },
    compact: { maxDim: 1150, jpegQuality: 0.68, label: 'Compacta (WhatsApp)' }
  };

  function configurePdfJsWorker() {
    if (!global.pdfjsLib) return false;
    const isFileProtocol = global.location && global.location.protocol === 'file:';
    if (!isFileProtocol) {
      global.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    }
    return isFileProtocol;
  }

  function loadImageFromUrl(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Falha ao carregar imagem.'));
      img.src = url;
    });
  }

  /**
   * Normalizes an uploaded image (resizing gigantic camera photos to max 2600px
   * so RAM stays lean while keeping crisp 300 DPI print quality).
   */
  async function loadImageFile(file) {
    const objectUrl = URL.createObjectURL(file);
    try {
      const rawImg = await loadImageFromUrl(objectUrl);
      const maxStore = 2600;
      const w = rawImg.naturalWidth || rawImg.width;
      const h = rawImg.naturalHeight || rawImg.height;

      if (Math.max(w, h) <= maxStore) {
        // Convert to stable canvas-backed image so we can revoke blob URL immediately
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(rawImg, 0, 0);
        const dataUrl = c.toDataURL('image/jpeg', 0.94);
        const img = await loadImageFromUrl(dataUrl);
        return [{ name: file.name, image: img, width: w, height: h }];
      }

      const ratio = maxStore / Math.max(w, h);
      const nw = Math.round(w * ratio);
      const nh = Math.round(h * ratio);
      const c = document.createElement('canvas');
      c.width = nw;
      c.height = nh;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, nw, nh);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(rawImg, 0, 0, nw, nh);
      const dataUrl = c.toDataURL('image/jpeg', 0.94);
      const img = await loadImageFromUrl(dataUrl);
      return [{ name: file.name, image: img, width: nw, height: nh }];
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  /**
   * Imports all pages of an existing PDF file as editable high-res pages.
   */
  async function loadPdfFile(file, onProgress) {
    if (!global.pdfjsLib) {
      throw new Error('Biblioteca PDF.js não disponível.');
    }

    const disableWorker = configurePdfJsWorker();
    const arrayBuffer = await file.arrayBuffer();
    let pdf;
    try {
      pdf = await global.pdfjsLib.getDocument({
        data: arrayBuffer.slice(0),
        disableWorker
      }).promise;
    } catch (workerErr) {
      // Automatic fallback to main-thread PDF parsing if worker is blocked by environment
      pdf = await global.pdfjsLib.getDocument({
        data: arrayBuffer.slice(0),
        disableWorker: true
      }).promise;
    }
    const baseName = file.name.replace(/\.pdf$/i, '');
    const results = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      if (onProgress) {
        onProgress(`Importando PDF (${file.name}): página ${p} de ${pdf.numPages}...`);
      }
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport }).promise;
      const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
      const img = await loadImageFromUrl(dataUrl);
      results.push({
        name: `${baseName} — Pág. ${p}`,
        image: img,
        width: canvas.width,
        height: canvas.height
      });
    }

    return results;
  }

  async function importFiles(fileList, onProgress) {
    const files = Array.from(fileList || []);
    const imported = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const lower = (file.name || '').toLowerCase();
      if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
        const pdfPages = await loadPdfFile(file, onProgress);
        imported.push(...pdfPages);
      } else if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(lower)) {
        if (onProgress) onProgress(`Carregando imagem ${i + 1} de ${files.length}...`);
        const imgs = await loadImageFile(file);
        imported.push(...imgs);
      }
    }

    return imported;
  }

  /**
   * Generates a downloadable & previewable PDF from the ordered pages array.
   */
  async function generatePdf(pages, options, onProgress) {
    if (!global.jspdf || !global.jspdf.jsPDF) {
      throw new Error('Biblioteca jsPDF não carregada.');
    }
    if (!pages || pages.length === 0) {
      throw new Error('Adicione pelo menos uma página antes de gerar o PDF.');
    }

    const { jsPDF } = global.jspdf;
    const opts = Object.assign({
      filename: 'Documento_Escaneado',
      pageSize: 'a4',      // 'a4' | 'letter' | 'fit'
      orientation: 'auto', // 'auto' | 'portrait' | 'landscape'
      marginMm: 8,         // 0 | 8 | 15
      quality: 'balanced', // 'high' | 'balanced' | 'compact'
      pageNumbers: false
    }, options);

    const profile = QUALITY_PROFILES[opts.quality] || QUALITY_PROFILES.balanced;
    let doc = null;

    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      if (onProgress) {
        onProgress(i + 1, pages.length, `Processando filtro e montando página ${i + 1} de ${pages.length}...`);
      }

      // Yield to UI thread so progress bar updates smoothly
      await new Promise((r) => setTimeout(r, 15));

      const canvas = global.ScannerEngine.renderPageToCanvas(page, {
        maxDim: profile.maxDim,
        skipFilter: false
      });

      const imgW = canvas.width;
      const imgH = canvas.height;
      const imgData = canvas.toDataURL('image/jpeg', profile.jpegQuality);

      let pageFormat;
      let orient;

      if (opts.pageSize === 'fit') {
        // Convert pixels to mm at 150 DPI equivalent for clean exact-fit pages
        const mmW = (imgW / 150) * 25.4;
        const mmH = (imgH / 150) * 25.4;
        pageFormat = [mmW, mmH];
        orient = mmW > mmH ? 'landscape' : 'portrait';
      } else {
        pageFormat = opts.pageSize; // 'a4' or 'letter'
        if (opts.orientation === 'auto') {
          orient = imgW > imgH ? 'landscape' : 'portrait';
        } else {
          orient = opts.orientation;
        }
      }

      if (i === 0) {
        doc = new jsPDF({
          orientation: orient,
          unit: 'mm',
          format: pageFormat,
          compress: true
        });
      } else {
        doc.addPage(pageFormat, orient);
      }

      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const margin = opts.pageSize === 'fit' ? 0 : Number(opts.marginMm || 0);
      const footerReserve = opts.pageNumbers ? 7 : 0;

      const availW = Math.max(10, pageW - margin * 2);
      const availH = Math.max(10, pageH - margin * 2 - footerReserve);

      const imgRatio = imgW / imgH;
      const boxRatio = availW / availH;

      let drawW, drawH;
      if (imgRatio > boxRatio) {
        drawW = availW;
        drawH = availW / imgRatio;
      } else {
        drawH = availH;
        drawW = availH * imgRatio;
      }

      const drawX = (pageW - drawW) / 2;
      const drawY = margin + (availH - drawH) / 2;

      doc.addImage(imgData, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');

      if (opts.pageNumbers) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(120, 126, 140);
        doc.text(`Página ${i + 1} de ${pages.length}`, pageW / 2, pageH - 4.5, { align: 'center' });
      }
    }

    const safeName = (opts.filename || 'Documento_Escaneado')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\.pdf$/i, '') + '.pdf';

    const blob = doc.output('blob');
    const url = URL.createObjectURL(blob);

    return {
      blob,
      url,
      sizeBytes: blob.size,
      filename: safeName
    };
  }

  /**
   * Generates 2 realistic simulated "phone-photographed" document pages
   * (uneven warm lighting, corner shadow, soft text) so users can test
   * reordering & scanner enhancement instantly.
   */
  async function createSamplePages() {
    const samples = [
      {
        name: 'Contrato_Foto_01.jpg',
        title: 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS',
        subtitle: 'Ref.: #2026-8419 • Via do Cliente',
        stamp: 'CONFERIDO',
        stampColor: 'rgba(185, 42, 42, 0.72)',
        paragraphs: [
          'CLÁUSULA PRIMEIRA — DO OBJETO: O presente instrumento tem como objetivo estabelecer as condições gerais para a entrega digital de documentos revisados e autenticados.',
          'CLÁUSULA SEGUNDA — DOS PRAZOS: Os arquivos digitalizados devem apresentar alta legibilidade tipográfica, contraste uniforme e ordenação sequencial numerada em formato PDF.',
          'CLÁUSULA TERCEIRA — DA CONFERÊNCIA: Ambas as partes concordam que cópias escaneadas com nitidez preservada possuem plena validade para arquivamento administrativo.'
        ],
        table: [
          ['Item', 'Descrição do Serviço', 'Valor (R$)'],
          ['01', 'Digitalização e tratamento óptico', '450,00'],
          ['02', 'Indexação e revisão de páginas', '280,00'],
          ['03', 'Consolidação em PDF padrão A4', '120,00']
        ],
        shadowAngle: 'left'
      },
      {
        name: 'Comprovante_Foto_02.jpg',
        title: 'RELATÓRIO TÉCNICO & RECIBO',
        subtitle: 'Protocolo: 9942-BR • Página Anexa',
        stamp: 'APROVADO',
        stampColor: 'rgba(28, 108, 185, 0.74)',
        paragraphs: [
          'RESUMO DA INSPEÇÃO: Este anexo comprova a recepção dos materiais listados na folha anterior, com verificação visual dos números de série e integridade física.',
          'OBSERVAÇÕES IMPORTANTES: Fotos tiradas com celular sob iluminação amarelada ou com sombra lateral costumam reduzir a leitura do texto. O filtro de scanner corrige o fundo e devolve nitidez às letras.'
        ],
        table: [
          ['Lote', 'Responsável Técnico', 'Status'],
          ['A-12', 'Equipe de Qualidade', 'Concluído'],
          ['B-07', 'Auditoria Interna', 'Validado']
        ],
        shadowAngle: 'right'
      }
    ];

    const out = [];
    for (const s of samples) {
      const w = 1100;
      const h = 1520;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');

      // Warm off-white photographed paper base
      const paperGrad = ctx.createLinearGradient(
        s.shadowAngle === 'left' ? 0 : w, 0,
        s.shadowAngle === 'left' ? w : 0, h
      );
      paperGrad.addColorStop(0, '#c8bfa8');
      paperGrad.addColorStop(0.45, '#dfd8c7');
      paperGrad.addColorStop(1, '#ebe6da');
      ctx.fillStyle = paperGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle paper noise grain
      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const n = (Math.random() - 0.5) * 14;
        d[i] = Math.max(0, Math.min(255, d[i] + n));
        d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
        d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
      }
      ctx.putImageData(imgData, 0, 0);

      // Simulated document ink (slightly low contrast like a real phone photo)
      ctx.fillStyle = '#383633';
      ctx.font = 'bold 34px Georgia, serif';
      ctx.fillText(s.title, 95, 165);

      ctx.fillStyle = '#5a564f';
      ctx.font = '22px Arial, sans-serif';
      ctx.fillText(s.subtitle, 95, 208);

      ctx.strokeStyle = '#6c665c';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(95, 232);
      ctx.lineTo(w - 95, 232);
      ctx.stroke();

      // Wrap paragraphs
      let curY = 295;
      ctx.fillStyle = '#3f3d39';
      ctx.font = '24px Georgia, serif';
      for (const p of s.paragraphs) {
        const words = p.split(' ');
        let line = '';
        for (const word of words) {
          const test = line ? `${line} ${word}` : word;
          if (ctx.measureText(test).width > w - 190) {
            ctx.fillText(line, 95, curY);
            line = word;
            curY += 38;
          } else {
            line = test;
          }
        }
        if (line) {
          ctx.fillText(line, 95, curY);
          curY += 62;
        }
      }

      // Draw Table
      curY += 15;
      const colX = [95, 210, 770];
      const tableW = w - 190;
      const rowH = 54;
      s.table.forEach((row, rIdx) => {
        if (rIdx === 0) {
          ctx.fillStyle = 'rgba(70, 66, 58, 0.14)';
          ctx.fillRect(95, curY, tableW, rowH);
        }
        ctx.strokeStyle = '#756f64';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(95, curY, tableW, rowH);

        ctx.fillStyle = rIdx === 0 ? '#2f2d2a' : '#43413c';
        ctx.font = rIdx === 0 ? 'bold 22px Arial, sans-serif' : '22px Arial, sans-serif';
        row.forEach((cell, cIdx) => {
          ctx.fillText(cell, colX[cIdx] + 14, curY + 35);
        });
        curY += rowH;
      });

      // Handwritten blue pen note
      curY += 85;
      ctx.fillStyle = '#294c8a';
      ctx.font = 'italic 26px Georgia, serif';
      ctx.fillText('Obs.: Documentação conferida e assinada digitalmente.', 95, curY);

      // Signature line
      ctx.strokeStyle = '#5a564f';
      ctx.beginPath();
      ctx.moveTo(95, curY + 130);
      ctx.lineTo(480, curY + 130);
      ctx.stroke();
      ctx.fillStyle = '#545049';
      ctx.font = '19px Arial, sans-serif';
      ctx.fillText('Assinatura do Responsável', 170, curY + 160);

      // Colored Stamp
      ctx.save();
      ctx.translate(820, curY + 95);
      ctx.rotate(-0.18);
      ctx.strokeStyle = s.stampColor;
      ctx.lineWidth = 6;
      ctx.strokeRect(-115, -38, 230, 76);
      ctx.fillStyle = s.stampColor;
      ctx.font = 'bold 30px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(s.stamp, 0, 10);
      ctx.restore();

      // Cast a realistic diagonal phone/hand shadow overlay
      const shadowGrad = ctx.createRadialGradient(
        s.shadowAngle === 'left' ? 120 : w - 120,
        h * 0.65,
        80,
        s.shadowAngle === 'left' ? 240 : w - 240,
        h * 0.65,
        820
      );
      shadowGrad.addColorStop(0, 'rgba(32, 28, 22, 0.36)');
      shadowGrad.addColorStop(0.55, 'rgba(32, 28, 22, 0.14)');
      shadowGrad.addColorStop(1, 'rgba(32, 28, 22, 0)');
      ctx.fillStyle = shadowGrad;
      ctx.fillRect(0, 0, w, h);

      const url = c.toDataURL('image/jpeg', 0.92);
      const img = await loadImageFromUrl(url);
      out.push({ name: s.name, image: img, width: w, height: h });
    }

    return out;
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  global.PdfService = {
    QUALITY_PROFILES,
    importFiles,
    generatePdf,
    createSamplePages,
    loadImageFromUrl,
    formatBytes
  };
})(window);
