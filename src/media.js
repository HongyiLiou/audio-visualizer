// 影像模式：照片與影片跟著音樂的重拍輪播。
// 畫面由下往上四層：底層（模糊的同一張圖、MilkDrop 或純黑）、主體（照片或影片）、
// 打在整個畫面上的節拍反應、疊在最上面的頻譜或波形。
// 檔案只在瀏覽器裡讀取；同一時間只留著正在播的、下一個要播的，以及轉場中即將離開的那一個。

const IMAGE_NAME = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const VIDEO_NAME = /\.(mp4|m4v|mov|webm|mkv|ogv)$/i;
// 後面幾種瀏覽器多半播不了，但還是要認得：這樣才會說明原因，而不是只說「放不進來」
const AUDIO_NAME = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|weba|wma|aiff?|ape|amr|ac3|mka)$/i;
// 有些檔案系統不回報類型，所以副檔名也要認
export const isImageFile = (file) => /^image\//.test(file.type) || IMAGE_NAME.test(file.name);
export const isVideoFile = (file) => /^video\//.test(file.type) || (!/^(audio|image)\//.test(file.type) && VIDEO_NAME.test(file.name));
export const isAudioFile = (file) => /^audio\//.test(file.type) || (!file.type && AUDIO_NAME.test(file.name));

const IMAGE_MAX = 2560; // 照片解碼後長邊的上限，原圖太大只會白佔記憶體
const BEAT_WAIT = 3; // 時間到了之後最多再等幾秒的重拍，等不到就直接換
const TRANSITIONS = { fade: 0.6, flash: 0.36, zoom: 0.45, slide: 0.5, cut: 0 };
const BG = '#050707';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return canvas;
}

// 把來源畫進一張很小的畫布並模糊，之後放大當底圖用。放大本身會再糊一次。
function drawBlur(target, source, sw, sh) {
  const g = target.getContext('2d');
  const { width: w, height: h } = target;
  g.filter = 'blur(5px)';
  // 畫得比畫布大一點，模糊才不會在邊緣透出底色
  const fit = Math.max(w / sw, h / sh) * 1.16;
  g.drawImage(source, (w - sw * fit) / 2, (h - sh * fit) / 2, sw * fit, sh * fit);
  g.filter = 'none';
}

// 會動的圖片（GIF、動態 WebP、APNG、動態 AVIF）。一般的圖片解碼只給第一格，
// 要一格一格播得靠 ImageDecoder；瀏覽器沒有它，或這張圖其實不會動，就回傳 null，照靜態圖片處理。
const ANIMATED = { gif: 'image/gif', webp: 'image/webp', png: 'image/png', apng: 'image/apng', avif: 'image/avif' };
async function openAnimation(file) {
  if (typeof ImageDecoder === 'undefined') return null;
  const ext = file.name.match(/\.([^.]+)$/)?.[1].toLowerCase();
  const type = Object.values(ANIMATED).includes(file.type) ? file.type : ANIMATED[ext];
  if (!type) return null;
  let decoder = null;
  try {
    if (!(await ImageDecoder.isTypeSupported(type))) return null;
    decoder = new ImageDecoder({ data: await file.arrayBuffer(), type });
    await decoder.tracks.ready;
    await decoder.completed; // 整個檔案讀完，總格數才是準的
    const track = decoder.tracks.selectedTrack;
    if (track?.animated && track.frameCount > 1) return { decoder, count: track.frameCount, index: 0, due: 0, busy: false, dead: false };
  } catch {}
  decoder?.close();
  return null;
}

// 每一格要停多久（秒）。檔案裡寫 0 或極短的，照瀏覽器的慣例當成 0.1 秒。
const frameTime = (frame) => (frame.duration > 11000 ? frame.duration / 1e6 : 0.1);

export class Reel {
  constructor() {
    this.items = []; // { file, kind: 'image' | 'video', name }
    this.order = []; // 播放順序，存的是 items 的索引
    this.pos = -1; // 目前播到 order 的第幾個
    this.cur = null;
    this.next = null; // 預先讀好的下一個
    this.old = null; // 轉場中正要離開的
    this.trans = null; // { type, t, dur, dir }
    this.elapsed = 0;
    this.waited = 0;
    this.forced = false; // 使用者按了上一個／下一個，讀好就立刻換
    this.pulse = 0; // 每個重拍跳到 1，再很快衰減
    this.glitch = 0;
    this.bass = 0;
    this.live = false; // 這一格有沒有在畫（沒在畫時影片要暫停）
    this.failed = 0;
    this.loadId = 0;
    this.opts = { every: 8, video: 'clip', transition: 'random', fit: 'contain', back: 'blur', react: 1, overlay: 'none', order: 'shuffle' };
    this.onChange = () => {};
    this.onFail = () => {};
    this.scratch = [makeCanvas(2, 2), makeCanvas(2, 2)];
    this.bars = new Float32Array(56);
  }

  // ── 清單 ──────────────────────────────────────────
  get count() {
    return this.items.length;
  }

  get currentName() {
    return this.cur?.item.name ?? null;
  }

  add(files) {
    const fresh = [...files].filter((file) => isImageFile(file) || isVideoFile(file)).map((file) => ({ file, kind: isImageFile(file) ? 'image' : 'video', name: file.name.replace(/\.[^.]+$/, '') }));
    if (!fresh.length) return 0;
    this.items.push(...fresh);
    this.reorder();
    return fresh.length;
  }

  clear() {
    this.loadId++;
    for (const slot of [this.cur, this.next, this.old]) this.dispose(slot);
    this.cur = this.next = this.old = this.trans = null;
    this.items = [];
    this.order = [];
    this.pos = -1;
    this.failed = 0;
    this.onChange();
  }

  // 清單或順序設定變了：重排，並讓目前這一個留在原位繼續播
  reorder() {
    const n = this.items.length;
    const order = [...Array(n).keys()];
    if (this.opts.order === 'shuffle') {
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    } else {
      order.sort((a, b) => this.items[a].file.name.localeCompare(this.items[b].file.name, undefined, { numeric: true }));
    }
    const at = this.cur ? order.indexOf(this.items.indexOf(this.cur.item)) : -1;
    if (at > 0 && this.opts.order === 'shuffle') {
      // 隨機時把目前這個移到最前面，後面才是全新的一輪
      order.unshift(...order.splice(at, 1));
    }
    this.order = order;
    this.pos = this.cur ? order.indexOf(this.items.indexOf(this.cur.item)) : -1;
    this.dropNext();
    this.onChange();
  }

  set(key, value) {
    this.opts[key] = value;
    if (key === 'order') this.reorder();
    if (key === 'video') {
      // 播法變了：預讀的下一個要照新的播法重讀；正在播的影片調整要不要循環
      this.dropNext();
      if (this.cur?.kind === 'video') this.cur.media.loop = value === 'clip' || this.items.length < 2;
    }
  }

  // 使用者手動換：+1 下一個，-1 上一個
  skip(delta) {
    if (this.items.length < 2) return;
    if (delta < 0) {
      this.dropNext();
      this.load((this.pos - 1 + this.order.length) % this.order.length);
    }
    this.forced = true;
  }

  dropNext() {
    this.loadId++;
    this.dispose(this.next);
    this.next = null;
  }

  // ── 讀取 ──────────────────────────────────────────
  async load(pos) {
    const id = ++this.loadId;
    const item = this.items[this.order[pos]];
    if (!item) return;
    const slot = { item, pos, kind: item.kind, media: null, w: 0, h: 0, blur: makeCanvas(96, 96), ready: false, url: null, drift: Math.random() * 6.283, frame: 0 };
    this.dispose(this.next);
    this.next = slot;
    try {
      if (item.kind === 'image') {
        slot.anim = await openAnimation(item.file);
        // 動態圖片先解出第一格；之後的格子在播放時才一格一格解
        const first = slot.anim ? (await slot.anim.decoder.decode({ frameIndex: 0 })).image : await createImageBitmap(item.file);
        const fw = first.displayWidth ?? first.width;
        const fh = first.displayHeight ?? first.height;
        const scale = Math.min(1, IMAGE_MAX / Math.max(fw, fh));
        slot.w = Math.round(fw * scale);
        slot.h = Math.round(fh * scale);
        slot.media = makeCanvas(slot.w, slot.h);
        slot.media.getContext('2d').drawImage(first, 0, 0, slot.w, slot.h);
        if (slot.anim) slot.anim.due = frameTime(first);
        first.close();
      } else {
        const video = document.createElement('video');
        video.muted = true; // 聲音由音源負責，影片只出畫面
        video.playsInline = true;
        video.preload = 'auto';
        slot.url = URL.createObjectURL(item.file);
        slot.media = video;
        await new Promise((done, fail) => {
          const timer = setTimeout(() => fail(new Error('讀取逾時')), 10000);
          video.addEventListener('loadeddata', () => (clearTimeout(timer), done()), { once: true });
          video.addEventListener('error', () => (clearTimeout(timer), fail(new Error('影片無法播放'))), { once: true });
          video.src = slot.url;
        });
        slot.w = video.videoWidth;
        slot.h = video.videoHeight;
        // 瀏覽器自己錄出來的影片（包括這個工具錄的）檔頭沒有寫長度；跳到很後面逼它算出來，再跳回開頭
        if (video.duration === Infinity) {
          await new Promise((done) => {
            video.addEventListener('durationchange', done, { once: true });
            setTimeout(done, 3000);
            video.currentTime = 1e101;
          });
          await new Promise((done) => {
            video.addEventListener('seeked', done, { once: true });
            setTimeout(done, 3000);
            video.currentTime = 0;
          });
        }
        if (!slot.w || !slot.h) throw new Error('影片沒有畫面');
        const clip = this.opts.video === 'clip';
        video.loop = clip || this.items.length < 2;
        // 只取一段時從隨機位置開始，長影片每次輪到才不會都是同一段開頭
        const room = video.duration - this.opts.every - 2;
        if (clip && Number.isFinite(room) && room > 1) {
          await new Promise((done) => {
            video.addEventListener('seeked', done, { once: true });
            setTimeout(done, 3000);
            video.currentTime = Math.random() * room;
          });
        }
      }
      const ratio = slot.w / slot.h;
      slot.blur = ratio >= 1 ? makeCanvas(96, 96 / ratio) : makeCanvas(96 * ratio, 96);
      drawBlur(slot.blur, slot.media, slot.w, slot.h);
      if (id !== this.loadId) return this.dispose(slot); // 等待期間清單變了或被取代了
      slot.ready = true;
    } catch (err) {
      console.warn(`無法讀取 ${item.file.name}`, err);
      const mine = id === this.loadId;
      this.dispose(slot);
      if (!mine) return;
      this.next = null;
      this.failed++;
      this.items.splice(this.items.indexOf(item), 1);
      this.onFail(item.file.name, this.items.length);
      // 拿掉壞檔後重排；目前這一個留在原位，下一格會再挑新的下一個來讀
      const order = this.order.filter((i) => i !== this.order[pos]).map((i) => (i > this.order[pos] ? i - 1 : i));
      this.order = order;
      this.pos = this.cur ? order.indexOf(this.items.indexOf(this.cur.item)) : -1;
      this.onChange();
    }
  }

  // 動態圖片：時間到了就解下一格畫進這個影像的畫布。解碼要一點時間，所以一次只解一格。
  animate(slot, dt) {
    const anim = slot.anim;
    if (!anim || anim.dead || !slot.ready) return;
    anim.due -= dt;
    if (anim.due > 0 || anim.busy) return;
    anim.busy = true;
    const index = (anim.index + 1) % anim.count;
    anim.decoder.decode({ frameIndex: index }).then(
      ({ image }) => {
        // 等解碼的期間這個影像可能已經被換掉、釋放了
        if (slot.anim === anim && slot.media.width) {
          const g = slot.media.getContext('2d');
          g.clearRect(0, 0, slot.w, slot.h); // 有透明底的圖，舊的一格要先擦掉
          g.drawImage(image, 0, 0, slot.w, slot.h);
          anim.index = index;
          // 畫面更新得比圖片慢時別讓欠的時間越積越多
          anim.due = Math.max(anim.due + frameTime(image), -0.05);
        }
        image.close();
        anim.busy = false;
      },
      () => {
        anim.dead = true; // 後面的格子壞了：停在最後一格好的
      },
    );
  }

  dispose(slot) {
    if (!slot) return;
    slot.ready = false;
    if (slot.anim) {
      try {
        slot.anim.decoder.close();
      } catch {}
      slot.anim = null;
    }
    if (slot.kind === 'video' && slot.media) {
      slot.media.pause();
      slot.media.removeAttribute('src');
      slot.media.load();
    } else if (slot.media) {
      slot.media.width = slot.media.height = 0; // 立刻釋放畫布佔的記憶體
    }
    if (slot.url) URL.revokeObjectURL(slot.url);
    slot.url = null;
  }

  // 沒在畫這個模式時（切到別的模式、停止來源）把影片停下來
  suspend() {
    this.live = false;
    for (const slot of [this.cur, this.old]) if (slot?.kind === 'video') slot.media.pause();
  }

  // ── 每一格：決定要不要換下一個 ────────────────────
  update(dt, onBeat) {
    if (!this.live) {
      this.live = true;
      if (this.cur?.kind === 'video') this.cur.media.play().catch(() => {});
    }
    this.pulse *= Math.exp(-dt * 7);
    this.glitch = Math.max(0, this.glitch - dt);
    if (onBeat) {
      this.pulse = 1;
      if (this.opts.react === 2 && Math.random() < 0.3) this.glitch = 0.11;
    }

    for (const slot of [this.cur, this.old]) if (slot?.anim) this.animate(slot, dt);

    if (this.trans) {
      this.trans.t += dt;
      if (this.trans.t >= this.trans.dur) {
        this.dispose(this.old);
        this.old = this.trans = null;
      }
    }
    if (!this.items.length) return;

    // 還沒有下一個就先去讀。只有一個檔案時不用換，也就不用讀。
    if (!this.next && (this.items.length > 1 || !this.cur)) this.load((this.pos + 1) % this.order.length);

    if (!this.cur) {
      if (this.next?.ready) this.go('fade');
      return;
    }
    this.elapsed += dt;
    this.cur.age = this.elapsed; // 離場時沿用最後的推近程度，才不會跳一下
    if (this.items.length < 2 || this.trans) return;

    const video = this.cur.kind === 'video' ? this.cur.media : null;
    const whole = video && this.opts.video === 'full' && Number.isFinite(video.duration);
    const ended = Boolean(video && (video.ended || video.error));
    // 播到完的影片在快結束時開始等重拍，才不會停在最後一格；很短的影片就等得更晚一點
    const lead = whole ? Math.min(1, video.duration * 0.2) : 0;
    const due = whole ? video.duration - video.currentTime < lead || ended : this.elapsed >= this.opts.every;
    if (due || this.forced) this.waited += dt;
    if ((this.forced || ended || (due && (onBeat || this.waited > BEAT_WAIT))) && this.next?.ready) this.go();
  }

  go(type) {
    const pick = type ?? (this.opts.transition === 'random' ? ['fade', 'flash', 'zoom', 'slide'][Math.floor(Math.random() * 4)] : this.opts.transition);
    this.dispose(this.old);
    this.old = this.cur;
    this.cur = this.next;
    this.next = null;
    this.pos = this.cur.pos;
    this.elapsed = this.waited = 0;
    this.forced = false;
    this.trans = { type: pick, t: 0, dur: TRANSITIONS[pick] ?? 0, dir: Math.random() < 0.5 ? 1 : -1 };
    if (!this.trans.dur) {
      this.dispose(this.old);
      this.old = this.trans = null;
    }
    if (this.old?.kind === 'video') this.old.media.loop = true; // 離場途中別停在最後一格
    if (this.cur.kind === 'video') this.cur.media.play().catch(() => {});
    this.onChange();
  }

  // ── 繪圖 ──────────────────────────────────────────
  // back：MilkDrop 當底時傳入它的畫布，否則 null
  draw(g, w, h, { dt, data, palette, back }) {
    const { opts } = this;
    const react = opts.react;
    const pulse = react ? this.pulse : 0;

    // 低頻的能量，底圖的明暗跟著它起伏
    const top = Math.max(2, Math.round((160 / (data.sampleRate / 2)) * data.freq.length));
    let low = 0;
    for (let i = 1; i <= top; i++) low += data.freq[i];
    low /= top * 255;
    this.bass += (low - this.bass) * Math.min(1, dt * 10);

    g.save();
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.shadowBlur = 0;
    g.fillStyle = BG;
    g.fillRect(0, 0, w, h);

    const trans = this.trans;
    const p = trans ? clamp(trans.t / trans.dur, 0, 1) : 1;
    // 轉場時兩邊各自的透明度、縮放、位移
    const from = { alpha: 1, scale: 1, x: 0 };
    const to = { alpha: 1, scale: 1, x: 0 };
    if (trans?.type === 'fade') {
      from.alpha = 1 - easeInOut(p);
      to.alpha = easeInOut(p);
    } else if (trans?.type === 'flash') {
      from.alpha = p < 0.5 ? 1 : 0;
      to.alpha = p < 0.5 ? 0 : 1;
    } else if (trans?.type === 'zoom') {
      from.alpha = 1 - easeOut(p);
      from.scale = 1 - 0.08 * easeOut(p);
      to.alpha = easeOut(p);
      to.scale = 1.32 - 0.32 * easeOut(p);
    } else if (trans?.type === 'slide') {
      from.x = -easeInOut(p) * w * trans.dir;
      to.x = (1 - easeInOut(p)) * w * trans.dir;
    }

    // 強反應時整個畫面跟著重拍晃一下
    if (react === 2 && pulse > 0.05) g.translate((Math.random() - 0.5) * pulse * w * 0.012, (Math.random() - 0.5) * pulse * h * 0.012);

    // 底層。主體填滿畫面時底層看不到，就不畫了。
    if (back) {
      const fit = Math.max(w / back.width, h / back.height) * 1.02; // 略大一點，晃動時邊緣才不會露底
      g.drawImage(back, (w - back.width * fit) / 2, (h - back.height * fit) / 2, back.width * fit, back.height * fit);
      g.fillStyle = `rgba(0,0,0,${opts.fit === 'cover' ? 0 : 0.18})`;
      g.fillRect(0, 0, w, h);
    } else if (opts.back !== 'black' && opts.fit !== 'cover') {
      // 模糊的同一張圖。選了 MilkDrop 但這台裝置跑不動時也退回這個。
      if (this.old && trans) this.drawBack(g, w, h, this.old, trans.type === 'slide' ? 1 - p : from.alpha, dt);
      if (this.cur) this.drawBack(g, w, h, this.cur, this.old && trans ? (trans.type === 'slide' ? p : to.alpha) : 1, dt);
    }

    if (this.old && trans) this.drawMain(g, w, h, this.old, from, 0, Boolean(back) || opts.back !== 'black');
    if (this.cur) this.drawMain(g, w, h, this.cur, to, pulse, Boolean(back) || opts.back !== 'black');
    g.restore();

    if (!this.cur) this.drawHint(g, w, h);

    // 節拍反應：色版錯位、橫條錯位、白閃
    if (react === 2 && pulse > 0.18) this.splitChannels(g, w, h, pulse);
    if (react === 2 && this.glitch > 0) this.slices(g, w, h);
    const flash = (trans?.type === 'flash' ? Math.sin(Math.PI * p) ** 2 * 0.92 : 0) + (react && pulse > 0.55 ? (pulse - 0.55) * (react === 2 ? 0.32 : 0.16) : 0);
    if (flash > 0.004) {
      g.fillStyle = `rgba(255,255,255,${Math.min(1, flash)})`;
      g.fillRect(0, 0, w, h);
    }

    if (opts.overlay === 'bars') this.overlayBars(g, w, h, data, palette, dt);
    else if (opts.overlay === 'scope') this.overlayScope(g, w, h, data, palette);
  }

  drawBack(g, w, h, slot, alpha, dt) {
    if (alpha <= 0.004 || !slot.ready) return;
    // 影片和動態圖片的底圖要跟著畫面更新；每三格更新一次就夠了
    if ((slot.kind === 'video' || slot.anim) && slot.frame++ % 3 === 0) drawBlur(slot.blur, slot.media, slot.w, slot.h);
    slot.drift += dt * 0.12;
    const fit = Math.max(w / slot.blur.width, h / slot.blur.height) * (1.14 + this.bass * 0.06);
    const bw = slot.blur.width * fit;
    const bh = slot.blur.height * fit;
    g.globalAlpha = alpha;
    g.imageSmoothingQuality = 'high';
    g.drawImage(slot.blur, (w - bw) / 2 + Math.cos(slot.drift) * w * 0.012, (h - bh) / 2 + Math.sin(slot.drift * 0.8) * h * 0.012, bw, bh);
    // 壓暗，讓主體浮出來；低音大的時候亮一點
    g.fillStyle = `rgba(4,6,6,${clamp(0.56 - this.bass * 0.3, 0.2, 0.6)})`;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
  }

  drawMain(g, w, h, slot, { alpha, scale, x }, pulse, shadow) {
    if (alpha <= 0.004 || !slot.ready) return;
    const cover = this.opts.fit === 'cover';
    const fit = cover ? Math.max(w / slot.w, h / slot.h) : Math.min(w / slot.w, h / slot.h);
    // 顯示期間慢慢推近，重拍時再多放大一點點
    const zoom = scale * (1 + Math.min(0.06, (slot.age ?? 0) * 0.005) + pulse * (this.opts.react === 2 ? 0.035 : 0.018)) * (cover ? 1.02 : 0.92);
    const dw = slot.w * fit * zoom;
    const dh = slot.h * fit * zoom;
    const dx = (w - dw) / 2 + x;
    const dy = (h - dh) / 2;
    g.globalAlpha = alpha;
    if (!cover && shadow) {
      // 主體沒填滿畫面時，底下墊一圈陰影把它和底層分開
      g.shadowColor = 'rgba(0,0,0,0.6)';
      g.shadowBlur = Math.max(w, h) * 0.035;
      g.fillStyle = '#000';
      g.fillRect(dx, dy, dw, dh);
      g.shadowBlur = 0;
    }
    g.imageSmoothingQuality = 'high';
    g.drawImage(slot.media, dx, dy, dw, dh);
    g.globalAlpha = 1;
  }

  drawHint(g, w, h) {
    const size = clamp(w * 0.022, 14, 26);
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(217,245,238,0.86)';
    g.font = `600 ${size}px "Chakra Petch", "Microsoft JhengHei UI", "PingFang TC", sans-serif`;
    g.fillText(this.items.length ? '讀取影像中…' : '把照片或影片拖進來', w / 2, h * 0.44);
    if (!this.items.length) {
      g.fillStyle = 'rgba(200,240,230,0.56)';
      g.font = `400 ${size * 0.62}px "Chakra Petch", "Microsoft JhengHei UI", "PingFang TC", sans-serif`;
      g.fillText('或按 P 開啟影像設定，選擇檔案或資料夾', w / 2, h * 0.44 + size * 1.5);
    }
    g.restore();
  }

  // 把畫面拆成紅色與青色兩份，各往一邊錯開再疊回去
  splitChannels(g, w, h, pulse) {
    const src = g.canvas;
    const scale = Math.min(1, 1280 / src.width);
    const sw = Math.round(src.width * scale);
    const sh = Math.round(src.height * scale);
    const tints = ['#ff0000', '#00ffff'];
    this.scratch.forEach((canvas, i) => {
      if (canvas.width !== sw || canvas.height !== sh) {
        canvas.width = sw;
        canvas.height = sh;
      }
      const s = canvas.getContext('2d');
      s.globalCompositeOperation = 'copy';
      s.drawImage(src, 0, 0, sw, sh);
      s.globalCompositeOperation = 'multiply';
      s.fillStyle = tints[i];
      s.fillRect(0, 0, sw, sh);
    });
    const shift = pulse * w * 0.009;
    g.save();
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    g.drawImage(this.scratch[0], -shift, 0, w, h);
    g.drawImage(this.scratch[1], shift, 0, w, h);
    g.restore();
  }

  // 幾條橫帶往左右錯開，像訊號不良
  slices(g, w, h) {
    const src = g.canvas;
    const ky = src.height / h;
    for (let i = 0; i < 5; i++) {
      const y = Math.random() * h * 0.92;
      const band = h * (0.015 + Math.random() * 0.06);
      const shift = (Math.random() - 0.5) * w * 0.07;
      g.drawImage(src, 0, Math.round(y * ky), src.width, Math.max(1, Math.round(band * ky)), shift, y, w, band);
    }
  }

  // 疊在下緣的頻譜
  overlayBars(g, w, h, data, pal, dt) {
    const n = this.bars.length;
    const nyq = data.sampleRate / 2;
    const bins = data.freq.length;
    const ratio = Math.min(16000, nyq) / 40;
    const left = w * 0.05;
    const pitch = (w * 0.9) / n;
    const bw = pitch * 0.62;
    const base = h * 0.95;
    const maxH = h * 0.2;
    const shade = g.createLinearGradient(0, base - maxH * 1.5, 0, h);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = shade;
    g.fillRect(0, base - maxH * 1.5, w, h - (base - maxH * 1.5));
    g.fillStyle = css(pal[0], 0.9);
    for (let i = 0; i < n; i++) {
      const p0 = ((40 * ratio ** (i / n)) / nyq) * bins;
      const p1 = ((40 * ratio ** ((i + 1) / n)) / nyq) * bins;
      let m = 0;
      for (let b = Math.floor(p0); b <= Math.min(bins - 1, Math.ceil(p1)); b++) if (data.freq[b] > m) m = data.freq[b];
      const v = Math.min(1, (m / 255) ** 1.4 * (1 + (i / n) * 0.4));
      this.bars[i] = v > this.bars[i] ? v : Math.max(v, this.bars[i] - dt * 1.4);
      const bh = Math.max(2, this.bars[i] * maxH);
      g.fillRect(left + i * pitch + (pitch - bw) / 2, base - bh, bw, bh);
    }
  }

  // 橫貫畫面下方的波形
  overlayScope(g, w, h, data, pal) {
    const wave = data.wave;
    const view = Math.min(1200, wave.length >> 1);
    let start = 0;
    for (let i = 1; i < wave.length - view; i++) {
      if (wave[i - 1] < 128 && wave[i] >= 128) {
        start = i;
        break;
      }
    }
    const cy = h * 0.84;
    const amp = h * 0.11;
    g.save();
    g.beginPath();
    for (let i = 0; i < view; i++) {
      const x = (i / (view - 1)) * w;
      const y = cy - ((wave[start + i] - 128) / 128) * amp;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = 5;
    g.stroke();
    g.shadowColor = css(pal[0], 1);
    g.shadowBlur = 14;
    g.strokeStyle = css(pal[0], 0.95);
    g.lineWidth = 2.2;
    g.stroke();
    g.restore();
  }
}
