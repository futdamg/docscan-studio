/**
 * DocScan Studio — Scanner Image Processing Engine
 * Real-time document enhancement using downsampled morphological background
 * estimation (shadow & uneven lighting removal), adaptive contrast/thresholding,
 * and noise-gated unsharp masking for razor-sharp text.
 */
(function (global) {
  'use strict';

  const PRESETS = {
    magic: {
      id: 'magic',
      name: 'Scanner Mágico',
      shortName: 'Mágico',
      description: 'Remove sombras, clareia o papel e preserva cores e carimbos.',
      mode: 'color',
      cleanup: 82,
      sharpness: 65,
      contrast: 28,
      brightness: 6
    },
    bw: {
      id: 'bw',
      name: 'Texto P&B Nítido',
      shortName: 'P&B Nítido',
      description: 'Preto intenso em fundo branco puro, ideal para contratos e textos.',
      mode: 'bw',
      cleanup: 92,
      sharpness: 78,
      contrast: 66,
      brightness: 4
    },
    gray: {
      id: 'gray',
      name: 'Tons de Cinza',
      shortName: 'Cinza Doc',
      description: 'Escaneamento clássico monocromático com limpeza de fundo.',
      mode: 'gray',
      cleanup: 80,
      sharpness: 62,
      contrast: 34,
      brightness: 5
    },
    enhanced: {
      id: 'enhanced',
      name: 'Foto Melhorada',
      shortName: 'Foto+',
      description: 'Realça nitidez e contraste sem branquear agressivamente o fundo.',
      mode: 'enhanced',
      cleanup: 22,
      sharpness: 55,
      contrast: 22,
      brightness: 4
    },
    original: {
      id: 'original',
      name: 'Original',
      shortName: 'Original',
      description: 'Mantém a imagem original sem filtros aplicados.',
      mode: 'original',
      cleanup: 0,
      sharpness: 0,
      contrast: 0,
      brightness: 0
    }
  };

  function getDefaultSettings(presetId) {
    const p = PRESETS[presetId] || PRESETS.magic;
    return {
      preset: p.id,
      cleanup: p.cleanup,
      sharpness: p.sharpness,
      contrast: p.contrast,
      brightness: p.brightness
    };
  }

  function clamp255(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v;
  }

  /**
   * Separable 1D max filter (morphological dilation) on Float32Array
   */
  function dilate1D(src, dst, w, h, radius, horizontal) {
    if (horizontal) {
      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
          let m = 0;
          const x0 = x - radius < 0 ? 0 : x - radius;
          const x1 = x + radius >= w ? w - 1 : x + radius;
          for (let k = x0; k <= x1; k++) {
            const v = src[row + k];
            if (v > m) m = v;
          }
          dst[row + x] = m;
        }
      }
    } else {
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
          let m = 0;
          const y0 = y - radius < 0 ? 0 : y - radius;
          const y1 = y + radius >= h ? h - 1 : y + radius;
          for (let k = y0; k <= y1; k++) {
            const v = src[k * w + x];
            if (v > m) m = v;
          }
          dst[y * w + x] = m;
        }
      }
    }
  }

  /**
   * Separable 1D box blur on Float32Array
   */
  function boxBlur1D(src, dst, w, h, radius, horizontal) {
    if (horizontal) {
      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
          let sum = 0;
          const x0 = x - radius < 0 ? 0 : x - radius;
          const x1 = x + radius >= w ? w - 1 : x + radius;
          for (let k = x0; k <= x1; k++) sum += src[row + k];
          dst[row + x] = sum / (x1 - x0 + 1);
        }
      }
    } else {
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
          let sum = 0;
          const y0 = y - radius < 0 ? 0 : y - radius;
          const y1 = y + radius >= h ? h - 1 : y + radius;
          for (let k = y0; k <= y1; k++) sum += src[k * w + x];
          dst[y * w + x] = sum / (y1 - y0 + 1);
        }
      }
    }
  }

  /**
   * Estimates smooth local paper illumination map (per channel R, G, B)
   * using downsampled morphological dilation + smoothing.
   * This eliminates shadows and uneven phone lighting without dark-text halos.
   */
  function estimateBackgroundMap(data, w, h) {
    const scale = Math.max(4, Math.round(Math.max(w, h) / 140));
    const sw = Math.max(8, Math.ceil(w / scale));
    const sh = Math.max(8, Math.ceil(h / scale));
    const len = sw * sh;

    const rGrid = new Float32Array(len);
    const gGrid = new Float32Array(len);
    const bGrid = new Float32Array(len);
    const tmp = new Float32Array(len);

    // Downsample by taking the 85th-percentile-like bright representative in each block
    // (using block max weighted slightly with block mean to avoid hot pixel noise)
    for (let sy = 0; sy < sh; sy++) {
      const y0 = sy * scale;
      const y1 = Math.min(h, y0 + scale);
      for (let sx = 0; sx < sw; sx++) {
        const x0 = sx * scale;
        const x1 = Math.min(w, x0 + scale);
        let maxLum = -1;
        let bestR = 255, bestG = 255, bestB = 255;
        let sumR = 0, sumG = 0, sumB = 0, count = 0;

        for (let y = y0; y < y1; y += 2) {
          const row = y * w;
          for (let x = x0; x < x1; x += 2) {
            const idx = (row + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            sumR += r; sumG += g; sumB += b; count++;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (lum > maxLum) {
              maxLum = lum;
              bestR = r; bestG = g; bestB = b;
            }
          }
        }
        const gIdx = sy * sw + sx;
        if (count > 0) {
          rGrid[gIdx] = bestR * 0.72 + (sumR / count) * 0.28;
          gGrid[gIdx] = bestG * 0.72 + (sumG / count) * 0.28;
          bGrid[gIdx] = bestB * 0.72 + (sumB / count) * 0.28;
        } else {
          rGrid[gIdx] = gGrid[gIdx] = bGrid[gIdx] = 255;
        }
      }
    }

    const dilateRadius = Math.max(3, Math.round(Math.min(sw, sh) * 0.055));
    const blurRadius = Math.max(2, Math.round(dilateRadius * 0.85));

    const channels = [rGrid, gGrid, bGrid];
    for (let c = 0; c < 3; c++) {
      const ch = channels[c];
      dilate1D(ch, tmp, sw, sh, dilateRadius, true);
      dilate1D(tmp, ch, sw, sh, dilateRadius, false);
      boxBlur1D(ch, tmp, sw, sh, blurRadius, true);
      boxBlur1D(tmp, ch, sw, sh, blurRadius, false);
      boxBlur1D(ch, tmp, sw, sh, blurRadius, true);
      boxBlur1D(tmp, ch, sw, sh, blurRadius, false);
    }

    // Compute global bright floor so solid dark boxes don't turn gray/noisy
    let sumLum = 0;
    for (let i = 0; i < len; i++) {
      sumLum += 0.299 * rGrid[i] + 0.587 * gGrid[i] + 0.114 * bGrid[i];
    }
    const meanBg = sumLum / len;
    const minFloor = Math.max(42, meanBg * 0.36);

    for (let i = 0; i < len; i++) {
      if (rGrid[i] < minFloor) rGrid[i] = minFloor;
      if (gGrid[i] < minFloor) gGrid[i] = minFloor;
      if (bGrid[i] < minFloor) bGrid[i] = minFloor;
    }

    return { rGrid, gGrid, bGrid, sw, sh, scale };
  }

  /**
   * Bilinear lookup into downsampled background grid
   */
  function sampleBilinear(grid, sw, sh, fx, fy) {
    const x0 = fx < 0 ? 0 : fx >= sw - 1 ? sw - 1 : fx | 0;
    const y0 = fy < 0 ? 0 : fy >= sh - 1 ? sh - 1 : fy | 0;
    const x1 = x0 + 1 < sw ? x0 + 1 : sw - 1;
    const y1 = y0 + 1 < sh ? y0 + 1 : sh - 1;
    const dx = fx - x0;
    const dy = fy - y0;

    const r0 = y0 * sw;
    const r1 = y1 * sw;
    const top = grid[r0 + x0] * (1 - dx) + grid[r0 + x1] * dx;
    const bot = grid[r1 + x0] * (1 - dx) + grid[r1 + x1] * dx;
    return top * (1 - dy) + bot * dy;
  }

  /**
   * Noise-gated 3x3 Unsharp Mask for crisp text edges
   */
  function applyUnsharpMask(data, w, h, strength) {
    if (strength <= 0.01) return;
    const amount = strength * 1.85; // 0 .. 1.85
    const noiseGate = 2.8;
    const src = new Uint8ClampedArray(data);

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      const rowUp = (y - 1) * w;
      const rowDn = (y + 1) * w;

      for (let x = 1; x < w - 1; x++) {
        const idx = (row + x) * 4;
        const iL = idx - 4;
        const iR = idx + 4;
        const iU = (rowUp + x) * 4;
        const iUL = iU - 4;
        const iUR = iU + 4;
        const iD = (rowDn + x) * 4;
        const iDL = iD - 4;
        const iDR = iD + 4;

        for (let c = 0; c < 3; c++) {
          const center = src[idx + c];
          const blur = (
            src[iUL + c] + 2 * src[iU + c] + src[iUR + c] +
            2 * src[iL + c] + 4 * center + 2 * src[iR + c] +
            src[iDL + c] + 2 * src[iD + c] + src[iDR + c]
          ) * 0.0625;

          const diff = center - blur;
          if (diff > noiseGate || diff < -noiseGate) {
            data[idx + c] = clamp255(center + diff * amount);
          }
        }
      }
    }
  }

  /**
   * Applies the full scanner pipeline directly on an ImageData object.
   */
  function processImageData(imageData, settings) {
    const cfg = settings || getDefaultSettings('magic');
    const presetInfo = PRESETS[cfg.preset] || PRESETS.magic;
    const mode = presetInfo.mode;

    const cleanup = Math.max(0, Math.min(100, Number(cfg.cleanup) || 0)) / 100;
    const sharpness = Math.max(0, Math.min(100, Number(cfg.sharpness) || 0)) / 100;
    const contrast = Math.max(-50, Math.min(100, Number(cfg.contrast) || 0));
    const brightness = Math.max(-50, Math.min(50, Number(cfg.brightness) || 0));

    if (mode === 'original' && cleanup === 0 && sharpness === 0 && contrast === 0 && brightness === 0) {
      return imageData;
    }

    const { data, width: w, height: h } = imageData;

    // Step 1: Estimate local paper illumination if cleanup > 0
    let bgMap = null;
    if (cleanup > 0.01) {
      bgMap = estimateBackgroundMap(data, w, h);
    }

    // Precompute contrast & brightness factors
    const contrastFactor = contrast >= 0
      ? 1 + (contrast / 100) * 1.9
      : 1 + (contrast / 100) * 0.85;
    const brightOffset = brightness * 1.9;

    // White-point & black-point snapping parameters based on cleanup
    const whiteSnap = 255 - cleanup * 34; // pixels above this gently snap to pure white 255
    const blackLift = cleanup * 14;       // deep ink compression

    const invScale = bgMap ? 1 / bgMap.scale : 1;

    for (let y = 0; y < h; y++) {
      const fy = bgMap ? y * invScale - 0.5 : 0;
      const row = y * w;

      for (let x = 0; x < w; x++) {
        const idx = (row + x) * 4;
        let r = data[idx];
        let g = data[idx + 1];
        let b = data[idx + 2];

        // Illumination division (shadow & yellow paper removal)
        if (bgMap) {
          const fx = x * invScale - 0.5;
          const bgR = sampleBilinear(bgMap.rGrid, bgMap.sw, bgMap.sh, fx, fy);
          const bgG = sampleBilinear(bgMap.gGrid, bgMap.sw, bgMap.sh, fx, fy);
          const bgB = sampleBilinear(bgMap.bGrid, bgMap.sw, bgMap.sh, fx, fy);

          const normR = Math.min(255, (r / bgR) * 255);
          const normG = Math.min(255, (g / bgG) * 255);
          const normB = Math.min(255, (b / bgB) * 255);

          r = r * (1 - cleanup) + normR * cleanup;
          g = g * (1 - cleanup) + normG * cleanup;
          b = b * (1 - cleanup) + normB * cleanup;
        }

        if (mode === 'bw') {
          // Crisp anti-aliased B&W document scan
          let lum = 0.299 * r + 0.587 * g + 0.114 * b;
          lum += brightOffset;

          // Adaptive threshold pivot shifts slightly with cleanup and brightness
          const pivot = 194 - cleanup * 12;
          const slope = 2.6 + (contrast / 100) * 4.2;
          let out = (lum - pivot) * slope + 128;

          // Smooth shoulder to pure white and pure black without jagged stair-stepping
          if (out > 232) out = 255;
          else if (out < 24) out = 0;

          const v = clamp255(out);
          data[idx] = v;
          data[idx + 1] = v;
          data[idx + 2] = v;
        } else if (mode === 'gray') {
          let lum = 0.299 * r + 0.587 * g + 0.114 * b;
          // Stretch levels so background goes pure white and text gets rich dark gray/black
          if (cleanup > 0.05) {
            lum = ((lum - blackLift) / Math.max(30, whiteSnap - blackLift)) * 255;
          }
          lum = (lum - 128) * contrastFactor + 128 + brightOffset;
          // Slight gamma punch for darker mid-ink
          if (lum > 0 && lum < 255) {
            const norm = lum / 255;
            lum = Math.pow(norm, 1.08) * 255;
          }
          const v = clamp255(lum);
          data[idx] = v;
          data[idx + 1] = v;
          data[idx + 2] = v;
        } else if (mode === 'color') {
          // Magic Color Scan: crisp white paper + vibrant ink & stamps
          if (cleanup > 0.05) {
            const denom = Math.max(30, whiteSnap - blackLift);
            r = ((r - blackLift) / denom) * 255;
            g = ((g - blackLift) / denom) * 255;
            b = ((b - blackLift) / denom) * 255;
          }

          // Apply brightness & contrast
          r = (r - 128) * contrastFactor + 128 + brightOffset;
          g = (g - 128) * contrastFactor + 128 + brightOffset;
          b = (b - 128) * contrastFactor + 128 + brightOffset;

          // Subtle saturation boost on non-white ink so blue pens/stamps pop
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum < 238) {
            const satBoost = 1.18;
            r = lum + (r - lum) * satBoost;
            g = lum + (g - lum) * satBoost;
            b = lum + (b - lum) * satBoost;
          }

          data[idx] = clamp255(r);
          data[idx + 1] = clamp255(g);
          data[idx + 2] = clamp255(b);
        } else {
          // Enhanced photo or custom original adjustments
          r = (r - 128) * contrastFactor + 128 + brightOffset;
          g = (g - 128) * contrastFactor + 128 + brightOffset;
          b = (b - 128) * contrastFactor + 128 + brightOffset;
          data[idx] = clamp255(r);
          data[idx + 1] = clamp255(g);
          data[idx + 2] = clamp255(b);
        }
      }
    }

    // Step 2: Text sharpening via noise-gated Unsharp Mask
    if (sharpness > 0.01) {
      applyUnsharpMask(data, w, h, sharpness);
    }

    return imageData;
  }

  /**
   * Renders a page object (with source image, crop, rotation, flip, and filter settings)
   * into a new HTMLCanvasElement constrained to maxDim (longest edge).
   * Set skipFilter = true to render the geometry-transformed original for before/after comparison.
   */
  function renderPageToCanvas(page, options) {
    const opts = options || {};
    const maxDim = opts.maxDim || 1200;
    const skipFilter = Boolean(opts.skipFilter);
    const img = page.sourceImage;

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;

    const crop = page.crop || { x: 0, y: 0, w: 1, h: 1 };
    const sx = Math.round(crop.x * srcW);
    const sy = Math.round(crop.y * srcH);
    const sw = Math.max(1, Math.round(crop.w * srcW));
    const sh = Math.max(1, Math.round(crop.h * srcH));

    const rotation = ((page.rotation || 0) % 360 + 360) % 360;
    const swapped = rotation === 90 || rotation === 270;
    const baseW = swapped ? sh : sw;
    const baseH = swapped ? sw : sh;

    const longest = Math.max(baseW, baseH);
    const ratio = longest > maxDim ? maxDim / longest : 1;
    const outW = Math.max(1, Math.round(baseW * ratio));
    const outH = Math.max(1, Math.round(baseH * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);

    ctx.save();
    ctx.translate(outW / 2, outH / 2);
    if (rotation) ctx.rotate((rotation * Math.PI) / 180);
    if (page.flipH) ctx.scale(-1, 1);

    const drawW = swapped ? outH : outW;
    const drawH = swapped ? outW : outH;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (!skipFilter && page.settings) {
      const imageData = ctx.getImageData(0, 0, outW, outH);
      processImageData(imageData, page.settings);
      ctx.putImageData(imageData, 0, 0);
    }

    return canvas;
  }

  global.ScannerEngine = {
    PRESETS,
    getDefaultSettings,
    processImageData,
    renderPageToCanvas
  };
})(window);
