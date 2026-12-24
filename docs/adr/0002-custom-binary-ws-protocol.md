# 自訂二進位 WebSocket 協定（ArrayBuffer / DataView）

前後端即時通訊採用自訂二進位協定，以固定 Header（`version`、`msgType`、`seq`、`payloadLen`）搭配 `ArrayBuffer` / `DataView` 編解碼 Body，並以 HTTP REST 提供健康檢查與排行榜查詢。選擇手寫 `DataView` 而非 JSON 或 Protobuf，是因為零外部依賴可避開 `protobufjs` 在 Cocos Creator 3.x `web-mobile` 打包時的 ESM/CJS/eval 相容性問題，且能完整呈現位元組順序、封包壓縮與封包/解包邊界測試。

## Considered Options

- **Binary Header + Protobuf (`protobufjs`)**：貼近大型遊戲實務，但增加 `.proto` codegen 流程與 Cocos 模組相容風險。
- **純 JSON over WebSocket**：實作成本最低，但缺乏二進位 Framing 與封包解包設計深度，頻寬開銷也較高。
