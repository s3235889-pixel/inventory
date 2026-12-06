# 免登入雲端排班系統

此版本使用 **專屬安全連結**，不需要建立 Supabase Auth 帳號、不需要輸入 Email 或密碼。
透過連結中的隨機金鑰，Supabase Edge Function 只授權指定分店（或管理者全部分店）。
**請勿將專屬金鑰寫入 GitHub、公開網站原始碼、QR Code 公開海報或聊天群組。**

## 架構與檔案

- `index.html`：手機排班介面、日期區間、班別欄寬 40～200 px、縮放與 JSON/PNG 備份
- `cloud.js`：從網址片段 `#key=...` 取得私密金鑰、雲端同步與分店切換
- `schema.sql`：8 張 `roster_*` 專屬資料表、資料隔離與原始資料複製
- `secure-link.sql`：權限金鑰雜湊表與原子性儲存函式（絕不對 anon 授權）
- `edge-function/index.ts`：`roster-share` 後端 API，驗證金鑰，使用伺服器私密金鑰存取資料庫
- Supabase 專案：`staff`（ID: `xgsoumyjrasuopprrfzy`）

## 存取方式

1. 管理者建立隨機 256-bit 金鑰，資料庫僅存其 SHA-256 雜湊（`roster_access_keys`）。
2. 以 `https://<部署網域>/roster/#key=<64位安全金鑰>` 的格式開啟專屬連結。
3. 直接顯示可用分店和班表，**不顯示登入畫面**。
4. 同一個專屬連結可以在手機或電腦開啟，多裝置使用同一份 Supabase 班表。
5. 若連結外洩，將 `roster_access_keys.active` 設為 `false`，即可撤銷，重新建立新連結。

> GitHub 預設分支須含此目錄且 GitHub Pages 啟用，才能使用 GitHub Pages 網址。
> 在 Pages 啟用之前，連結可能無法開啟。不要將原始碼所在的 GitHub URL 誤當成執行中網站。

## 新增某一分店的專用連結（於 Supabase SQL Editor 執行）

```sql
with secret as materialized (
  select encode(gen_random_bytes(32), 'hex') as token
), created as (
  insert into public.roster_access_keys (token_hash, branch_id, role, label)
  select encode(sha256(convert_to(secret.token, 'UTF8')), 'hex'), b.id,
         'editor', '潮州店專屬連結'
  from secret cross join public.roster_branches b where b.code = 'chaozhou'
  returning id
)
select secret.token from secret cross join created;
```

請自行複製並安全保存 SQL 結果中的 `token`。**只把 token 給授權的人**。其他分店可替換 `chaozhou`。
要建立所有分店的管理連結，`branch_id` 設 `NULL` 且 `role` 設為 `owner`。

## 撤銷連結

```sql
update public.roster_access_keys
set active = false
where id = '<對應金鑰的 UUID>'::uuid;
```

## 保留既有資料

建立新資料表時，已核對複製 7 間分店、30 名員工、502 筆排班。
舊 `branches`、`staff`、`shift_types`、`roster_records` 等資料表保留未修改。


## 2026-12 功能：固定預休、班別管理與常用置頂

### 指定當月固定預休

1. 在手機快捷列點「📅 預休」（或展開「⚙ 工具」點「固定預休」）。
2. 選擇員工，勾選每週固定預休的星期（可複選）。
3. 選擇「只填空白，保留已有班別」或「覆蓋所選日期的原班別」，可先預覽受影響的日期。
4. 點「套用當月預休」。會套用目前月份的完整日期，即使只顯示 7 天仍會處理整月；同一員工其他未勾選星期不會清除。
5. 星期選擇與當月班表一起同步到 Supabase 的 `roster_month_fixed_preoff`，可以使用「復原」撤銷；新月份不自動沿用。

### 班別快速搜尋、修改與排序

- 點班表日期格子會開啟可搜尋的班別清單，可依名稱或部分代碼搜尋。
- 點「⚙ 班別」可搜尋、編輯班別名稱、底色、是否計入休假統計。
- 每個班別可點「☆ 置頂」標為「★ 常用」；常用班別固定優先顯示，其次集中「木」開頭班別。
- 同一群組中可按住 ☰ 上下拖曳排序，也支援焦點在 ☰ 時按鍵盤上下鍵。
- 搜尋後拖曳只重排搜尋結果中的同群組班別，隱藏的班別保留位置。分組不同時，先用常用星號調整分組。
- 順序、班別名稱及顏色會同步到 Supabase，不只存在目前這台手機。
- 不允許刪除已有排班紀錄的自訂班別，請直接修改名稱或顏色。

### 雲端實作

- `roster/enhancements.sql`：新增 `roster_month_fixed_preoff`、班別 `is_favorite` 欄位、原子月份儲存及班別排序函式。
- `roster/roster-features.css` 和 `roster/roster-features.js`：手機端互動介面。
- `roster/cloud.js`：同步 `weekly_off_rules` 與班別編輯 API。
- `roster/edge-function/index.ts`：服務端驗證安全連結、存取控制與新功能 API。
- 獨立月份的預休規則和班表在同一個資料庫交易中存檔，避免一邊成功、一邊失敗。
- 現有 7 間分店、30 位員工、502 筆舊班表在建表和功能升級時都保留。

## 安全與操作注意

- GitHub 公開原始碼**不包含**私密存取金鑰，前端也不得保存服務端 service-role key。
- 沒有專屬金鑰的訪客不能查閱或修改員工班表。
- 持有編輯連結的人均可修改對應分店資料；連結相當於通行憑證，不具備個別操作者稽核。
- RLS 保護新表；前端不直接對 Data API 提出匿名讀寫。
- 每個月份的儲存含版本檢查；若其他裝置修改同一月份，會阻止較舊版本覆蓋。
- 未經實機驗證的 GitHub Pages 網頁、行動 Safari 及多人同時操作，需實際驗收後再正式交付所有門市。
