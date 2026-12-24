# JetDash-WS

致敬《Rabbids Wild Race》核心體驗的多人即時噴射競速 H5 遊戲，採 **Cocos Creator 3.8.5** 前端薄殼層搭配 **Node.js + TypeScript + WebSocket 權威伺服器**，並自研零依賴的二進位協定與確定性物理核心。

- **線上試玩（Vercel）**：https://jetdash-ws.vercel.app/
- **後端服務（Render）**：https://jetdash-ws-server.onrender.com/health（WebSocket：`/ws`、排行榜：`/leaderboard`）

## 玩法特色

- **6 位原創 Q 版噴射動物選手（三態動畫）**：Jet Bunny、Rocket Bear、Sparky Cat、Turbo Fox、Astro Frog、Dash Panda（每位具備 `run1` / `run2` / `fly` 共 18 張 `192×192` 透明 PNG，透過 `racers.pac` Auto Atlas 打包合圖）。
- **單鍵極簡操作與順暢手感**：PC 按住空白鍵／滑鼠左鍵、手機長按螢幕即可啟動噴射背包（即時起跳初速、升力 `96`、重力 `42`、友善碰撞箱內縮 `0.25m`）。
- **即時 6 人房間＋AI Bot 補位**：進房完整 `3 → 2 → 1 → GO!` 倒數後由伺服器 AI Bot 補滿立即開跑，免登入即可遊玩，開多個分頁即可真人對戰。
- **6 種街機變化賽道（1400m）**：跨欄＋6 顆星星弧線、高空雷射隧道＋地面加速帶、正弦波穿行＋9 顆星星波浪、高低分岔高風險高回報路線、加速帶飛躍雙障礙、階梯式升空跳台（每場 100–140 顆星星，支援連吃五聲音階遞升音效）。
- **核心競速機制**：**Course** 確定性種子生成、**Hazard** 減速硬直＋無敵閃爍、**Boost Pad** 加速帶、**Stomp** 踩頭彈跳干擾、**Star** 收集計分、衝線領獎台與 **Leaderboard**。

## 系統架構

```mermaid
flowchart LR
  subgraph Client["apps/client (Cocos Creator 3.8.5 / Vercel)"]
    UI["Lobby / HUD / Result"]
    Render["ProceduralAtlas / Background / Course / RacerView"]
    Net["NetworkClient + PacketFramer"]
    Pred["ClientPredictor / Interpolator"]
  end

  subgraph Shared["純 TypeScript 共用核心"]
    Proto["packages/protocol\n二進位協定 (DataView)"]
    Core["packages/game-core\n固定步長物理 / ObjectPool / CourseIndex"]
  end

  subgraph Server["apps/server (Node.js + ws / Render)"]
    HTTP["HTTP /health & /leaderboard"]
    WS["WebSocket /ws"]
    Room["GameRoom / RoomManager / Bot AI"]
    LB["In-Memory Top-20 Leaderboard"]
  end

  Client -->|"pnpm sync:client"| Shared
  Server -->|"workspace:*"| Shared
  Net <-->|"Binary Frames (117B Snapshot)"| WS
  Net -->|"REST"| HTTP
```

領域詞彙與重要架構取捨請見 [GLOSSARY.md](./GLOSSARY.md) 與 [docs/adr/](./docs/adr/)。

## 協定與效能亮點

- **自訂 Big-Endian 二進位協定（`@jetdash/protocol`）**
  - 固定 12-byte Header：`magic (0x4A44)` + `version (u8)` + `msgType (u8)` + `seq (u32)` + `payloadLen (u32)`。
  - 快照欄位採定點量化（`x`: `u16` 0.1m、`y`: `u16` 0.01m、`vx/vy`: `i16` 0.01m/s、`energy`: `u8` 0..255），**6 名 Racer 的 `matchSnapshot` 僅 117 bytes**。
  - 內建 `PacketFramer` 處理黏包、拆包與毀損封包回復；所有 `DataView` 均綁定 `byteOffset` / `byteLength`。
- **確定性物理與平滑同步（`@jetdash/game-core`）**
  - `ObjectPool<T>` 泛型物件池（複用節點與粒子，熱路徑零 GC 抖動）。
  - `SeededRng`（Mulberry32）確定性賽道生成＋`CourseIndex` $O(\log N + K)$ 二分搜尋查詢索引。
  - 20Hz **Server Authoritative** 固定步長模擬；前端 `ClientPredictor` 雙幀插值＋指數誤差衰減回正，`SnapshotInterpolator` 採 Server `elapsedMs` 單調時間軸緩衝插值，徹底消除網路抖動。
- **前端渲染效能（`apps/client`）**
  - **Draw Call 由 97 降至 14**（`-85.6%`）、Triangle 由 **4,036 降至 600**（`-85.1%`）。
  - `ProceduralAtlas.ts` 啟動時以離屏 `<canvas>` 一次繪製 512×512 共用貼圖集（天空、雲朵、無縫山丘、路緣、星星、障礙、雷射、加速帶、終點拱門、粒子、陰影、HUD 膠囊），全場景與背景／賽道合批，零每幀 `Graphics` 網格重建。
  - 分層合批：`ShadowLayer`、`RacerSpriteLayer`、`HudBgLayer`、`HudTextLayer` 分離渲染，確保 6 隻動物 `racers.pac` Sprite 不被陰影打斷合批。
  - `HudView` 純 `scaleX` 縮放進度／能量條、Label 髒檢查、主迴圈複用 `Set`/`Array` 緩衝區與 O(N) 名次計算，實現熱路徑零 GC。
  - 零外部音訊素材的 Web Audio `AudioSynth` 合成音效。

## 目錄結構

```text
JetDash-WS/
├── packages/
│   ├── protocol/          # @jetdash/protocol：二進位編解碼、PacketFramer、型別
│   └── game-core/         # @jetdash/game-core：ObjectPool、CourseIndex、物理、Bot、預測插值
├── apps/
│   ├── server/            # @jetdash/server：Node.js + ws 權威伺服器、Leaderboard、REST API
│   └── client/            # Cocos Creator 3.8.5 薄渲染殼層與 18 格三態角色素材
│       └── build/web-mobile/  # Web Mobile 靜態建置產物（供 Vercel 直接部署）
├── scripts/
│   ├── slice_sprites.py   # 角色圖自動裁切、邊界洪泛去背與基準線對齊腳本
│   └── sync-cocos-shared.mjs  # 同步共用 TS 模組至 apps/client/assets/scripts/vendor/（自動移除 .js 副檔名）
├── docs/adr/              # 架構決策紀錄 (ADR 0001–0005)
├── GLOSSARY.md            # 領域術語表
├── render.yaml            # Render 部署藍圖
└── vercel.json            # Vercel 靜態部署設定
```

## 本機開發

需求：Node.js `>=22`、pnpm `12.x`（選配：Cocos Creator `3.8.5` 用於預覽與打包前端）。

```bash
# 1. 安裝依賴
pnpm install

# 2. 同步共用 TS 模組到 Cocos Creator 專案
pnpm sync:client

# 3. 啟動本機後端伺服器 (預設 http://localhost:3001 & ws://localhost:3001/ws)
pnpm dev:server

# 4. 執行完整檢查（同步 + build + lint + format + typecheck + client typecheck + test）
pnpm check
```

### 在 Cocos Creator 3.8.5 開啟前端

1. 先執行 `pnpm sync:client` 產生 `apps/client/assets/scripts/vendor/`。
2. 以 **Cocos Creator 3.8.5** 開啟 `apps/client/` 目錄。
3. 開啟 `assets/scenes/Main.scene`，確認 `Canvas` 節點已掛載 `JetDashBootstrap` 元件。
4. 按下預覽即可自動連線至本機 `ws://localhost:3001/ws`（亦支援透過 URL query `?ws=...&api=...` 覆寫連線位址）。

### 重新切圖產生角色 Sprite

```bash
python scripts/slice_sprites.py
```

## 測試與 CI/CD

- **Protocol 層**：11 種封包 round-trip、UTF-8 中文暱稱、6 人快照 `117 bytes` 驗證、非零 `byteOffset` View、毀損／截斷／超長封包、`PacketFramer` 黏包拆包回復。
- **Game-Core 層**：`ObjectPool` 複用與防重複釋放、確定性 **Course** 生成與 6 種街機段落驗證、`CourseIndex` 與線性掃描一致驗證、物理確定性、**Jetpack Energy**、**Hazard** 無敵幀、**Boost Pad**、**Star** 唯一拾取、**Stomp**、預測與插值。
- **Server 整合層**：真實啟動 HTTP + WS 伺服器，驗證 `/health`、`/leaderboard`、雙真人＋4 Bot 完整賽事流程、斷線重連寬限期、異常二進位封包回傳 `ERROR` 且不崩潰。
- **GitHub Actions CI**（[.github/workflows/ci.yml](./.github/workflows/ci.yml)）：每次 push `main` 或開 PR 自動跑 `sync:client` → `build` → `lint` → `format:check` → `typecheck` → `typecheck:client` → `test:coverage`。

## 部署指南

### 1. 後端部署（Render Free Tier）

1. 將此 GitHub Repo 連結至 Render，選擇 **Blueprint**（自動讀取 [render.yaml](./render.yaml)）。
   - Build Command：`pnpm install --frozen-lockfile && pnpm --filter @jetdash/protocol build && pnpm --filter @jetdash/game-core build && pnpm --filter @jetdash/server build`
   - Start Command：`node apps/server/dist/index.js`
   - Health Check Path：`/health`
2. 每次 push 到 `main` 時，Render 會自動重新建置並部署。
3. **防冷啟動休眠**：設定 **UptimeRobot** 每 5–10 分鐘 `GET https://jetdash-ws-server.onrender.com/health`；前端 `NetworkClient` 亦已內建冷啟動偵測（超過 2.5 秒會在大廳顯示「喚醒伺服器中...」）。

> 注意：Render 根路徑 `/` 回傳 `{"error":"Not Found"}` 屬正常行為，請改開 `/health` 或 `/leaderboard` 驗證服務狀態。

### 2. 前端建置（Cocos Creator 3.8.5 Web Mobile）

因為 Vercel 雲端環境不含 Cocos Creator 編輯器，本專案採「**本機建置 `web-mobile` → commit 靜態產物 → Vercel 自動部署**」的流程（[`.gitignore`](./.gitignore) 已放行 `apps/client/build/web-mobile/`）。

#### 方式 A：Cocos Creator GUI Build

1. 在編輯器開啟 **Build** 面板，Platform 選 **`Web Mobile`**。
2. `Build Path` 維持預設 `project://build`（輸出至 `apps/client/build/web-mobile`）。
3. `Start Scene` 勾選 `db://assets/scenes/Main.scene`，`Orientation` 選 `landscape`，點 **Build**。

#### 方式 B：Cocos Creator 命令列 Build（推薦，無 `Web Mobile` 分頁時使用）

先確認 `apps/client/assets/scripts/config.ts` 內的預設 `wsUrl` / `apiBaseUrl` 已指向 Render URL，接著在 Windows PowerShell 執行：

```powershell
# 先同步共用核心模組
pnpm sync:client

# 使用 Cocos Creator 3.8.5 CLI 打包 Web Mobile（會讀取 apps/client/settings/v2/packages/builder.json）
Start-Process `
  -FilePath "C:\ProgramData\cocos\editors\Creator\3.8.5\CocosCreator.exe" `
  -ArgumentList @(
    "--project", "$PWD\apps\client",
    "--build", "platform=web-mobile;debug=false;md5Cache=true;buildPath=project://build;outputName=web-mobile;startScene=4c2d8a10-91b7-4e65-a230-jetdashscene1"
  ) `
  -Wait -PassThru
```

- CLI 回傳 exit code **`36`** 代表建置成功（第一次編譯引擎約需 3–5 分鐘，產物大小約 **`8.6 MB`**）。
- 建置完成後請確認 `apps/client/build/web-mobile/index.html` 已生成。

### 3. 前端部署（Vercel）

[vercel.json](./vercel.json) 已設定 `outputDirectory: "apps/client/build/web-mobile"` 與 `/assets/**` 長期快取標頭：

```bash
git add .gitignore apps/client/build/web-mobile
git commit -m "chore(client): update web-mobile build output"
git push origin main
```

Push 後 Vercel 會自動部署至 `https://jetdash-ws.vercel.app/`（若不想將靜態產物放進 Git，也可以在本機直接執行 `npx vercel --prod apps/client/build/web-mobile` 手動發佈）。

> **更新注意事項**：
>
> - 每次修改 `packages/*` 或 `apps/client/assets/*` 後，請務必重新執行 **Web Mobile Build** 並 commit `apps/client/build/web-mobile/`，Vercel 上的畫面才會同步更新。
> - 若調整了物理常數或封包格式，請確認 Render 與 Vercel 兩端已同時部署至相同 commit。
