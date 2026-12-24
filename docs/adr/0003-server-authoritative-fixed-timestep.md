# Server Authoritative 固定步長物理與 Client 預測插值

每場 Match 的物理模擬、障礙碰撞、Stomp 判定與衝線名次皆由 Node.js 伺服器以固定步長（Fixed Timestep）權威計算並廣播快照；Client 僅傳送帶序號（`inputSeq`）的噴射輸入封包，並在本地執行輸入預測（Client Prediction）與他機插值（Entity Interpolation）。這樣做能避免客戶端竄改速度或名次，確保多人 Stomp 與終點判定完全一致，並因前後端共用純 TypeScript `packages/game-core` 而可做確定性（Deterministic）單元測試。

## Considered Options

- **Client 各自模擬並回報座標（Server Relay）**：後端實作簡單，但容易產生踩頭判定分歧、終點名次不一致與作弊漏洞。
