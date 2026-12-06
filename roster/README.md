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

## 安全與操作注意

- GitHub 公開原始碼**不包含**私密存取金鑰，前端也不得保存服務端 service-role key。
- 沒有專屬金鑰的訪客不能查閱或修改員工班表。
- 持有編輯連結的人均可修改對應分店資料；連結相當於通行憑證，不具備個別操作者稽核。
- RLS 保護新表；前端不直接對 Data API 提出匿名讀寫。
- 每個月份的儲存含版本檢查；若其他裝置修改同一月份，會阻止較舊版本覆蓋。
- 未經實機驗證的 GitHub Pages 網頁、行動 Safari 及多人同時操作，需實際驗收後再正式交付所有門市。
