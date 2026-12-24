# 確定性種子賽道（Seeded PRNG Course）

每場 Match 開局時，伺服器僅透過封包下發單一 32-bit `courseSeed`，前後端使用 `packages/game-core` 內相同的確定性 PRNG 產生完全一致的 Course（包含 Hazard、Boost Pad 與 Star 座標）。這樣做大幅降低了開局封包體積，同時保證 Client 本地預測與 Server 權威碰撞看到的是完全相同的障礙配置。

## Considered Options

- **Server 生成完整障礙陣列後透過 WebSocket 下發**：封包體積較大，且增加序列化複雜度，對固定規則生成的賽道沒有必要。
