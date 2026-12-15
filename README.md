# Phosphor 音樂視覺化

在瀏覽器裡執行的音樂視覺化工具。畫面會跟著聲音的節奏與頻率即時變化，有 MilkDrop 特效、頻譜、波形三種模式，可以從一百個特效裡搜尋、挑選並加入最愛。

聲音有四種來源：

1. **擷取系統或分頁音訊**：音樂留在原本的地方播，這一頁只負責畫面。
2. **開啟音檔或影片檔**：選一個或多個檔案，或直接拖進來。影片檔只會取出聲音，不顯示畫面。
3. **麥克風**：聽現場的聲音，例如樂器或喇叭放的音樂。
4. **示範訊號**：內建的合成節拍，用來先看看特效。

全部在瀏覽器裡完成：不連任何外部服務，聲音只會即時讀取，不存檔、不上傳。

## 使用

用電腦版的 Chrome 或 Edge 開啟頁面，選一個聲音來源。

擷取音訊時，瀏覽器會跳出選擇分享內容的視窗。建議選中間的「視窗」，挑正在播音樂的那個視窗，並勾選「分享分頁音訊」。擷取必須透過 HTTPS 或本機開啟，而且頁面不能被嵌在別的網頁裡。

內建 390 個 MilkDrop 特效。特效沒有鎖定時會自動切換。在特效清單下方可以選多久換一次（15 秒到 5 分鐘），也可以打開「跟著重拍」，讓切換落在音樂的重拍上。

面板有三種顯示方式：**固定**在畫面上、**自動**（3.5 秒沒有動作就收起，移動滑鼠就回來）、**收起**（點一下畫面才回來）。

右上角有三個輸出功能：

- **浮動小窗**：把畫面彈成永遠在最上層的小視窗，切到別的分頁或視窗時畫面照樣會動。需要 Chrome 或 Edge，而且這個分頁要留著別關。
- **截圖**：把當下的畫面存成 PNG。
- **錄影**：把畫面和聲音錄成 WebM 影片，再按一次停止並存檔，最長 10 分鐘。全程在自己的電腦上完成，不會上傳。示範訊號沒有聲音，只會錄到畫面。

有聲音來源在跑的時候，頁面會請瀏覽器保持螢幕開啟，放著當背景畫面不會被系統關掉螢幕。

| 按鍵 | 功能 |
| --- | --- |
| `1` `2` `3` | MilkDrop／頻譜／波形 |
| `P` | 特效清單 |
| `←` `→` `N` | 上一個／下一個特效 |
| `L` | 鎖定目前的特效 |
| `S` | 加入或移出最愛 |
| `F` | 全螢幕 |
| `H` | 切換面板的顯示方式：固定／自動／收起 |
| `I` | 浮動小窗 |
| `C` | 截圖 |
| `R` | 開始／停止錄影 |
| `空白鍵` | 播放／暫停（開啟檔案時） |
| `↑` `↓` | 音量（開啟檔案時） |

## 資料夾

| 路徑 | 內容 |
| --- | --- |
| `src/` | 原始碼：頁面、樣式、程式 |
| `docs/` | 打包好的網站，GitHub Pages 發佈這個資料夾 |
| `build.mjs` | 把 `src/` 打包成 `docs/index.html` |
| `server.mjs` | 只綁定本機的預覽伺服器 |

`docs/index.html` 把樣式、程式、函式庫與字型全部內嵌，不依賴任何外部網址，也可以單獨傳給別人直接開啟。

## 開發

需要 Node.js 18 以上。

```
npm install
npm run build
npm start
```

特效來自 `butterchurn-presets` 的四個特效包，打包時合併、去掉重複，並略過 `src/preset-skip.json` 列出的那幾個（實測畫面全黑）。

改了 `src/` 之後要重新執行 `npm run build`，再把 `docs/` 一起提交。預覽網址是 `http://127.0.0.1:4810/`。

## 發佈到 GitHub Pages

1. 把這個資料夾推到 GitHub 的 repository。
2. 到 Settings → Pages，Source 選「Deploy from a branch」，分支選 `main`、資料夾選 `/docs`。
3. 同一頁勾選「Enforce HTTPS」。

GitHub Pages 的網站是公開的，任何拿到網址的人都能開啟。

## 第三方元件

| 元件 | 授權 |
| --- | --- |
| [Butterchurn](https://github.com/jberg/butterchurn) | MIT |
| [Butterchurn Presets](https://github.com/jberg/butterchurn-presets) | MIT |
| [Doto](https://github.com/oliverlalan/Doto) | SIL Open Font License 1.1 |
| [Chakra Petch](https://github.com/m4rc1e/Chakra-Petch) | SIL Open Font License 1.1 |

完整的著作權與授權文字在 `docs/THIRD-PARTY-NOTICES.txt`，同一份內容也寫在 `docs/index.html` 的開頭。
