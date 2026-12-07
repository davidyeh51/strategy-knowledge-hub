# 進能服・策略層級知識庫（1.0–1.4 磐石 × 飛輪）

本專案為部署於 GitHub Pages 之純靜態前端知識庫，搭配 Supabase Auth、PostgreSQL RLS 與 Edge Function 實現企業級資安控管，並整合至單一帳號管理平台（`account-admin`）。

## 核心功能
- **麥肯錫 10 分鐘簡報架構**：完整萃取 Notion `1. 策略層級`、`1.1 經營環境`、`1.2 五年計畫`、`1.3 合作夥伴`、`1.4 研討展覽` 共 5 份完整簡報（23 頁、9 張客製繪製 SVG 圖表）。
- **全域關鍵字搜尋**：登入後支援跨 5 份簡報全文、標題、指標、標籤與講稿即時檢索，點擊結果直達對應投影片。
- **帳號管理與資安控管**：
  - 雙軌驗證：支援 **Supabase Auth 帳號密碼** 與 **60 天團隊金鑰（`skh_...`）**。
  - 零明文外洩：GitHub 公開倉庫不含任何策略簡報內容與私鑰，所有資料均由 Supabase Edge Function（`strategy-knowledge-hub`）驗證 `portal_members` 後動態回傳。
  - 統一開通／撤銷：請至 [帳號管理平台](https://davidyeh51.github.io/account-admin/) 管理 `strategy-knowledge-hub` 成員權限。
- **團隊協作備忘**：每頁簡報皆可即時寫入決策記錄、行動項、回饋與待討論問題，同步儲存於 Supabase。
