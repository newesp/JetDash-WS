# Cocos Creator 3.x 薄渲染殼層與純 TypeScript 核心解耦

本專案採用 pnpm Monorepo，將協定編解碼（`packages/protocol`）與遊戲物理、碰撞、物件池、狀態機（`packages/game-core`）抽離為純 TypeScript 套件，`apps/client` 僅作為 Cocos Creator 3.x 的渲染、音效與輸入殼層。這樣做是因為 Cocos Creator 3.x 的 `web-mobile` 打包依賴本機編輯器執行檔，無法在 GitHub Actions 免費雲端或 Vercel 直接建置；解耦後，所有核心邏輯與後端都能在雲端跑完整的 Lint、型別檢查與自動化測試，同時讓前後端共用同一份物理與協定程式碼。

## Considered Options

- **PixiJS / Phaser 3 + Webpack**：可 100% 雲端自動化建置與部署 Vercel，但無法展現 Cocos Creator 3.x 開發能力。
- **全部邏輯寫在 Cocos Creator `assets/` 內**：開發初期較直覺，但難以脫離引擎跑單元測試，也無法與 Node.js 後端共用核心物理與協定。

## Consequences

- `apps/client` 的 `web-mobile` 產物需透過本機建置腳本產出後再部署至 Vercel；`packages/*` 與 `apps/server` 則由 GitHub Actions 與 Render 全自動執行 CI/CD。
