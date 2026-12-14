// 自製的 2D 特效（頻譜、波形）與從專輯封面取色的工具。
// 色盤固定是三個 [r, g, b]：主色、副色、峰值色。

export const DEFAULT_PALETTE = [
  [77, 255, 210],
  [157, 255, 122],
  [255, 178, 62],
];

const BG = '#050707';
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ── 頻譜：分段 LED 柱，帶峰值停留與倒影 ─────────────────
export class Bars {
  constructor() {
    this.levels = new Float32Array(0);
    this.peaks = new Float32Array(0);
    this.hold = new Float32Array(0);
  }

  draw(g, w, h, a, pal, dt) {
    const n = Math.max(24, Math.min(72, Math.floor(w / 22)));
    if (this.levels.length !== n) {
      this.levels = new Float32Array(n);
      this.peaks = new Float32Array(n);
      this.hold = new Float32Array(n);
    }
    const { levels, peaks, hold } = this;
    const rows = 30;
    const left = w * 0.06;
    const span = w * 0.88;
    const pitch = span / n;
    const gap = Math.max(2, pitch * 0.22);
    const bw = pitch - gap;
    const base = h - Math.max(160, h * 0.27);
    const top = h * 0.1;
    const segH = (base - top) / rows;
    const segGap = Math.max(1.5, segH * 0.3);

    // 對數頻帶：低頻的頻帶比一個 FFT bin 還窄，改用內插避免相鄰柱子一模一樣。
    const bins = a.freq.length;
    const nyq = a.sampleRate / 2;
    const fmin = 38;
    const fmax = Math.min(16000, nyq);
    const ratio = fmax / fmin;
    const bassBands = Math.ceil(n * 0.12);
    let bass = 0;
    for (let i = 0; i < n; i++) {
      const p0 = (fmin * Math.pow(ratio, i / n)) / nyq * bins;
      const p1 = (fmin * Math.pow(ratio, (i + 1) / n)) / nyq * bins;
      let m;
      if (p1 - p0 < 1.5) {
        const c = (p0 + p1) / 2;
        const k = Math.floor(c);
        m = a.freq[k] + (a.freq[Math.min(bins - 1, k + 1)] - a.freq[k]) * (c - k);
      } else {
        m = 0;
        for (let b = Math.floor(p0); b < Math.min(bins, Math.ceil(p1)); b++) if (a.freq[b] > m) m = a.freq[b];
      }
      const v = Math.min(1, Math.pow(m / 255, 1.35) * (1 + (i / n) * 0.45));
      levels[i] = v > levels[i] ? levels[i] + (v - levels[i]) * Math.min(1, dt * 28) : Math.max(v, levels[i] - dt * 1.15);
      if (levels[i] >= peaks[i]) {
        peaks[i] = levels[i];
        hold[i] = 0.5;
      } else if ((hold[i] -= dt) <= 0) {
        peaks[i] = Math.max(0, peaks[i] - dt * 0.5);
      }
      if (i < bassBands) bass += levels[i];
    }
    bass /= bassBands;

    g.globalCompositeOperation = 'source-over';
    g.fillStyle = BG;
    g.fillRect(0, 0, w, h);

    // 低頻帶動的底光
    const halo = g.createRadialGradient(w / 2, base, 0, w / 2, base, w * 0.62);
    halo.addColorStop(0, css(pal[0], 0.05 + bass * 0.3));
    halo.addColorStop(1, css(pal[0], 0));
    g.fillStyle = halo;
    g.fillRect(0, 0, w, h);

    // 每根柱子亮起部分後面的柔光
    g.fillStyle = css(pal[0], 0.07);
    for (let i = 0; i < n; i++) {
      const lit = levels[i] * (base - top);
      if (lit > 1) g.fillRect(left + i * pitch - gap / 2, base - lit, pitch, lit);
    }

    // 一列一列畫，每列只換兩次顏色
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1);
      const c = t < 0.7 ? mix(pal[0], pal[1], t / 0.7) : mix(pal[1], pal[2], (t - 0.7) / 0.3);
      const y = base - (r + 1) * segH + segGap / 2;
      const sh = segH - segGap;
      g.fillStyle = css(c, 0.055);
      for (let i = 0; i < n; i++) if (Math.round(levels[i] * rows) <= r) g.fillRect(left + i * pitch, y, bw, sh);
      g.fillStyle = css(c, 0.96);
      for (let i = 0; i < n; i++) if (Math.round(levels[i] * rows) > r) g.fillRect(left + i * pitch, y, bw, sh);
      if (r < 9) {
        g.fillStyle = css(c, 0.2 * (1 - r / 9));
        const ry = base + 8 + r * segH + segGap / 2;
        for (let i = 0; i < n; i++) if (Math.round(levels[i] * rows) > r) g.fillRect(left + i * pitch, ry, bw, sh);
      }
    }

    // 峰值停留的小橫條
    g.fillStyle = css(pal[2], 0.95);
    const capH = Math.max(2, segH * 0.26);
    for (let i = 0; i < n; i++) {
      if (peaks[i] > 0.015) g.fillRect(left + i * pitch, base - peaks[i] * (base - top) - capH - 2, bw, capH);
    }
  }
}

// ── 波形：帶餘暉的示波器，底部一條頻譜地平線 ────────────
export class Scope {
  constructor() {
    this.fresh = true;
  }

  reset() {
    this.fresh = true;
  }

  // quiet：待機畫面用，把線移到畫面上緣並省略頻譜地平線，免得壓到文字。
  draw(g, w, h, a, pal, dt, quiet = false) {
    g.globalCompositeOperation = 'source-over';
    g.shadowBlur = 0;
    if (this.fresh) {
      g.fillStyle = BG;
      g.fillRect(0, 0, w, h);
      this.fresh = false;
    }
    // 不清空而是蓋一層半透明底色，留下磷光餘暉
    g.fillStyle = `rgba(5,7,7,${Math.min(1, dt * 9)})`;
    g.fillRect(0, 0, w, h);

    const cy = h * (quiet ? 0.11 : 0.44);

    // 刻度格線
    g.strokeStyle = css(pal[0], 0.045);
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 1; i < 12; i++) {
      const x = Math.round((w / 12) * i) + 0.5;
      g.moveTo(x, 0);
      g.lineTo(x, h);
    }
    for (let i = 1; i < 8; i++) {
      const y = Math.round((h / 8) * i) + 0.5;
      g.moveTo(0, y);
      g.lineTo(w, y);
    }
    g.stroke();

    // 從上升的零交越點開始畫，波形才不會左右亂跳
    const wave = a.wave;
    const view = Math.min(1400, wave.length >> 1);
    let start = 0;
    for (let i = 1; i < wave.length - view; i++) {
      if (wave[i - 1] < 128 && wave[i] >= 128) {
        start = i;
        break;
      }
    }
    const amp = h * 0.34;
    g.beginPath();
    for (let i = 0; i < view; i++) {
      const x = (i / (view - 1)) * w;
      const y = cy - ((wave[start + i] - 128) / 128) * amp;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.globalCompositeOperation = 'lighter';
    g.lineJoin = 'round';
    g.shadowColor = css(pal[0], 1);
    g.shadowBlur = 20;
    g.strokeStyle = css(pal[0], 0.9);
    g.lineWidth = 2.4;
    g.stroke();
    g.shadowBlur = 0;
    g.strokeStyle = 'rgba(255,255,255,0.5)';
    g.lineWidth = 1;
    g.stroke();

    if (quiet) {
      g.globalCompositeOperation = 'source-over';
      return;
    }

    // 頻譜地平線
    const bins = a.freq.length;
    const nyq = a.sampleRate / 2;
    const ratio = Math.min(16000, nyq) / 40;
    const floor = h - Math.max(150, h * 0.25);
    const steps = 160;
    g.beginPath();
    for (let i = 0; i <= steps; i++) {
      const bin = Math.min(bins - 1, Math.round(((40 * Math.pow(ratio, i / steps)) / nyq) * bins));
      const y = floor - Math.pow(a.freq[bin] / 255, 1.6) * h * 0.16;
      const x = (i / steps) * w;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = css(pal[2], 0.55);
    g.lineWidth = 1.4;
    g.stroke();
    g.globalCompositeOperation = 'source-over';
  }
}

// ── 從封面取色 ──────────────────────────────────────
function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let hue;
  if (max === r) hue = ((g - b) / d) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  return [(hue * 60 + 360) % 360, s, l];
}

function hslToRgb(hue, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

// 在黑底上要夠亮、夠飽和才看得清楚
const vivid = (hue, s) => hslToRgb(((hue % 360) + 360) % 360, Math.max(0.68, Math.min(1, s)), 0.62);

// 回傳色盤；封面讀不到或幾乎沒有彩度時回傳 null，由呼叫端沿用預設色。
export function paletteFromImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const size = 32;
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, size, size);
        const px = g.getImageData(0, 0, size, size).data;
        const BINS = 18;
        const weight = new Float32Array(BINS);
        const hx = new Float32Array(BINS);
        const hy = new Float32Array(BINS);
        const sat = new Float32Array(BINS);
        for (let i = 0; i < px.length; i += 4) {
          const [hue, s, l] = rgbToHsl(px[i], px[i + 1], px[i + 2]);
          const wgt = s * s * (1 - Math.abs(2 * l - 1));
          if (wgt < 0.02) continue;
          const k = Math.floor(hue / (360 / BINS)) % BINS;
          const rad = (hue * Math.PI) / 180;
          weight[k] += wgt;
          hx[k] += Math.cos(rad) * wgt;
          hy[k] += Math.sin(rad) * wgt;
          sat[k] += s * wgt;
        }
        const order = [...weight.keys()].sort((p, q) => weight[q] - weight[p]);
        const first = order[0];
        if (weight[first] < 1.5) return resolve(null);
        const hueOf = (k) => (Math.atan2(hy[k], hx[k]) * 180) / Math.PI;
        const h1 = hueOf(first);
        const second = order.find((k) => {
          const dist = Math.min(Math.abs(k - first), BINS - Math.abs(k - first));
          return dist >= 2 && weight[k] > weight[first] * 0.1;
        });
        const primary = vivid(h1, sat[first] / weight[first]);
        const secondary = second === undefined ? vivid(h1 + 42, 0.8) : vivid(hueOf(second), sat[second] / weight[second]);
        resolve([primary, secondary, vivid(h1 + 155, 0.95)]);
      } catch {
        resolve(null); // 跨來源圖片不允許讀像素時會走到這裡
      }
    };
    img.src = url;
  });
}

export const toCss = css;
