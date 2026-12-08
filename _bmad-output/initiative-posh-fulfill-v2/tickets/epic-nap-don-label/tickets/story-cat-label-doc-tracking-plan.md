---
title: 'Label được cắt 4×6, đọc tracking và gắn vào đơn'
type: feature
ticket: 2
created: '2026-12-08'
status: built
baseline_revision: '6b4a17ddbb7befbf850ff086aaa5e74f569c7e58'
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
  - _bmad-output/initiative-posh-fulfill-v2/tickets/epic-nap-don-label/tickets/story-chon-thu-muc-nap-don-plan.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E01-REQ-14, E01-REQ-15, E01-REQ-16, E01-REQ-17, E01-REQ-18, E01-REQ-19, E01-REQ-20, E01-REQ-21, E01-REQ-22, E01-REQ-23, E01-REQ-24, E01-REQ-25, INV-2, INV-7, INV-11, OKR-1, OKR-3, OKR-6

**Problem:** Sau story 1.1, dòng fulfill đã có nhưng label PDF trong thư mục ngày chưa được cắt, chưa có tracking và chưa gắn vào đơn; team vẫn phải cắt và chép tracking bằng tay.

**Approach:** Khi quét (story 1.1), trình duyệt xử lý thêm mọi `<orderId>.pdf` mới trong thư mục `<ngày>/<shop>`: render trang 1 bằng pdf.js, tìm khung 2:3 (port `detect` từ app cũ), cắt ra trang 288×432 pt bằng pdf-lib (xoay nếu ngang), đọc Code128 bằng zxing-wasm, rồi gửi PDF gốc, PDF đã cắt và kết quả lên API. Server lưu label theo (lô, tên file), gắn với đơn qua `order_id`, tạo dòng trống cho label lạc. Bảng dòng hiện tracking, cờ "cần kiểm tra", ô nhập tay và nút tải label đã chọn.

## Boundaries & Constraints

**Always:** `INV-2` — label gắn theo đơn, không tạo dòng mới cho đơn đã có dòng; label lạc tạo đúng một dòng (`item_no` 1). `INV-7` — không gọi Poshmark. `INV-11` — giữ nguyên byte PDF gốc trên server, không sửa. Chỉ đọc thư mục `Fullfill`. **Quyết định 2026-12-08:** PDF gốc và bản cắt lưu trong Postgres (cột bytea) tới khi E03 đưa lên Drive rồi xoá byte; lệch AD-12 (Supabase Storage) để không cần khoá mới. Chỉ admin và người làm fulfill gửi label, sửa tracking và tải label; designer nhận 403. Tracking nhập tay không bị lần quét sau ghi đè (người sửa thắng máy). Mỗi lần đặt tracking ghi nguồn (`auto` / `manual`) và một dòng `audit_log`.

**Never:** tải label lên Drive, ghi sheet (E03). Tự điền loại, màu, số mặt, design (E02). Sửa nội dung Dòng fulfill do story 1.1 tạo (trừ khi đơn lạc được `orders.json` điền sau). Gửi label lên server mà không cắt được.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E01-REQ-14 | Label khổ thư có khung 4×6 | Label thật 08-12-2026 (đã ẩn chữ) | PDF cắt 1 trang 288×432 pt, khung nằm trọn trong trang | — |
| E01-REQ-15 | Label ngang | Khung rộng hơn cao | Trang ra dọc 288×432, nội dung xoay 90° | — |
| E01-REQ-16 | Không có khung kín | PDF chỉ có chữ, không khung | Cắt theo biên nội dung; `review` có "cắt theo biên nội dung" | — |
| E01-REQ-17 | Mã IMpb | Mã vạch `420<ZIP>9400…` | Tracking `9400…` (20/22 số) hoặc `1Z…` UPS | — |
| E01-REQ-18, 19 | Không đọc được | Ảnh không có mã vạch | `tracking` rỗng, cờ "cần kiểm tra"; nhập tay → lưu, nguồn `manual` | Mã nhập sai định dạng → 400, giữ giá trị cũ |
| E01-REQ-19 | Quét lại sau khi nhập tay | Label đổi file, tracking tự đọc khác | Giữ tracking tay, nguồn `manual` | — |
| E01-REQ-20 | Bundle 3 áo, 1 label | `<orderId>.pdf` của đơn 3 áo | 3 dòng cùng label và tracking | — |
| E01-REQ-21 | Label lạc | `order_id` không có trong sổ | 1 đơn trống + 1 dòng trống gắn label; nạp `orders.json` có đơn đó sau → dòng được điền | — |
| E01-REQ-21 | Tên file không có mã đơn | `scan.pdf` | Label lưu, không gắn dòng; lô liệt kê tên file | — |
| E01-REQ-22, INV-11 | Lưu hai bản | Gửi 1 label | Server có PDF gốc (byte y hệt, cùng SHA-256) và PDF cắt | File không phải PDF hoặc > 3 MB → 400 |
| E01-REQ-22 | Quét lại không đổi | Cùng SHA-256 | Trình duyệt không cắt lại, không gửi | — |
| E01-REQ-24 | Tải label | Chọn 5 dòng (có bundle) | Tải một PDF 4×6 cho mỗi label khác nhau | Label của người khác lô vẫn tải được |

</frozen-after-approval>

## Code Map

- `~/Documents/Build Tool/posh-fulfill/app/src/label.ts` -- nguồn port: `parseTracking`, `detect` (khung kín 2:3, biên nội dung, cờ), `cropPdf` (pdf-lib, xoay), `processLabel` (render 1800 px, đọc Code128 nhiều độ phân giải 0/1600/2400/1100). Port, không chép nguyên.
- `packages/core/src/orders/scan.ts` `scanRoot`/`FoundFile` -- hiện chỉ trả `orders.json`; mở rộng trả cả `*.pdf` của mỗi thư mục shop.
- `packages/core/src/orders/orders.ts` `planImport` -- giữ nguyên quy tắc tách bundle.
- `apps/api/src/routes/imports.ts` -- mẫu route (Zod, advisory lock, transaction, `auditLog`, `log`, `fail`, chia lô `chunks`); insert `orders` đổi sang upsert để điền đơn lạc và cập nhật `item_count` (nợ từ review 1.1).
- `packages/db/src/schema.ts` -- `orders`, `fulfillmentRows`, `importBatches`; thêm bảng `labels`.
- `apps/web/src/ImportPage.tsx` `runScan`, bảng dòng -- nơi thêm bước xử lý label, cột Tracking, chọn dòng, tải label. `apps/web/src/folder.ts` -- `asScanDir`.
- `apps/web/src/styles/app.css` -- dùng lại `.roster`, `.notice`, `.field`, `.btn`, tokens.
- `~/Documents/Fullfill/<ngày>/<shop>/*.pdf` -- label thật (chỉ đọc); 08-12-2026 có 6 label, ~80 KB mỗi file.

## Tasks & Acceptance

**Execution:**
- [x] `packages/core/src/label/` (+ test) -- `parseTracking`, `orderIdFromName`, `detectBox(gray, w, h)` → `{ box, review }`, `cropPdf(bytes, box)` (pdf-lib) và `readTracking(raster, readBarcodes)` thử nhiều ảnh; hàm thuần, chạy được trong Node -- E01-REQ-14..17, 25
- [x] `scripts/make-label-fixtures.mts` + `packages/core/src/label/fixtures/` -- render label thật 08-12-2026 bằng pdfjs trong Node, tô trắng mọi ô chữ (`getTextContent`), giữ khung và mã vạch, lưu PNG xám + PDF bọc PNG; thêm một bản xoay ngang và một bản không khung -- OKR-6, ẩn tên khách
- [x] `packages/db/src/schema.ts` + migration -- bảng `labels` (unique `batch_id` + `file_name`, `order_id` null được, `file_hash`, `tracking`, `tracking_source`, `review`, `original` bytea, `cropped` bytea, `created_by`, `updated_by`, có index `order_id`) -- E01-REQ-19..22
- [x] `apps/api/src/routes/labels.ts` + `app.ts` -- POST `/api/labels` (multipart: shop, date, fileName, tracking, review, original, cropped) trong một transaction: tạo/cập nhật label, đơn và dòng trống cho label lạc, audit; PATCH `/api/labels/:id` nhập tracking tay; GET `/api/labels/:id/cropped` trả PDF -- E01-REQ-18..22, 24
- [x] `apps/api/src/routes/imports.ts` -- upsert `orders` (điền đơn lạc, `item_count` lấy lớn hơn), dòng trống `item_no` 1 được điền khi đơn có thật; GET trả kèm label của cửa sổ (không kèm byte) -- E01-REQ-20, 21
- [x] `apps/api/test/labels.test.ts` -- phủ mọi dòng matrix phía server, designer 403
- [x] `apps/web/src/label.ts` -- render bằng pdfjs-dist, gọi `core/label`, trả kết quả + hai bản PDF; zxing wasm và pdf worker đóng gói bằng Vite -- E01-REQ-14..17, 23
- [x] `apps/web/src/ImportPage.tsx` + `api.ts` + `app.css` -- sau `orders.json`, xử lý từng PDF mới (so SHA-256 với server), tiến độ "Đang cắt label 12/50"; cột Tracking (cờ, ô nhập tay); chọn dòng + "Tải label (n)" -- E01-REQ-18, 23, 24
- [x] `docs/setup.md` -- migrate 0003 và thử label trên bản deploy

**Acceptance Criteria:**
- E01-REQ-23 (OKR-1): WHEN app quét một lô 50 label mới, the system shall cắt, đọc và gửi xong trong tối đa 3 phút trên máy team.
- OKR-3: WHEN app quét lô thật 08-12-2026, the system shall có tracking tự đọc khớp cột Tracking của sheet Team cho mọi label.

## Implementation Notes

- `core/label` tách hai lối vào: `@pf/core` chỉ export `tracking.ts` (`parseTracking`, `normalizeTracking`, `orderIdFromName`, `TRACKING`) để API không kéo pdf-lib; `@pf/core/label` export thêm `detectBox`, `cropPdf`, `readTracking`, `processLabel`. `processLabel(fileName, bytes, page, read)` nhận `LabelPage` (render do nơi gọi cấp) nên cùng một mã chạy trong trình duyệt (pdf.js + canvas, `apps/web/src/label.ts`) và trong Node (pdf.js + @napi-rs/canvas, `label/testing.ts`, chỉ cho test/script).
- `cropPdf` xử lý cả trang có `/Rotate` 90/180/270 (đổi toạ độ ảnh render về toạ độ PDF chưa xoay, rồi xoay bản vẽ cho trang ra dọc); có test.
- Trang trắng → `LabelError`; trình duyệt không gửi label không cắt được và liệt kê tên file trong thông báo.
- `scanRoot` trả `kind: 'orders' | 'label'` và `name`; thư mục Shop chỉ có PDF (chưa có `orders.json`) vẫn trả label. Server tạo Lô cho thư mục đó với lỗi "chưa có orders.json"; nạp `orders.json` sau thì hết lỗi.
- Đơn lạc đánh dấu bằng cột mới `orders.placeholder`. Nạp `orders.json` upsert `orders`: chỉ điền khi `placeholder`, và `item_count = greatest(...)` (nợ review 1.1); dòng trống `item_no` 1 được điền khi `title = ''`. Đơn thật không bị sửa gì khác.
- Label nạp và `orders.json` dùng chung advisory lock `import:<shop>:<date>`.
- Cờ "cần kiểm tra" trên UI: chưa có tracking, hoặc có lý do nghi ngờ mà chưa ai nhập tay. `review` vẫn giữ trên server.
- Tải label: mỗi label khác nhau một lượt tải `/api/labels/:id/cropped` (`<orderId>-4x6.pdf`), giãn 400 ms để Chrome không bỏ lượt.
- Pdf.js, pdf-lib, zxing nạp lười (`import('./label.ts')`) chỉ khi có label cần cắt; gói chính không chứa pdf-lib.

## Plan Change Log

- 2026-12-08 — Fixture ẩn tên: label Poshmark là **một ảnh** trong PDF, `getTextContent` rỗng, nên không tô theo ô chữ được. Thay bằng: giữ dải viền khung 4×6 (kẻ lại viền 5 px đúng chỗ khung gốc, vì viền gốc ~2 px mờ đi khi app thu về 1800 px) và vùng vạch mã vạch tracking (vị trí zxing trả), tô trắng mọi điểm khác; render ở độ nét cạnh ngắn khung = 1600 px để mã vạch còn đọc được. Đã kiểm mắt 8 PNG. Mã vạch IMpb vẫn chứa ZIP+4 người nhận và số tracking (không có tên, địa chỉ).

## Review Triage Log

Quick lens, vòng 1 (2026-12-08): high 0 · medium 4 · low 3 · rejected 2.

| # | Verdict | Phát hiện | Route / bằng chứng |
|---|---------|-----------|--------------------|
| 1 | medium | Điền đơn lạc không cập nhật `orders.shop` | patch: `shop: filled('shop')`; test label lạc từ thư mục shop khác |
| 2 | medium | Đơn có nhiều label: label auto mới hơn che tracking tay (INV-5) | patch: `readWindow` ưu tiên label `manual`; có test |
| 3 | low | POST đọc label cũ không khoá dòng, PATCH đồng thời có thể bị ghi đè | patch: `.for('update')` |
| 4 | low | Chèn đơn lạc không xử lý xung đột → 500 khi nạp đồng thời | patch: `onConflictDoNothing`, chỉ tạo dòng trống khi thật sự tạo đơn hoặc đơn chưa có dòng |
| 5 | medium | `parseTracking`: `420`+ZIP tận cùng 92–95 + tracking 20 số ra mã sai (port từ app cũ) | patch: bỏ tiền tố ZIP5/ZIP9 rõ ràng, phần còn lại phải là cả tracking; 4 test mới |
| 6 | medium | Lỗi bước label rơi vào catch ngoài, mất tóm tắt nạp đơn | patch: try/catch riêng, lời báo riêng cho label |
| 7 | low | PDF 3 MB × 2 vượt giới hạn 4,5 MB của Vercel → 413 khó hiểu | patch: `MAX_LABEL_PDF` 2 MB dùng chung core/API/web; trình duyệt bỏ qua file quá lớn trước khi cắt |
| 8 | rejected | E01-REQ-23 chưa có số đo | false: đã đo trên Chrome (Vite preview) 50 label 6,6 s chưa tính gửi; lô thật lớn nhất 10 label (07-12) |
| 9 | rejected | OKR-3 chỉ so với fixture | false: 6/6 tracking đọc được khớp cột AB sheet "Team Trọng" dòng 1610–1616 (đọc 2026-12-08, chỉ đọc) |

## Design Notes

- **Trình duyệt cắt, server lưu (AD-2):** chạy trên luồng chính, xử lý tuần tự từng label và nhường luồng giữa các label. Lệch AD-2 (Web Worker) vì pdf.js trong worker cần thêm cấu hình OffscreenCanvas; hàm `core/label` thuần nên chuyển sang worker sau không đổi API.
- **Label theo đơn, không theo dòng:** tracking ở bảng `labels`; dòng lấy label qua `order_id`, nên bundle 3 áo tự có cùng label và không sửa bảng dòng.
- **Fixture ẩn tên:** tô trắng mọi ô chữ pdf.js thấy, nên tên, địa chỉ và cả số tracking in chữ đều mất; mã vạch còn nguyên để test đọc tracking. Kiểm mắt từng PNG trước khi commit.

## Verification

**Commands:**
- `npm run typecheck` -- expected: không lỗi
- `npm test` -- expected: mọi test qua, có test label thật
- `npm run build` -- expected: dựng `.vercel/output`
- `node .claude/skills/hallmark/scripts/sloplint.mjs apps/web/src apps/web/index.html --genre modern-minimal --scope app` -- expected: 0 FAIL

**Manual checks (if no CLI):**
- Xem từng PNG fixture: không còn chữ tên, địa chỉ khách.
- So tracking đọc được của 6 label 08-12-2026 với cột Tracking sheet Team (Sheets, chỉ đọc).
- Đo thời gian xử lý lô label lớn nhất có thật (28-11 → 08-12) trên Chrome.

