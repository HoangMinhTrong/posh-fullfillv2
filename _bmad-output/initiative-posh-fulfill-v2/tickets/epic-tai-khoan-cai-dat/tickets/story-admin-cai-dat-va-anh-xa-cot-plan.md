---
title: 'Admin lưu cài đặt chung, giá vốn và ánh xạ cột sheet Team'
type: feature
ticket: 2
created: '2026-12-08'
status: built
baseline_revision: '6c1b4edae0ee4b754817c57aeb457a969b686775'
route: full
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
  - _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E05-REQ-11, E05-REQ-12, E05-REQ-13, E05-REQ-14, E05-REQ-15, E05-REQ-16, E05-REQ-17, INV-6, INV-10, OKR-5, OKR-6

**Problem:** Cài đặt chung, giá vốn và vị trí cột sheet Team đang ghi cứng trong app cũ. Sheet Team thêm hoặc đổi chỗ cột thì phải sửa code.

**Approach:** Thêm tab **Cài đặt** cho admin gồm ba phần: cài đặt chung, giá vốn, Ánh xạ cột. Mỗi phần lưu riêng, ghi nhật ký. Lõi `core` có ánh xạ mặc định và hàm tìm cột theo tên tiêu đề. Nút "Kiểm với sheet Team" đọc dòng tiêu đề bằng token Google của admin và báo tên cột không có.

## Boundaries & Constraints

**Always:** `INV-6` — mỗi lần lưu ghi người làm, thời điểm, giá trị cũ, giá trị mới vào `audit_log` trong cùng transaction. `INV-10` — chỉ admin đọc và sửa qua `/api/admin/settings/*`. Chỉ **đọc** dòng 1 của tab sheet Team; tìm cột theo tên, không theo vị trí (INV-3). Tiền lưu `numeric(10,2)`.

**Never:** ghi, tạo tab hay sửa gì trong sheet Team (INV-1, INV-9, AD-14). Ghi dòng fulfill ra sheet (E03). Catalog mẫu, bảng màu (E02). Tên Seller theo người (lấy tên hiển thị, thuộc E03). Gọi Google từ trình duyệt (AD-6).

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E05-REQ-12 | Lần đầu mở Cài đặt | DB chưa có cài đặt chung | Trả giá trị app cũ: Team "Trọng", Shop danielle78999→DE40, trudismith965→HT22, sheet, tab "Team Trọng", hai thư mục Drive | No error expected |
| E05-REQ-12 | Lưu cài đặt chung | Đổi tab thành "Team B" | Đọc lại thấy "Team B" | Thiếu ID sheet/tab, Shop trùng → 400 |
| E05-REQ-13 | Lưu giá vốn | "Classic T-Shirt" + "S" = "5,49" | Đọc lại `5.49` | Giá âm, không phải số, cặp trùng → 400 |
| E05-REQ-16 | DB trống | Chưa lưu Ánh xạ cột | Đủ 27 trường B..AB với tên tiêu đề app cũ (Month … Tracking) | No error expected |
| E05-REQ-14 | Lưu Ánh xạ cột | Đổi "Tracking" → "Tracking số" | Đọc lại thấy tên mới | Tên trống hoặc trùng → 400 |
| E05-REQ-15 | Kiểm ánh xạ | Sheet không còn cột "Tracking" | Danh sách thiếu = ["Tracking"] | — |
| E05-REQ-15 | Kiểm khi không đọc được sheet | Admin không có token, sheet sai ID hoặc không có quyền | Thông báo tiếng Việt nói rõ lý do | 409 `NEED_RELOGIN` / 502 `SHEET_UNREADABLE` |
| E05-REQ-17 | Tìm cột | Tiêu đề đổi chỗ; khác hoa thường, thừa khoảng trắng | Đúng chỉ số cột của từng trường | Thiếu → nằm trong `missing` |
| E05-REQ-11 | Đổi giá vốn | 5.49 → 5.99 | Nhật ký: entity `cost`, field `Classic T-Shirt|S`, cũ 5.49, mới 5.99, actor | — |
| INV-10 | Người làm fulfill lưu cài đặt | PUT bất kỳ | 403, dữ liệu giữ nguyên | — |

</frozen-after-approval>

## Code Map

- `apps/api/src/routes/admin.ts` -- mẫu cho route admin: Zod `strictObject`, `Refused`, transaction + `auditLog` + `log`. Gắn thêm route cài đặt cạnh đây, không sửa route người dùng.
- `apps/api/src/app.ts:16` -- `guard(deps, 'admin')` đã bọc `/admin/*`, nên route mới dưới `/api/admin/settings` có sẵn INV-10.
- `apps/api/src/env.ts` -- `Deps`: thêm `sheets`. `apps/api/src/server.ts` dựng bản thật.
- `apps/api/src/auth/google.ts` -- có `clientId/secret`; thêm đổi refresh token → access token ở đây.
- `apps/api/src/auth/crypto.ts` -- `decrypt(refreshTokenEnc, config.tokenKey)`.
- `packages/db/src/schema.ts` -- bảng mới theo mẫu `.enableRLS()`, uuidv7. Migration sinh bằng `npm run db:generate`.
- `packages/core/src/auth/policy.ts` -- `diffUser` làm mẫu cho hàm diff.
- `apps/api/test/helpers.ts` -- `setup()`, `login()`, `fakeGoogle`; thêm `fakeSheets`.
- `apps/web/src/App.tsx` -- thêm tab "Cài đặt" (admin) cạnh "Người dùng". `apps/web/src/api.ts` -- thêm lời gọi. `apps/web/src/styles/app.css` -- dùng lại `.roster`, `.field`, `.btn`, `.notice`, `.skeleton`, `.screen__head`.
- App cũ (chỉ đọc): `~/Documents/Build Tool/posh-fulfill/app/src/storage.ts:10` (DEFAULT_SETTINGS), `rows.ts:185` (HEADER 27 tên), `chart-data.ts:5` (6 loại áo).

## Tasks & Acceptance

**Execution:**
- [x] `packages/core/src/settings/columns.ts` (+ test) -- `SHEET_FIELDS` (27 trường B..AB, khoá camelCase + nhãn tiếng Việt), `DEFAULT_COLUMN_MAP`, `resolveColumns(headerRow, map)` → `{ index, missing }` so tên đã chuẩn hoá -- E05-REQ-14, 16, 17
- [x] `packages/core/src/settings/general.ts` (+ test) -- `DEFAULT_GENERAL`, `GARMENT_TYPES`, `parsePrice("5,49") → "5.49"`, `diffRecord(old, new)` -- E05-REQ-12, 13, 11
- [x] `packages/db/src/schema.ts` + migration -- bảng `app_settings(key pk, value jsonb, updated_at, updated_by)` cho `general`, `column_map`; bảng `costs(garment_type, size, price numeric(10,2), pk(garment_type,size))` -- E05-REQ-12..14
- [x] `apps/api/src/adapters/sheets.ts` -- `readHeaderRow(refreshToken, sheetId, tab)`: lấy access token rồi GET `values/'tab'!1:1`; chỉ có lệnh đọc -- AD-14, E05-REQ-15
- [x] `apps/api/src/routes/settings.ts` -- GET/PUT `general`, `costs`, `columns`; POST `columns/check`. Mỗi PUT: transaction, ghi nhật ký từng trường đổi -- E05-REQ-11..15
- [x] `apps/api/test/settings.test.ts` -- phủ mọi dòng I/O Matrix, Google giả -- OKR-6
- [x] `apps/web/src/SettingsPage.tsx` + `App.tsx` + `api.ts` -- ba phần, mỗi phần có tải, lỗi, trống, đủ; bảng sửa được cho Shop, giá vốn, ánh xạ; kết quả kiểm hiện cạnh từng dòng -- E05-REQ-12..15
- [x] `docs/setup.md` -- thêm bước kiểm Cài đặt trên bản deploy

**Acceptance Criteria:**
- E05-REQ-15: WHEN admin bấm "Kiểm với sheet Team", the system shall hiện từng tên cột không có trong sheet, hoặc dòng "Đủ cột" khi không thiếu.
- OKR-5: WHEN sheet Team đổi tên một cột, the system shall cho admin sửa Ánh xạ cột, kiểm lại và hết báo thiếu mà không sửa code.
- E05-REQ-11: WHEN admin lưu mà không đổi gì, the system shall không ghi dòng nhật ký nào.

## Implementation Notes

- Cài đặt chung lưu khoá `team, shops[{closet, code}], sheetId, tabName, labelFolderId, designFolderId`. Không có Seller (E03) và `defaultTech` của app cũ.
- `GARMENT_TYPES` (6 loại) và `SIZES` chỉ là gợi ý (datalist). API nhận loại áo bất kỳ, vì app cũ còn loại `Zip Hoodie Gildan 18600` ngoài bảng màu.
- Nhật ký giá vốn ghi giá dạng số JSON (5.49): Drizzle đọc jsonb chuỗi "5.49" thành số, nên ghi số cho nhất quán. `entity_id` = `field` = `Loại|Size`.
- Nhật ký cài đặt chung / ánh xạ: entity `settings`, entity_id `general` / `column_map`, field = khoá. Lần lưu đầu mà trùng mặc định thì lưu bản ghi, không ghi nhật ký.
- Lưu dùng `pg_advisory_xact_lock` để hai admin lưu cùng lúc không ghi sai giá trị cũ. Bảng `costs` có CHECK `price >= 0`.
- Lỗi kiểm sheet: không có token / token không giải mã được / refresh `invalid_grant` / Sheets 401 → 409 `NEED_RELOGIN`; Sheets 404, 403, 400 (tab), lỗi khác → 502 `SHEET_UNREADABLE` với lời báo riêng.

## Plan Change Log

## Review Triage Log

**Lượt 1 (quick)** — high 0, medium 3, low 3, false 0, maybe-false 0. Tất cả route `patch`.

| # | Verdict | Route | Finding | Evidence / action |
|---|---|---|---|---|
| 1 | medium | patch | Refetch khi quay lại tab xoá chỗ đang sửa và kết quả kiểm | `main.tsx:7` bật `refetchOnWindowFocus`; ba form có `key={q.dataUpdatedAt}` nên remount. Gộp với #2 (cùng gốc: key theo `dataUpdatedAt`). Sửa: bỏ key đó, cập nhật bản nháp trong form khi lưu xong. |
| 2 | medium | patch | "Đã lưu." không bao giờ hiện; lưu ánh xạ xoá kết quả kiểm | Đã thấy trên trình duyệt: lưu xong `.part__state` trống. `setQueryData` đổi `dataUpdatedAt` → remount → mutation mới. Cùng gốc #1. |
| 3 | medium | patch | Token thiếu scope `spreadsheets` bị báo "không có quyền xem sheet" | `routes/auth.ts:58` lưu `scope` nhưng `/columns/check` không đọc. Sửa: thiếu scope → 409 `NEED_RELOGIN` trước khi gọi Google. |
| 4 | low | patch | 401 `invalid_client` ở token endpoint bị báo "đăng nhập lại" | `google.ts` `accessToken` coi mọi 401 là `GoogleAuthError`. Sửa: chỉ `invalid_grant` là relogin. |
| 5 | low | patch | Lỗi lưu cũ che lỗi kiểm | `ErrorNote error={save.error ?? check.error}`. Sửa: hiện lỗi của thao tác gần nhất. |
| 6 | low | patch | Nhánh token không giải mã được chưa có test | `decrypt` catch trong `routes/settings.ts` không có test. Sửa: thêm test. |

## Design Notes

- **Hai cách lưu:** cài đặt chung và Ánh xạ cột là bản ghi JSON theo khoá, vì đọc và lưu cả khối. Giá vốn là bảng riêng có `numeric(10,2)` đúng quy ước tiền. Lưu giá vốn thay cả bảng trong một transaction, nhật ký ghi từng cặp thêm, đổi hoặc xoá.
- **Mặc định nằm trong `core`, không seed DB:** GET trả giá trị đã lưu, nếu chưa có thì trả mặc định kèm `saved: false`. Lần lưu đầu ghi nhật ký với giá trị cũ là mặc định.
- **Chuẩn hoá tên cột:** trim, gộp khoảng trắng, không phân biệt hoa thường. Như vậy "Công Nghệ IN" khớp "Công nghệ in". So vẫn theo tên, không theo vị trí.
- **ROI có trong ánh xạ** để đủ B..AB, nhưng đánh dấu `appWrites: false`: sheet tự tính, E03 không ghi (INV-9).
- **Kiểm dùng ánh xạ đang sửa trên màn hình** (gửi trong body) và ID sheet + tab đã lưu. Admin kiểm trước rồi mới lưu.
- **Adapter ở `apps/api/src/adapters/`**, chưa tách `packages/adapters` như kiến trúc vẽ: hiện chỉ có một lệnh đọc. E03 tách khi thêm lệnh ghi.

## Verification

**Commands:**
- `npm run typecheck` -- expected: không lỗi
- `npm test` -- expected: test cũ và test mới đều qua
- `npm run build` -- expected: dựng `.vercel/output`
- `node .claude/skills/hallmark/scripts/sloplint.mjs apps/web/src apps/web/index.html --genre modern-minimal --scope app` -- expected: 0 FAIL

**Manual checks (if no CLI):**
- Trên bản deploy: admin mở Cài đặt thấy giá trị app cũ; bấm kiểm với sheet Team thật thấy "Đủ cột".
