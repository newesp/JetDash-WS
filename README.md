# JetDash-WS

致敬《Rabbids Wild Race》核心體驗的多人即時噴射競速 H5 遊戲，採 **Cocos Creator 3.8.x** 前端薄殼層搭配 **Node.js + TypeScript + WebSocket 權威伺服器**，並自研零依賴的二進位協定與確定性物理核心。

## 玩法特色

- **6 位原創 Q 版噴射動物選手**：Jet Bunny、Rocket Bear、Sparky Cat、Turbo Fox、Astro Frog、Dash Panda（均已裁切去背並正規化為 `256×256` 透明 PNG，交由 Cocos Auto Atlas 合圖）。
- **單鍵極簡操作**：PC 按住空白鍵／滑鼠左鍵、手機長按螢幕即可啟動噴射背包（消耗 **Jetpack Energy**，放開回復；地面回復較快）。
- **即時 6 人房間＋AI Bot 補位**：進房倒數 3 秒後由伺服器 AI Bot 補滿立即開跑，免登入即可遊玩，開多個分頁即可真人對戰。
- **核心競速機制**：3000m 確定性種子賽道（**Course**）、高空雷射／地面擋板 **Hazard**（減速硬直 0.8s＋無敵閃爍，不直接淘汰）、**Boost Pad** 加速帶、**Stomp** 踩頭彈跳干擾、**Star** 收集計分、衝線領獎台與 **Leaderboard**。

## 系統架構

```mermaid
flowchart LR
  subgraph Client["apps/client (Cocos Creator 3.8 / Vercel)"]
    UI["Lobby / HUD / Result"]
    Render["Background / Course / RacerView"]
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
- **確定性物理與底層元件（`@jetdash/game-core`）**
  - `ObjectPool<T>` 泛型物件池（複用節點與粒子，熱路徑零 GC 抖動）。
  - `SeededRng`（Mulberry32）確定性賽道生成＋`CourseIndex` $O(\log N + K)$ 二分搜尋查詢索引。
  - 20Hz **Server Authoritative** 固定步長模擬＋Client 輸入預測重播與遠端快照插值。
- **前端渲染效能（`apps/client`）**
  - `racers.pac` Auto Atlas 合圖減少 Draw Call。
  - 可視區裁剪（Viewport Culling）：僅向 `NodePoolManager` 借用畫面內的障礙、加速帶與星星。
  - 背景層純節點位移滾動（無每幀重繪 `Graphics`）；粒子池上限 64 個節點。
  - 零外部音訊素材的 Web Audio `AudioSynth` 合成音效。

## 目錄結構

```text
JetDash-WS/
├── packages/
│   ├── protocol/          # @jetdash/protocol：二進位編解碼、PacketFramer、型別
│   └── game-core/         # @jetdash/game-core：ObjectPool、CourseIndex、物理、Bot、預測插值
├── apps/
│   ├── server/            # @jetdash/server：Node.js + ws 權威伺服器、Leaderboard、REST API
│   └── client/            # Cocos Creator 3.8.x 薄渲染殼層與 6 隻角色素材
├── scripts/
│   ├── slice_sprites.py   # 角色圖自動裁切、邊界洪泛去背與基準線對齊腳本
│   └── sync-cocos-shared.mjs  # 同步共用 TS 模組至 apps/client/assets/scripts/vendor/
├── docs/adr/              # 架構決策紀錄 (ADR 0001–0005)
├── GLOSSARY.md            # 領域術語表
├── render.yaml            # Render 部署藍圖
└── vercel.json            # Vercel 靜態部署設定
```

## 本機開發

需求：Node.js `>=22`、pnpm `12.x`（選配：Cocos Creator `3.8.x` 用於預覽與打包前端）。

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

### 在 Cocos Creator 3.8.x 開啟前端

1. 先執行 `pnpm sync:client` 產生 `apps/client/assets/scripts/vendor/`。
2. 以 **Cocos Creator 3.8.x** 開啟 `apps/client/` 目錄。
3. 開啟 `assets/scenes/Main.scene`，確認 `Canvas` 節點已掛載 `JetDashBootstrap` 元件（若編輯器升級場景時未自動掛載，手動新增元件即可）。
4. 按下預覽即可自動連線至本機 `ws://localhost:3001/ws`（亦可透過 URL query `?ws=...&api=...` 覆寫連線位址）。

### 重新切圖產生角色 Sprite

```bash
python scripts/slice_sprites.py
```

## 測試與 CI/CD

- **Protocol 層**：11 種封包 round-trip、UTF-8 中文暱稱、6 人快照 `117 bytes` 驗證、非零 `byteOffset` View、毀損／截斷／超長封包、`PacketFramer` 黏包拆包回復。
- **Game-Core 層**：`ObjectPool` 複用與防重複釋放、確定性 **Course** 生成與淨空保證、`CourseIndex` 與線性掃描一致驗證、物理確定性、**Jetpack Energy**、**Hazard** 無敵幀、**Boost Pad**、**Star** 唯一拾取、**Stomp**、預測與插值。
- **Server 整合層**：真實啟動 HTTP + WS 伺服器，驗證 `/health`、`/leaderboard`、雙真人＋4 Bot 完整賽事流程、斷線重連寬限期、異常二進位封包回傳 `ERROR` 且不崩潰。
- **GitHub Actions CI**（[.github/workflows/ci.yml](./.github/workflows/ci.yml)）：每次 push `main` 或開 PR 自動跑 `sync:client` → `build` → `lint` → `format:check` → `typecheck` → `typecheck:client` → `test:coverage`。

## 部署指南

### 後端（Render Free Tier）

1. 將此 Repo 連結至 Render，選擇 **Blueprint**（讀取 [render.yaml](./render.yaml)）。
2. 設定 **UptimeRobot** 每 5–10 分鐘 `GET https://<your-service>.onrender.com/health` 避免閒置 15 分鐘休眠。
3. 前端 `NetworkClient` 已內建冷啟動偵測（`/health` 超過 2.5 秒會在大廳顯示「喚醒伺服器中...」）。

### 前端（Vercel）

1. 更新 `apps/client/assets/scripts/config.ts` 中的預設 Render `wsUrl` / `apiBaseUrl`。
2. 在 Cocos Creator 3.8 建置 **Web Mobile**（輸出至 `apps/client/build/web-mobile`）。
3. 執行 `npx vercel --prod`（依 [vercel.json](./vercel.json) 設定發布並套用 `/assets/**` 長期快取標頭）。
