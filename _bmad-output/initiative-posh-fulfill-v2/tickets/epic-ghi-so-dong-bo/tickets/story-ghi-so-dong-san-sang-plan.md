---
title: 'Người điền ô thiếu và ghi sổ dòng sẵn sàng'
type: feature
ticket: '1'
created: '2026-12-08'
status: built
baseline_revision: 'd34b03f0b4281c8fedebaa506da17126c68e1ed7'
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

**Traces:** E03-REQ-01, E03-REQ-02, E03-REQ-03, E03-REQ-04, E03-REQ-05, E03-REQ-06, E03-REQ-07, E03-REQ-08, E03-REQ-09, E03-REQ-30, INV-2, INV-5, INV-6, INV-8, OKR-1, OKR-6

**Problem:** Dòng fulfill do E01 nạp chỉ có size, earning, ảnh; chưa có màu, loại áo, công nghệ in, design, mockup, giá vốn, và chưa có cách ghi sổ. E02 (tự điền) chưa làm, nên người phải điền tay được.

**Approach:** Thêm các trường sửa được + nguồn từng trường vào Dòng fulfill, trạng thái `draft`/`ledgered`, bảng `outbox_jobs`. Quy tắc sẵn sàng, bundle đủ áo, giá vốn theo bảng nằm trong `core/ledger` (hàm thuần, có test). API sửa ô và ghi sổ trong transaction có nhật ký; bảng dòng trên trang Nạp đơn cho sửa ô, hiện ô thiếu và nút Ghi sổ.

## Boundaries & Constraints

**Always:** INV-2 (khoá `order_id, item_no` không đổi; ghi sổ không tạo dòng), INV-5 (giá vốn người nhập không bị bảng ghi đè; nguồn `nguoi` > `catalog` > `tu_dong` trong một hàm của core), INV-6 (mỗi ô đổi và mỗi lần ghi sổ ghi `audit_log` với người, giá trị cũ/mới), INV-8 (một áo bundle chưa sẵn sàng → cả đơn không ghi sổ). Mọi ghi qua API, một transaction. Lỗi API theo `{ error: { code, message } }` tiếng Việt. Chỉ admin và người làm fulfill sửa/ghi sổ; designer 403.

**Never:** Không gọi Google, không viết worker (story 3.2, 3.3). Không cho sửa dòng đã ghi sổ (sửa sau ghi sổ thuộc 3.3, E03-REQ-25) — trả 409. Không tự đoán màu/loại/số mặt (E02). Không đổi cách nạp đơn, cắt label, tracking của E01.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E03-REQ-01, 02, 03 | Sửa màu | PATCH màu "Black" cho dòng draft | Dòng có màu Black, nguồn `nguoi`, 1 dòng nhật ký (cũ '', mới Black) | — |
| E03-REQ-01 | Sửa dòng đã ghi sổ | PATCH dòng `ledgered` | Không đổi gì | 409 `ROW_LEDGERED` |
| E03-REQ-01 | Giá trị sai | earning "abc", trường lạ | Không đổi gì | 400 `INVALID_INPUT` |
| E03-REQ-04 | Giá vốn theo bảng | Đặt loại Hoodie, size L; bảng Hoodie|L = 11.50 | Giá vốn 11.50, nguồn `tu_dong` | — |
| E03-REQ-04, INV-5 | Giá người nhập | Người nhập giá 9,00 rồi đổi loại | Giá giữ 9.00 | — |
| E03-REQ-05 | Ô thiếu | Dòng không màu, label không tracking | `missing` = màu, tracking | — |
| E03-REQ-05 | Bundle dòng 2 | Dòng item 2/2, earning trống | Không thiếu earning | — |
| E03-REQ-05 | Shop chưa có mã acc | Shop không có trong cài đặt | `missing` có mã acc | — |
| E03-REQ-06, INV-8 | Bundle thiếu | Đơn 3 áo, áo 2 thiếu màu | 0 dòng của đơn ghi sổ; đơn nằm trong danh sách giữ lại | — |
| E03-REQ-06, INV-8 | Bundle chưa nạp đủ | `item_count` 3, chỉ có 2 dòng | Giữ cả đơn | — |
| E03-REQ-07 | Ghi sổ | 2 đơn sẵn sàng (1 bundle 2 áo) | 3 dòng `ledgered` có `ledgered_by/at`, 2 việc outbox `pending`, nhật ký | — |
| E03-REQ-08 | Ghi sổ lần hai | Gọi lại cùng lô | 0 dòng mới, vẫn 2 việc outbox | — |
| E03-REQ-09, OKR-1 | Dòng cuối của lô | Ghi sổ dòng draft cuối của lô | `import_batches.ledgered_at` được ghi | Còn dòng draft → để trống |

</frozen-after-approval>

## Code Map

- `packages/db/src/schema.ts` -- `fulfillmentRows`: thêm cột; thêm `outboxJobs`; `importBatches.ledgeredAt`. Migration sinh bằng `npm run db:generate` (0004).
- `packages/core/src/settings/general.ts` -- `GeneralSettings.shops` (closet → mã acc), `completeGeneral`, `parsePrice` (dùng cho earning/giá vốn).
- `packages/core/src/index.ts` -- export module mới.
- `apps/api/src/routes/imports.ts` -- `readWindow` trả dòng; mở rộng thêm trường, nguồn, trạng thái, `missing`. Mẫu transaction + advisory lock + `auditLog`.
- `apps/api/src/routes/settings.ts` -- `readSetting`, `readCosts`, kiểu `Tx`, `lock`: tái dùng (export) thay vì chép.
- `apps/api/src/app.ts` -- gắn route mới, `guard(deps, 'fulfill')`.
- `apps/api/test/helpers.ts`, `apps/api/test/imports.test.ts`, `labels.test.ts` -- mẫu dựng DB PGlite, nạp lô, gửi label để test.
- `apps/web/src/api.ts`, `apps/web/src/ImportPage.tsx` (`Rows`, `TrackingCell`) -- bảng dòng; thêm ô sửa, cột Thiếu, nút Ghi sổ.

## Tasks & Acceptance

**Execution:**
- [x] `packages/db/src/schema.ts` -- thêm vào `fulfillment_rows`: `color, garment_type, print_tech, design_front, design_back, mockup_front, mockup_back, variant, note` (text, mặc định ''), `cost numeric(10,2)`, `sources jsonb {}`, `status text 'draft'` (check draft|ledgered), `ledgered_by`, `ledgered_at`; `import_batches.ledgered_at`; bảng `outbox_jobs` (id, order_id FK, kind, status pending|done|failed, attempts, last_error, created_by, created_at, unique(order_id, kind)), RLS bật. Sinh migration 0004.
- [x] `packages/core/src/ledger/ledger.ts` -- `EDITABLE_FIELDS`, `Source`, `outranks(a, b)`, `applyEdit(row, patch, costs)` (đặt nguồn `nguoi`, tính lại giá vốn từ bảng khi nguồn giá ≠ `nguoi`), `missingFields(row, ctx)`, `planLedger(orders)` (sẵn sàng / giữ lại theo đơn). Export từ `index.ts`.
- [x] `packages/core/src/ledger/ledger.test.ts` -- test mọi hàng của I/O Matrix thuộc quy tắc thuần.
- [x] `apps/api/src/routes/rows.ts` -- `PATCH /api/rows/:id` (Zod strict, chỉ dòng draft, transaction + khoá dòng `for update`, nhật ký từng trường); `POST /api/rows/ledger` `{ batchIds }` (advisory lock từng lô, tính lại sẵn sàng trên server, cập nhật `where status='draft'`, `outbox_jobs` `on conflict do nothing`, nhật ký, `ledgered_at` lô). Trả `{ ledgered, held: [{orderId, buyer, missing}] }`.
- [x] `apps/api/src/routes/imports.ts` + `settings.ts` -- `readWindow` thêm trường, `sources`, `status`, `ledgeredAt`, `missing`; export helper đọc cài đặt/giá vốn.
- [x] `apps/api/src/app.ts` -- gắn `/rows` với guard `fulfill`.
- [x] `apps/api/test/rows.test.ts` -- test tích hợp các hàng API của I/O Matrix, quyền designer 403.
- [x] `apps/web/src/api.ts`, `apps/web/src/ImportPage.tsx` -- ô sửa (màu, loại có gợi ý `GARMENT_TYPES`, công nghệ in, giá vốn, earning, size; design/mockup/variant/ghi chú trong dòng mở rộng), cột "Thiếu", trạng thái "Đã ghi sổ", nút "Ghi sổ (n dòng sẵn sàng)" mỗi lô, báo đơn bị giữ.

**Acceptance Criteria:**
- E03-REQ-30: WHEN chạy `npm test`, bộ test shall kiểm sẵn sàng, bundle đủ áo, giá vốn theo bảng, nguồn ô, ghi sổ một lần, và đều xanh.
- WHEN người làm fulfill mở trang Nạp đơn, the app shall hiện ô thiếu của từng dòng và số dòng sẵn sàng của mỗi lô.
- WHEN designer gọi API sửa ô hoặc ghi sổ, the app shall trả 403.

## Implementation Notes

- Migration `0004_ledger_outbox.sql` (`npm run db:generate -- --name ledger_outbox`); thêm check `cost >= 0`, `status in (draft, ledgered)`.
- Ô chữ xoá về rỗng thì bỏ nguồn; giá vốn bị người xoá thì quay về giá bảng. Gửi lại đúng giá trị cũ: không đổi gì, không nhật ký.
- Nhật ký tiền ghi số JSON (11.5), theo quy ước nhật ký giá vốn của `settings.ts`.
- Ô thiếu là khoá (`label`, `tracking`, `shopCode`, `size`, `color`, `garmentType`, `earning`, `bundleItems`); tên tiếng Việt ở `MISSING_LABEL`. Không có label thì chỉ báo `label`.
- Ghi sổ lấy khoá advisory `import:<shop>:<ngày>` (chung với nạp đơn, gửi label) và khoá dòng `for update`. Việc outbox `kind = sync_order`.
- Chọn label của đơn dùng chung `labelByOrder` (tách từ `readWindow`).
- Giá vốn chỉ tính lại khi sửa ô; admin đổi bảng giá sau đó thì dòng nháp giữ giá cũ tới lần sửa kế.

## Plan Change Log

## Review Triage Log

### Pass 1 (quick) — high 0, medium 3, low 2, false 0, maybe-false 0

| # | Finding | Verdict | Route | Evidence / action |
|---|---------|---------|-------|-------------------|
| 1 | Đơn label lạc (placeholder) điền tay rồi ghi sổ được; nạp orders.json sau ghi đè size/earning người nhập | medium | patch | `missingFields` không xem `orders.placeholder`; upsert `imports.ts` `setWhere title = ''` không xem `sources`/`status`. Sửa: giữ đơn placeholder; upsert giữ ô có nguồn, chỉ dòng draft. |
| 2 | Bundle đã ghi sổ một phần nhận áo mới: áo mới ghi sổ riêng, việc outbox bị `on conflict do nothing` bỏ | medium | patch | `planLedger` chỉ so `rows.length >= itemCount`; `item_count` tăng bằng `greatest`. Sửa: đơn có dòng ledgered + dòng draft → giữ lại. |
| 3 | `ledgered_at` của lô không xoá khi nạp lại thêm dòng | medium | patch | `imports.ts` không đụng `ledgered_at`. Sửa: `newRows > 0` → đặt null. |
| 4 | Gõ lại giá vốn bằng giá bảng không chuyển nguồn sang `nguoi` | low | patch | Nhánh tiền `value !== next[field]` bỏ qua; người xác nhận giá dễ gặp. Sửa trực tiếp điều kiện. |
| 5 | Helper bị chép: `lock`, `DbOrTx`, `send()` | low | patch | `lock` đã export nhưng `rows.ts` viết lại SQL; `DbOrTx` khai hai nơi. Sửa: dùng chung. |

## Design Notes

- Một cột `sources jsonb` (trường → `nguoi|catalog|tu_dong`) thay vì mỗi trường một cột nguồn: E02 thêm nguồn mà không đổi schema. Trường chưa có nguồn = chưa ai đặt.
- Việc outbox mỗi **đơn** (không mỗi dòng): bundle phải ghi liền và gộp ô (3.3). `unique(order_id, kind)` + `on conflict do nothing` cho E03-REQ-08.
- Mockup MT/MS lưu trống; hiển thị và ghi sheet dùng ảnh đơn khi trống (`mockupFront || image`). Không tính là thiếu.
- Mã acc lấy từ `general.shops` theo closet lúc đọc, không lưu vào dòng.
- Ghi sổ tính lại sẵn sàng trên server; không tin danh sách từ trình duyệt.

## Verification

**Commands:**
- `npm run db:generate` -- expected: một migration 0004 mới, không đổi migration cũ.
- `npx vitest run packages/core/src/ledger apps/api/test/rows.test.ts apps/api/test/imports.test.ts` -- expected: xanh.
- `npm test && npm run typecheck` -- expected: xanh, không lỗi kiểu.

**Manual checks (if no CLI):**
- `npm run dev:api` + `npm run dev:web`: sửa màu một dòng, thấy cột Thiếu bớt; ghi sổ lô, dòng hiện "Đã ghi sổ"; bấm lại không đổi.
