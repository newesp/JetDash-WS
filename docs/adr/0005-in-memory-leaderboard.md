# 伺服器記憶體內排行榜（In-Memory Leaderboard）

Leaderboard 採伺服器記憶體維護（保留 Top 20，並於啟動時預載多筆基準 Bot 成績），不串接外部資料庫。原因在於 Render 免費版不提供永久磁碟且免費託管 Postgres 會定期過期；以純記憶體方案可確保零外部維運風險、極低延遲，並避免服務重啟後榜單空白。

## Considered Options

- **外部免費資料庫（Supabase / Upstash Redis）**：可跨重啟持久化，但增加額外帳號、金鑰管理與網路延遲，不符合輕量 Demo 的穩定性優先原則。
