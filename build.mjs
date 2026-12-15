// 把 src/ 打包成一個 HTML 檔：docs/index.html。GitHub Pages 直接發佈 docs/ 這個資料夾。
// 樣式、程式、MilkDrop 函式庫與字型全部內嵌，所以這個檔案也可以單獨傳給別人，用瀏覽器直接開啟。
// 第三方元件的授權聲明會寫進檔案開頭，並另存一份 docs/THIRD-PARTY-NOTICES.txt。
//
// 用法：node build.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const base64 = (path) => readFileSync(new URL(path, import.meta.url)).toString('base64');
const version = (name) => JSON.parse(read(`./node_modules/${name}/package.json`)).version;

function swap(text, from, to) {
  const parts = text.split(from);
  if (parts.length !== 2) throw new Error(`預期剛好出現一次，實際 ${parts.length - 1} 次：${String(from).slice(0, 60)}`);
  return parts.join(to);
}
// 內嵌進 <script> 的程式碼裡不能出現結束標籤
const inlineSafe = (code) => code.replace(/<\/script/gi, '<\\/script');

// ── 第三方元件與授權 ────────────────────────────────
const THIRD_PARTY = [
  ['butterchurn', 'Butterchurn（MilkDrop 特效引擎）', 'https://github.com/jberg/butterchurn'],
  ['butterchurn-presets', 'Butterchurn Presets（特效包）', 'https://github.com/jberg/butterchurn-presets'],
  ['@fontsource/doto', 'Doto（字型）', 'https://github.com/oliverlalan/Doto'],
  ['@fontsource/chakra-petch', 'Chakra Petch（字型）', 'https://github.com/m4rc1e/Chakra-Petch'],
];
const rule = '='.repeat(72);
// Butterchurn 的打包檔裡還夾帶了它自己用到的兩個小元件，一併列出
const butterchurnLib = read('./node_modules/butterchurn/lib/butterchurn.min.js');
if (!butterchurnLib.includes('Cannot call a class as a function') || !butterchurnLib.includes('DEG_PER_RAD')) {
  throw new Error('Butterchurn 打包檔的內容跟預期不同，請重新確認它夾帶了哪些元件，再更新授權聲明');
}
const notices = [
  'Phosphor 內含下列第三方元件。各元件的著作權屬於原作者，依其授權條款散佈。',
  'This page bundles the third-party components listed below, each under its own license.',
  '',
  ...THIRD_PARTY.flatMap(([name, label, url]) => [
    rule,
    `${label}  ${name}@${version(name)}`,
    url,
    rule,
    read(`./node_modules/${name}/LICENSE`).trim(),
    '',
  ]),
  rule,
  'Babel runtime helpers（Butterchurn 打包檔內含的輔助程式）  @babel/runtime',
  'https://github.com/babel/babel',
  rule,
  read('./node_modules/@babel/runtime/LICENSE').trim(),
  '',
  rule,
  'Math extensions polyfill（Butterchurn 打包檔內含）  ecma-proposal-math-extensions',
  'https://github.com/tc39/proposal-math-extensions',
  rule,
  'Author: Rick Waldron. Released under the MIT License, as declared in the package metadata;',
  'the package ships no separate license file. The MIT License text is reproduced above.',
  '',
  rule,
  '致謝 Credits',
  rule,
  'MilkDrop 由 Ryan Geiss 創作。Butterchurn 是以 WebGL 重新實作的 MilkDrop 2 相容引擎。',
  '內建的特效（presets）由 MilkDrop 社群的眾多作者創作，作者名稱保留在各特效的名稱裡。',
  'MilkDrop was created by Ryan Geiss. Butterchurn is a WebGL reimplementation of the MilkDrop 2',
  'visualizer. The bundled presets were written by many authors of the MilkDrop community; their',
  'names are kept in the preset titles.',
  '',
].join('\n');
if (notices.includes('-->')) throw new Error('授權文字裡有會中斷 HTML 註解的字串');
const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── 字型 ────────────────────────────────────────────
const FONTS = [
  ['Doto', 700, './node_modules/@fontsource/doto/files/doto-latin-700-normal.woff2'],
  ['Doto', 900, './node_modules/@fontsource/doto/files/doto-latin-900-normal.woff2'],
  ['Chakra Petch', 400, './node_modules/@fontsource/chakra-petch/files/chakra-petch-latin-400-normal.woff2'],
  ['Chakra Petch', 600, './node_modules/@fontsource/chakra-petch/files/chakra-petch-latin-600-normal.woff2'],
];
const fontCss = FONTS.map(
  ([family, weight, path]) =>
    `@font-face{font-family:'${family}';font-style:normal;font-display:swap;font-weight:${weight};src:url(data:font/woff2;base64,${base64(path)}) format('woff2')}`,
).join('\n');

// ── 特效 ────────────────────────────────────────────
// butterchurn-presets 把特效分成好幾包，彼此有重複。這裡全部讀進來、同名的只留一份，
// 再拿掉 src/preset-skip.json 列出的（實測編譯失敗或畫面全黑的），存成一份 JSON 內嵌進頁面。
const PRESET_PACKS = ['butterchurnPresets', 'butterchurnPresetsExtra', 'butterchurnPresetsExtra2', 'butterchurnPresetsMD1'];
function loadPack(name) {
  const module = { exports: {} };
  new Function('module', 'exports', 'self', read(`./node_modules/butterchurn-presets/lib/${name}.min.js`))(module, module.exports, {});
  return (module.exports.default ?? module.exports).getPresets();
}
const skip = new Set(JSON.parse(read('./src/preset-skip.json')).map((entry) => entry.name));
const presets = {};
for (const pack of PRESET_PACKS) {
  for (const [name, preset] of Object.entries(loadPack(pack))) if (!skip.has(name)) presets[name] = preset;
}
for (const name of skip) if (!PRESET_PACKS.some((pack) => name in loadPack(pack))) throw new Error(`preset-skip.json 裡有不存在的特效：${name}`);
// 放在 <script type="application/json"> 裡：把 < 換掉，內容就不可能提早結束標籤
const presetJson = JSON.stringify(presets).replace(/</g, '\\u003c');

// ── 程式 ────────────────────────────────────────────
// 三個模組併成一段：visuals.js 與 media.js 各自包進函式裡，避免跟 app.js 的名稱相撞
const visuals = read('./src/visuals.js').replace(/^export /gm, '');
const media = read('./src/media.js').replace(/^export /gm, '');
let app = swap(read('./src/app.js'), `import { Bars, Scope, DEFAULT_PALETTE } from './visuals.js';`, '');
app = swap(app, `import { Reel, isImageFile, isVideoFile, isAudioFile } from './media.js';`, '');
const bundle = [
  `const { Bars, Scope, DEFAULT_PALETTE } = (() => {\n${visuals}\nreturn { Bars, Scope, DEFAULT_PALETTE };\n})();`,
  `const { Reel, isImageFile, isVideoFile, isAudioFile } = (() => {\n${media}\nreturn { Reel, isImageFile, isVideoFile, isAudioFile };\n})();`,
  app,
].join('\n');

// ── 頁面 ────────────────────────────────────────────
let html = read('./src/index.html');
html = swap(html, '<!DOCTYPE html>\n', `<!DOCTYPE html>\n<!--\n${notices}\n-->\n`);
html = html.replace(/^\s*<link rel="stylesheet" href="https:\/\/cdn\.jsdelivr\.net[^\n]*\n/gm, '');
html = swap(html, `<link rel="stylesheet" href="styles.css">`, `<style>\n${fontCss}\n${read('./src/styles.css')}\n</style>`);
html = swap(
  html,
  `<script src="https://cdn.jsdelivr.net/npm/butterchurn@2.6.7/lib/butterchurn.min.js"></script>`,
  `<script>${inlineSafe(read('./node_modules/butterchurn/lib/butterchurn.min.js'))}</script>`,
);
html = swap(html, `<script id="presetData" type="application/json">{}</script>`, `<script id="presetData" type="application/json">${presetJson}</script>`);
html = swap(html, `<pre id="noticeText"></pre>`, `<pre id="noticeText">${escapeHtml(notices)}</pre>`);
html = swap(html, `<script type="module" src="app.js"></script>`, `<script type="module">\n${inlineSafe(bundle)}\n</script>`);

// 連到別的網站的超連結（<a>）不算外部資源：它不會自動載入任何東西
const markup = html
  .replace(/<!--[\s\S]*?-->/, '')
  .replace(/<script[\s\S]*?<\/script>/g, '')
  .replace(/<style[\s\S]*?<\/style>/, '')
  .replace(/<a\s[^>]*>/g, '');
if (/(?:src|href)="(?!#|data:)[^"]+"/.test(markup)) throw new Error('還有沒內嵌的外部資源');

mkdirSync(new URL('./docs/', import.meta.url), { recursive: true });
writeFileSync(new URL('./docs/index.html', import.meta.url), html);
writeFileSync(new URL('./docs/THIRD-PARTY-NOTICES.txt', import.meta.url), notices);
// 告訴 GitHub Pages 這裡是現成的靜態檔案，不必再用 Jekyll 處理
writeFileSync(new URL('./docs/.nojekyll', import.meta.url), '');
console.log(`docs/index.html  ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB，${Object.keys(presets).length} 個特效（略過 ${skip.size} 個）`);
