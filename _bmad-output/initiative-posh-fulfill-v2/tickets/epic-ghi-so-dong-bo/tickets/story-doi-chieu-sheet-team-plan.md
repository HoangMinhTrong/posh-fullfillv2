---
title: 'Đối chiếu sổ với sheet Team, sheet thắng'
type: feature
ticket: '4'
created: '2026-12-09'
status: ready-for-dev
baseline_revision: ''
route: full
route_source: auto
risk: medium
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
  - AGENTS.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E03-REQ-26, E03-REQ-27, E03-REQ-28, E03-REQ-29, E03-REQ-30, INV-6, INV-12, OKR-4, OKR-6

**Problem:** Sau 3.3 app ghi sheet Team nhưng không biết khi người sửa tay trên sheet (đổi màu, thêm design, xoá dòng). Sổ và sheet lệch dần mà không ai thấy; lần ghi lại sau có thể đè giá trị người vừa sửa.

**Approach:** Việc đối chiếu chạy mỗi 5 phút qua `/api/jobs/reconcile` (khoá bí mật như `/api/jobs/sync`). Nó đọc lại các dòng đã đồng bộ trong 60 ngày, so ô trên sheet với **giá trị đọc lại** lần trước (lưu ngay sau mỗi lần ghi hoặc lần đối chiếu đầu), lấy giá trị sheet vào app với nguồn `nguoi`, cập nhật ảnh chụp để worker không ghi đè, và đánh dấu dòng mất trên sheet. Admin có một khối "Tình trạng đồng bộ".

## Boundaries & Constraints

**Always:** INV-12 (ô người sửa trên sheet thắng giá trị app, kể cả khi app có sửa chưa kịp ghi), INV-6 (mỗi ô lấy từ sheet ghi một dòng nhật ký: người = null, kèm `via: 'sheet'` trong giá trị), AD-6 (dùng token còn hạn mới nhất của bất kỳ ai; không ai có token → bỏ lượt, ghi lý do), AD-9 (60 ngày, mỗi 5 phút). Chỉ đọc cột trong ánh xạ (INV-9). Không thêm dependency. Một lần chạy dừng trước 45 giây.

**Never:** Không ghi gì lên sheet (chỉ đọc). Không tự thêm lại dòng bị xoá trên sheet. Không đoán định dạng hiển thị của Google: so với giá trị đã đọc lại, không so với chuỗi app gửi đi.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E03-REQ-26 | Lần đối chiếu đầu của dòng | Dòng đã ghi sheet, chưa có giá trị đọc lại | Lưu giá trị đọc lại; không đổi gì trong app | — |
| E03-REQ-27, INV-12 | Người sửa Color trên sheet | Color sheet `Navy`, đọc lại trước `Black` | Dòng fulfill màu `Navy`, nguồn `nguoi`; ảnh chụp + đọc lại = `Navy`; 1 dòng nhật ký `via: sheet`; worker không ghi lại ô Color | — |
| E03-REQ-27 | Sửa Earning/Cost của áo đơn | Earning sheet `14,2` | earning `14.20` nguồn `nguoi` | Không đọc được số → chỉ ghi nhật ký, không đổi app |
| E03-REQ-27 | Sửa Earning/Cost của bundle | Ô gộp đổi | Earning → dòng 1; Cost bundle không chia được → chỉ nhật ký | — |
| E03-REQ-27 | Sửa Tracking | Tracking sheet khác | Label của đơn: tracking mới, nguồn `manual` | Tracking sai định dạng → chỉ nhật ký |
| E03-REQ-27 | Cột không có trong app | Người sửa Team, Seller, ID Order, Trạng thái, Image MT, Sleeve | Cập nhật đọc lại + nhật ký; app không đổi | — |
| E03-REQ-27, INV-12 | App sửa chưa kịp ghi, sheet cũng sửa | Việc của đơn `pending` | Bỏ qua dòng đó lượt này (worker ghi trước, lượt sau đối chiếu) | — |
| E03-REQ-28 | Dòng bị xoá trên sheet | Không còn metadata `pf_row_id` | Link đánh dấu `missing_at`; worker không thêm lại; dòng hiện "Lệch: dòng sheet đã bị xoá" | — |
| E03-REQ-26 | Quá 60 ngày / sheet khác | Link cũ hơn 60 ngày hoặc sheet/tab khác cài đặt | Không đọc | — |
| E03-REQ-26 | Khoá sai | `/api/jobs/reconcile` sai `Bearer` | Không làm gì | 401 |
| E03-REQ-26 | Không còn token | Mọi token hết hạn | Không đổi gì; lần chạy ghi lý do "cần đăng nhập lại" | Admin thấy trong khối tình trạng |
| E03-REQ-29, OKR-4 | Admin xem tình trạng | `GET /api/admin/sync-health` | Số việc outbox `failed` (kèm lý do), số dòng lệch, số ô lấy từ sheet hôm nay và 7 ngày, lô trong cửa sổ còn dòng chưa ghi sổ, lần đối chiếu gần nhất + lỗi | Không phải admin → 403 |

</frozen-after-approval>

## Code Map

- `apps/api/src/jobs/sync.ts` -- mẫu: nhận việc, `AbortSignal` theo hạn, token người dùng; `writeSheet` lưu `sheet_row_links` (snapshot). Thêm: lưu giá trị đọc lại sau khi ghi nếu rẻ, và bỏ qua link có `missing_at`.
- `apps/api/src/adapters/sheets.ts` -- `findRowsByMetadata`, `readColumns` (đọc giá trị đã hiển thị); dùng lại, không thêm lệnh ghi.
- `apps/api/src/routes/jobs.ts` -- kiểm `Bearer PF_JOB_SECRET` bằng `safeEqual`; thêm `/reconcile`.
- `packages/core/src/sheet-row/sheet-row.ts` -- `SHEET_FIELDS` → trường app; `changedFields`.
- `packages/core/src/ledger/ledger.ts` -- `applyEdit` (nguồn `nguoi`), `parsePrice`; `normalizeTracking` trong core label.
- `apps/api/src/routes/admin.ts`, `apps/web/src/SettingsPage.tsx` -- route admin (guard admin) và trang admin hiện có.
- `apps/api/src/routes/imports.ts` -- `sync` của dòng: thêm trạng thái lệch.
- `scripts/schedule-sync.sql` -- thêm lịch `pf-reconcile` mỗi 5 phút, cùng kiểu `pf-sync`.

## Tasks & Acceptance

**Execution:**
- [ ] `packages/db/src/schema.ts` -- `sheet_row_links` thêm `read_back jsonb`, `missing_at`, `reconciled_at`; bảng `reconcile_runs` (id, started_at, finished_at, rows_checked, cells_pulled, rows_missing, error); migration 0007.
- [ ] `packages/core/src/sheet-row/reconcile.ts` + test -- `diffReadBack(readBack, current)` → trường đổi; `sheetToApp(field, value, ctx)` → `{ kind: 'field', field, value } | { kind: 'tracking', value } | { kind: 'log' }` (số VN → `numeric`, bundle Cost → log, Earning bundle → dòng 1).
- [ ] `apps/api/src/jobs/reconcile.ts` -- `runReconcile(deps, { deadline })`: chọn token mới nhất còn dùng được; lấy link 60 ngày của sheet/tab hiện tại, bỏ dòng có việc `pending`; `findRowsByMetadata` theo lô; dòng không còn → `missing_at`; đọc các cột ánh xạ cho các dòng tìm thấy; so đọc lại; áp thay đổi trong một transaction mỗi dòng (giá trị + nguồn, ảnh chụp, đọc lại, nhật ký); ghi `reconcile_runs`.
- [ ] `apps/api/src/routes/jobs.ts` -- `POST /api/jobs/reconcile`.
- [ ] `apps/api/src/jobs/sync.ts` -- bỏ qua link `missing_at` (không thêm lại).
- [ ] `apps/api/src/routes/admin.ts` + `apps/web/src/SettingsPage.tsx`, `api.ts` -- `GET /api/admin/sync-health` và khối "Tình trạng đồng bộ".
- [ ] `apps/api/src/routes/imports.ts`, `ImportPage.tsx` -- dòng lệch hiện "Lệch: dòng sheet đã bị xoá".
- [ ] `scripts/schedule-sync.sql`, `docs/setup.md` -- lịch `pf-reconcile` `*/5 * * * *`.
- [ ] `apps/api/test/reconcile.test.ts` -- mọi hàng Matrix với sheet giả (sửa ô giả trên lưới, xoá metadata).

**Acceptance Criteria:**
- E03-REQ-30: WHEN chạy `npm test`, bộ test shall kiểm lấy giá trị sheet, không ghi đè ô người sửa, dòng mất, và khối tình trạng, và đều xanh.
- INV-12: WHEN người sửa một ô trên sheet rồi việc đồng bộ của dòng đó chạy lại, the worker shall không ghi đè ô đó.

## Implementation Notes

## Plan Change Log

## Review Triage Log

## Design Notes

- So với **giá trị đọc lại** chứ không với chuỗi đã gửi: Google đổi `'9400…` thành `9400…`, `8/12` thành ngày, công thức thành kết quả. Đọc lại một lần làm mốc thì không phải đoán định dạng.
- Lấy giá trị sheet thì cập nhật luôn ảnh chụp bằng giá trị dựng lại từ app, nên `changedFields` của worker ra rỗng: không vòng lặp ghi qua ghi lại.
- Dòng có việc `pending` bỏ qua một lượt để không giành nhau với worker ghi.

## Verification

**Commands:**
- `npm run db:generate` -- expected: thêm đúng migration 0007.
- `npx vitest run packages/core/src/sheet-row apps/api/test/reconcile.test.ts apps/api/test/sheet-sync.test.ts` -- expected: xanh.
- `npm test && npm run typecheck && npm run build` -- expected: xanh.

**Manual checks (if no CLI):**
- HITL: trên bản sao sheet Team, sửa tay một ô Color; trong 5 phút app có giá trị đó, nhật ký ghi lại; xoá một dòng sheet: app báo lệch, không thêm lại.
