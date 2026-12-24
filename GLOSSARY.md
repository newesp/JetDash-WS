# JetDash-WS

多人即時噴射競速 H5 遊戲的核心領域詞彙。

## Language

**Room**:
承載多位參賽者連線、等待配對並進行賽事的房間容器。
_Avoid_: Lobby, Channel, Session

**Match**:
在一個 **Room** 內進行的一局完整賽事生命週期，依序經過等待、倒數、競速與結算階段。
_Avoid_: Game, Round, Session

**Racer**:
參與一場 **Match** 的賽道角色，包含真人操作與伺服器 AI 補位角色。
_Avoid_: Player, Character, Avatar

**Jetpack Energy**:
**Racer** 啟動噴射上升時消耗、放開噴射時回復的能量資源。
_Avoid_: Fuel, Stamina, Mana

**Stomp**:
一名 **Racer** 從上方落到另一名 **Racer** 頭頂時觸發的干擾事件，使上方者獲得彈跳、下方者短暫減速。
_Avoid_: Bounce, Hit, Crush

**Course**:
由確定性隨機種子生成的固定長度賽道，包含所有 **Hazard**、**Boost Pad** 與 **Star** 的空間配置。
_Avoid_: Track, Map, Level, Stage

**Hazard**:
位於 **Course** 上、碰撞後會使 **Racer** 短暫減速並進入無敵硬直的阻礙物（如高空雷射或地面擋板）。
_Avoid_: Obstacle, Trap, Barrier

**Boost Pad**:
位於 **Course** 地面上、經過時會賦予 **Racer** 短暫高速衝刺的機關。
_Avoid_: SpeedUp, Pad, Turbo

**Star**:
散布於 **Course** 上的可收集物件，用於累加 **Match** 結算積分。
_Avoid_: Coin, Pickup, Item

**Leaderboard**:
伺服器維護的 **Match** 歷史前 20 名最高分榜單。
_Avoid_: Ranking, HighScore, Scoreboard
