---
title: 'Worker ghi dòng ra sheet Team theo tên cột'
type: feature
ticket: '3'
created: '2026-12-08'
status: built
baseline_revision: '856f356ca9ef5b7eb18bea69cb705e23f36ce8e1'
route: full
route_source: auto
risk: high
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
  - _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md
  - AGENTS.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E03-REQ-17, E03-REQ-18, E03-REQ-19, E03-REQ-20, E03-REQ-21, E03-REQ-22, E03-REQ-23, E03-REQ-24, E03-REQ-25, E03-REQ-30, INV-1, INV-2, INV-3, INV-4, INV-8, INV-9, OKR-4, OKR-5, OKR-6

**Problem:** Sau 3.2 việc đồng bộ xong ngay khi label lên Drive; dòng đã ghi sổ vẫn chưa có trên sheet Team. Người làm fulfill vẫn phải chép tay từng dòng.

**Approach:** Thêm bước sheet vào `runSync` sau bước Drive: tìm cột theo Ánh xạ cột trên dòng tiêu đề, dựng giá trị ô bằng hàm thuần `core/sheet-row` (port `sheetBlocks` + `prepareWrite` + `writeRows` của app cũ), tìm dòng đã ghi theo developer metadata `pf_row_id`, cập nhật ô đã đổi hoặc ghi dòng mới sau dòng cuối có dữ liệu, gộp ô bundle, lưu ảnh chụp giá trị đã ghi. Việc chỉ `done` khi cả Drive và sheet xong. Dòng đã ghi sổ sửa được; sửa thì mở lại việc.

## Boundaries & Constraints

**Always:** INV-1 / AD-14 (adapter Sheets chỉ có: đọc dòng tiêu đề, đọc cột, tìm metadata, ghi ô theo cột đã tìm, gộp ô, gắn metadata; không có `addSheet`, không ghi địa chỉ ô tự do), INV-3 (cột theo tên, `resolveColumns`), INV-4 (thiếu cột → không ghi gì, việc chờ, lỗi nêu tên cột thiếu), INV-9 (chỉ trường `appWrites` trong `SHEET_FIELDS`; ô dựng ra rỗng thì không ghi khi thêm dòng), INV-2 (một dòng fulfill tối đa một dòng sheet; ghi lại tìm theo metadata trước), INV-8 (một đơn ghi một lần, các áo liền nhau theo `item_no`), INV-6 (sửa dòng đã ghi sổ ghi nhật ký). Token của người ghi sổ (AD-6). Hai worker không ghi chồng dòng: chỉ một worker chọn chỗ thêm dòng ở một thời điểm (lease trong DB, không giữ transaction qua lời gọi Google). Không thêm dependency.

**Never:** Không đọc lại giá trị người sửa trên sheet về app (story 3.4); ghi lại chỉ ghi ô mà giá trị app khác ảnh chụp lần ghi trước. Không tạo tab, không thêm cột, không xoá dòng sheet. Không xoá byte PDF.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E03-REQ-20 | Một áo | Đơn DE40, buyer `anna`, ngày 08/12 năm nay, earning 13.6, giá vốn 5.49, tracking `9400…` | Ô: Month `12`, Date `8/12`, Team, Seller = tên người ghi sổ, Tên acc `DE40`, ID Cus. `anna`, ID Order = công thức theo chữ cột đã tìm (`=F{n}&"_"&SUBSTITUTE(G{n};"_";"")&"_"&TEXT(C{n};"DDMMYY")`), Earning `13,6`, Cost `5,49`, SL `1`, Label = link Drive, Tracking `'9400…`; ghi `USER_ENTERED` | — |
| E03-REQ-20 | Khác năm | Ngày đơn 30/12 năm trước | Date `30/12/2025` | — |
| E03-REQ-21, INV-8 | Bundle 3 áo | Earning 30 ở dòng 1, giá vốn 5, 6, 7 | 3 dòng liền nhau theo `item_no`; dòng 1 Earning `30`, Cost `18`; dòng 2–3 trống hai ô đó; gộp ô ID Cus., ID Order, Earning, Cost, Label, Tracking | — |
| E03-REQ-22 | Dòng mới | Sheet có dữ liệu tới dòng 120 | Ghi từ dòng 121; mỗi dòng có metadata `pf_row_id` = id dòng fulfill | — |
| E03-REQ-23, INV-2 | Ghi lại | Việc chạy lại, metadata đã có | Không thêm dòng; chỉ ghi ô có giá trị khác ảnh chụp | — |
| E03-REQ-17, OKR-5 | Cột đổi chỗ | Tiêu đề Color và Size đổi vị trí | Ghi đúng cột theo tên | — |
| E03-REQ-18, INV-4 | Thiếu cột | Sheet không có tiêu đề "Tracking" | Không ghi ô nào; việc `pending`, không tăng `attempts`, hẹn 15 phút; lỗi "Sheet Team thiếu cột: Tracking" | Dòng hiện lỗi |
| E03-REQ-19, INV-9 | Cột ngoài ánh xạ | Sheet có cột ROI, Trạng thái | Không ghi ROI (`appWrites: false`); Trạng thái, Image MT, Sleeve trống thì không ghi | — |
| E03-REQ-24 | Ảnh chụp | Ghi xong | Mỗi dòng fulfill có ảnh chụp: số dòng sheet lúc ghi, giá trị từng trường đã ghi | — |
| E03-REQ-25 | Sửa sau khi đồng bộ | PATCH màu trên dòng đã ghi sổ | Lưu màu + nhật ký; việc của đơn về `pending`; lần chạy sau chỉ ghi ô Color | — |
| Note 3.1 | Áo thêm sau ghi sổ | Đơn đã ghi sổ 1 áo, nạp thêm áo 2 đủ ô | Ghi sổ được áo 2; việc của đơn mở lại; áo 2 thành dòng sheet mới (không gộp với dòng cũ) | — |
| E03-REQ-10 | Việc xong | Drive xong, sheet xong | Việc `done` chỉ sau bước sheet | Lỗi sheet theo `nextAttempt` của 3.2 |

</frozen-after-approval>

## Code Map

- `apps/api/src/adapters/sheets.ts` -- `SheetsReader.readHeaderRow`, `quoteTab`, ánh xạ lỗi HTTP → `SheetsError`. Mở rộng thành `SheetsClient` (giữ `readHeaderRow` cho route kiểm cột của E05).
- `packages/core/src/settings/columns.ts` -- `SHEET_FIELDS` (`appWrites`), `resolveColumns`, `columnLetter`, `completeColumnMap`.
- `packages/core/src/settings/general.ts` -- `team`, `sheetId`, `tabName`, `shops`.
- `packages/core/src/ledger/ledger.ts` -- `planLedger` (bỏ giữ `ledgeredOrder`), `MISSING_KEYS`.
- `packages/core/src/ledger/sync.ts` -- `nextAttempt`, `SYNC_ERROR_TEXT`, `SyncFailure` (thêm `missing_columns`, không tăng `attempts`).
- `apps/api/src/jobs/sync.ts` -- `runSync` / `syncJob`; nhận việc theo `locked_until`, ghi kết quả có điều kiện khoá. Bước Drive giữ nguyên; thêm bước sheet sau đó.
- `apps/api/src/routes/rows.ts` -- PATCH đang trả 409 cho dòng đã ghi sổ; route ghi sổ thêm việc bằng `on conflict do nothing`.
- `apps/api/src/routes/imports.ts` -- `sync` của dòng: thêm số dòng sheet.
- `apps/api/test/helpers.ts` -- `fakeSheets` (chỉ dòng tiêu đề): mở rộng thành sheet giả có lưới ô, metadata, merges.
- Old app `~/Documents/Build Tool/posh-fulfill/app/src/rows.ts` (`sheetBlocks`, `prepareWrite`, `vnNum`, `dmy`) và `google.ts` (`writeRows`, `mergeBundles`) -- định dạng phải port đúng.

## Tasks & Acceptance

**Execution:**
- [x] `packages/db/src/schema.ts` -- bảng `sheet_row_links` (row_id PK → fulfillment_rows, sheet_id, tab, sheet_row int, values jsonb, synced_at); bảng `sync_leases` (name PK, holder, until); migration 0006.
- [x] `packages/core/src/sheet-row/sheet-row.ts` + test -- `buildOrderCells(rows, ctx)` → giá trị từng trường `appWrites` cho mỗi dòng (định dạng như Matrix, bundle tổng ở dòng 1); `orderIdFormula(row, letters)`; `vnNum`, `sheetDate(iso, today)`; `changedFields(values, snapshot)`. Export từ `core`.
- [x] `apps/api/src/adapters/sheets.ts` -- thêm `readColumns(token, sheetId, tab, letters)`, `findRowsByMetadata(token, sheetId, ids)` → `Map<id, rowIndex>`, `writeCells(token, sheetId, tab, cells[{row, col, value}])` (USER_ENTERED), `tagAndMerge(token, sheetId, tab, {rows:[{row,id}], merges:[{start,n,cols}]})`. Mọi lời gọi nhận `AbortSignal`.
- [x] `apps/api/src/jobs/sync.ts` -- bước sheet: đọc cài đặt + ánh xạ, `readHeaderRow` → `resolveColumns`; thiếu → lỗi `missing_columns`; dòng đã có metadata → ghi ô khác ảnh chụp; dòng chưa có → lấy lease `sheet-append`, đọc cột Date + ID Cus. tìm dòng cuối, ghi, gắn metadata, gộp ô bundle, thả lease; lưu `sheet_row_links` + đánh dấu việc `done` trong một transaction có điều kiện khoá.
- [x] `packages/core/src/ledger/ledger.ts`, `apps/api/src/routes/rows.ts` -- cho sửa dòng đã ghi sổ (nhật ký; mở lại việc của đơn: `pending`, `attempts 0`, đến hạn ngay); cho ghi sổ áo thêm của đơn đã ghi sổ, mở lại việc bằng upsert.
- [x] `apps/api/src/routes/imports.ts`, `apps/web/src/ImportPage.tsx`, `api.ts` -- trạng thái "Đã lên sheet (dòng n)"; dòng đã ghi sổ vẫn sửa được.
- [x] `apps/api/test/helpers.ts`, `apps/api/test/sheet-sync.test.ts` -- sheet giả có lưới, metadata, merges; test mọi hàng Matrix, và kiểm adapter giả không có lệnh tạo tab.

**Acceptance Criteria:**
- E03-REQ-30: WHEN chạy `npm test`, bộ test shall kiểm định dạng dòng, gộp bundle, cột theo tên, thiếu cột, không trùng, sửa sau đồng bộ với sheet giả, và đều xanh.
- INV-1: The Sheets adapter shall không có hàm nào gửi `addSheet`, `deleteSheet` hay `updateSheetProperties`.

## Implementation Notes

- Nhóm ghi liền + gộp ô = các áo cùng `ledgered_at` (cùng một transaction ghi sổ). Áo thêm sau ghi sổ có `ledgered_at` khác nên thành nhóm riêng, dòng sheet mới, giữ tổng cũ của nhóm đầu.
- Adapter: thêm `readHeader(token, …, signal)` cho worker (access token); `readHeaderRow(refreshToken, …)` giữ cho route E05 và gọi lại `readHeader`. `findRowsByMetadata` nhận thêm `tab` để chỉ lấy metadata dòng của đúng tab.
- Dòng 2..n của bundle để trống cả 6 ô gộp (không chỉ Earning/Cost), vì Google bỏ giá trị ô bị gộp.
- `SyncFailure` thêm `missing_columns` (không tăng attempts, 15 phút), `sheet_not_found`, `sheet_no_access`. Lời báo `unavailable` đổi thành "Google tạm lỗi, app sẽ thử lại." vì giờ có cả Sheets.
- Chỉ bắt buộc cột của trường `appWrites` (ROI thiếu không chặn).
- Thứ tự ghi: ghi ô → gắn metadata + gộp ô (một lệnh). Chết giữa hai bước thì lần sau thêm dòng lần nữa (cửa sổ nhỏ, đã biết).

## Plan Change Log

## Review Triage Log

### Pass 1 (quick) — high 2, medium 3, low 4, false 0, maybe-false 0

| # | Finding | Verdict | Route | Evidence / action |
|---|---------|---------|-------|-------------------|
| 1 | Hai worker thêm trùng dòng khi việc mở lại lúc worker A đang giữ lease | high | patch | `findRowsByMetadata` chạy trước `withAppendLease`; PATCH/ledger đặt `lockedUntil: null`. Tìm metadata lại trong lease. |
| 2 | Ghi ô rồi mới gắn metadata: lỗi `tagAndMerge` làm mỗi lần thử lại thêm cả đơn | high | patch | Gắn metadata trước, ghi ô, gộp; dòng có metadata mà chưa có ảnh chụp coi như chưa ghi. |
| 3 | Bundle bị xoá một dòng trên sheet: tổng tính lại từ phần còn lại, dòng thiếu thành nhóm mới | medium | patch | `cellsOf(placed, found)`. Luôn tính từ cả nhóm; không thêm lại dòng thiếu (3.4 báo lệch). |
| 4 | Shop thiếu mã acc → `internal`, tốn lượt, thành `failed` | medium | patch | Lý do `settings`, chờ không tốn lượt. |
| 5 | Hết 20 giây chờ lease tốn một lượt; chờ không dừng khi abort | low | patch | Trả việc không đổi lượt; dừng theo signal. |
| 6 | Dòng đã ghi sổ xoá được ô bắt buộc, sheet bị xoá theo | medium | patch | PATCH chặn sửa làm dòng thiếu ô. |
| 7 | `sheetRow` lấy từ link của sheet/tab cũ | low | patch | Lọc theo sheet/tab hiện tại. |
| 8 | Thiếu comment `shortcut:` theo AGENTS.md | low | patch | Thêm comment. |

Đã vá cả 8 mục; 310/310 test xanh, typecheck sạch, build OK. Còn hở (ghi bằng `shortcut:`): worker chết ngay sau khi gắn metadata để lại dòng trống có metadata.

## Design Notes

- Ảnh chụp lưu giá trị chuỗi đúng như gửi Google (`'9400…`, `13,6`, công thức). So ảnh chụp với giá trị dựng lại để biết ô nào cần ghi; 3.4 sẽ so thêm với giá trị đọc từ sheet.
- Công thức ID Order dùng chữ cột thật của Tên acc, ID Cus., Date sau khi tìm theo tên; dấu `;` như sheet đang dùng.
- Lease `sync_leases('sheet-append')` 60 giây: chỉ bọc đoạn "tìm dòng cuối → ghi → gắn metadata"; không giữ kết nối DB trong lúc gọi Google.
- Áo thêm sau ghi sổ: thêm dòng sheet mới ở cuối, không gộp với dòng cũ (chèn giữa sheet dễ làm hỏng dòng người khác). Ghi chú bằng `Bundle i/n` như app cũ.

## Verification

**Commands:**
- `npm run db:generate` -- expected: thêm đúng migration 0006.
- `npx vitest run packages/core/src/sheet-row apps/api/test/sheet-sync.test.ts apps/api/test/sync.test.ts apps/api/test/rows.test.ts` -- expected: xanh.
- `npm test && npm run typecheck && npm run build` -- expected: xanh.

**Manual checks (if no CLI):**
- HITL: ghi sổ 50 dòng thật có bundle vào bản sao sheet Team; so từng ô với dòng team ghi tay; chạy worker lại không thêm dòng; đổi chỗ hai cột rồi ghi tiếp vẫn đúng.
