// Phosphor：把聲音畫成畫面。聲音來自擷取電腦正在播的聲音、自己電腦上的音檔或影片檔、麥克風，或內建的示範訊號。
// 全部在瀏覽器裡完成：不連任何外部服務，聲音不存檔、不上傳。
import { Bars, Scope, DEFAULT_PALETTE } from './visuals.js';
import { Reel, isImageFile, isVideoFile, isAudioFile } from './media.js';

const $ = (sel) => document.querySelector(sel);
const el = {
  gl: $('#gl'),
  c2d: $('#c2d'),
  stage: $('#stage'),
  hud: $('#hud'),
  info: $('#info'),
  hudMenu: $('#hudMenu'),
  timer: $('#timer'),
  timerMenu: $('#timerMenu'),
  timerLen: $('#timerLen'),
  timerMins: $('#timerMins'),
  timerRead: $('#timerRead'),
  timerGo: $('#timerGo'),
  timerReset: $('#timerReset'),
  timerEnd: $('#timerEnd'),
  timerChime: $('#timerChime'),
  sleepTrack: $('#sleepTrack'),
  sleepRead: $('#sleepRead'),
  sleepMore: $('#sleepMore'),
  sleepOff: $('#sleepOff'),
  sleepHint: $('#sleepHint'),
  about: $('#about'),
  help: $('#help'),
  backupNote: $('#backupNote'),
  importFile: $('#importFile'),
  queueFind: $('#queueFind'),
  queueSearch: $('#queueSearch'),
  queueDir: $('#queueDir'),
  reelPanel: $('#reelPanel'),
  reelCount: $('#reelCount'),
  reelOpts: $('#reelOpts'),
  reelFiles: $('#reelFiles'),
  reelDir: $('#reelDir'),
  reelClear: $('#reelClear'),
  dropzones: $('#dropzones'),
  presetGroup: $('.grp.preset'),
  presetPrev: $('#presetPrev'),
  presetNext: $('#presetNext'),
  deck: $('#deck'),
  ratio: $('#ratio'),
  ratioMenu: $('#ratioMenu'),
  outbar: $('#outbar'),
  pip: $('#pip'),
  rec: $('#rec'),
  recTime: $('#recTime'),
  title: $('#title'),
  titleText: $('#titleText'),
  sub: $('#sub'),
  meter: $('#meter'),
  progress: $('#progress'),
  seek: $('#seek'),
  prev: $('#prev'),
  toggle: $('#toggle'),
  toggleIcon: $('#toggleIcon'),
  next: $('#next'),
  queue: $('#queue'),
  queuePanel: $('#queuePanel'),
  queueList: $('#queueList'),
  queueCount: $('#queueCount'),
  vol: $('#vol'),
  volPop: $('#volPop'),
  volRange: $('#volRange'),
  volValue: $('#volValue'),
  pname: $('#pname'),
  presetLock: $('#presetLock'),
  presetMenu: $('#presetMenu'),
  presetFav: $('#presetFav'),
  presetBlock: $('#presetBlock'),
  presetClear: $('#presetClear'),
  pickCount: $('#pickCount'),
  blockCount: $('#blockCount'),
  presetTabs: $('#presetTabs'),
  presetHint: $('#presetHint'),
  presetCycle: $('#presetCycle'),
  presetBeat: $('#presetBeat'),
  cycleLabel: $('#cycleLabel'),
  favCount: $('#favCount'),
  presets: $('#presets'),
  presetSearch: $('#presetSearch'),
  presetList: $('#presetList'),
  presetCount: $('#presetCount'),
  toast: $('#toast'),
  file: $('#file'),
  player: $('#player'),
};
const g = el.c2d.getContext('2d');

// 設定只存在這個瀏覽器裡。有些環境不給用 localStorage，那就當作沒有記憶，功能照常。
const store = {
  get(key) {
    try {
      return localStorage.getItem(`phosphor.${key}`);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`phosphor.${key}`, value);
    } catch {}
  },
  remove(key) {
    try {
      localStorage.removeItem(`phosphor.${key}`);
    } catch {}
  },
};

const MODES = ['milkdrop', 'bars', 'scope', 'media'];
// 畫面比例。「視窗」是填滿整個視窗；其他是固定的輸出大小，畫面縮放後置中顯示。
const ASPECTS = {
  window: { label: '視窗', hint: '填滿視窗' },
  '16:9': { label: '16:9', hint: '橫式 1920×1080', w: 1920, h: 1080 },
  '9:16': { label: '9:16', hint: '直式 1080×1920', w: 1080, h: 1920 },
  '1:1': { label: '1:1', hint: '方形 1080×1080', w: 1080, h: 1080 },
  '4:3': { label: '4:3', hint: '1440×1080', w: 1440, h: 1080 },
};
const state = {
  aspect: store.get('aspect') in ASPECTS ? store.get('aspect') : 'window',
  mode: MODES.includes(store.get('mode')) ? store.get('mode') : 'milkdrop',
  source: null, // { kind, label }
  palette: DEFAULT_PALETTE,
};

// ── 提示訊息 ────────────────────────────────────────
let toastTimer;
function toast(message, ms = 5000) {
  el.toast.textContent = message;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
}

// ── 音訊 ────────────────────────────────────────────
// 所有來源都接到 tap，經過 level（自動增益）後分給自己的 analyser 與 MilkDrop。
// 這條線不接喇叭；音檔另外有一條線直接接到喇叭。
// 音量只作用在往喇叭的那條線（out），所以調小聲或靜音都不影響特效。
const audio = { ctx: null, tap: null, level: null, analyser: null, freq: null, wave: null, pulse: null, bass: null, stop: null, fileNode: null, out: null };

// 有些音檔本身錄得很小聲，送進分析器的訊號太弱，特效就沒力。
// 這裡追蹤最近幾秒的峰值，把它拉回固定的高度。只放大、不壓低。
const agc = { env: 0, gain: 1 };

function resetLevel() {
  agc.env = 0;
  agc.gain = 1;
  audio.level?.gain.setValueAtTime(1, audio.ctx.currentTime);
}

function autoLevel(wave, dt) {
  let peak = 0;
  for (let i = 0; i < wave.length; i += 2) {
    const v = Math.abs(wave[i] - 128);
    if (v > peak) peak = v;
  }
  const raw = peak / 128 / agc.gain; // 放大前的峰值
  agc.env = Math.max(raw, agc.env * Math.exp(-dt / 4));
  if (agc.env < 0.004) return; // 幾乎沒聲音（例如暫停）時維持現狀，不去放大底噪
  const want = Math.min(12, Math.max(1, 0.7 / agc.env));
  // 訊號突然變大時要快點降下來，否則會頂到上限失真；變小時慢慢升就好
  agc.gain += (want - agc.gain) * Math.min(1, dt * (want < agc.gain ? 6 : 1.2));
  audio.level.gain.setTargetAtTime(agc.gain, audio.ctx.currentTime, 0.05);
}

// 要在使用者點擊的當下呼叫，之後才不會被自動播放政策擋住。
function ensureAudio() {
  if (audio.ctx) {
    audio.ctx.resume().catch(() => {});
    return;
  }
  const ctx = new AudioContext();
  const tap = ctx.createGain();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0.74;
  analyser.minDecibels = -88;
  analyser.maxDecibels = -16;
  const level = ctx.createGain();
  const mute = ctx.createGain();
  mute.gain.value = 0;
  // 重拍偵測另外用一個不做平滑的分析器：畫面用的那個為了好看把變化抹平了，看不出鼓點
  const pulse = ctx.createAnalyser();
  pulse.fftSize = 2048;
  pulse.smoothingTimeConstant = 0;
  tap.connect(level);
  level.connect(analyser);
  level.connect(pulse);
  analyser.connect(mute);
  pulse.connect(mute);
  mute.connect(ctx.destination); // 靜音接到輸出，確保整條線路會被持續運算
  Object.assign(audio, {
    ctx,
    tap,
    level,
    analyser,
    freq: new Uint8Array(analyser.frequencyBinCount),
    wave: new Uint8Array(analyser.fftSize),
    pulse,
    bass: new Float32Array(pulse.frequencyBinCount),
  });
}

function setSource(kind, label, stop, detail = '') {
  if (state.source?.kind !== kind) stopRec(); // 換了來源，錄到一半的影片先存檔
  resetLevel();
  beat.reset();
  audio.stop = stop;
  state.source = { kind, label, detail };
  document.body.dataset.source = kind;
  renderReadout();
  resize();
  syncAwake();
  wake();
}

function stopSource() {
  stopRec();
  if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  audio.stop?.();
  audio.stop = null;
  state.source = null;
  delete document.body.dataset.source;
  scope.reset();
  closeVolume();
  renderReadout();
  resize();
  syncAwake();
  wake();
}

// ── 保持螢幕開啟 ────────────────────────────────────
// 用擷取或麥克風時，這一頁自己沒有在播放任何東西，放著當背景畫面一陣子後螢幕會被系統關掉。
// 有聲音來源在跑的時候請瀏覽器保持螢幕開啟；停止、暫停或切到別的分頁就放手。
// 不支援或被拒絕都沒關係，只是回到系統原本的行為。
const awake = { lock: null, pending: false };

async function syncAwake() {
  const paused = state.source?.kind === 'file' && el.player.paused;
  const want = Boolean(state.source) && !paused && document.visibilityState === 'visible';
  if (!want) {
    awake.lock?.release().catch(() => {});
    awake.lock = null;
    return;
  }
  if (awake.lock || awake.pending || !navigator.wakeLock) return;
  awake.pending = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    // 切到別的分頁時瀏覽器會自己釋放，回來時再要一次
    lock.addEventListener('release', () => {
      if (awake.lock === lock) awake.lock = null;
    });
    awake.lock = lock;
  } catch {}
  awake.pending = false;
  syncAwake(); // 等待期間狀態可能又變了
}
document.addEventListener('visibilitychange', syncAwake);

// ── 擷取系統或分頁音訊 ──────────────────────────────
// 聲音留在原本的地方播，這裡只即時讀取來畫圖：不存檔、不轉播、不送到喇叭。
// 有些環境（被嵌在別的網頁裡、公司政策關閉螢幕分享）瀏覽器會直接拒絕，連詢問視窗都不會出現。
// 這裡不預先猜測：每次按下都真的去問，被拒絕了才在選項上標示原因，而且之後仍然可以再按。
const CAPTURE_STATUS = {
  unsupported: ['瀏覽器不支援', '這個瀏覽器或開啟方式不支援擷取音訊，請改用電腦版的 Chrome 或 Edge。'],
  blocked: ['剛才被拒絕', '瀏覽器沒有詢問就直接拒絕了擷取。可能是瀏覽器或公司的設定不允許分享螢幕，或這一頁被嵌在別的網頁裡；請直接開啟這一頁後再按一次。'],
};

function markCapture(status) {
  const button = $('[data-source="capture"]');
  const info = CAPTURE_STATUS[status];
  if (!button || !info) return;
  button.dataset.capture = status;
  $('#captureTag').hidden = false;
  $('#captureTag').textContent = info[0];
  $('#captureNote').textContent = info[1];
}

async function useCapture() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    markCapture('unsupported');
    toast(CAPTURE_STATUS.unsupported[1], 9000);
    return;
  }
  ensureAudio();
  let stream;
  const asked = performance.now();
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true, // 瀏覽器規定一定要連畫面一起要，拿到後不使用
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
    });
  } catch (err) {
    if (err.name !== 'NotAllowedError') {
      toast(`無法開始擷取：${err.message}`, 8000);
    } else if (performance.now() - asked < 400) {
      // 使用者自己按取消不會這麼快；瞬間被拒絕代表是環境不允許
      markCapture('blocked');
      toast(`擷取被瀏覽器直接拒絕（${err.message || err.name}）。`, 9000);
    }
    return;
  }
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach((t) => t.stop());
    toast('沒有收到音訊。請重試：選中間的「視窗」，挑正在播音樂的那個視窗，並勾選「分享分頁音訊」。', 10000);
    return;
  }
  stopSource();
  stream.getVideoTracks().forEach((t) => (t.enabled = false));
  const node = audio.ctx.createMediaStreamSource(stream);
  node.connect(audio.tap);
  const stop = () => {
    stream.getTracks().forEach((t) => t.stop());
    node.disconnect();
  };
  // 使用者按下瀏覽器的「停止分享」時回到來源選擇
  stream.getTracks().forEach((t) =>
    t.addEventListener('ended', () => {
      if (audio.stop === stop) {
        stopSource();
        toast('已停止分享音訊。');
      }
    }),
  );
  setSource('capture', '系統／分頁音訊', stop);
}

// ── 麥克風 ──────────────────────────────────────────
// 跟擷取一樣只即時讀取：不存檔、不送到喇叭（接到喇叭會產生回授的嘯叫）。
async function useMic() {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('這個瀏覽器或開啟方式不支援麥克風。', 7000);
    return;
  }
  ensureAudio();
  let stream;
  try {
    // 瀏覽器預設會替通話做降噪與回音消除，音樂會被當成雜訊削掉，所以全部關閉
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    if (err.name === 'NotAllowedError') toast('沒有麥克風的使用權限。請點網址列左邊的圖示，允許這一頁使用麥克風後再試一次。', 9000);
    else if (err.name === 'NotFoundError') toast('找不到麥克風。請確認麥克風已經接上。', 7000);
    else if (err.name === 'NotReadableError') toast('麥克風正被其他程式占用，無法讀取。', 7000);
    else toast(`無法使用麥克風：${err.message}`, 8000);
    return;
  }
  stopSource();
  const node = audio.ctx.createMediaStreamSource(stream);
  node.connect(audio.tap);
  const stop = () => {
    stream.getTracks().forEach((t) => t.stop());
    node.disconnect();
  };
  const [track] = stream.getAudioTracks();
  // 麥克風被拔掉，或使用者從瀏覽器收回權限
  track.addEventListener('ended', () => {
    if (audio.stop === stop) {
      stopSource();
      toast('麥克風已中斷。');
    }
  });
  setSource('mic', '麥克風', stop, track.label);
}

// ── 音檔與影片檔 ────────────────────────────────────
// 一次選多個檔案就依序播放，播完回到第一首；只有一個檔案就單曲循環。
// 影片檔交給同一個 <audio> 播放：瀏覽器只會播出裡面的聲音，畫面不會顯示。
// failed 記下瀏覽器播不了的檔案，播放清單會標出來；adding 表示選檔視窗是從清單的「加入檔案」開的
// repeat 是循環方式；played 與 trail 給隨機播放用：播過哪些（一輪內不重複）、一路播過來的順序（上一首要能回去）
const REPEATS = ['all', 'one', 'shuffle', 'off'];
const tracks = {
  list: [], at: 0, url: null, failures: 0, silentCheck: 0, failed: new Set(), adding: false,
  repeat: REPEATS.includes(store.get('repeat')) ? store.get('repeat') : 'all',
  played: new Set(),
  trail: [],
};
// 有些檔案（尤其是 .mkv）系統不會回報類型，所以副檔名也要認。
// 最後那幾種瀏覽器多半播不了，但要認得才能說明原因，而不是只說「這不是音檔」
const MEDIA_NAME = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|weba|mp4|m4v|mov|webm|mkv|ogv|wma|aiff?|ape|amr|ac3|mka|avi|wmv|flv|3gp)$/i;
// 照路徑排序：從資料夾加進來的檔案，同一個資料夾的才會排在一起。
// 拖進來的資料夾要自己一層層讀，讀到的路徑記在 filePaths；用選檔視窗選的資料夾，瀏覽器會給 webkitRelativePath。
const filePaths = new WeakMap();
const pathOf = (file) => filePaths.get(file) ?? (file.webkitRelativePath || file.name);
const byName = (a, b) => pathOf(a).localeCompare(pathOf(b), undefined, { numeric: true });

// 拖放的內容裡有資料夾時，把裡面所有檔案讀出來；沒有資料夾就照原樣回傳。
// 資料夾的項目要在拖放事件還沒結束時先拿到手，所以這個函式一開始（第一個 await 之前）就得取完。
async function droppedFiles(dataTransfer) {
  const plain = [...(dataTransfer?.files ?? [])];
  const entries = [...(dataTransfer?.items ?? [])].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some((entry) => entry.isDirectory)) return plain;
  const found = [];
  const walk = async (entry) => {
    if (found.length >= 5000) return; // 不小心拖進整顆硬碟時不要沒完沒了
    if (entry.isFile) {
      const file = await new Promise((done) => entry.file(done, () => done(null)));
      if (!file) return;
      filePaths.set(file, entry.fullPath);
      found.push(file);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        // 一次只會給一批，要一直讀到空為止
        const batch = await new Promise((done) => reader.readEntries(done, () => done([])));
        if (!batch.length) break;
        for (const child of batch) await walk(child);
      }
    }
  };
  for (const entry of entries) await walk(entry);
  return found;
}
// 檔案播不了時的下一步：瀏覽器不支援的格式，交給別的播放器播，這一頁改聽系統的聲音
const CANT_PLAY_TIP = '可以改用別的播放器播放，再選「擷取系統或分頁音訊」，畫面一樣會跟著動。';
const isMedia = (file) => /^(audio|video)\//.test(file.type) || MEDIA_NAME.test(file.name);
const trackName = (file) => file.name.replace(/\.[^.]+$/, '');

function useFiles(files) {
  const picked = [...(files ?? [])].filter(isMedia);
  if (!picked.length) {
    if (files?.length) toast('這不是音檔或影片檔。');
    return;
  }
  ensureAudio();
  stopSource();
  if (!audio.fileNode) {
    audio.fileNode = audio.ctx.createMediaElementSource(el.player);
    audio.out = audio.ctx.createGain();
    audio.out.gain.value = vol.value / 100;
    audio.fileNode.connect(audio.out).connect(audio.ctx.destination); // 音檔要自己播出聲音
  }
  audio.fileNode.connect(audio.tap);
  picked.sort(byName);
  tracks.list = picked;
  tracks.failures = 0;
  tracks.failed.clear();
  tracks.played.clear();
  tracks.trail = [];
  setSource('file', trackName(picked[0]), () => {
    el.player.pause();
    el.player.removeAttribute('src');
    el.player.load();
    if (tracks.url) URL.revokeObjectURL(tracks.url);
    tracks.url = null;
    tracks.list = [];
    tracks.failed.clear();
    tracks.played.clear();
    tracks.trail = [];
    audio.fileNode.disconnect(audio.tap);
    closeQueue();
    renderQueue();
  });
  renderQueue();
  playAt(0);
}

// 從播放清單再加入檔案：接在清單後面，正在播的不受影響
function addTracks(files) {
  const picked = [...(files ?? [])].filter(isMedia);
  if (!picked.length) {
    if (files?.length) toast(files.length > 1 ? '裡面沒有音檔或影片檔。' : '這不是音檔或影片檔。');
    return;
  }
  if (state.source?.kind !== 'file') return useFiles(picked);
  tracks.list.push(...picked.sort(byName));
  syncLoop(); // 原本只有一首時是單曲循環，現在有下一首了
  renderQueue();
  renderReadout();
  toast(`加入了 ${picked.length} 個檔案，清單共 ${tracks.list.length} 個。`, 3000);
}

// 單曲循環交給瀏覽器自己重播。清單只有一個檔案時也一樣，除非選的是播完停止。
// 睡眠定時：at 是到點的時間（毫秒，0 表示沒設），track 是「播完這一首就暫停」
const sleep = { at: 0, len: 0, track: false, warned: false, fading: false };

function syncLoop() {
  // 等這一首播完要暫停時不能讓它自己重播，不然永遠等不到「播完」
  el.player.loop = !sleep.track && (tracks.repeat === 'one' || (tracks.list.length === 1 && tracks.repeat !== 'off'));
}

// 隨機播放的下一個：先挑這一輪還沒播過的，都播過了就重新開始一輪；播不了的檔案排到最後才考慮
function shuffleNext() {
  const others = tracks.list.map((_, i) => i).filter((i) => i !== tracks.at);
  let rest = others.filter((i) => !tracks.played.has(tracks.list[i]));
  if (!rest.length) {
    tracks.played.clear();
    rest = others;
  }
  const playable = rest.filter((i) => !tracks.failed.has(tracks.list[i]));
  const from = playable.length ? playable : rest;
  return from.length ? from[Math.floor(Math.random() * from.length)] : tracks.at;
}

// 上一首／下一首。隨機播放時「下一首」是隨機挑的，「上一首」則照剛才播過的順序往回走。
function skip(delta) {
  if (tracks.repeat !== 'shuffle' || tracks.list.length < 2) return playAt(tracks.at + delta);
  if (delta < 0) return playAt(tracks.trail.pop() ?? tracks.at - 1);
  jumpTo(shuffleNext());
}

// 跳到指定的檔案，並記下是從哪一個過來的
function jumpTo(index) {
  tracks.trail.push(tracks.at);
  if (tracks.trail.length > 500) tracks.trail.shift();
  playAt(index);
}

// 一個檔案播完（或播不了）之後接哪一個
function autoNext() {
  if (tracks.repeat === 'off' && tracks.at >= tracks.list.length - 1) {
    // 整份清單播完：回到第一個能播的檔案，停著等
    playAt(Math.max(0, tracks.list.findIndex((file) => !tracks.failed.has(file))), false);
  } else skip(1);
}

function setRepeat(mode) {
  tracks.repeat = mode;
  store.set('repeat', mode);
  syncLoop();
  renderRepeat();
}

function playAt(index, autoplay = true) {
  const count = tracks.list.length;
  if (!count) return;
  tracks.at = ((index % count) + count) % count;
  tracks.played.add(tracks.list[tracks.at]);
  if (tracks.url) URL.revokeObjectURL(tracks.url);
  tracks.url = URL.createObjectURL(tracks.list[tracks.at]);
  el.player.src = tracks.url;
  syncLoop();
  state.source.label = trackName(tracks.list[tracks.at]);
  renderReadout();
  // 自動換到下一首時，開著的清單跟著捲到正在播的那一個
  if (!el.queuePanel.hidden) el.queueList.children[tracks.at]?.scrollIntoView({ block: 'nearest' });
  if (autoplay && !tracks.hold) play();
  tracks.hold = false;
}

async function play() {
  try {
    await audio.ctx.resume();
    await el.player.play();
  } catch (err) {
    // 換下一首時上一個 play() 會被中斷，那不是錯誤；檔案壞掉則由下面的 error 事件處理
    if (err.name === 'NotAllowedError') toast('瀏覽器需要你按一下播放鍵才會出聲。');
  }
}

const togglePlay = () => (el.player.paused ? play() : el.player.pause());

el.player.addEventListener('playing', () => {
  tracks.failures = 0;
  tracks.failed.delete(tracks.list[tracks.at]);
  // 影片檔可能沒有聲音軌，或聲音是瀏覽器不會解的格式：這時不會報錯，只是一片安靜。
  // 播了一小段還是沒有解出任何聲音資料，就說明原因（只有 Chromium 系的瀏覽器查得到）。
  clearTimeout(tracks.silentCheck);
  const src = el.player.currentSrc;
  tracks.silentCheck = setTimeout(() => {
    const p = el.player;
    if (p.currentSrc !== src || p.paused || p.currentTime < 1) return;
    if (p.webkitAudioDecodedByteCount === 0) {
      toast(`「${state.source?.label ?? '這個檔案'}」裡沒有可以播放的聲音，可能是沒有聲音軌，或聲音的格式瀏覽器不支援。${CANT_PLAY_TIP}`, 12000);
    }
  }, 2500);
});
['play', 'pause', 'playing'].forEach((type) => el.player.addEventListener(type, renderReadout));
['play', 'pause'].forEach((type) => el.player.addEventListener(type, syncAwake));
// 單曲循環時不會觸發
el.player.addEventListener('ended', () => {
  if (!sleep.track) return autoNext();
  // 睡眠定時「播完這一首」：換到下一個但不播，之後按播放就從它開始
  tracks.hold = true;
  autoNext();
  tracks.hold = false;
  endSleep();
  toast('這一首播完了，已暫停。');
});
el.player.addEventListener('error', () => {
  if (state.source?.kind !== 'file' || !el.player.getAttribute('src')) return;
  const name = state.source.label;
  tracks.failed.add(tracks.list[tracks.at]);
  // 清單裡還有別的檔案就跳過這一個；全部都不能播就停下來
  if (++tracks.failures < tracks.list.length) {
    toast(`「${name}」無法播放，已跳過。瀏覽器可能不支援這種格式。`, 6000);
    autoNext();
  } else {
    const several = tracks.failures > 1;
    stopSource();
    toast(`${several ? '選的檔案都無法播放' : `「${name}」無法播放`}，可能是瀏覽器不支援的格式。${CANT_PLAY_TIP}`, 12000);
  }
});

// 內建的合成節拍，只送進分析器、不送到喇叭。
function useDemo() {
  ensureAudio();
  stopSource();
  const ctx = audio.ctx;
  const out = ctx.createGain();
  out.gain.value = 0.9;
  out.connect(audio.tap);

  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  const kick = (t) => {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    amp.gain.setValueAtTime(1, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    osc.connect(amp).connect(out);
    osc.start(t);
    osc.stop(t + 0.34);
  };
  const hit = (t, freq, q, dur, vol) => {
    const src = ctx.createBufferSource();
    const band = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    src.buffer = noise;
    band.type = 'bandpass';
    band.frequency.value = freq;
    band.Q.value = q;
    amp.gain.setValueAtTime(vol, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(band).connect(amp).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  };
  const bass = (t, semi) => {
    const osc = ctx.createOscillator();
    const low = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = 55 * 2 ** (semi / 12);
    low.type = 'lowpass';
    low.frequency.setValueAtTime(1800, t);
    low.frequency.exponentialRampToValueAtTime(220, t + 0.16);
    amp.gain.setValueAtTime(0.38, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    osc.connect(low).connect(amp).connect(out);
    osc.start(t);
    osc.stop(t + 0.22);
  };
  const pad = (t, dur) => {
    [0, 7, 15, 22].forEach((semi, i) => {
      const osc = ctx.createOscillator();
      const low = ctx.createBiquadFilter();
      const amp = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = 220 * 2 ** (semi / 12);
      osc.detune.value = (i % 2 ? 1 : -1) * 7;
      low.type = 'lowpass';
      low.frequency.setValueAtTime(400, t);
      low.frequency.linearRampToValueAtTime(2800, t + dur / 2);
      low.frequency.linearRampToValueAtTime(400, t + dur);
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.linearRampToValueAtTime(0.07, t + dur * 0.3);
      amp.gain.linearRampToValueAtTime(0.0001, t + dur);
      osc.connect(low).connect(amp).connect(out);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    });
  };

  const line = [0, 0, 12, 0, 7, 0, 10, 12, 0, 0, 12, 0, 5, 7, 3, 0];
  const sixteenth = 60 / 118 / 4;
  let step = 0;
  let next = ctx.currentTime + 0.08;
  // 一次往後排 1.2 秒：分頁在背景時計時器會變慢，預排多一點才不會斷拍
  const tick = () => {
    while (next < ctx.currentTime + 1.2) {
      const s = step % 16;
      if (s % 4 === 0) kick(next);
      if (s % 4 === 2) hit(next, 9000, 1.2, 0.05, 0.3);
      if (s === 4 || s === 12) hit(next, 1900, 0.8, 0.16, 0.5);
      bass(next, line[s]);
      if (step % 32 === 0) pad(next, sixteenth * 32);
      step++;
      next += sixteenth;
    }
  };
  tick();
  const timer = setInterval(tick, 200);
  setSource('demo', '示範訊號（無聲）', () => {
    clearInterval(timer);
    out.disconnect();
  });
}

// ── 畫面 ────────────────────────────────────────────
const bars = new Bars();
const scope = new Scope();

// 影像模式：照片與影片跟著重拍輪播。每一列設定：[鍵, 標題, [[值, 顯示文字], …]]
const REEL_OPTS = [
  ['every', '每段至少', [[4, '4 秒'], [8, '8 秒'], [15, '15 秒'], [30, '30 秒']]],
  ['video', '影片', [['clip', '取一段'], ['full', '播到完']]],
  ['transition', '轉場', [['random', '隨機'], ['fade', '淡化'], ['flash', '白閃'], ['zoom', '縮放'], ['slide', '滑動'], ['cut', '硬切']]],
  ['fit', '顯示', [['contain', '完整'], ['cover', '填滿']]],
  ['back', '底層', [['blur', '模糊'], ['milkdrop', 'MilkDrop'], ['black', '純黑']]],
  ['react', '節拍反應', [[0, '關'], [1, '輕'], [2, '強']]],
  ['overlay', '疊加', [['none', '無'], ['bars', '頻譜'], ['scope', '波形']]],
  ['order', '順序', [['shuffle', '隨機'], ['name', '檔名']]],
];
const reel = new Reel();
try {
  const saved = JSON.parse(store.get('reel') || '{}');
  for (const [key, , choices] of REEL_OPTS) if (choices.some(([value]) => value === saved[key])) reel.opts[key] = saved[key];
} catch {}
const view = { w: 0, h: 0 };

// 目前套用的固定畫面大小；填滿視窗時是 null。還沒選來源時一律填滿，來源選單才不會被框住。
const frameSpec = () => (state.source && ASPECTS[state.aspect].w ? ASPECTS[state.aspect] : null);

// MilkDrop 的運算量跟解析度成正比，長邊最多算到 1920，再由 CSS 拉滿。
function milkdropSize() {
  const spec = frameSpec();
  if (spec) return [spec.w, spec.h];
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const scale = Math.min(1, 1920 / (Math.max(view.w, view.h) * dpr));
  return [Math.max(2, Math.round(view.w * dpr * scale)), Math.max(2, Math.round(view.h * dpr * scale))];
}

// 特效清單與提示訊息靠這個高度避開面板。窄畫面時面板在選好來源前是收起來的，所以來源一變就要重量。
function syncDeckHeight() {
  document.documentElement.style.setProperty('--deck-h', `${el.deck.offsetHeight}px`);
}

function resize() {
  const spec = frameSpec();
  if (spec) {
    // 固定比例：畫布就是輸出的大小，舞台縮到視窗放得下並置中，所見即所得
    const fit = Math.min(innerWidth / spec.w, innerHeight / spec.h);
    view.w = Math.max(2, Math.round(spec.w * fit));
    view.h = Math.max(2, Math.round(spec.h * fit));
    el.c2d.width = spec.w;
    el.c2d.height = spec.h;
    Object.assign(el.stage.style, {
      inset: 'auto',
      left: `${Math.round((innerWidth - view.w) / 2)}px`,
      top: `${Math.round((innerHeight - view.h) / 2)}px`,
      width: `${view.w}px`,
      height: `${view.h}px`,
    });
  } else {
    view.w = innerWidth;
    view.h = innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    el.c2d.width = Math.round(view.w * dpr);
    el.c2d.height = Math.round(view.h * dpr);
    el.stage.removeAttribute('style');
  }
  document.body.classList.toggle('framed', Boolean(spec));
  // 頻譜與波形用畫面上的大小當座標來畫，再整張放大到畫布的實際像素
  g.setTransform(el.c2d.width / view.w, 0, 0, el.c2d.height / view.h, 0, 0);
  // 資訊層跟著用同樣的大小與座標；改畫布大小會清空內容，所以要它下一格重畫
  el.hud.width = el.c2d.width;
  el.hud.height = el.c2d.height;
  hud.g.setTransform(el.hud.width / view.w, 0, 0, el.hud.height / view.h, 0, 0);
  hud.key = null;
  scope.reset();
  syncDeckHeight();
  if (md.viz) {
    const [w, h] = milkdropSize();
    el.gl.width = w;
    el.gl.height = h;
    md.viz.setRendererSize(w, h);
  }
  fitTitle();
}

// ── MilkDrop（Butterchurn）──────────────────────────
const md = {
  viz: null,
  presets: {},
  keys: [],
  idx: 0,
  since: 0,
  failed: false,
  locked: store.get('lock') === '1',
  scope: ['favs', 'picks'].includes(store.get('scope')) ? store.get('scope') : 'all', // 輪播範圍
};

// 特效清單不依賴音訊，啟動時就先讀進來，選單在選來源之前也能用。
// 上次鎖定的特效會還原；沒鎖定就隨機挑一個開始。
try {
  md.presets = JSON.parse($('#presetData').textContent); // 打包時把所有特效包合併成這一份
  md.keys = Object.keys(md.presets).sort((a, b) => a.localeCompare(b));
  const saved = md.locked ? md.keys.indexOf(store.get('preset')) : -1;
  if (!md.keys.length) throw new Error('特效清單是空的');
  md.idx = saved >= 0 ? saved : Math.floor(Math.random() * md.keys.length);
} catch (err) {
  console.error('讀不到 MilkDrop 特效清單', err);
  md.failed = true;
}

// 三份名單都以特效名稱存在 localStorage；清單裡已經不存在的名稱會被略過。
//   favs    最愛：長期收藏
//   picks   自選：臨時挑幾個出來，只輪播它們，隨時可以清空
//   blocked 封鎖：不想再看到的，任何輪播都會跳過
function savedSet(name) {
  const set = new Set();
  try {
    for (const key of JSON.parse(store.get(name) || '[]')) if (key in md.presets) set.add(key);
  } catch {}
  return set;
}
const favs = savedSet('favs');
const picks = savedSet('picks');
const blocked = savedSet('blocked');
const SCOPE_SETS = { favs, picks, blocked };

// 自動輪播與 ←/→ 會走過的特效：目前分頁的名單扣掉被封鎖的。
// 名單是空的（或「已封鎖」分頁，它只是用來看的）就退回全部；全部都被封鎖時當作沒有封鎖。
function presetPool() {
  const all = md.keys.map((_, i) => i);
  const open = all.filter((i) => !blocked.has(md.keys[i]));
  const chosen = md.scope === 'favs' ? favs : md.scope === 'picks' ? picks : null;
  const pool = chosen ? open.filter((i) => chosen.has(md.keys[i])) : [];
  return pool.length ? pool : open.length ? open : all;
}

function initMilkdrop() {
  if (md.viz) return true;
  if (md.failed) return false;
  try {
    const lib = window.butterchurn?.default ?? window.butterchurn;
    const [w, h] = milkdropSize();
    el.gl.width = w;
    el.gl.height = h;
    md.viz = lib.createVisualizer(audio.ctx, el.gl, { width: w, height: h, pixelRatio: 1, textureRatio: 1 });
    md.viz.connectAudio(audio.level);
    selectPreset(md.idx, 0);
    return true;
  } catch (err) {
    console.error('MilkDrop 初始化失敗', err);
    md.viz = null;
    md.failed = true;
    closePresets();
    el.presetFav.disabled = true;
    el.presetBlock.disabled = true;
    if (state.mode === 'media') {
      toast('這台裝置無法啟用 MilkDrop 特效（需要 WebGL 2），底層改用模糊。', 8000);
    } else {
      el.presetMenu.disabled = true;
      toast('這台裝置無法啟用 MilkDrop 特效（需要 WebGL 2），已改用頻譜模式。', 8000);
      setMode('bars');
    }
    return false;
  }
}

// 切到指定的特效。MilkDrop 還沒啟動時只記下選擇，啟動後會從它開始。
function selectPreset(index, blend = 2.4) {
  if (!md.keys.length) return;
  md.idx = ((index % md.keys.length) + md.keys.length) % md.keys.length;
  const key = md.keys[md.idx];
  store.set('preset', key);
  if (md.viz) {
    md.viz.loadPreset(md.presets[key], blend);
    md.since = performance.now();
  }
  renderPresetLabel();
  markCurrentPreset();
}

// 在輪播範圍內往前或往後一個。目前的特效不在範圍內時，跳到順序上最接近的那個。
function loadPreset(delta, blend) {
  const pool = presetPool();
  if (!pool.length) return;
  const at = pool.indexOf(md.idx);
  let to;
  if (at >= 0) to = pool[(at + delta + pool.length) % pool.length];
  else if (delta > 0) to = pool.find((i) => i > md.idx) ?? pool[0];
  else to = pool.findLast((i) => i < md.idx) ?? pool[pool.length - 1];
  selectPreset(to, blend);
}

function setLock(locked) {
  md.locked = locked;
  md.since = performance.now();
  store.set('lock', locked ? '1' : '0');
  el.presetLock.setAttribute('aria-pressed', String(locked));
  renderCycle();
}

function randomPreset(blend) {
  const others = presetPool().filter((i) => i !== md.idx);
  if (others.length) selectPreset(others[Math.floor(Math.random() * others.length)], blend);
  else md.since = performance.now(); // 範圍內只有目前這一個，不用換
}

// ── 自動切換 ────────────────────────────────────────
// 沒鎖定時，每隔一段時間隨機換一個特效。打開「跟著重拍」後，時間到了會再等下一個重拍才換，
// 並用比較短的過場，看起來像是跟著音樂在切；一直等不到重拍（例如很安靜的段落）就照常換。
const EVERY = [15, 30, 60, 300];
const BEAT_WAIT = 6000;
const savedEvery = Number(store.get('every'));
md.every = EVERY.includes(savedEvery) ? savedEvery : 30;
md.onBeat = store.get('beat') === '1';

// 重拍偵測：低頻（大鼓、貝斯，30–150 Hz）的能量突然比最近一秒的平均高出一截，就算一拍。
// 用實際的功率來比，不用畫面那組 0–255 的對數刻度：那組刻度在大聲時會頂到上限，鼓點和貝斯分不出來。
const beat = {
  avg: 0,
  prev: 0,
  cool: 0,
  reset() {
    this.avg = this.prev = this.cool = 0;
  },
  detect(dt) {
    const bins = audio.bass;
    audio.pulse.getFloatFrequencyData(bins);
    const hz = audio.ctx.sampleRate / audio.pulse.fftSize; // 每一格頻率的寬度
    const from = Math.max(1, Math.round(30 / hz));
    const to = Math.max(from, Math.round(150 / hz));
    let power = 0;
    for (let i = from; i <= to; i++) power += 10 ** (bins[i] / 10); // 分貝換回功率；完全無聲是 -Infinity，換算後是 0
    this.cool -= dt;
    const hit = this.cool <= 0 && power > 1e-4 && power > this.prev * 1.2 && power > this.avg * 1.4;
    if (hit) this.cool = 0.25; // 同一拍不重複算
    this.avg += (power - this.avg) * Math.min(1, dt);
    this.prev = power;
    return hit;
  },
};

function autoSwitch(now, onBeat) {
  if (md.locked) return;
  const late = now - md.since - md.every * 1000;
  if (late < 0) return;
  if (!md.onBeat) randomPreset();
  else if (onBeat) randomPreset(0.9);
  else if (late > BEAT_WAIT) randomPreset();
}

function renderCycle() {
  el.presetCycle.dataset.locked = String(md.locked);
  el.cycleLabel.textContent = md.locked ? '自動切換 · 已鎖定' : '自動切換';
  el.presetCycle.querySelectorAll('[data-every]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.every) === md.every)));
  el.presetBeat.setAttribute('aria-pressed', String(md.onBeat));
}

el.presetCycle.addEventListener('click', (e) => {
  const every = e.target.closest('[data-every]');
  if (every) {
    md.every = Number(every.dataset.every);
    store.set('every', String(md.every));
    // 選間隔就是想讓它自己換：鎖著的話順便解開，並從現在重新計時
    if (md.locked) setLock(false);
    md.since = performance.now();
  } else if (e.target.closest('#presetBeat')) {
    md.onBeat = !md.onBeat;
    store.set('beat', md.onBeat ? '1' : '0');
  }
  renderCycle();
});

function renderPresetLabel() {
  const media = reel.currentName ?? (reel.count ? `${reel.count} 個影像` : '尚未加入影像');
  const text = state.mode === 'media' ? media : state.mode !== 'milkdrop' ? '磷光綠' : md.failed ? '無法使用' : md.keys[md.idx];
  el.pname.textContent = text;
  el.pname.title = text;
}

function setMode(mode) {
  if (mode === 'milkdrop' && md.failed) mode = 'bars';
  state.mode = mode;
  store.set('mode', mode);
  document.body.dataset.mode = mode;
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  scope.reset();
  // 「特效」這一組在影像模式改成控制影像：清單鍵開啟影像設定，左右鍵換上一個／下一個影像
  const media = mode === 'media';
  closePresets();
  closeReel();
  el.presetGroup.dataset.label = media ? '影像' : '特效';
  el.presetMenu.title = media ? '影像設定（P）' : '特效清單（P）';
  el.presetMenu.setAttribute('aria-controls', media ? 'reelPanel' : 'presets');
  el.presetMenu.disabled = md.failed && !media;
  el.presetPrev.title = media ? '上一個影像（←）' : '上一個特效（←）';
  el.presetNext.title = media ? '下一個影像（→）' : '下一個特效（→）';
  renderPresetLabel();
}

// 使用者自己切到影像模式而還沒加入任何影像時，順手打開設定讓他加
function chooseMode(mode) {
  setMode(mode);
  if (state.mode === 'media' && !reel.count && state.source) openReel();
}

// ── 特效選單 ────────────────────────────────────────
const presetItems = []; // { li, button, star, add, key, text }
const ADD_ICON = '<svg viewBox="0 0 24 24"><path class="off" d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/><path class="on" d="M9.6 16.3l-4.2-4.2L4 13.5l5.6 5.6L20.5 8.2l-1.4-1.4z"/></svg>';
const STAR_ICON = '<svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.7 6.3.8-4.6 4.4 1.2 6.2L12 17.1 6.4 20.1l1.2-6.2L3 9.5l6.3-.8z"/></svg>';

function buildPresetList() {
  const frag = document.createDocumentFragment();
  md.keys.forEach((key, index) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pick';
    button.dataset.index = index;
    button.title = key;
    // 名稱慣例是「作者 - 標題」，把作者標成較淡的前綴
    const cut = key.indexOf(' - ');
    if (cut > 0) {
      const by = document.createElement('span');
      by.className = 'by';
      by.textContent = key.slice(0, cut);
      button.append(by, key.slice(cut + 3));
    } else {
      button.textContent = key;
    }
    const star = document.createElement('button');
    star.type = 'button';
    star.className = 'star';
    star.dataset.fav = index;
    star.innerHTML = STAR_ICON;
    star.setAttribute('aria-pressed', String(favs.has(key)));
    star.title = favs.has(key) ? '移出最愛' : '加入最愛';
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'add';
    add.dataset.add = index;
    add.innerHTML = ADD_ICON;
    add.setAttribute('aria-pressed', String(picks.has(key)));
    add.title = picks.has(key) ? '移出自選' : '加入自選（只輪播自選的特效）';
    const unblock = document.createElement('button');
    unblock.type = 'button';
    unblock.className = 'unblock';
    unblock.dataset.unblock = index;
    unblock.textContent = '解除';
    unblock.title = '解除封鎖';
    li.toggleAttribute('data-blocked', blocked.has(key));
    li.append(button, add, star, unblock);
    frag.append(li);
    presetItems.push({ li, button, star, add, key, text: key.toLowerCase() });
  });
  const empty = document.createElement('li');
  empty.className = 'empty';
  empty.hidden = true;
  frag.append(empty);
  el.presetList.append(frag);
  filterPresets();
}

function filterPresets() {
  const words = el.presetSearch.value.toLowerCase().split(/\s+/).filter(Boolean);
  const members = SCOPE_SETS[md.scope]; // 「全部」分頁沒有名單
  let shown = 0;
  for (const item of presetItems) {
    const match = (!members || members.has(item.key)) && words.every((word) => item.text.includes(word));
    item.li.hidden = !match;
    if (match) shown++;
  }
  const empty = el.presetList.querySelector('.empty');
  empty.hidden = shown > 0;
  empty.textContent = members && !members.size ? EMPTY_SCOPE[md.scope] : '找不到符合的特效。';
  const total = members ? members.size : presetItems.length;
  el.presetCount.textContent = words.length ? `${shown} / ${total}` : String(total);
  // 自選可以整份清空、封鎖可以整份解除；其他分頁沒有這顆按鈕
  el.presetClear.hidden = !(md.scope === 'picks' || md.scope === 'blocked') || !members.size;
  el.presetClear.textContent = md.scope === 'blocked' ? '全部解除' : '清空';
}

const EMPTY_SCOPE = {
  favs: '還沒有最愛。點特效右邊的星號，或按 S 把目前的特效加進來。',
  picks: '還沒有自選的特效。到「全部」或「最愛」點特效右邊的 ＋，這一頁就只輪播挑出來的那幾個。',
  blocked: '沒有封鎖的特效。播到不想再看到的特效時，按面板上的封鎖鍵或 X。',
};

function renderFavState() {
  el.favCount.textContent = favs.size;
  el.pickCount.textContent = picks.size;
  el.blockCount.textContent = blocked.size;
  el.presetFav.setAttribute('aria-pressed', String(favs.has(md.keys[md.idx])));
  const isBlocked = blocked.has(md.keys[md.idx]);
  el.presetBlock.setAttribute('aria-pressed', String(isBlocked));
  el.presetBlock.title = isBlocked ? '解除封鎖目前的特效（X）' : '封鎖目前的特效：不再出現在輪播裡，並換下一個（X）';
}

function toggleFav(index, announce = false) {
  const item = presetItems[index];
  if (!item) return;
  const on = !favs.has(item.key);
  if (on) favs.add(item.key);
  else favs.delete(item.key);
  store.set('favs', JSON.stringify([...favs]));
  item.star.setAttribute('aria-pressed', String(on));
  item.star.title = on ? '移出最愛' : '加入最愛';
  renderFavState();
  filterPresets();
  if (announce) toast(on ? `已加入最愛：${item.key}` : `已移出最愛：${item.key}`, 1800);
}

function togglePick(index) {
  const item = presetItems[index];
  if (!item) return;
  const on = !picks.has(item.key);
  if (on) picks.add(item.key);
  else picks.delete(item.key);
  store.set('picks', JSON.stringify([...picks]));
  item.add.setAttribute('aria-pressed', String(on));
  item.add.title = on ? '移出自選' : '加入自選（只輪播自選的特效）';
  renderFavState();
  filterPresets();
}

// 封鎖只影響輪播：被封鎖的特效還是可以從清單點選。
// 封鎖正在播的特效時順便換下一個，不然它還會留在畫面上。
function toggleBlock(index, announce = false) {
  const item = presetItems[index];
  if (!item) return;
  const on = !blocked.has(item.key);
  if (on) blocked.add(item.key);
  else blocked.delete(item.key);
  store.set('blocked', JSON.stringify([...blocked]));
  item.li.toggleAttribute('data-blocked', on);
  renderFavState();
  filterPresets();
  if (announce) toast(on ? `已封鎖：${item.key}。在特效清單的「已封鎖」可以解除。` : `已解除封鎖：${item.key}`, on ? 4000 : 1800);
  if (on && index === md.idx) randomPreset();
}

function clearScope() {
  const members = SCOPE_SETS[md.scope];
  if (md.scope !== 'picks' && md.scope !== 'blocked') return;
  for (const item of presetItems) {
    if (!members.has(item.key)) continue;
    if (md.scope === 'picks') {
      item.add.setAttribute('aria-pressed', 'false');
      item.add.title = '加入自選（只輪播自選的特效）';
    } else item.li.removeAttribute('data-blocked');
  }
  members.clear();
  store.set(md.scope, '[]');
  renderFavState();
  filterPresets();
}

const SCOPE_HINT = {
  all: '點選後會停在那個特效；按鎖頭解除，就恢復自動切換。',
  favs: '停在這一頁時，自動切換與 ← → 只會在最愛之間進行。點選特效一樣會鎖定。',
  picks: '停在這一頁時，自動切換與 ← → 只會在自選的特效之間進行。點選特效一樣會鎖定。',
  blocked: '封鎖的特效不會出現在自動切換和 ← → 裡，但還是可以點選。這一頁只是用來查看與解除。',
};

// 分頁同時決定清單顯示什麼，以及自動輪播與 ←/→ 的範圍。
function setScope(scope) {
  md.scope = scope;
  if (scope !== 'blocked') store.set('scope', scope); // 「已封鎖」只是用來看的，下次開啟不停在這一頁
  el.presets.dataset.scope = scope;
  el.presetTabs.querySelectorAll('[data-scope]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scope === scope)));
  el.presetHint.textContent = SCOPE_HINT[scope];
  filterPresets();
}

function markCurrentPreset() {
  el.presetList.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const current = presetItems[md.idx]?.button;
  if (!current) return;
  current.setAttribute('aria-current', 'true');
  renderFavState();
  if (!el.presets.hidden) current.scrollIntoView({ block: 'nearest' });
}

function openPresets() {
  if (md.failed || !presetItems.length) return;
  closeVolume();
  closeQueue();
  el.presets.hidden = false;
  el.presetMenu.setAttribute('aria-expanded', 'true');
  presetItems[md.idx]?.button.scrollIntoView({ block: 'center' });
  el.presetSearch.focus();
  el.presetSearch.select();
  wake();
}

function closePresets() {
  if (el.presets.hidden) return;
  el.presets.hidden = true;
  el.presetMenu.setAttribute('aria-expanded', 'false');
  wake();
}

const togglePresets = () => (el.presets.hidden ? openPresets() : closePresets());

// ── 影像設定 ────────────────────────────────────────
for (const [key, label, choices] of REEL_OPTS) {
  const row = document.createElement('div');
  row.className = 'cycle';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', label);
  const seg = document.createElement('div');
  seg.className = 'seg';
  for (const [value, text] of choices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', () => {
      reel.set(key, value);
      store.set('reel', JSON.stringify(reel.opts));
      renderReel();
    });
    button.reelChoice = [key, value];
    seg.append(button);
  }
  row.append(Object.assign(document.createElement('span'), { className: 'lbl', textContent: label }), seg);
  el.reelOpts.append(row);
}

function renderReel() {
  el.reelCount.textContent = reel.count ? `${reel.count} 個` : '尚未加入';
  el.reelClear.disabled = !reel.count;
  el.reelOpts.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(reel.opts[b.reelChoice[0]] === b.reelChoice[1])));
}

function openReel() {
  closeVolume();
  closeQueue();
  closeRatio();
  el.reelPanel.hidden = false;
  el.presetMenu.setAttribute('aria-expanded', 'true');
  wake();
}

function closeReel() {
  if (el.reelPanel.hidden) return;
  el.reelPanel.hidden = true;
  el.presetMenu.setAttribute('aria-expanded', 'false');
  wake();
}

// 清單鍵與 P：影像模式開影像設定，其他模式開特效清單
const togglePanel = () => {
  if (state.mode !== 'media') togglePresets();
  else if (el.reelPanel.hidden) openReel();
  else closeReel();
};
// 上一個／下一個：影像模式換影像，MilkDrop 模式換特效
const step = (delta) => (state.mode === 'media' ? reel.skip(delta) : loadPreset(delta));

function addVisuals(files) {
  const list = [...(files ?? [])];
  const added = reel.add(list);
  if (!added) {
    if (list.length) toast('裡面沒有可以播放的照片或影片。', 4000);
    return;
  }
  if (state.mode !== 'media') setMode('media');
  toast(state.source ? `已加入 ${added} 個影像。` : `已加入 ${added} 個影像，選一個聲音來源就會開始播放。`, 4000);
}

reel.onChange = () => {
  renderPresetLabel();
  renderReel();
};
reel.onFail = (name) => toast(`「${name}」無法播放，已跳過。`, 4000);

$('#reelAdd').addEventListener('click', () => el.reelFiles.click());
$('#reelAddDir').addEventListener('click', () => el.reelDir.click());
for (const input of [el.reelFiles, el.reelDir]) {
  input.addEventListener('change', () => {
    addVisuals(input.files);
    input.value = '';
  });
}
el.reelClear.addEventListener('click', () => reel.clear());
addEventListener('mousedown', (e) => {
  if (el.reelPanel.hidden) return;
  if (el.reelPanel.contains(e.target) || el.presetMenu.contains(e.target) || el.pname.contains(e.target)) return;
  closeReel();
});

// 從選單挑的特效會鎖定，否則過一會兒就被自動切換換掉。
function pickPreset(index) {
  if (state.mode !== 'milkdrop') setMode('milkdrop');
  selectPreset(index, 1.2);
  setLock(true);
}

el.presetMenu.addEventListener('click', togglePanel);
el.pname.addEventListener('click', togglePanel);
el.presetSearch.addEventListener('input', filterPresets);
el.presetFav.addEventListener('click', () => toggleFav(md.idx));
el.presetBlock.addEventListener('click', () => toggleBlock(md.idx, true));
el.presetClear.addEventListener('click', clearScope);
el.presetTabs.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-scope]');
  if (tab) setScope(tab.dataset.scope);
});
el.presetList.addEventListener('click', (e) => {
  const star = e.target.closest('button[data-fav]');
  if (star) {
    toggleFav(Number(star.dataset.fav));
    return;
  }
  const add = e.target.closest('button[data-add]');
  if (add) {
    togglePick(Number(add.dataset.add));
    return;
  }
  const unblock = e.target.closest('button[data-unblock]');
  if (unblock) {
    toggleBlock(Number(unblock.dataset.unblock));
    return;
  }
  const button = e.target.closest('button[data-index]');
  if (button) pickPreset(Number(button.dataset.index));
});
el.presets.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closePresets();
    el.presetMenu.focus();
    return;
  }
  const visible = presetItems.filter((item) => !item.li.hidden).map((item) => item.button);
  if (!visible.length) return;
  if (e.key === 'Enter' && e.target === el.presetSearch) {
    pickPreset(Number(visible[0].dataset.index));
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const at = visible.indexOf(document.activeElement);
    let to;
    if (at < 0) {
      // 從搜尋框往下：先落在目前的特效上，沒有就落在第一個
      const current = presetItems[md.idx].button;
      to = e.key === 'ArrowDown' ? (visible.includes(current) ? current : visible[0]) : visible[visible.length - 1];
    } else {
      to = visible[Math.max(0, Math.min(visible.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    }
    to.focus();
  }
});
addEventListener('mousedown', (e) => {
  if (el.presets.hidden) return;
  if (el.presets.contains(e.target) || el.presetMenu.contains(e.target) || el.pname.contains(e.target)) return;
  closePresets();
});

// ── 面板顯示 ────────────────────────────────────────
const METER_SEGMENTS = 28;
for (let i = 0; i < METER_SEGMENTS; i++) {
  const seg = document.createElement('i');
  if (i >= METER_SEGMENTS - 5) seg.className = 'hot';
  el.meter.append(seg);
}
let meterLevel = 0;
let meterLit = 0;
function updateMeter(wave, dt) {
  let sum = 0;
  for (let i = 0; i < wave.length; i += 4) {
    const v = (wave[i] - 128) / 128;
    sum += v * v;
  }
  const target = Math.min(1, Math.sqrt(sum / (wave.length / 4)) * 3.2);
  meterLevel = target > meterLevel ? target : Math.max(target, meterLevel - dt * 1.6);
  const lit = Math.round(meterLevel * METER_SEGMENTS);
  if (lit === meterLit) return;
  const segs = el.meter.children;
  for (let i = Math.min(lit, meterLit); i < Math.max(lit, meterLit); i++) segs[i].classList.toggle('on', i < lit);
  meterLit = lit;
}

function fitTitle() {
  const over = el.titleText.offsetWidth - el.title.clientWidth;
  if (over > 4) {
    el.title.style.setProperty('--shift', `${-over - 8}px`);
    el.title.style.setProperty('--dur', `${Math.max(6, over / 22)}s`);
    el.title.classList.add('scroll');
  } else {
    el.title.classList.remove('scroll');
  }
}

function setTitle(text) {
  if (el.titleText.textContent === text) return;
  el.titleText.textContent = text;
  requestAnimationFrame(fitTitle);
}

const clock = (seconds) => {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function renderReadout() {
  const isFile = state.source?.kind === 'file';
  const several = isFile && tracks.list.length > 1;
  el.toggle.disabled = !isFile;
  el.vol.disabled = !isFile;
  el.prev.disabled = !several;
  el.next.disabled = !several;
  el.queue.disabled = !isFile;
  markQueue();
  syncMediaSession();
  el.seek.hidden = !isFile;
  el.toggleIcon.setAttribute('d', isFile && !el.player.paused ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8z');
  setTitle(state.source ? state.source.label : 'NO SIGNAL');
  if (!state.source) el.sub.textContent = '尚未選擇聲音來源';
  else if (state.source.kind === 'capture') el.sub.textContent = '正在讀取電腦播出的聲音';
  else if (state.source.kind === 'mic') el.sub.textContent = state.source.detail || '正在聽現場的聲音';
  else if (!isFile) el.sub.textContent = '內建的合成節拍';
  subText = null; // 音檔的副標由 updateProgress 接手
  updateProgress();
}

// 進度條與時間每一格畫面都會算，但文字只有變了才寫回去。
let subText = null;
function updateProgress() {
  let ratio = 0;
  if (state.source?.kind === 'file') {
    const { currentTime, duration } = el.player;
    const known = Number.isFinite(duration) && duration > 0;
    if (known) ratio = Math.min(1, currentTime / duration);
    const place = tracks.list.length > 1 ? `第 ${tracks.at + 1} / ${tracks.list.length} 首 · ` : '';
    const text = `${place}${clock(currentTime)}${known ? ` / ${clock(duration)}` : ''}${el.player.paused ? ' · 已暫停' : ''}`;
    if (text !== subText) el.sub.textContent = subText = text;
  }
  el.progress.style.width = `${(ratio * 100).toFixed(2)}%`;
}

// ── 播放清單 ────────────────────────────────────────
// 清單有變（選檔、加入、移除）才重排；只是換了一首或播放狀態變了，只更新標記。
const QUEUE_SEARCH_MIN = 8; // 清單至少這麼長才顯示搜尋列
const RM_ICON = '<svg viewBox="0 0 24 24"><path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6 10.6 12 5 6.4z"/></svg>';

function renderQueue() {
  el.queueList.replaceChildren(
    ...tracks.list.map((file, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = file.name;
      for (const [className, textContent] of [['no', String(i + 1).padStart(2, '0')], ['nm', trackName(file)], ['st', '']]) {
        button.append(Object.assign(document.createElement('span'), { className, textContent }));
      }
      button.addEventListener('click', () => jumpTo(i));
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'rm';
      rm.title = '移出清單';
      rm.setAttribute('aria-label', `把「${trackName(file)}」移出清單`);
      rm.innerHTML = RM_ICON;
      rm.addEventListener('click', () => removeTrack(i));
      const li = document.createElement('li');
      li.append(button, rm);
      return li;
    }),
  );
  filterQueue();
  markQueue();
}

function markQueue() {
  const count = tracks.list.length;
  el.queueCount.textContent = count ? `${tracks.at + 1} / ${count}` : '';
  [...el.queueList.children].forEach((li, i) => {
    const button = li.firstChild;
    const current = i === tracks.at;
    const failed = tracks.failed.has(tracks.list[i]);
    if (current) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
    li.toggleAttribute('data-failed', failed);
    button.lastChild.textContent = failed ? '無法播放' : current ? (el.player.paused ? '已暫停' : '播放中') : '';
  });
}

function filterQueue() {
  const many = tracks.list.length >= QUEUE_SEARCH_MIN;
  el.queueFind.hidden = !many;
  if (!many) el.queueSearch.value = '';
  const words = el.queueSearch.value.toLowerCase().split(/\s+/).filter(Boolean);
  [...el.queueList.children].forEach((li, i) => {
    const name = tracks.list[i].name.toLowerCase();
    li.hidden = !words.every((word) => name.includes(word));
  });
}

// 把一個檔案移出清單。移掉的是正在播的那一個，就接著播原本排在它後面的；最後一個也移掉就回到來源選單。
function removeTrack(index) {
  const file = tracks.list[index];
  if (!file) return;
  if (tracks.list.length === 1) return stopSource();
  const wasCurrent = index === tracks.at;
  const wasPlaying = !el.player.paused;
  tracks.list.splice(index, 1);
  tracks.failed.delete(file);
  tracks.played.delete(file);
  // 隨機播放記的是位置，後面的檔案都往前移了一格
  tracks.trail = tracks.trail.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i));
  if (index < tracks.at) tracks.at--;
  renderQueue();
  if (wasCurrent) playAt(index, wasPlaying);
  else {
    syncLoop();
    renderReadout();
  }
  (el.queueList.children[Math.min(index, tracks.list.length - 1)]?.firstChild)?.focus({ preventScroll: true });
}

function openQueue() {
  if (state.source?.kind !== 'file') return;
  closeVolume();
  closePresets();
  closeReel();
  el.queuePanel.hidden = false;
  el.queue.setAttribute('aria-expanded', 'true');
  const current = el.queueList.children[tracks.at]?.firstChild;
  current?.scrollIntoView({ block: 'center' });
  current?.focus({ preventScroll: true });
  wake();
}

function closeQueue() {
  if (el.queuePanel.hidden) return;
  el.queuePanel.hidden = true;
  el.queue.setAttribute('aria-expanded', 'false');
  wake();
}

function renderRepeat() {
  document.querySelectorAll('[data-repeat]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.repeat === tracks.repeat)));
}
document.querySelectorAll('[data-repeat]').forEach((b) => b.addEventListener('click', () => setRepeat(b.dataset.repeat)));

const toggleQueue = () => (el.queuePanel.hidden ? openQueue() : closeQueue());
el.queue.addEventListener('click', toggleQueue);
$('#queueAdd').addEventListener('click', () => {
  tracks.adding = true;
  el.file.click();
});
$('#queueAddDir').addEventListener('click', () => el.queueDir.click());
el.queueDir.addEventListener('change', () => {
  addTracks(el.queueDir.files);
  el.queueDir.value = '';
});
el.queueSearch.addEventListener('input', filterQueue);

const queueButtons = () => [...el.queueList.querySelectorAll('li:not([hidden]) > button:first-child')];
el.queuePanel.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeQueue();
    el.queue.focus();
    e.stopPropagation();
    return;
  }
  const items = queueButtons();
  if (!items.length) return;
  if (e.target === el.queueSearch) {
    // 搜尋框裡：Enter 播第一個符合的，↓ 進到清單
    if (e.key === 'Enter') items[0].click();
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[0].focus();
    }
    return;
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  // 清單裡用上下鍵在檔案之間移動；在第一個再往上就回到搜尋框
  const at = items.indexOf(document.activeElement);
  if (at < 0) return;
  e.preventDefault();
  e.stopPropagation(); // 不然外層會把上下鍵當成調音量
  if (at === 0 && e.key === 'ArrowUp' && !el.queueFind.hidden) el.queueSearch.focus();
  else items[Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
});
addEventListener('mousedown', (e) => {
  if (el.queuePanel.hidden) return;
  if (el.queuePanel.contains(e.target) || el.queue.contains(e.target)) return;
  closeQueue();
});

// ── 媒體鍵 ──────────────────────────────────────────
// 播放檔案時，把曲名和播放狀態告訴系統：鍵盤上的媒體鍵、系統的媒體浮窗都能控制，頁面在背景時也一樣。
// 其他來源的聲音不是這一頁在播，就不接手。
const mediaKeys = { title: null };
function syncMediaSession() {
  const session = navigator.mediaSession;
  if (!session) return;
  const isFile = state.source?.kind === 'file';
  const several = isFile && tracks.list.length > 1;
  const title = isFile ? `${state.source.label}\n${several ? `${tracks.at + 1}/${tracks.list.length}` : ''}` : null;
  if (title !== mediaKeys.title) {
    mediaKeys.title = title;
    session.metadata = isFile
      ? new MediaMetadata({ title: state.source.label, artist: several ? `第 ${tracks.at + 1} / ${tracks.list.length} 首` : '', album: 'Phosphor' })
      : null;
  }
  session.playbackState = !isFile ? 'none' : el.player.paused ? 'paused' : 'playing';
  const handlers = {
    play: isFile ? () => play() : null,
    pause: isFile ? () => el.player.pause() : null,
    previoustrack: several ? () => skip(-1) : null,
    nexttrack: several ? () => skip(1) : null,
    seekto: isFile ? (d) => Number.isFinite(d.seekTime) && (el.player.currentTime = d.seekTime) : null,
    seekbackward: isFile ? (d) => (el.player.currentTime = Math.max(0, el.player.currentTime - (d.seekOffset || 10))) : null,
    seekforward: isFile ? (d) => (el.player.currentTime = Math.min(el.player.duration || Infinity, el.player.currentTime + (d.seekOffset || 10))) : null,
  };
  for (const [action, handler] of Object.entries(handlers)) {
    try {
      session.setActionHandler(action, handler);
    } catch {} // 有些瀏覽器不認得其中幾個動作
  }
}
// 進度：讓系統的媒體浮窗畫得出進度條
function syncMediaPosition() {
  const { duration, currentTime, playbackRate } = el.player;
  if (state.source?.kind !== 'file' || !Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession?.setPositionState({ duration, playbackRate, position: Math.min(currentTime, duration) });
  } catch {}
}
['durationchange', 'seeked', 'playing', 'pause', 'ratechange'].forEach((type) => el.player.addEventListener(type, syncMediaPosition));

// ── 音量 ────────────────────────────────────────────
// 只調這一頁播出的音量，不影響特效。
const savedVolume = Number(store.get('volume') ?? 80);
const vol = { value: Number.isFinite(savedVolume) ? Math.max(0, Math.min(100, savedVolume)) : 80 };

function setVolume(percent, save = true) {
  vol.value = Math.max(0, Math.min(100, Math.round(percent)));
  audio.out?.gain.setTargetAtTime(vol.value / 100, audio.ctx.currentTime, 0.02);
  el.volRange.value = vol.value;
  el.volValue.textContent = vol.value;
  el.vol.dataset.level = vol.value === 0 ? 'mute' : vol.value < 50 ? 'low' : 'high';
  if (save) store.set('volume', String(vol.value));
}

function openVolume() {
  closePresets();
  closeQueue();
  el.volPop.hidden = false;
  el.vol.setAttribute('aria-expanded', 'true');
  const button = el.vol.getBoundingClientRect();
  const width = el.volPop.offsetWidth;
  el.volPop.style.left = `${Math.max(12, Math.min(innerWidth - width - 12, button.left + button.width / 2 - width / 2))}px`;
  el.volPop.style.bottom = `${innerHeight - button.top + 12}px`;
  el.volRange.focus();
  wake();
}

function closeVolume() {
  if (el.volPop.hidden) return;
  el.volPop.hidden = true;
  el.vol.setAttribute('aria-expanded', 'false');
  wake();
}

// ── 主迴圈 ──────────────────────────────────────────
const idle = { freq: new Uint8Array(2048), wave: new Uint8Array(4096), sampleRate: 48000 };
let last = performance.now();

function loop(now) {
  requestAnimationFrame(loop);
  frame(now);
}

function frame(now) {
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
  last = now;

  let data = idle;
  let mode = 'scope'; // 沒有來源時畫一條帶雜訊的待機線
  let onBeat = false;
  if (state.source) {
    audio.analyser.getByteFrequencyData(audio.freq);
    audio.analyser.getByteTimeDomainData(audio.wave);
    autoLevel(audio.wave, dt);
    data = { freq: audio.freq, wave: audio.wave, sampleRate: audio.ctx.sampleRate };
    mode = state.mode;
    onBeat = beat.detect(dt);
  } else {
    for (let i = 0; i < idle.wave.length; i++) idle.wave[i] = 128 + (Math.random() * 3 - 1.5);
  }

  if (mode === 'milkdrop' && initMilkdrop()) {
    autoSwitch(now, onBeat);
    md.viz.render();
  } else if (mode === 'bars') {
    bars.draw(g, view.w, view.h, data, state.palette, dt);
  } else if (mode === 'scope') {
    scope.draw(g, view.w, view.h, data, state.palette, dt, !state.source);
  } else if (mode === 'media') {
    // 底層選 MilkDrop 時，特效照常算，再把它的畫面墊在影像底下
    let back = null;
    if (reel.opts.back === 'milkdrop' && !md.failed && initMilkdrop()) {
      autoSwitch(now, onBeat);
      md.viz.render();
      back = el.gl;
    }
    reel.update(dt, onBeat);
    reel.draw(g, view.w, view.h, { dt, data, palette: state.palette, back });
  }
  if (mode !== 'media' && reel.live) reel.suspend(); // 沒在播影像時把影片停下來
  const canvas = mode === 'milkdrop' && md.viz ? 'gl' : '2d';
  if (document.body.dataset.view !== canvas) document.body.dataset.view = canvas;
  drawHud();
  // WebGL 的畫面只在剛畫完的這一刻讀得到，所以複製與截圖都要緊接在繪圖之後
  if (out.users || shot.pending) copyFrame();
  if (shot.pending) saveShot();

  updateMeter(data.wave, dt);
  updateProgress();
}

// ── 畫面輸出：浮動小窗、截圖、錄影 ──────────────────
// 畫面分在兩張畫布上（MilkDrop 用 WebGL，頻譜與波形用 2D），所以另外準備一張「輸出」畫布，
// 需要時每一格把正在顯示的那張複製過去。浮動小窗與錄影都從這張畫布取畫面，截圖也是。
const out = { canvas: document.createElement('canvas'), g: null, users: 0, stream: null, lock: null, ticker: null };
out.g = out.canvas.getContext('2d', { alpha: false });
const OUT_MAX = 1920; // 輸出的長邊上限
const even = (n) => Math.max(2, Math.round(n / 2) * 2); // 影片編碼器要偶數的寬高

function copyFrame() {
  const src = document.body.dataset.view === 'gl' ? el.gl : el.c2d;
  // 錄影途中畫面大小不能變，所以錄影時固定用開始那一刻的大小
  const scale = Math.min(1, OUT_MAX / Math.max(src.width, src.height));
  const w = out.lock?.w ?? even(src.width * scale);
  const h = out.lock?.h ?? even(src.height * scale);
  if (out.canvas.width !== w || out.canvas.height !== h) {
    out.canvas.width = w;
    out.canvas.height = h;
  }
  // 視窗比例跟輸出不一樣時（錄影途中改了視窗大小），置中裁切填滿
  const fit = Math.max(w / src.width, h / src.height);
  const dw = src.width * fit;
  const dh = src.height * fit;
  out.g.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
  // 畫面上有顯示資訊（時間、日期、曲名）的話，輸出也要有
  if (hud.shown) {
    const hf = Math.max(w / el.hud.width, h / el.hud.height);
    out.g.drawImage(el.hud, (w - el.hud.width * hf) / 2, (h - el.hud.height * hf) / 2, el.hud.width * hf, el.hud.height * hf);
  }
}

// 分頁切到背景後，瀏覽器會停掉 requestAnimationFrame，小窗和錄影就會定格。
// 有人在用輸出畫布的期間，另外開一個不受這個限制的計時器；主迴圈停了就由它補畫。
function useOut(delta) {
  out.users = Math.max(0, out.users + delta);
  if (out.users && !out.ticker) {
    try {
      const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)'], { type: 'text/javascript' }));
      out.ticker = new Worker(url);
      out.ticker.url = url;
      out.ticker.onmessage = () => {
        const now = performance.now();
        if (now - last > 25) frame(now); // 主迴圈還在跑的話（每 17 毫秒一格）就不用補
      };
    } catch (err) {
      console.warn('背景計時器無法啟動，分頁切到背景時畫面會停住', err);
    }
  } else if (!out.users && out.ticker) {
    out.ticker.terminate();
    URL.revokeObjectURL(out.ticker.url);
    out.ticker = null;
  }
}

function outStream() {
  out.stream ??= out.canvas.captureStream(30);
  return out.stream;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const pad = (n) => String(n).padStart(2, '0');
function stamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// 截圖：記下要拍，等主迴圈畫完下一格再存
const shot = { pending: false };
function takeShot() {
  if (state.source) shot.pending = true;
}
function saveShot() {
  shot.pending = false;
  out.canvas.toBlob((blob) => {
    if (!blob) return toast('截圖失敗。', 3000);
    download(blob, `phosphor-${stamp()}.png`);
    toast('畫面已存成圖片，在瀏覽器的下載資料夾裡。', 3000);
  }, 'image/png');
}

// 浮動小窗（子母畫面）：把輸出畫布當成影片播放，再請瀏覽器把這段影片彈成小視窗
const pip = { video: null, busy: false };
const pipSupported = () => Boolean(document.pictureInPictureEnabled && HTMLVideoElement.prototype.requestPictureInPicture && out.canvas.captureStream);

async function togglePip() {
  if (document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {});
    return;
  }
  if (!state.source || pip.busy) return;
  if (!pipSupported()) return toast('這個瀏覽器不支援浮動小窗，請改用 Chrome 或 Edge。', 5000);
  pip.busy = true;
  useOut(1);
  try {
    if (!pip.video) {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = outStream();
      video.addEventListener('enterpictureinpicture', () => {
        el.pip.setAttribute('aria-pressed', 'true');
        toast('浮動小窗已開啟。這個分頁要留著別關，切到別的分頁或視窗都沒關係。', 5000);
      });
      video.addEventListener('leavepictureinpicture', () => {
        el.pip.setAttribute('aria-pressed', 'false');
        video.pause();
        useOut(-1);
      });
      pip.video = video;
    }
    copyFrame(); // 先送出一格，影片才知道自己的大小
    await pip.video.play();
    if (pip.video.readyState < 1) await new Promise((done) => pip.video.addEventListener('loadedmetadata', done, { once: true }));
    await pip.video.requestPictureInPicture();
  } catch (err) {
    console.warn('浮動小窗開啟失敗', err);
    pip.video?.pause();
    useOut(-1);
    toast('浮動小窗開不起來，這個環境可能不允許。', 4000);
  } finally {
    pip.busy = false;
  }
}

// 錄影：畫面取自輸出畫布，聲音取自所有來源匯入的那個點（tap），兩者一起交給瀏覽器編碼。
// 全程在這台電腦上完成，停止時存成一個檔案下載。示範訊號本來就不出聲，所以只錄畫面。
const rec = { recorder: null, chunks: [], dest: null, startedAt: 0, timer: 0 };
const REC_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
const REC_MAX = 10 * 60 * 1000; // 影片先存在記憶體裡，太長會吃光；到這個長度自動停止存檔

function startRec() {
  if (!state.source || rec.recorder) return;
  const type = window.MediaRecorder && out.canvas.captureStream ? REC_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) : null;
  if (!type) return toast('這個瀏覽器不支援錄影。', 4000);
  useOut(1);
  try {
    out.lock = null;
    copyFrame();
    out.lock = { w: out.canvas.width, h: out.canvas.height };
    const tracks = [...outStream().getVideoTracks()];
    if (state.source.kind !== 'demo') {
      rec.dest = audio.ctx.createMediaStreamDestination();
      audio.tap.connect(rec.dest);
      tracks.push(...rec.dest.stream.getAudioTracks());
    }
    const recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: type, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 192_000 });
    rec.chunks = [];
    recorder.addEventListener('dataavailable', (e) => e.data.size && rec.chunks.push(e.data));
    recorder.addEventListener('stop', finishRec);
    recorder.addEventListener('error', () => stopRec());
    recorder.start(1000);
    rec.recorder = recorder;
  } catch (err) {
    console.warn('錄影無法開始', err);
    releaseRec();
    return toast('錄影無法開始。', 4000);
  }
  rec.startedAt = performance.now();
  rec.timer = setInterval(() => {
    const elapsed = performance.now() - rec.startedAt;
    el.recTime.textContent = clock(elapsed / 1000);
    if (elapsed >= REC_MAX) stopRec();
  }, 250);
  document.body.classList.add('recording');
  el.rec.setAttribute('aria-pressed', 'true');
  el.recTime.textContent = '0:00';
  el.recTime.hidden = false;
  toast(`錄影中，再按一次錄影鍵就停止並存檔。最長 ${REC_MAX / 60000} 分鐘。`, 4000);
}

function stopRec() {
  if (rec.recorder && rec.recorder.state !== 'inactive') rec.recorder.stop(); // 存檔在 finishRec
}

function releaseRec() {
  clearInterval(rec.timer);
  if (rec.dest) {
    try {
      audio.tap.disconnect(rec.dest);
    } catch {}
    rec.dest = null;
  }
  rec.recorder = null;
  out.lock = null;
  useOut(-1);
  document.body.classList.remove('recording');
  el.rec.setAttribute('aria-pressed', 'false');
  el.recTime.hidden = true;
}

function finishRec() {
  const type = rec.recorder?.mimeType || 'video/webm';
  const length = clock((performance.now() - rec.startedAt) / 1000);
  const blob = new Blob(rec.chunks, { type });
  rec.chunks = [];
  releaseRec();
  if (!blob.size) return toast('沒有錄到內容。', 4000);
  download(blob, `phosphor-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`);
  toast(`錄影已存檔（${length}），在瀏覽器的下載資料夾裡。`, 5000);
}

const toggleRec = () => (rec.recorder ? stopRec() : startRec());
// 錄影只存在記憶體裡，直接關掉分頁就沒了，先提醒一聲
addEventListener('beforeunload', (e) => {
  if (rec.recorder) e.preventDefault();
});

// ── 畫面比例 ────────────────────────────────────────
for (const [key, { label, hint }] of Object.entries(ASPECTS)) {
  const item = document.createElement('button');
  item.type = 'button';
  item.dataset.aspect = key;
  item.append(label, Object.assign(document.createElement('span'), { textContent: hint }));
  el.ratioMenu.append(item);
}

function renderAspect() {
  el.ratio.textContent = ASPECTS[state.aspect].label;
  el.ratioMenu.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aspect === state.aspect)));
}

function setAspect(key, announce = false) {
  if (key === state.aspect) return;
  // 錄影途中換比例，影片會被裁掉一部分
  if (rec.recorder) return toast('錄影中不能改畫面比例，請先停止錄影。', 3500);
  state.aspect = key;
  store.set('aspect', key);
  renderAspect();
  resize();
  if (announce) toast(`畫面比例：${ASPECTS[key].label}（${ASPECTS[key].hint}）`, 2200);
}

function openRatio() {
  closeInfo();
  closeTimer();
  el.ratioMenu.hidden = false;
  el.ratio.setAttribute('aria-expanded', 'true');
}
function closeRatio() {
  el.ratioMenu.hidden = true;
  el.ratio.setAttribute('aria-expanded', 'false');
}
el.ratio.addEventListener('click', () => (el.ratioMenu.hidden ? openRatio() : closeRatio()));
el.ratioMenu.addEventListener('click', (e) => {
  const item = e.target.closest('[data-aspect]');
  if (!item) return;
  setAspect(item.dataset.aspect);
  closeRatio();
});
addEventListener('mousedown', (e) => {
  if (!el.ratioMenu.hidden && !el.ratioMenu.contains(e.target) && !el.ratio.contains(e.target)) closeRatio();
});

// ── 資訊顯示 ────────────────────────────────────────
// 疊在畫面上的時間、日期與曲名。畫在自己的一層畫布上，內容有變才重畫（通常一秒一次）；
// 截圖、錄影與浮動小窗輸出時再把這一層疊上去。
const HUD_SHOW = [['time', '時間'], ['date', '日期'], ['title', '曲名'], ['text', '文字']];
const NOTE_MAX = 40;
const HUD_CHOICES = [
  ['clock', '時間格式', [['24', '24 小時'], ['12', '12 小時']]],
  ['seconds', '秒', [[false, '不顯示'], [true, '顯示']]],
  ['pos', '位置', [['tl', '左上'], ['tr', '右上'], ['bl', '左下'], ['br', '右下'], ['c', '正中']]],
  ['size', '大小', [['s', '小'], ['m', '中'], ['l', '大']]],
];
const hud = {
  opts: { time: false, date: false, title: false, text: false, note: '', clock: '24', seconds: false, pos: 'tl', size: 'm' },
  g: el.hud.getContext('2d'),
  key: null, // 上次畫的內容；一樣就不重畫
  shown: false,
};
try {
  const saved = JSON.parse(store.get('hud') || '{}');
  for (const [key] of HUD_SHOW) if (typeof saved[key] === 'boolean') hud.opts[key] = saved[key];
  for (const [key, , choices] of HUD_CHOICES) if (choices.some(([value]) => value === saved[key])) hud.opts[key] = saved[key];
  if (typeof saved.note === 'string') hud.opts.note = saved.note.slice(0, NOTE_MAX);
} catch {}
const hudNote = () => (hud.opts.text ? hud.opts.note.trim() : '');
// 時間、日期、曲名、文字這幾項有沒有開；碼表與倒數另外算
const hudInfoOn = () => Boolean(hud.opts.time || hud.opts.date || hud.opts.title || hudNote());
document.fonts?.ready.then(() => (hud.key = null)); // 字型載好後用正確的字重畫一次

const HUD_UI = '"Chakra Petch", "Microsoft JhengHei UI", "PingFang TC", sans-serif';
const HUD_SIZE = { s: 0.075, m: 0.12, l: 0.21 };
const two = (n) => String(n).padStart(2, '0');

// 這一格該顯示哪些字。回傳 null 表示什麼都不顯示。
function hudContent() {
  const o = hud.opts;
  const timing = timerShown();
  if (!state.source || !(hudInfoOn() || timing)) return null;
  const d = new Date();
  const out = { time: '', suffix: '', date: '', title: '', timer: '', dim: 1, note: hudNote() };
  if (timing) {
    out.timer = span(timerSeconds());
    out.dim = timerDim();
  }
  if (o.time) {
    const h12 = o.clock === '12';
    out.time = `${h12 ? d.getHours() % 12 || 12 : two(d.getHours())}:${two(d.getMinutes())}${o.seconds ? `:${two(d.getSeconds())}` : ''}`;
    out.suffix = h12 ? (d.getHours() < 12 ? 'AM' : 'PM') : '';
  }
  if (o.date) out.date = `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())}  週${'日一二三四五六'[d.getDay()]}`;
  if (o.title) {
    out.title = state.source.label;
    if (state.source.kind === 'file') {
      const { currentTime, duration } = el.player;
      out.title += `   ${clock(currentTime)}${Number.isFinite(duration) && duration > 0 ? ` / ${clock(duration)}` : ''}`;
    }
  }
  return out;
}

// 時間的每個數字都佔一樣寬，秒數跳動時整串字才不會跟著左右晃
function timeCells(g, text) {
  let digit = 0;
  for (let i = 0; i < 10; i++) digit = Math.max(digit, g.measureText(String(i)).width);
  const widths = [...text].map((ch) => (ch >= '0' && ch <= '9' ? digit : g.measureText(ch).width));
  return { widths, total: widths.reduce((sum, width) => sum + width, 0) };
}

// 太長的字（多半是檔名）裁到放得下，結尾補上刪節號
function fitText(g, text, max) {
  if (g.measureText(text).width <= max) return text;
  let cut = text.length;
  while (cut > 1 && g.measureText(`${text.slice(0, cut)}…`).width > max) cut--;
  return `${text.slice(0, cut)}…`;
}

function drawHud() {
  const content = hudContent();
  const o = hud.opts;
  const key = content ? [view.w, view.h, o.pos, o.size, content.time, content.suffix, content.date, content.title, content.timer, content.dim, content.note].join('|') : 'off';
  if (key === hud.key) return;
  hud.key = key;
  hud.shown = Boolean(content);
  const g2 = hud.g;
  const { w, h } = view;
  g2.clearRect(0, 0, w, h);
  if (!content) return;

  const base = Math.min(w, h);
  const margin = base * 0.05;
  const room = w - margin * 2;
  // 每一列：文字、字型、字高。時間最大，其餘是它的幾分之一；沒有時間時其餘的放大一點
  let timeSize = base * HUD_SIZE[o.size];
  const small = Math.max(13, content.time || content.timer ? timeSize * 0.27 : timeSize * 0.4);
  const rows = [];
  if (content.time) {
    // 直式畫面上大字會超出寬度：量一下，放不下就等比縮小
    g2.font = `600 ${timeSize}px ${HUD_UI}`;
    const suffixW = content.suffix ? timeSize * 0.62 : 0;
    const wide = timeCells(g2, content.time).total + suffixW;
    if (wide > room) timeSize *= room / wide;
    rows.push({ text: content.time, font: `600 ${timeSize}px ${HUD_UI}`, size: timeSize, digits: true, suffix: content.suffix });
  }
  if (content.timer) {
    // 碼表或倒數：有時間的時候小一號排在它下面，沒有的話它就是最大的那一列
    let size = timeSize * (content.time ? 0.6 : 1);
    g2.font = `600 ${size}px ${HUD_UI}`;
    const wide = timeCells(g2, content.timer).total;
    if (wide > room) size *= room / wide;
    rows.push({ text: content.timer, font: `600 ${size}px ${HUD_UI}`, size, digits: true, warm: true, alpha: content.dim });
  }
  if (content.date) rows.push({ text: content.date, font: `600 ${small}px ${HUD_UI}`, size: small, spacing: small * 0.12 });
  if (content.title) rows.push({ text: content.title, font: `600 ${small}px ${HUD_UI}`, size: small, clip: true });
  if (content.note) rows.push({ text: content.note, font: `600 ${small}px ${HUD_UI}`, size: small, clip: true });

  const gap = small * 0.55;
  const total = rows.reduce((sum, row) => sum + row.size, 0) + gap * (rows.length - 1);
  const align = o.pos === 'c' ? 'center' : o.pos.endsWith('l') ? 'left' : 'right';
  const x = align === 'center' ? w / 2 : align === 'left' ? margin : w - margin;
  let y = o.pos === 'c' ? (h - total) / 2 : o.pos.startsWith('t') ? margin : h - margin - total;

  g2.save();
  g2.textBaseline = 'top';
  for (const row of rows) {
    g2.font = row.font;
    if ('letterSpacing' in g2) g2.letterSpacing = `${row.spacing ?? 0}px`;
    const text = row.clip ? fitText(g2, row.text, room) : row.text;
    // AM／PM 用小字接在時間後面；靠右或置中時要把它的寬度算進去
    const suffixSize = row.size * 0.3;
    const suffixW = row.suffix ? row.size * 0.62 : 0;
    const cells = row.digits ? timeCells(g2, text) : null;
    const textW = cells ? cells.total : g2.measureText(text).width;
    const left = align === 'left' ? x : align === 'right' ? x - suffixW - textW : x - (textW + suffixW) / 2;
    const paint = () => {
      g2.font = row.font;
      if (cells) {
        // 時間一個字一個字畫，各自置中在等寬的格子裡
        g2.textAlign = 'center';
        let cx = left;
        [...text].forEach((ch, i) => {
          g2.fillText(ch, cx + cells.widths[i] / 2, y);
          cx += cells.widths[i];
        });
      } else {
        g2.textAlign = 'left';
        g2.fillText(text, left, y);
      }
      if (row.suffix) {
        g2.font = `600 ${suffixSize}px ${HUD_UI}`;
        g2.textAlign = 'left';
        g2.fillText(row.suffix, left + textW + row.size * 0.1, y + row.size * 0.52);
      }
    };
    // 底下的特效什麼顏色都有：先疊兩層深色的暈影把字托出來，再畫字本身
    g2.globalAlpha = row.alpha ?? 1; // 暫停中的碼表、閃爍中的倒數會淡一點
    g2.shadowColor = 'rgba(0, 0, 0, 0.9)';
    g2.shadowBlur = Math.max(4, row.size * 0.16);
    g2.fillStyle = 'rgba(0, 0, 0, 0.55)';
    paint();
    paint();
    // 時間帶青綠色的光，碼表與倒數帶琥珀色，一眼分得出來
    g2.shadowColor = !row.digits ? 'transparent' : row.warm ? 'rgba(255, 178, 62, 0.6)' : 'rgba(77, 255, 210, 0.55)';
    g2.shadowBlur = row.digits ? row.size * 0.08 : 0;
    g2.fillStyle = !row.digits ? 'rgba(234, 255, 248, 0.92)' : row.warm ? '#fff3df' : '#eafff8';
    paint();
    g2.globalAlpha = 1;
    y += row.size + gap;
  }
  g2.restore();
}

// 選單：最上面一列選要顯示哪些（可複選），下面幾列是時間格式、位置、大小
function hudRow(label, key) {
  const row = document.createElement('div');
  row.className = 'cycle';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', label);
  if (key) row.dataset.key = key;
  const seg = document.createElement('div');
  seg.className = 'seg';
  row.append(Object.assign(document.createElement('span'), { className: 'lbl', textContent: label }), seg);
  el.hudMenu.append(row);
  return seg;
}
function hudButton(seg, text, key, value) {
  const button = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
  button.hudChoice = [key, value];
  button.addEventListener('click', () => setHud(key, value === undefined ? !hud.opts[key] : value));
  seg.append(button);
}
{
  const seg = hudRow('顯示');
  for (const [key, label] of HUD_SHOW) hudButton(seg, label, key);
  // 自訂文字的輸入框，接在「顯示」那一列下面
  const note = Object.assign(document.createElement('input'), { id: 'hudNote', type: 'text', maxLength: NOTE_MAX, placeholder: `要顯示的文字，最多 ${NOTE_MAX} 字`, autocomplete: 'off', spellcheck: false });
  note.setAttribute('aria-label', '自訂文字');
  note.addEventListener('input', () => {
    hud.opts.note = note.value.slice(0, NOTE_MAX);
    if (note.value.trim()) hud.opts.text = true; // 打了字就直接顯示，不用再去按開關
    store.set('hud', JSON.stringify(hud.opts));
    renderHud();
  });
  note.addEventListener('keydown', (e) => e.key === 'Enter' && note.blur());
  const noteRow = document.createElement('div');
  noteRow.className = 'cycle note';
  noteRow.append(note);
  el.hudMenu.append(noteRow);
  el.hudNote = note;
  for (const [key, label, choices] of HUD_CHOICES) {
    const row = hudRow(label, key);
    for (const [value, text] of choices) hudButton(row, text, key, value);
  }
}

function renderHud() {
  const o = hud.opts;
  const any = hudInfoOn() || timerShown();
  el.info.setAttribute('aria-pressed', String(hudInfoOn()));
  document.body.dataset.hud = any ? o.pos : ''; // 樣式用它判斷資訊會不會被面板蓋住
  if (document.activeElement !== el.hudNote) el.hudNote.value = o.note;
  el.hudMenu.querySelectorAll('button').forEach((b) => {
    const [key, value] = b.hudChoice;
    b.setAttribute('aria-pressed', String(value === undefined ? o[key] : o[key] === value));
  });
  // 用不到的設定先淡掉：沒顯示時間就不用選時間格式，什麼都沒顯示就不用選位置和大小
  el.hudMenu.querySelectorAll('.cycle[data-key]').forEach((row) => {
    row.dataset.off = String(row.dataset.key === 'clock' || row.dataset.key === 'seconds' ? !o.time : !any);
  });
}

function setHud(key, value, announce = false) {
  hud.opts[key] = value;
  store.set('hud', JSON.stringify(hud.opts));
  renderHud();
  if (key === 'text' && value && !hud.opts.note.trim()) el.hudNote.focus(); // 還沒有字：直接請你打
  if (announce) toast(`${HUD_SHOW.find(([k]) => k === key)[1]}顯示：${value ? '開' : '關'}`, 1800);
}

function openInfo() {
  closeRatio();
  closeTimer();
  el.hudMenu.hidden = false;
  el.info.setAttribute('aria-expanded', 'true');
}
function closeInfo() {
  el.hudMenu.hidden = true;
  el.info.setAttribute('aria-expanded', 'false');
}
el.info.addEventListener('click', () => (el.hudMenu.hidden ? openInfo() : closeInfo()));
addEventListener('mousedown', (e) => {
  if (!el.hudMenu.hidden && !el.hudMenu.contains(e.target) && !el.info.contains(e.target)) closeInfo();
});

// ── 計時：碼表、倒數、睡眠定時 ──────────────────────
// 全部用系統時鐘算，切到別的分頁、縮小視窗都不會慢。碼表與倒數共用畫面上的一列，兩者擇一；
// 進行中的計時不跨重新載入保留，只記住設定（計時方式、倒數長度、提示音）。
const TIMER_FLASH = 10000; // 倒數結束後閃多久
const SLEEP_FADE = 8000; // 睡眠定時到點前，音量花多久淡出
const timer = { mode: 'watch', minutes: 25, chime: true, running: false, base: 0, since: 0, doneAt: 0 };
try {
  const saved = JSON.parse(store.get('timer') || '{}');
  if (saved.mode === 'watch' || saved.mode === 'down') timer.mode = saved.mode;
  if (Number.isInteger(saved.minutes) && saved.minutes >= 1 && saved.minutes <= 600) timer.minutes = saved.minutes;
  if (typeof saved.chime === 'boolean') timer.chime = saved.chime;
} catch {}
const saveTimer = () => store.set('timer', JSON.stringify({ mode: timer.mode, minutes: timer.minutes, chime: timer.chime }));

const timerElapsed = () => timer.base + (timer.running ? Date.now() - timer.since : 0);
const timerTotal = () => timer.minutes * 60000;
const timerShown = () => timer.running || timer.base > 0; // 開始過就留在畫面上，歸零才消失
const timerDone = () => timer.mode === 'down' && !timer.running && timer.base >= timerTotal();
// 倒數用無條件進位：一開始就顯示完整的長度，剛好到點才變成 00:00
const timerSeconds = () => (timer.mode === 'down' ? Math.max(0, Math.ceil((timerTotal() - timerElapsed()) / 1000)) : Math.floor(timerElapsed() / 1000));
const span = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`);
// 畫面上那一列的濃淡：倒數剛結束時一亮一暗地閃，暫停中淡一點
function timerDim() {
  const since = Date.now() - timer.doneAt;
  if (timer.doneAt && since < TIMER_FLASH) return Math.floor(since / 500) % 2 ? 0.25 : 1;
  return timer.running || timerDone() ? 1 : 0.6;
}

function toggleTimer() {
  if (timer.running) {
    timer.base = timerElapsed();
    timer.running = false;
  } else {
    if (timerDone()) timer.base = 0; // 倒數結束後再按一次：重新倒數
    timer.doneAt = 0;
    timer.since = Date.now();
    timer.running = true;
  }
  renderTimer();
}
function resetTimer() {
  timer.running = false;
  timer.base = 0;
  timer.doneAt = 0;
  renderTimer();
}
function setTimerMode(mode) {
  if (mode === timer.mode) return;
  timer.mode = mode;
  saveTimer();
  resetTimer();
}
function setTimerMinutes(minutes) {
  timer.minutes = Math.max(1, Math.min(600, Math.round(minutes) || timer.minutes));
  saveTimer();
  resetTimer(); // 換了長度就從頭來，不去猜已經跑掉的那一段該怎麼算
}

// 倒數結束的提示音：兩個往上的短音，直接送到喇叭。不經過特效那條線，所以畫面不會跟著跳，也不會錄進影片。
function chime() {
  const ctx = audio.ctx;
  if (!ctx || ctx.state !== 'running') return;
  [[880, 0], [1320, 0.2]].forEach(([hz, delay]) => {
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.65);
  });
}

function finishCountdown() {
  timer.running = false;
  timer.base = timerTotal();
  timer.doneAt = Date.now();
  if (timer.chime) chime();
  toast(`${timer.minutes} 分鐘的倒數結束了。`, 8000);
  renderTimer();
}

// ── 睡眠定時 ──
function setSleep(minutes) {
  stopFade();
  Object.assign(sleep, { at: Date.now() + minutes * 60000, len: minutes, track: false, warned: false });
  syncLoop();
  renderTimer();
}
function setSleepTrack(on) {
  stopFade();
  Object.assign(sleep, { at: 0, len: 0, track: on, warned: false });
  syncLoop();
  renderTimer();
}
function endSleep() {
  stopFade();
  Object.assign(sleep, { at: 0, len: 0, track: false, warned: false });
  syncLoop();
  renderTimer();
}
function extendSleep() {
  if (!sleep.at) return;
  stopFade();
  Object.assign(sleep, { at: sleep.at + 15 * 60000, len: 0, warned: false });
  renderTimer();
}
// 到點前把音量慢慢拉到零。交給音訊時鐘去排，背景分頁裡也一樣平順
function startFade(ms) {
  sleep.fading = true;
  if (state.source?.kind !== 'file' || el.player.paused || !audio.out) return;
  const gain = audio.out.gain;
  const now = audio.ctx.currentTime;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(gain.value, now);
  gain.linearRampToValueAtTime(0, now + ms / 1000);
}
function stopFade() {
  if (!sleep.fading) return;
  sleep.fading = false;
  if (!audio.out) return;
  const now = audio.ctx.currentTime;
  audio.out.gain.cancelScheduledValues(now);
  audio.out.gain.setValueAtTime(vol.value / 100, now);
}
function fireSleep() {
  const kind = state.source?.kind;
  if (kind === 'file') el.player.pause(); // 先停，再把音量還原，才不會在最後一刻突然大聲
  endSleep();
  if (kind === 'file') toast('睡眠定時到了，已暫停播放。', 8000);
  else if (kind) {
    stopSource();
    toast(kind === 'demo' ? '睡眠定時到了，已停止。' : '睡眠定時到了，已停止擷取。別的程式正在播的音樂要到那邊去暫停。', 10000);
  }
}

const SLEEP_HINT = {
  file: '時間到會淡出並暫停播放，螢幕也可以照常關閉。',
  capture: '時間到會停止擷取並回到來源選單。別的程式正在播的音樂，這裡沒辦法幫你暫停。',
  mic: '時間到會停止使用麥克風並回到來源選單。',
  demo: '時間到會停止示範訊號並回到來源選單。',
};

// 讀數：每一格都會更新（選單開著的時候）
function renderTimerReadouts() {
  const text = span(timer.mode === 'down' && !timerShown() ? timer.minutes * 60 : timerSeconds());
  if (el.timerRead.textContent !== text) el.timerRead.textContent = text;
  const left = sleep.at ? span(Math.max(0, Math.ceil((sleep.at - Date.now()) / 1000))) : '';
  const status = sleep.at ? `還有 ${left}` : sleep.track ? '播完就暫停' : '';
  if (el.sleepRead.textContent !== status) el.sleepRead.textContent = status;
}

// 狀態有變的時候整個重排
function renderTimer() {
  const down = timer.mode === 'down';
  document.querySelectorAll('[data-timer-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.timerMode === timer.mode)));
  document.querySelectorAll('[data-timer-len]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.timerLen) === timer.minutes)));
  document.querySelectorAll('[data-sleep]').forEach((b) => b.setAttribute('aria-pressed', String(Boolean(sleep.at) && Number(b.dataset.sleep) === sleep.len)));
  el.timerLen.hidden = el.timerEnd.hidden = !down;
  if (document.activeElement !== el.timerMins) el.timerMins.value = timer.minutes;
  el.timerChime.setAttribute('aria-pressed', String(timer.chime));
  el.timerRead.dataset.state = timerDone() ? 'done' : timer.running ? 'running' : timerShown() ? 'paused' : 'idle';
  el.timerGo.textContent = timer.running ? '暫停' : timerDone() ? '再一次' : timerShown() ? '繼續' : '開始';
  el.timerReset.textContent = down ? '重設' : '歸零';
  el.timerReset.disabled = !timerShown();
  const isFile = state.source?.kind === 'file';
  el.sleepTrack.disabled = !isFile;
  el.sleepTrack.setAttribute('aria-pressed', String(sleep.track));
  el.sleepMore.hidden = !sleep.at;
  el.sleepOff.hidden = !sleep.at && !sleep.track;
  el.sleepHint.textContent = SLEEP_HINT[state.source?.kind] ?? '';
  const armed = Boolean(sleep.at) || sleep.track;
  el.timer.setAttribute('aria-pressed', String(timerShown() || armed));
  el.timer.title = `計時：碼表、倒數與睡眠定時${armed ? '（睡眠定時已設定）' : ''}`;
  renderTimerReadouts();
  renderHud(); // 畫面上多了或少了一列，位置避讓要跟著算
}

// 每四分之一秒看一次有沒有到點。分頁在背景時瀏覽器會把它放慢到大約一秒一次，還是夠用
let timerSeenKind = '';
function tickTimers() {
  const now = Date.now();
  // 換了聲音來源：選單裡的說明和「播完這一首」能不能按要跟著變；來源沒了，工具列也收起來了，選單跟著關
  const kind = state.source?.kind ?? '';
  if (kind !== timerSeenKind) {
    timerSeenKind = kind;
    if (!kind) closeTimer();
    renderTimer();
  }
  if (timer.mode === 'down' && timer.running && timerElapsed() >= timerTotal()) finishCountdown();
  if (sleep.track && state.source?.kind !== 'file') endSleep(); // 換成別種來源，就沒有「這一首」了
  if (sleep.at) {
    const left = sleep.at - now;
    if (left <= 0) fireSleep();
    else {
      if (left <= 60000 && !sleep.warned) {
        sleep.warned = true;
        if (state.source) toast('睡眠定時還有 1 分鐘。要延後的話，到計時選單按「再 15 分」。', 8000);
      }
      if (left <= SLEEP_FADE && !sleep.fading) startFade(left);
    }
  }
  if (!el.timerMenu.hidden) renderTimerReadouts();
}
setInterval(tickTimers, 250);

function openTimer() {
  closeRatio();
  closeInfo();
  el.timerMenu.hidden = false;
  el.timer.setAttribute('aria-expanded', 'true');
  renderTimer();
}
function closeTimer() {
  el.timerMenu.hidden = true;
  el.timer.setAttribute('aria-expanded', 'false');
}
el.timer.addEventListener('click', () => (el.timerMenu.hidden ? openTimer() : closeTimer()));
addEventListener('mousedown', (e) => {
  if (!el.timerMenu.hidden && !el.timerMenu.contains(e.target) && !el.timer.contains(e.target)) closeTimer();
});
document.querySelectorAll('[data-timer-mode]').forEach((b) => b.addEventListener('click', () => setTimerMode(b.dataset.timerMode)));
document.querySelectorAll('[data-timer-len]').forEach((b) => b.addEventListener('click', () => setTimerMinutes(Number(b.dataset.timerLen))));
document.querySelectorAll('[data-sleep]').forEach((b) =>
  b.addEventListener('click', () => (sleep.at && sleep.len === Number(b.dataset.sleep) ? endSleep() : setSleep(Number(b.dataset.sleep)))),
);
el.timerMins.addEventListener('change', () => setTimerMinutes(Number(el.timerMins.value)));
el.timerMins.addEventListener('blur', () => (el.timerMins.value = timer.minutes));
el.timerGo.addEventListener('click', toggleTimer);
el.timerReset.addEventListener('click', resetTimer);
el.timerChime.addEventListener('click', () => {
  timer.chime = !timer.chime;
  saveTimer();
  renderTimer();
  if (timer.chime) chime(); // 打開時響一次，讓你知道會是什麼聲音
});
el.sleepTrack.addEventListener('click', () => setSleepTrack(!sleep.track));
el.sleepMore.addEventListener('click', extendSleep);
el.sleepOff.addEventListener('click', endSleep);
// 在選單的輸入框裡按 Esc：外層的快捷鍵不管輸入框，所以這裡自己關
for (const [menu, close, opener] of [[el.timerMenu, closeTimer, el.timer], [el.hudMenu, closeInfo, el.info]]) {
  menu.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !(e.target instanceof HTMLInputElement)) return;
    e.stopPropagation();
    close();
    opener.focus();
  });
}

// ── 面板的顯示方式 ──────────────────────────────────
// 三種：固定在畫面上（pin）、閒置 3.5 秒自動收起而滑鼠一動就回來（auto）、
// 收著不放而要點一下畫面才回來（hide）。沒有聲音來源時面板一律顯示，才看得到來源選單。
const DECK_MODES = ['pin', 'auto', 'hide'];
const deck = { mode: DECK_MODES.includes(store.get('deck')) ? store.get('deck') : 'auto', timer: 0 };
const HIDE_AFTER = 3500;
const deckHidden = () => document.body.classList.contains('idle');
// 正在用面板或它的選單時不要收
const deckInUse = () => !el.presets.hidden || !el.reelPanel.hidden || !el.queuePanel.hidden || !el.volPop.hidden || !el.ratioMenu.hidden || !el.hudMenu.hidden || !el.timerMenu.hidden || el.deck.matches(':hover') || el.outbar.matches(':hover');

function showDeck() {
  document.body.classList.remove('idle');
  el.deck.inert = false;
}

function hideDeck() {
  clearTimeout(deck.timer);
  document.body.classList.add('idle');
  el.deck.inert = true; // 收起來的按鈕不該還能用鍵盤選到
}

function armHide() {
  clearTimeout(deck.timer);
  if (!state.source || deck.mode === 'pin') return;
  deck.timer = setTimeout(() => (deckInUse() ? armHide() : hideDeck()), HIDE_AFTER);
}

// 把面板叫出來。之後會不會再收起來，看目前是哪一種顯示方式。
function wake() {
  showDeck();
  showCursor();
  armHide();
}

function renderDeckMode() {
  document.querySelectorAll('[data-deck]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.deck === deck.mode)));
}

function setDeckMode(mode, announce = false) {
  deck.mode = mode;
  store.set('deck', mode);
  renderDeckMode();
  if (mode === 'hide' && state.source) {
    closePresets();
    closeReel();
    closeVolume();
    closeRatio();
    closeInfo();
    closeTimer();
    document.activeElement?.blur();
    hideDeck();
    toast('面板已收起。點一下畫面就會回來。', 3500);
    return;
  }
  wake();
  if (announce) toast(mode === 'pin' ? '面板：固定顯示' : mode === 'auto' ? '面板：閒置時自動收起' : '面板：收起（有聲音來源時生效）', 2200);
}

// 滑鼠與鍵盤的動作只有在「自動」時會把面板叫回來；「收起」時要點一下畫面才算
['mousemove', 'mousedown', 'keydown', 'touchstart'].forEach((type) =>
  addEventListener(type, () => deck.mode !== 'hide' && wake(), { passive: true }),
);
addEventListener('click', (e) => {
  // 按下「收起」的那一下發生在面板上，不算
  if (deck.mode === 'hide' && deckHidden() && !e.target.closest?.('#deck, #outbar')) wake();
});

// 滑鼠游標：有聲音來源時，停著不動幾秒就藏起來，一動就回來。跟面板的顯示方式無關。
let cursorTimer;
function showCursor() {
  document.body.classList.remove('nocursor');
  clearTimeout(cursorTimer);
  if (!state.source) return;
  cursorTimer = setTimeout(() => (deckInUse() ? showCursor() : document.body.classList.add('nocursor')), HIDE_AFTER);
}
['mousemove', 'mousedown'].forEach((type) => addEventListener(type, showCursor, { passive: true }));

// ── 事件 ────────────────────────────────────────────
document.querySelectorAll('[data-source]').forEach((button) =>
  button.addEventListener('click', () => {
    if (button.dataset.source === 'demo') {
      useDemo();
    } else if (button.dataset.source === 'capture') {
      useCapture();
    } else if (button.dataset.source === 'mic') {
      useMic();
    } else {
      ensureAudio(); // 趁還在點擊的當下建立，選完檔案才播得出聲音
      tracks.adding = false;
      el.file.click();
    }
  }),
);
el.file.addEventListener('change', () => {
  // 從播放清單的「加入檔案」開的就接在後面，否則換掉整份清單
  (tracks.adding ? addTracks : useFiles)(el.file.files);
  tracks.adding = false;
  el.file.value = '';
});
el.file.addEventListener('cancel', () => (tracks.adding = false));
// 拖曳檔案：音檔一律當音源，照片一律當畫面；影片兩者都可以，所以拖曳途中顯示兩個落點讓人選。
// 拖曳途中讀得到檔案的類型但讀不到檔名，類型不明的（例如 .mkv）當成影片看待。
const drag = { timer: 0 };
function hideZones() {
  clearTimeout(drag.timer);
  el.dropzones.hidden = true;
}
addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  const types = [...(e.dataTransfer.items ?? [])].filter((item) => item.kind === 'file').map((item) => item.type);
  const image = types.some((type) => type.startsWith('image/'));
  const sound = types.some((type) => type.startsWith('audio/'));
  const other = !types.length || types.some((type) => !/^(image|audio)\//.test(type));
  const over = e.target.closest?.('[data-zone]');
  for (const zone of el.dropzones.children) {
    zone.hidden = zone.dataset.zone === 'visual' ? !(image || other) : !(sound || other);
    zone.classList.toggle('over', zone === over);
  }
  el.dropzones.hidden = false;
  // 拖曳途中這個事件會一直來；不來了就是拖出視窗了
  clearTimeout(drag.timer);
  drag.timer = setTimeout(hideZones, 250);
});
addEventListener('drop', async (e) => {
  e.preventDefault();
  const zone = e.target.closest?.('[data-zone]')?.dataset.zone;
  hideZones();
  const files = await droppedFiles(e.dataTransfer);
  const visuals = files.filter((file) => isImageFile(file) || (zone === 'visual' && isVideoFile(file)));
  const sounds = files.filter((file) => isAudioFile(file) || (zone !== 'visual' && isVideoFile(file)));
  if (!visuals.length && !sounds.length) {
    if (files.length) toast('裡面沒有可以用的檔案。可以放音檔、影片、圖片，或裝著它們的資料夾。', 6000);
    return;
  }
  if (sounds.length) useFiles(sounds);
  if (visuals.length) addVisuals(visuals);
});

document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => chooseMode(b.dataset.mode)));
el.presetPrev.addEventListener('click', () => step(-1));
el.presetNext.addEventListener('click', () => step(1));
const toggleLock = () => setLock(!md.locked);
el.presetLock.addEventListener('click', toggleLock);

$('#swap').addEventListener('click', stopSource);
function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
    return;
  }
  const request = document.documentElement.requestFullscreen?.();
  if (!request) toast('這個環境不支援全螢幕。', 3000);
  else request.catch(() => toast('這個環境不允許全螢幕。', 3000));
}
$('#full').addEventListener('click', toggleFullscreen);
el.pip.addEventListener('click', togglePip);
$('#shot').addEventListener('click', takeShot);
el.rec.addEventListener('click', toggleRec);
document.querySelectorAll('[data-deck]').forEach((b) => b.addEventListener('click', () => setDeckMode(b.dataset.deck)));

el.prev.addEventListener('click', () => skip(-1));
el.next.addEventListener('click', () => skip(1));
el.toggle.addEventListener('click', togglePlay);
el.seek.addEventListener('click', (e) => {
  const { duration } = el.player;
  if (!Number.isFinite(duration) || duration <= 0) return;
  const box = el.seek.getBoundingClientRect();
  el.player.currentTime = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * duration;
});

el.vol.addEventListener('click', () => (el.volPop.hidden ? openVolume() : closeVolume()));
el.volRange.addEventListener('input', () => setVolume(Number(el.volRange.value)));
el.volPop.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  closeVolume();
  el.vol.focus();
});
for (const target of [el.vol, el.volPop]) {
  target.addEventListener(
    'wheel',
    (e) => {
      if (el.vol.disabled) return;
      e.preventDefault();
      setVolume(vol.value + (e.deltaY < 0 ? 5 : -5));
    },
    { passive: false },
  );
}
addEventListener('mousedown', (e) => {
  if (!el.volPop.hidden && !el.volPop.contains(e.target) && !el.vol.contains(e.target)) closeVolume();
});
addEventListener('resize', closeVolume);

// ── 關於與授權 ──────────────────────────────────────
$('#aboutOpen').addEventListener('click', () => el.about.showModal());
$('#aboutClose').addEventListener('click', () => el.about.close());
// 點到視窗外面的暗幕也關閉
el.about.addEventListener('click', (e) => {
  if (e.target === el.about) el.about.close();
});

// ── 快捷鍵說明與設定備份 ────────────────────────────
function openHelp() {
  el.backupNote.textContent = '';
  if (!el.help.open) el.help.showModal();
}
document.querySelectorAll('[data-open-help]').forEach((b) => b.addEventListener('click', openHelp));
$('#helpClose').addEventListener('click', () => el.help.close());
el.help.addEventListener('click', (e) => {
  if (e.target === el.help) el.help.close();
});

// 備份的是這個瀏覽器裡記住的所有設定與名單；檔案本身（音檔、照片）不在裡面。
const SETTING_KEYS = ['aspect', 'beat', 'blocked', 'deck', 'every', 'favs', 'hud', 'lock', 'mode', 'picks', 'preset', 'reel', 'repeat', 'scope', 'timer', 'volume'];
function exportSettings() {
  const settings = {};
  for (const key of SETTING_KEYS) {
    const value = store.get(key);
    if (value !== null) settings[key] = value;
  }
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const body = JSON.stringify({ app: 'phosphor', version: 1, exported: now.toISOString(), settings }, null, 2);
  download(new Blob([body], { type: 'application/json' }), `phosphor-settings-${stamp}.json`);
  el.backupNote.textContent = `已匯出 ${Object.keys(settings).length} 項設定。`;
}

async function importSettings(file) {
  try {
    if (!file || file.size > 2_000_000) throw new Error('檔案太大');
    const data = JSON.parse(await file.text());
    if (data?.app !== 'phosphor' || !data.settings || typeof data.settings !== 'object') throw new Error('格式不對');
    // 只收認得的項目，而且值一定要是文字；其他一律略過
    const entries = Object.entries(data.settings).filter(([key, value]) => SETTING_KEYS.includes(key) && typeof value === 'string');
    if (!entries.length) throw new Error('沒有可以匯入的設定');
    for (const key of SETTING_KEYS) store.remove(key);
    for (const [key, value] of entries) store.set(key, value);
    el.backupNote.textContent = '已匯入，正在重新載入…';
    location.reload();
  } catch {
    el.backupNote.textContent = '這不是 Phosphor 匯出的設定檔，沒有匯入任何東西。';
  }
}
$('#exportSettings').addEventListener('click', exportSettings);
$('#importSettings').addEventListener('click', () => el.importFile.click());
el.importFile.addEventListener('change', () => {
  importSettings(el.importFile.files[0]);
  el.importFile.value = '';
});

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (el.about.open || el.help.open) return; // 開著說明視窗時不觸發快捷鍵，Esc 由瀏覽器負責關閉
  if (e.target instanceof HTMLInputElement) return; // 在搜尋框打字或拖音量時不觸發快捷鍵
  const key = e.key.toLowerCase();
  const isFile = state.source?.kind === 'file';
  if (key === '?') openHelp();
  else if (key === 'escape' && !el.timerMenu.hidden) {
    closeTimer();
    el.timer.focus();
  } else if (key === 'escape' && !el.hudMenu.hidden) {
    closeInfo();
    el.info.focus();
  } else if (key === 'escape' && !el.ratioMenu.hidden) {
    closeRatio();
    el.ratio.focus();
  } else if (key === 'escape' && !el.queuePanel.hidden) {
    closeQueue();
    el.queue.focus();
  } else if (key === 'escape' && !el.reelPanel.hidden) {
    closeReel();
    el.presetMenu.focus();
  } else if (key >= '1' && key <= '4' && key.length === 1) chooseMode(MODES[Number(key) - 1]);
  else if (key === 'f') toggleFullscreen();
  else if (key === 'h') setDeckMode(DECK_MODES[(DECK_MODES.indexOf(deck.mode) + 1) % DECK_MODES.length], true);
  else if (key === 'escape' && deck.mode === 'hide' && deckHidden()) wake();
  else if (key === 'l') toggleLock();
  else if (key === 'i') togglePip();
  else if (key === 'c') takeShot();
  else if (key === 't' && state.source) setHud('time', !hud.opts.time, true);
  else if (key === 'r') toggleRec();
  else if (key === 'q' && isFile) toggleQueue();
  else if (key === 'a' && state.source) {
    const keys = Object.keys(ASPECTS);
    setAspect(keys[(keys.indexOf(state.aspect) + 1) % keys.length], true);
  }
  else if (key === ' ' && isFile && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault(); // 焦點在按鈕上時，空白鍵本來就會按下那顆按鈕
    togglePlay();
  } else if ((key === 'arrowup' || key === 'arrowdown') && isFile && !e.target.closest?.('#presets')) {
    e.preventDefault();
    setVolume(vol.value + (key === 'arrowup' ? 5 : -5));
    toast(`音量 ${vol.value}`, 900); // 面板收起來時也看得到
  } else if (key === 's' && !md.failed) toggleFav(md.idx, true);
  else if (key === 'x' && !md.failed && state.mode === 'milkdrop') toggleBlock(md.idx, true);
  else if (key === 'p') {
    e.preventDefault(); // 不然這個 p 會被打進剛取得焦點的搜尋框
    togglePanel();
  } else if ((state.mode === 'milkdrop' || state.mode === 'media') && (key === 'arrowright' || key === 'n')) step(1);
  else if ((state.mode === 'milkdrop' || state.mode === 'media') && key === 'arrowleft') step(-1);
});

addEventListener('resize', resize);

// ── 啟動 ────────────────────────────────────────────
buildPresetList();
setScope(md.scope);
el.presetFav.disabled = md.failed;
el.presetBlock.disabled = md.failed;
el.presetLock.setAttribute('aria-pressed', String(md.locked));
renderCycle();
renderDeckMode();
renderAspect();
renderReel();
renderTimer();
renderRepeat();
setMode(state.mode);
markCurrentPreset();
setVolume(vol.value, false);
resize();
renderReadout();
requestAnimationFrame(loop);
document.fonts?.ready.then(resize);
