---
title: "Kiến trúc — Posh Fulfill v2"
template: arch-spine
version: 1.0.0
status: final
created: "2026-12-08"
updated: "2026-12-08"
sources:
  - ../prd-posh-fulfill-v2/prd-posh-fulfill-v2.md
  - ../analysis/phan-tich-app-cu.md
  - "~/Documents/Build Tool/posh-fulfill/app (code app cũ, chỉ tham khảo)"
  - "npm registry, kiểm tra phiên bản ngày 08-12-2026"
---

# Kiến trúc — Posh Fulfill v2

## Table of Contents

- [Context and inherited invariants](#context-and-inherited-invariants): PRD, OKR, luật thừa hưởng
- [Coupling radar](#coupling-radar): điểm nhiều epic cùng chạm
- [Design paradigm and boundaries](#design-paradigm-and-boundaries): kiểu kiến trúc, module, chiều phụ thuộc
- [Invariants and decisions](#invariants-and-decisions): AD-1..AD-14
- [Consistency conventions](#consistency-conventions): quy ước chung
- [Stack](#stack): công nghệ và phiên bản
- [Structural seed and operations](#structural-seed-and-operations): môi trường, chi phí, thư mục, ERD
- [Contract index](#contract-index): hợp đồng giữa các epic
- [Capability map](#capability-map): epic → module → AD
- [Explicitly deferred decisions](#explicitly-deferred-decisions): để lại cho từng epic
- [Open questions](#open-questions): chờ bạn trả lời

## Context and inherited invariants

Tài liệu này là khung kỹ thuật cho 5 epic của [PRD Posh Fulfill v2](../prd-posh-fulfill-v2/prd-posh-fulfill-v2.md). Nó dựa trên [bản phân tích app cũ](../analysis/phan-tich-app-cu.md). Không có tài liệu kiến trúc cấp trên.

**OKR mà kiến trúc phải đạt:**

| OKR | Passable | Good | Ảnh hưởng tới kiến trúc |
|---|---|---|---|
| Thời gian một lô (OKR-1) | ≤ 12 phút / 50 đơn | ≤ 8 phút | Xử lý label song song; đồng bộ Google chạy nền, không chặn người |
| Dòng không cần sửa tay (OKR-2) | 70% | 85% | Đếm nguồn của từng ô (AD-11) |
| Tracking tự đọc (OKR-3) | 95% | 99% | Giữ thuật toán đọc mã vạch đã kiểm chứng (AD-2) |
| Sheet khớp sổ (OKR-4) | ≤ 2 lệch/tuần | 0 | Định danh dòng bền vững (AD-8), đối chiếu định kỳ (AD-9) |
| Sheet đổi cột (OKR-5) | Admin sửa ánh xạ | Tự nhận theo tên | Ánh xạ cột theo tên tiêu đề (AD-8) |
| Quy tắc có test (OKR-6) | Mọi quy tắc có test | + test đồng bộ với sheet giả | Lõi nghiệp vụ thuần (AD-13), adapter Google thay được |

**Luật thừa hưởng từ PRD:** không tạo tab sheet Team (INV-1), một áo một dòng (INV-2), cột theo tên (INV-3), thiếu cột thì dừng (INV-4), người sửa thắng máy đoán (INV-5), ghi lại người làm (INV-6), không chạm Poshmark (INV-7), bundle đủ áo (INV-8), cột không thuộc app (INV-9), chỉ admin sửa cài đặt chung (INV-10), giữ label gốc (INV-11), sheet thắng (INV-12).

**Danh từ dùng chung** lấy nguyên từ PRD: Người dùng, Shop, Lô nạp, Đơn, Dòng fulfill, Label, Mẫu, Design, Bảng màu, Giá vốn, Ánh xạ cột, Dòng sheet Team.

**Code cũ dùng lại** (port, không chép nguyên file): cắt label + đọc tracking (`label.ts`), quy tắc đoán (`rows.ts`, `garment.ts`, `colors.ts`, `chart-data.ts`), đọc trang listing (`api/listing.ts`), tìm design (`designs.ts`), cùng các test `tests/app-rows.test.js`.

## Coupling radar

Quét các dòng "Saved for this epic" trong PRD. Những điểm nhiều epic cùng chạm:

| Tín hiệu | Epic chạm | Xử lý ở |
|---|---|---|
| Định danh đơn và áo (`orderId` + số thứ tự áo), tách bundle | E01, E02, E03 | AD-4 |
| Nguồn của từng giá trị (tay / sheet / catalog / tự động) | E02, E03, E04 | AD-11 |
| Định dạng dòng sheet Team (số VN, `d/m`, công thức ID Order, gộp ô bundle) | E03, E04 | AD-8, Consistency conventions |
| Truy cập Google (Drive, Sheets) | E03, E04, E05 | AD-6 |
| Danh tính người dùng + nhật ký | Mọi epic | AD-5, AD-4 |
| Dữ liệu cũ cần chuyển (catalog, bảng màu, cài đặt) | E02, E05 | Explicitly deferred decisions |

## Design paradigm and boundaries

**Kiểu kiến trúc:** monolith chia module, một repo, một cơ sở dữ liệu Postgres. Team 2–5 người, khoảng 50 đơn/ngày: không cần microservice.

Ba lớp:
- **Trình duyệt (SPA):** đọc thư mục `Fullfill`, xử lý label, hiện bảng làm việc. Chỉ gọi API của app.
- **API (Vercel Functions):** xác thực, kiểm vai trò, ghi sổ, chạy worker đồng bộ Google, đọc trang Poshmark.
- **Lõi nghiệp vụ (`core`):** hàm thuần, không I/O. Cả trình duyệt và API dùng chung.

| Module | Việc | Dữ liệu sở hữu |
|---|---|---|
| `core/label` | Tìm khung label, cắt 4×6, tách tracking | — |
| `core/enrich` | Đoán loại, màu, 1/2 mặt, zip; quy tắc ưu tiên nguồn | — |
| `core/sheet-row` | Dòng fulfill → giá trị ô theo ánh xạ cột; gộp ô bundle | — |
| `ingest` (E01) | Quét thư mục, tạo lô, đơn, dòng, label | Lô nạp, Đơn, Label |
| `ledger` (E02, E03) | Dòng fulfill, trạng thái, nhật ký | Dòng fulfill |
| `reference` (E02, E05) | Catalog mẫu, bảng màu, giá vốn | Mẫu, Bảng màu, Giá vốn |
| `sync` (E03, E04) | Outbox, Drive, sheet Team, đối chiếu | Dòng sheet Team (ảnh chụp lần ghi cuối) |
| `design` (E04) | Tìm file design, ghép MT/MS | Design |
| `admin` (E05) | Người dùng, vai trò, Shop, cài đặt, Ánh xạ cột | Người dùng, Shop, Ánh xạ cột |
| `adapters/google`, `adapters/poshmark`, `adapters/fs` | Gọi hệ thống bên ngoài | — |

**Danh tính và nhật ký:** mọi lệnh ghi qua API mang `user_id` lấy từ phiên đăng nhập. Bảng nhật ký ghi ai, lúc nào, trường nào, giá trị cũ, giá trị mới (INV-6).

**Số đo cho OKR:** lô ghi `scanned_at` và `ledgered_at` (OKR-1). Mỗi ô ghi nguồn (OKR-2). Label ghi `tracking_src` (OKR-3). Việc đối chiếu ghi số lệch mỗi ngày (OKR-4).

```mermaid
flowchart TD
  UI[SPA: màn hình React] --> APPB[Trình duyệt: ingest + label worker]
  UI --> API[API: Vercel Functions]
  APPB --> CORE[core: label, enrich, sheet-row]
  APPB --> FS[adapters/fs: File System Access]
  APPB --> API
  API --> MOD[ledger, reference, sync, design, admin]
  MOD --> CORE
  MOD --> DB[(Postgres)]
  MOD --> GA[adapters/google]
  MOD --> PA[adapters/poshmark]
  GA --> G[Google Sheets + Drive]
  PA --> P[Trang listing Poshmark]
```

Mũi tên chỉ chiều phụ thuộc. `core` không phụ thuộc gì. Module không gọi thẳng hệ thống bên ngoài; mọi lời gọi đi qua `adapters`.

## Invariants and decisions

### AD-1 — Monolith chia module trên Vercel + Postgres
- **Binds:** all
- **Prevents:** mỗi epic tự chọn hạ tầng; dữ liệu nằm trên trình duyệt từng máy.
- **Rule:** App gồm một SPA, một API trên Vercel Functions và một cơ sở dữ liệu Postgres trên Supabase. Cả hai dùng gói miễn phí (bạn chốt). Trả lời OQ-8.
- **Why:** Team đã dùng Vercel miễn phí. Postgres xử lý được ràng buộc duy nhất và transaction cho outbox. Lượng dữ liệu (~50 đơn/ngày) nằm trong hạn mức miễn phí.

### AD-2 — Xử lý label trong trình duyệt
- **Binds:** E01
- **Prevents:** gửi PDF lên server chỉ để render; làm lại thuật toán đã kiểm chứng.
- **Rule:** Trình duyệt cắt label và đọc tracking bằng `core/label` (pdf.js + zxing-wasm), chạy trong Web Worker. Trình duyệt chỉ gửi kết quả và hai file PDF lên API.
- **Why:** File nằm sẵn trên máy. Port nguyên thuật toán cũ giữ được OKR-3. Xử lý song song giúp đạt OKR-1.

### AD-3 — Chọn thư mục một lần
- **Binds:** E01
- **Prevents:** kéo thả thư mục; nạp trùng.
- **Rule:** Trình duyệt lưu quyền đọc thư mục `Fullfill` (File System Access) trong IndexedDB, mỗi máy một quyền. Mỗi lô nạp có khoá (shop, ngày). Nạp lại một lô không tạo đơn hay dòng trùng (INV-2).
- **Why:** Bạn chọn hướng (a). Chrome có thể hỏi lại quyền khi mở trình duyệt; app hiện một nút "Cho phép đọc thư mục".

### AD-4 — Sổ trong Postgres, khoá một áo
- **Binds:** all
- **Prevents:** chống trùng bằng buyer + ngày; hai người ghi đè nhau.
- **Rule:** Bảng Dòng fulfill có khoá duy nhất (`order_id`, `item_no`). Mọi thay đổi đi qua API trong transaction và ghi một dòng nhật ký.
- **Why:** Thực hiện INV-2 và INV-6 bằng ràng buộc của cơ sở dữ liệu, không bằng code.

### AD-5 — Đăng nhập Google, admin cấp quyền trong Google Cloud Console
- **Binds:** all (E05 làm)
- **Prevents:** một mật khẩu chung; người lạ đăng nhập được.
- **Rule:** Người dùng đăng nhập bằng tài khoản Google của mình qua OAuth client của project Google Cloud `posh-fulfill`. Project giữ chế độ Testing: chỉ email trong "Test users" đăng nhập được (bạn chốt). Trả lời OQ-2.
- **Rule:** App lưu vai trò của từng email trong bảng Người dùng; email mới mặc định vai trò người làm fulfill; chỉ admin đổi vai trò (INV-10).
- **Why:** Giữ cách cấp quyền team đang dùng. Không phải quản lý mật khẩu.

### AD-6 — Gọi Google ở server, bằng token của chính người dùng
- **Binds:** E03, E04, E05
- **Prevents:** token Google trong localStorage; một tài khoản chung làm thay mọi người.
- **Rule:** Khi đăng nhập, người dùng cấp quyền Sheets và Drive. Server lưu refresh token của người đó, đã mã hoá. Trình duyệt không gọi Google API.
- **Rule:** Worker gọi Google bằng token của người ghi sổ dòng đó. Việc đối chiếu (AD-9) dùng token còn hạn mới nhất của bất kỳ ai.
- **Rule:** NẾU không còn token nào hợp lệ, THÌ worker dừng đồng bộ, giữ việc trong outbox và báo "cần đăng nhập lại".
- **Why:** Ở chế độ Testing, refresh token hết hạn sau 7 ngày. Mỗi lần đăng nhập, app xin token mới. Team dùng hằng ngày nên đồng bộ chỉ dừng khi cả team nghỉ hơn 7 ngày; người đầu tiên đăng nhập lại thì đồng bộ chạy tiếp. Lịch sử sửa của sheet hiện đúng tên người ghi.

### AD-7 — Ghi sổ trước, đồng bộ Google sau (outbox)
- **Binds:** E03, E04
- **Prevents:** ghi sheet xong một nửa thì lỗi; người phải chờ Google.
- **Rule:** Ghi sổ là một transaction: lưu dòng fulfill và thêm việc vào bảng outbox. Worker xử lý outbox: tải label lên Drive, rồi ghi sheet. Worker thử lại khi lỗi và ghi trạng thái đồng bộ của từng dòng.
- **Why:** Người làm fulfill xong việc ngay (OKR-1). Lỗi Google không làm mất dữ liệu (OKR-4).

### AD-8 — Định danh dòng sheet bằng developer metadata, cột theo tên
- **Binds:** E03, E04, E05
- **Prevents:** dựa vào số dòng (vỡ khi chèn hoặc sắp xếp); dựa vào vị trí cột.
- **Rule:** Worker gắn developer metadata `pf_row_id` vào mỗi dòng sheet nó ghi. Worker tìm cột theo tên tiêu đề trong Ánh xạ cột; thiếu tiêu đề thì dừng (INV-3, INV-4).
- **Why:** Developer metadata đi theo dòng khi người chèn hoặc sắp xếp. Metadata không tạo tab (INV-1) và không thêm cột (INV-9).

### AD-9 — Phát hiện sửa tay bằng đọc định kỳ, so ba chiều
- **Binds:** E03, E04
- **Prevents:** ghi đè giá trị người sửa trên sheet; lệch âm thầm.
- **Rule:** Mỗi 5 phút, worker đọc các cột trong ánh xạ của dòng có `pf_row_id` trong 60 ngày gần nhất. Worker so với ảnh chụp lần ghi cuối. Ô trên sheet khác ảnh chụp thì app lấy giá trị sheet (INV-12) và ghi nhật ký nguồn "sheet". [ASSUMPTION: trả lời OQ-1]
- **Why:** Google Sheets không báo từng ô thay đổi nếu không cài Apps Script. Đọc định kỳ thì đơn giản, và hạn mức API dư nhiều cho khoảng 50 dòng/ngày. Đạt mức Excellent của OKR-4 (báo lệch trong 1 giờ).

### AD-10 — Đọc trang Poshmark ở server, có cache, lỗi không chặn
- **Binds:** E02
- **Prevents:** trình duyệt bị chặn CORS; gọi Poshmark lặp lại; dừng việc khi Poshmark đổi trang.
- **Rule:** `adapters/poshmark` đọc tên, mô tả, ảnh listing theo mã listing và lưu cache vào DB. Proxy ảnh chỉ nhận địa chỉ cloudfront của Poshmark. Lỗi đọc trang chỉ làm mất gợi ý, không chặn ghi sổ. [ASSUMPTION: trả lời OQ-7]
- **Why:** Giữ cách app cũ đã chạy. Extension không đổi, nên chưa thể bắt extension ghi thêm dữ liệu.

### AD-11 — Mỗi ô có nguồn; thứ tự ưu tiên cố định
- **Binds:** E02, E03, E04
- **Prevents:** máy đoán ghi đè giá trị người nhập; mỗi epic tự đặt thứ tự ưu tiên.
- **Rule:** Mỗi trường của Dòng fulfill lưu cả giá trị và nguồn: `nguoi` (nhập trong app hoặc sửa trên sheet) > `catalog` > `tu_dong`. Giá trị nguồn thấp hơn không thay được giá trị nguồn cao hơn (INV-5). Riêng số mặt: giá trị tự động chỉ được nâng từ 1 lên 2.
- **Why:** Giữ quy tắc của app cũ. Cung cấp số đo cho OKR-2.

### AD-12 — Lưu cả label gốc và label đã cắt
- **Binds:** E01, E03
- **Prevents:** mất label khi máy hỏng; không cắt lại được khi thuật toán sửa.
- **Rule:** Worker tải PDF đã cắt lên Drive, thư mục `dd/mm/yyyy`. Worker tải PDF gốc vào thư mục con `goc/` của cùng ngày (INV-11). [ASSUMPTION]
- **Rule:** Supabase Storage chỉ giữ PDF tới khi worker tải lên Drive xong, rồi xoá.
- **Why:** Gói miễn phí của Supabase có 1 GB lưu file. ~50 label/ngày sẽ đầy sau vài tháng nếu giữ lại.

### AD-13 — Lõi nghiệp vụ thuần, có test
- **Binds:** all
- **Prevents:** quy tắc nằm trong component React; quy tắc không test được.
- **Rule:** Mọi quy tắc nghiệp vụ nằm trong `core`, là hàm thuần không I/O, có test Vitest. Test đồng bộ dùng adapter Google giả.
- **Why:** OKR-6.

### AD-14 — Adapter Sheets không có lệnh tạo tab hay ghi ngoài ánh xạ
- **Binds:** E03, E04, E05
- **Prevents:** vi phạm INV-1 và INV-9 do sơ suất.
- **Rule:** `adapters/google` chỉ có lệnh đọc, ghi ô theo Ánh xạ cột, gộp ô và gắn metadata. Adapter không có lệnh `addSheet` hay ghi theo địa chỉ ô tự do.

## Consistency conventions

| Việc | Quy ước |
|---|---|
| Ngôn ngữ | UI và nhật ký tiếng Việt. Tên trong code, bảng, cột bằng tiếng Anh `snake_case` (DB) và `camelCase` (TS) |
| ID | `order_id` = 24 hex của Poshmark, chữ thường. Bản ghi của app: UUID v7. Áo trong đơn: `item_no` từ 1 |
| Ngày giờ | Lưu UTC (`timestamptz`). Ngày đặt đơn và tên thư mục theo giờ Việt Nam (`Asia/Ho_Chi_Minh`) [ASSUMPTION] |
| Tiền | Lưu số thập phân (`numeric(10,2)`, USD). Chỉ đổi sang `13,6` khi ghi sheet (`core/sheet-row`) |
| Định dạng sheet Team | Ngày `d/m` (khác năm: `d/m/yyyy`); tracking có `'` đứng trước; công thức ID Order ghi lại mỗi dòng; bundle gộp ô Buyer, ID Order, Earning, Cost, Label, Tracking |
| Lỗi API | `{ error: { code, message } }`, `message` tiếng Việt cho người đọc; HTTP 4xx/5xx đúng nghĩa |
| Kiểm dữ liệu | Zod schema cho mọi input API và cho `orders.json` |
| Ghi dữ liệu | Chỉ qua API. Mỗi lệnh ghi: một transaction + một dòng nhật ký |
| Cấu hình | ID sheet, tab, thư mục Drive, Shop, giá vốn lưu trong DB (E05). Không ghi cứng trong code. Bí mật nằm trong biến môi trường |
| Log | JSON một dòng, có `user_id`, `batch_id` hoặc `row_id`; không ghi token hay nội dung label |
| Test | Vitest. `core` có test cho mọi quy tắc; fixture từ dữ liệu thật đã ẩn tên khách |

## Stack

Phiên bản kiểm tra trên npm ngày 08-12-2026.

| Name | Version |
|---|---|
| Node.js (Vercel Functions) | 24.x |
| TypeScript | 7.0.2 |
| React | 19.3.1 |
| Vite | 8.4.2 |
| TanStack Query | 5.108.7 |
| Zod | 4.6.7 |
| pdfjs-dist | 6.5.438 |
| pdf-lib | 1.17.1 |
| zxing-wasm | 3.1.8 |
| Hono (định tuyến API) | 5.0.0 |
| Drizzle ORM | 0.45.4 |
| Supabase JS (Auth, Storage) | 2.120.0 |
| Postgres (Supabase) | bản Supabase đang cấp |
| Vitest | 5.1.2 |

Lựa chọn có đánh đổi: Vercel + Supabase (AD-1), giữ React + Vite như app cũ để port code nhanh. Bỏ `googleapis` (gói lớn); gọi REST Sheets/Drive bằng `fetch` như app cũ, gói trong `adapters/google`.

## Structural seed and operations

**Môi trường:** `local` (Supabase chạy trên máy hoặc project dev), `preview` (mỗi nhánh trên Vercel, dùng Supabase dev), `production`. Sheet Team thật chỉ nối ở `production`; `preview` ghi vào một bản sao sheet thử. [ASSUMPTION]

**Chạy định kỳ:** gói miễn phí của Vercel chỉ cho lịch chạy mỗi ngày một lần, nên `pg_cron` + `pg_net` trên Supabase gọi `/api/jobs/sync` mỗi 1 phút (xử lý outbox) và `/api/jobs/reconcile` mỗi 5 phút (AD-9), kèm khoá bí mật. Ghi sổ xong thì API gọi worker ngay, không chờ lịch.

**Vận hành:**

| Việc | Mức |
|---|---|
| Sao lưu | Gói miễn phí của Supabase không có sao lưu tự động. Việc định kỳ xuất toàn bộ DB ra file trên Drive mỗi đêm [ASSUMPTION] |
| Quy mô | ~50 đơn/ngày, 5 người: một instance là đủ, không cần scale |
| Hạn mức Google | Sheets ~300 lệnh đọc/phút/project; worker dùng dưới 10/phút |
| Chi phí | 0 USD: Vercel Hobby + Supabase Free (bạn chốt). Giới hạn phải tôn trọng: hàm Vercel chạy tối đa 60 giây (worker xử lý từng nhóm nhỏ); Supabase 500 MB DB, 1 GB file, tạm dừng nếu 7 ngày không ai dùng |
| Kiểm trước khi phát hành | Test `core` xanh; chạy lô ngày thật vào sheet thử, so từng ô với dòng team ghi tay |
| Theo dõi | Trang admin: số việc outbox lỗi, số dòng lệch, lô chưa ghi sổ |

**Khung thư mục:**

```
posh-fulfill-v2/
  apps/web/            SPA React (màn hình, ingest, label worker)
  apps/api/            Vercel Functions (Hono): routes, jobs
  packages/core/       quy tắc thuần: label, enrich, sheet-row (+ test)
  packages/db/         schema Drizzle, migration
  packages/adapters/   google, poshmark, fs
  _bmad-output/        tài liệu kế hoạch
```

**Thực thể chính (chỉ tên và quan hệ):**

```mermaid
erDiagram
  USER ||--o{ AUDIT_LOG : "tạo"
  SHOP ||--o{ IMPORT_BATCH : "có"
  IMPORT_BATCH ||--o{ ORDER : "chứa"
  ORDER ||--|{ FULFILLMENT_ROW : "tách thành"
  ORDER ||--o| LABEL : "dùng chung"
  LISTING ||--o{ FULFILLMENT_ROW : "gợi ý cho"
  CATALOG_ENTRY ||--o{ FULFILLMENT_ROW : "tự điền cho"
  FULFILLMENT_ROW ||--o{ OUTBOX_JOB : "sinh"
  FULFILLMENT_ROW ||--o| SHEET_ROW_LINK : "đồng bộ qua"
  FULFILLMENT_ROW ||--o{ AUDIT_LOG : "có"
  COLUMN_MAPPING ||--o{ SHEET_ROW_LINK : "định dạng"
```

`LISTING` là cache trang Poshmark (AD-10). `SHEET_ROW_LINK` giữ `pf_row_id` và ảnh chụp lần ghi cuối (AD-8, AD-9). Bảng màu và giá vốn là bảng tham chiếu, không vẽ.

## Contract index

| Contract | Status | Owning epic | Canonical path |
|---|---|---|---|
| Định dạng `orders.json` + tên file label (extension → app) | Chưa viết; lấy từ extension 1.4.4 | E01 | `packages/core/src/orders-schema.ts` (dự kiến) |
| Dòng fulfill + nguồn từng trường | Chưa viết | E01 (E02, E03 dùng) | `packages/db/src/schema.ts` (dự kiến) |
| Ánh xạ cột sheet Team | Chưa viết | E05 (E03 dùng) | `packages/core/src/sheet-row.ts` (dự kiến) |
| API giữa SPA và server | Chưa viết | mỗi epic phần của mình | `apps/api/src/routes/*` (dự kiến) |

## Capability map

| Epic | Capability | Module | AD / quy ước |
|---|---|---|---|
| E01 Nạp đơn và label | CAP-1, CAP-2 | `ingest`, `core/label`, `adapters/fs` | AD-2, AD-3, AD-4, AD-12 |
| E02 Tự điền và catalog | CAP-3, CAP-4 | `core/enrich`, `reference`, `adapters/poshmark` | AD-10, AD-11, AD-13 |
| E03 Ghi sổ và đồng bộ | CAP-5, CAP-6 | `ledger`, `sync`, `core/sheet-row`, `adapters/google` | AD-4, AD-6, AD-7, AD-8, AD-9, AD-14 |
| E04 Điền design | CAP-7 | `design`, `sync` | AD-6, AD-9, AD-11 |
| E05 Tài khoản và cài đặt | CAP-4, CAP-8 | `admin` | AD-5, AD-6, AD-8 |
| Mọi epic | CAP-9 | `core` | AD-13, Consistency conventions |

## Explicitly deferred decisions

| Quyết định | Epic | Xem lại khi |
|---|---|---|
| Bảng và cột cụ thể của DB | Mỗi epic (arch-epic) | Lúc bắt đầu epic đó |
| Cách hiện màn hình làm việc (bảng, ô đỏ, so design) | E01, E02 | Khi có thiết kế UX |
| Chuyển dữ liệu cũ: catalog, bảng màu, cài đặt từ localStorage và tab `PF_*` (OQ-4 của PRD) | E02, E05 | Trước khi team dùng thật |
| Khoá catalog: tên listing hay mã listing (OQ-3 của PRD) | E02 | Lúc bắt đầu E02 |
| Quyền đọc thư mục design trên Drive (cần phạm vi đọc rộng hơn `drive.file`) | E04 | Lúc bắt đầu E04 |
| Thời gian chạy song song app cũ và v2 (OQ-5 của PRD) | Bạn | Trước khi phát hành |

## Open questions

- **Quyền của từng người (AD-6):** mỗi người trong Test users cần quyền sửa sheet Team và thư mục label trên Drive. Admin kiểm khi thêm người; cần trước E03.
- **Đăng nhập lại sau 7 ngày (AD-6):** ai nghỉ hơn 7 ngày phải bấm đăng nhập lại một lần. Nếu thấy phiền, phải đưa project Google sang chế độ Production (cần Google duyệt). Bạn quyết nếu thấy phiền.
