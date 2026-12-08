---
title: 'Chọn thư mục một lần, app tự nạp đơn của ngày'
type: feature
ticket: 1
created: '2026-12-08'
status: built
baseline_revision: '6e1ecac20a667569db576b41517acb5bd4f32ae6'
route: full
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 1
context:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
  - _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E01-REQ-01, E01-REQ-02, E01-REQ-03, E01-REQ-04, E01-REQ-05, E01-REQ-06, E01-REQ-07, E01-REQ-08, E01-REQ-09, E01-REQ-10, E01-REQ-11, E01-REQ-12, E01-REQ-13, E01-REQ-25, INV-2, INV-6, INV-7, OKR-1, OKR-6

**Problem:** App cũ bắt kéo thả thư mục mỗi lần, đơn chỉ nằm trên một máy, và chống trùng bằng buyer + ngày nên dễ sót hoặc trùng.

**Approach:** Trình duyệt giữ quyền đọc thư mục `Fullfill` (File System Access, lưu trong IndexedDB), tự quét khi mở app và khi bấm quét. Trình duyệt gửi nội dung `orders.json` của từng thư mục `<ngày>/<shop>` lên API. Server kiểm định dạng, bỏ đơn chưa có label, tách bundle thành Dòng fulfill và lưu vào sổ với khoá (`order_id`, `item_no`). Trang chính hiện các Lô nạp và dòng vừa nạp.

## Boundaries & Constraints

**Always:** `INV-2` — một áo một dòng; khoá duy nhất (`order_id`, `item_no`) trong DB; nạp lại không tạo dòng mới. `INV-6` — Lô nạp và Dòng fulfill ghi người nạp; mỗi lần nạp có thay đổi ghi một dòng `audit_log`. `INV-7` — không gọi Poshmark. Chỉ **đọc** thư mục `Fullfill`; không ghi, đổi tên hay xoá file nào. Chỉ admin và người làm fulfill được nạp; designer nhận 403. **Quyết định 2026-12-08:** chỉ quét thư mục 3 ngày gần nhất theo giờ Việt Nam (hôm nay, hôm qua, hôm kia); thư mục cũ hơn bỏ qua, và trang chính hiện lô của 3 ngày đó.

**Never:** cắt label, đọc tracking, gắn label với đơn (story 1.2). Tự điền loại, màu, số mặt, design (E02). Ghi sheet hay Drive (E03). Gửi file PDF lên server ở story này.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E01-REQ-06, 07, 13 | Nạp lô mới | `08-12-2026/trudismith965/orders.json` (1.4.2, 5 đơn) | Một Lô nạp (trudismith965, 2026-12-08), có người nạp và `scanned_at`; 6 Dòng fulfill (một đơn bundle 2 áo) | No error expected |
| E01-REQ-25 | Định dạng 1.4.4 | `08-12-2026/danielle78999/orders.json` | Đọc được; 1 dòng | No error expected |
| E01-REQ-11 | Bundle 3 áo | Đơn có `items` dài 3 | 3 dòng, `item_no` 1, 2, 3, mỗi dòng tên, size, ảnh của áo đó; Earning chỉ ở dòng 1 | — |
| E01-REQ-11 | Đơn một áo | `items` dài 1 | 1 dòng, tên, size, ảnh lấy từ `items[0]` | `items` rỗng → lấy tên, size, ảnh của đơn |
| E01-REQ-08, 09 | Đơn chưa có label | Một đơn `labelDownloaded = false` | Đơn đó không có dòng; lô ghi số đơn bị bỏ và buyer từng đơn | — |
| E01-REQ-10 | File hỏng | `orders.json` sai JSON hoặc sai định dạng | Lô đánh dấu lỗi, hiện tên file; không tạo dòng | API trả 200 kèm lỗi của lô, không 500 |
| E01-REQ-12 | Quét lại | Cùng thư mục, cùng nội dung hoặc thêm đơn | Dòng cũ giữ nguyên; chỉ đơn mới có dòng; không trùng | — |
| INV-6 | Ai nạp | Người làm fulfill nạp | `imported_by` = người đó; audit một dòng | — |
| E01-REQ-05 | Trình duyệt không hỗ trợ | Không có `showDirectoryPicker` | "Dùng Chrome hoặc Edge trên máy tính để chọn thư mục" | — |
| E01-REQ-04 | Quyền bị thu | `queryPermission` = `prompt` | Nút "Cho phép đọc thư mục"; bấm xong quét | Từ chối → giữ nút, không quét |

</frozen-after-approval>

## Code Map

- `~/Documents/Fullfill/` (chỉ đọc) -- dữ liệu thật: `<dd-mm-yyyy>/<closet>/orders.json` + `<orderId>.pdf`. Có extVersion 0.3.2 … 1.4.4. 1.4.2 ở `08-12-2026/trudismith965` (có bundle 2 áo), 1.4.4 ở `08-12-2026/danielle78999`.
- Khoá của đơn: `orderId, buyer, title, size, price, earning, date (yyyy-mm-dd), image, imageBack?, sides?, items[{title,size,price,image,sides?,imageBack?}], labelDownloaded, needsShip, status, thanksMsg, labelAt?`. Gốc file: `{ extVersion, shop, exportedAt, orders }`.
- `~/Documents/Build Tool/posh-fulfill/app/src/rows.ts:43` `expandOrder` -- mẫu tách bundle (đơn 1 áo có ảnh riêng thì lấy `sides/imageBack` của áo; bundle: earning chỉ dòng 1).
- `packages/core/src/settings/general.ts` -- mẫu hàm thuần + test. `core` chưa có `zod`: thêm vào `packages/core/package.json`.
- `packages/core/src/auth/policy.ts` `authorize`/`Need` -- thêm mức `fulfill` (admin hoặc fulfill, không designer); `apps/api/src/auth/guard.ts` dùng lại.
- `apps/api/src/routes/settings.ts` -- mẫu route: Zod, transaction, `auditLog`, `log`, `fail`. `apps/api/test/helpers.ts` `setup()`, `login()`.
- `packages/db/src/schema.ts` -- thêm bảng, `.enableRLS()`, uuidv7; `npm run db:generate`.
- `apps/web/src/App.tsx` -- "Trang chính" thay bằng màn hình nạp. `apps/web/src/styles/app.css` -- dùng lại `.roster`, `.notice`, `.skeleton`, `.btn`, `.screen__head`.

## Tasks & Acceptance

**Execution:**
- [x] `packages/core/src/orders/` (+ test, fixture đã ẩn buyer từ hai file thật 1.4.2 và 1.4.4) -- Zod schema `orders.json`, `parseOrdersFile(text)` → đơn hoặc lỗi, `expandOrder` → dòng có `itemNo`, `planImport` → { dòng, đơn bị bỏ } -- E01-REQ-08..11, 25
- [x] `packages/core/src/orders/scan.ts` (+ test với thư mục giả) -- duyệt `<dd-mm-yyyy>/<shop>/orders.json` qua một interface thư mục tối thiểu, lọc theo cửa sổ ngày -- E01-REQ-02, 03
- [x] `packages/db/src/schema.ts` + migration -- `import_batches` (unique shop + batch_date, imported_by, scanned_at, file_hash, error, skipped jsonb), `orders` (order_id pk), `fulfillment_rows` (unique order_id + item_no, created_by) -- E01-REQ-06, 07, 12, 13
- [x] `apps/api/src/routes/imports.ts` + `app.ts` -- POST `/api/imports` { shop, date, fileName, content }: một transaction, `ON CONFLICT DO NOTHING`, cùng hash thì không ghi; GET `/api/imports` trả lô và dòng trong cửa sổ ngày -- E01-REQ-06..13
- [x] `apps/api/test/imports.test.ts` -- phủ mọi dòng I/O Matrix phía server, quyền designer 403 -- OKR-6
- [x] `apps/web/src/folder.ts` -- chọn thư mục, lưu handle trong IndexedDB, `queryPermission`/`requestPermission`, đọc file -- E01-REQ-01, 04, 05
- [x] `apps/web/src/ImportPage.tsx` + `App.tsx` + `api.ts` -- thanh thư mục (tên, Quét lại, Cho phép đọc, Chọn thư mục khác), bảng Lô nạp, bảng Dòng fulfill; tải, lỗi, trống, đủ -- E01-REQ-02..05, 09, 10
- [x] `docs/setup.md` -- bước migrate và thử nạp trên bản deploy

**Acceptance Criteria:**
- OKR-1: WHEN người dùng mở app sau khi đã chọn thư mục, the system shall tự quét và hiện dòng của ngày mà không cần thao tác nào khác.
- E01-REQ-12: WHEN người dùng bấm quét lại mà thư mục không đổi, the system shall giữ nguyên số dòng và không ghi nhật ký.

## Implementation Notes

- Batch key uses the shop **folder** name (lowercased), not the `shop` field inside the file (old data has folder `trudi`).
- `imported_by` stays the first importer; `scanned_by` + `scanned_at` record the last scan that changed something. Rows keep `created_by`.
- An order already ledgered from another batch (same order in two day folders) keeps its first batch; rows are not duplicated.
- Bundle rows take the item's own price only (no fallback to the order price, which is the bundle total).
- Server also rejects dates outside the 3-day VN window (`OUT_OF_WINDOW`), matching the 2026-12-08 decision.
- Skipped list excludes orders that were already ledgered in an earlier scan.

## Plan Change Log

## Review Triage Log

Quick lens, vòng 1 (2026-12-08):

| # | Mức | Phát hiện | Quyết định |
|---|-----|-----------|------------|
| 1 | medium | Insert một lệnh có thể vượt 65.535 tham số Postgres với file nhiều áo → 500 | patched: chia lô 500 bản ghi trong cùng transaction; test 300 đơn × 3 áo |
| 2 | medium | Trình duyệt và server tính cửa sổ ngày bằng hai đồng hồ; `OUT_OF_WINDOW` bị báo là "gửi không được, quét lại" | patched: UI đếm là "đã quá 3 ngày nên bỏ qua", không bảo thử lại |
| 3 | low | File hỏng ghi đè lô tốt, bảng lô chỉ hiện lỗi | deferred: đúng spec (E01-REQ-10), dòng không mất |
| 4 | low | Quét lại file hỏng chưa sửa trả `unchanged` | patched: cùng hash và lô đang lỗi → `error`; có test |
| 5 | low | Thiếu index `orders.batch_id` | patched: `orders_batch_id_idx`, sinh lại migration 0002 |
| 6 | low | Đơn đã nạp thêm áo thì `item_count` cũ | deferred: xem lại ở story 1.2 |
| 7 | low | Một đơn sai làm hỏng cả file | dismissed: đúng spec đã chốt |

## Design Notes

- **Trình duyệt đọc, server quyết:** trình duyệt chỉ duyệt thư mục và gửi nội dung `orders.json`. Kiểm định dạng, tách bundle và chống trùng chạy ở server bằng hàm trong `core`, nên một chỗ có test và hai máy nạp cùng lô vẫn không trùng.
- **Hash nội dung:** server lưu hash SHA-256 của file cho mỗi lô. Cùng hash thì trả "không đổi", không ghi gì, không ghi nhật ký. Khác hash (extension thêm đơn trong ngày) thì nạp đơn mới, cập nhật danh sách đơn bị bỏ và `scanned_at`.
- **`orders` + `fulfillment_rows`:** đơn giữ buyer, earning, ngày, số áo (story 1.2 gắn label vào đơn). Dòng giữ áo: tên, size, giá, ảnh, số mặt.
- **Schema mềm:** chấp nhận trường lạ và trường thiếu không bắt buộc (`sides`, `imageBack`, `items`), vì có nhiều phiên bản extension. Bắt buộc: `orderId` 24 hex, `buyer`, `labelDownloaded`.

## Verification

**Commands:**
- `npm run typecheck` -- expected: không lỗi
- `npm test` -- expected: mọi test qua, có test nạp mới
- `npm run build` -- expected: dựng `.vercel/output`
- `node .claude/skills/hallmark/scripts/sloplint.mjs apps/web/src apps/web/index.html --genre modern-minimal --scope app` -- expected: 0 FAIL

**Manual checks (if no CLI):**
- Trên Chrome: chọn `~/Documents/Fullfill`, đóng mở lại app thì tự quét; bấm Quét lại không thêm dòng.
