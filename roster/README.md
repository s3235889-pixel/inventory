# 門市排班系統（專用 Supabase 資料庫）

這個目錄提供手機友善排班頁面、可獨立調整班別欄寬的介面，以及與 Supabase 專用 `roster_*` 資料表同步的程式。

## 專案資訊

- Supabase 專案：`staff`（`xgsoumyjrasuopprrfzy`）
- 網頁入口：`roster/index.html`
- 雲端同步：`roster/cloud.js`
- 建表 / 權限 / 既有資料複製：`roster/schema.sql`
- 原有 `branches`、`staff`、`shift_types`、`roster_records` 等資料表完全保留。
- 新資料表：`roster_branches`、`roster_memberships`、`roster_people`、`roster_month_staff`、`roster_shift_types`、`roster_shift_entries`、`roster_display_settings`、`roster_month_revisions`。

## 第一次登入（必須由 Supabase 管理者設定）

原本的 `branches.password` 和 `admin_config` 舊密碼**沒有**複製到新系統，避免明文分店密碼在網頁上被猜測或洩漏。本系統改用 Supabase Authentication 的 Email + Password。

1. 開啟 [Supabase staff 專案的使用者管理](https://supabase.com/dashboard/project/xgsoumyjrasuopprrfzy/auth/users)。
2. 按 **Add user** → **Create new user**，為管理員建立 Email、強密碼。請不要在 GitHub、聊天或網頁原始碼公開管理密碼。
3. 複製新帳號的 UUID（Auth User ID）。
4. 開啟 [SQL Editor](https://supabase.com/dashboard/project/xgsoumyjrasuopprrfzy/sql/new)，**用實際 UUID 取代範例**，執行：

```sql
insert into public.roster_memberships (branch_id, user_id, role)
select id, '<貼上新帳號 UUID>'::uuid, 'owner'
from public.roster_branches
where code = 'chaozhou'
on conflict (branch_id, user_id) do update
set role = excluded.role;
```

5. 重新整理網頁，以新帳號 Email 與密碼登入，即能看見授權的分店。

### 讓同一管理員管理全部門市

```sql
insert into public.roster_memberships (branch_id, user_id, role)
select id, '<貼上新帳號 UUID>'::uuid, 'owner'
from public.roster_branches
on conflict (branch_id, user_id) do update
set role = excluded.role;
```

### 權限說明

- `owner`：允許查看及編輯分店班表。
- `editor`：允許查看及編輯分店班表。
- `viewer`：只允許查看，不允許修改。
- 沒有授權紀錄的帳號：不能讀取該分店資料。
- 網頁只放 **publishable key**；**不能**公開 Supabase service role 或 secret key。
- 分店權限真正由資料庫 RLS 限制，不能只靠前端選單判斷。

> 預設沒有建立任何新帳號，也沒有將舊分店明文密碼帶入，須完成上述設定才能使用。

## 已完成與注意事項

- 已建立八張專屬排班表，啟用 RLS，登入後依帳號獲授權的分店存取。
- 已保留舊表並一次性複製 7 間分店、30 位員工、502 筆排班紀錄。
- 手機頁面保留日期區間、拖曳排序、休假統計、圖片/JSON 匯出、欄寬調整和雙指縮放。
- 排班月份儲存採 **版本號檢查**，發現不同裝置同時修改會停止自動儲存並提示先匯出 JSON 備份，以免蓋掉別人的版本。
- 每間店的班別與欄寬獨立儲存。
- 雲端版不直接匯入 JSON：避免不經確認覆寫其他月份；但可以輸出 JSON 備份。
- 新版未提供跨月連續表格與完整的管理員帳號後台；帳號目前由 Supabase 後台建立。
- 新月份如尚未建立名單，會顯示空白，可由門市人員逐一新增；不會自動把已離職員工帶入。
- 這個版本目前先放在 GitHub 功能分支，合併前應使用實際登入帳號進行端到端測試。

## 安全性提醒

此 Supabase 專案原有舊資料表另有其自身 RLS 和歷史權限設定；新建排班表的 RLS 無法替其他舊表修補安全性。請不要把舊表的明文密碼複製到新系統。

如果未啟用 GitHub Pages，須在儲存庫 Pages 設定開啟部署；在公開網頁上不得加入密碼或私密 API key。
