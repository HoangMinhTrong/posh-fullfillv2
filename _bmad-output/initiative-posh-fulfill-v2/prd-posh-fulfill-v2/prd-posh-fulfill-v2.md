---
title: "PRD — Posh Fulfill v2"
template: prd
version: 1.5.0
status: final
created: "2026-12-08"
updated: "2026-12-08"
sources:
  - ../analysis/phan-tich-app-cu.md
  - "~/Documents/Build Tool/posh-fulfill/ (code app cũ, chỉ tham khảo)"
  - "~/Documents/Fullfill/<dd-mm-yyyy>/<shop>/ (dữ liệu đơn + label thật)"
---

# PRD — Posh Fulfill v2

## Table of Contents

- [Problem and users](#problem-and-users): bài toán, team, vai trò
- [OKRs](#okrs): mục tiêu và ba mức chấm điểm
- [Scope and non-goals](#scope-and-non-goals): làm gì, không làm gì, cái gì giữ nguyên
- [Invariants](#invariants): luật mọi epic phải tuân theo
- [Shared nouns and seams](#shared-nouns-and-seams): dữ liệu dùng chung, hệ thống bên ngoài
- [Journeys](#journeys): ba luồng làm việc chính
- [Capabilities Matrix](#capabilities-matrix): năng lực ↔ epic ↔ OKR
- [Epic map](#epic-map): 5 epic, epic làm trước
- [Deferred decisions and risks](#deferred-decisions-and-risks): câu hỏi mở, rủi ro
- [Assumptions](#assumptions): những chỗ John tự đoán, chờ bạn xác nhận

## Problem and users

**Người đọc và đầu vào.** Tài liệu này dành cho người làm kiến trúc và người code bản v2. Đầu vào: [phân tích app cũ](../analysis/phan-tich-app-cu.md), code app cũ ở `~/Documents/Build Tool/posh-fulfill/`, dữ liệu thật ở `~/Documents/Fullfill/`.

**Bài toán.** Posh Fulfill v2 là bản xây lại web app fulfill đơn Poshmark cho các shop áo POD. App cũ chạy được, nhưng có ba vấn đề:

- **Quy trình rườm rà:** dùng hai trình duyệt, extension tải label xuống máy, rồi người dùng kéo thư mục ngày vào web app. Danh sách đơn đang làm chỉ nằm trên một máy (IndexedDB).
- **Ghi Sheet hay vỡ:** app ghi vào sheet Team theo vị trí cột cố định (sheet thêm cột là phải sửa code), chống trùng yếu (buyer + `d/m` không có năm), catalog bị ghi đè khi hai người lưu cùng lúc.
- **Code khó sửa:** phần lớn logic và UI dồn trong một file 765 dòng, heuristic chạy trong hiệu ứng React, khó test.

**Người dùng.** Một team 2–5 người, tổng cộng hơn 50 đơn mỗi ngày trên mọi shop. Mỗi người làm shop riêng, trên máy riêng, với thư mục `Fullfill` riêng. Có ba vai trò:

| Vai trò | Việc trên app |
|---|---|
| Người làm fulfill | Nạp đơn + label của shop mình, sửa ô, ghi sổ hằng ngày |
| Designer | Trả file design, điền Design MT/MS cho đơn đã ghi |
| Quản lý (admin) | Sửa cài đặt dùng chung (mã acc, giá vốn, sheet và Drive đích), thêm người |

Vì nhiều người dùng chung, app cần biết ai ghi dòng nào. Cổng một mật khẩu chung của app cũ không đáp ứng được việc này.

**Không phải người dùng.** Extension Posh NFG và các tính năng khác của nó (đăng listing, hộp thư, offer, follow) nằm ngoài phạm vi. Người đọc sheet Team không cần dùng app.

## OKRs

Mức hiện tại của OKR-1 do bạn đưa ra. Các mức còn lại là **đề xuất của John**, chưa được bạn xác nhận. Người chấm: [ASSUMPTION: bạn, với vai trò quản lý team].

**Mục tiêu 1 — Một lô đơn xong nhanh, ít làm tay.**

| ID | Thước đo | Hiện tại | Passable | Good | Excellent | Đo thế nào, khi nào | Epic |
|---|---|---|---|---|---|---|---|
| **OKR-1 — Thời gian một lô** | Phút từ lúc app thấy thư mục ngày tới lúc mọi dòng của lô ghi sổ xong, lô 50 đơn | ~15 phút (bạn ước) | ≤ 12 phút | ≤ 8 phút | ≤ 3 phút | App ghi mốc nạp và mốc ghi sổ của mỗi lô; đọc mỗi tuần | E01, E02, E03 |
| **OKR-2 — Dòng không cần sửa tay** | % dòng ghi sổ mà người không sửa ô nào, trừ cột design | Chưa đo | 70% | 85% | 95% | App đếm ô người sửa so với ô tự điền; đọc mỗi tuần | E02 |
| **OKR-3 — Tracking tự đọc** | % label app đọc được tracking không cần nhập tay | Chưa đo | 95% | 99% | 99,9% | App đếm label có tracking tự đọc; đọc mỗi tuần | E01 |

**Mục tiêu 2 — Sheet Team luôn đúng.**

| ID | Thước đo | Hiện tại | Passable | Good | Excellent | Đo thế nào, khi nào | Epic |
|---|---|---|---|---|---|---|---|
| **OKR-4 — Sheet khớp sổ** | Số dòng trùng, thiếu hoặc lệch giữa sổ trong app và sheet Team, mỗi tuần | Chưa đo | ≤ 2 | 0 | 0, và app tự báo lệch trong 1 giờ | Việc đối chiếu sổ ↔ sheet chạy mỗi ngày; đọc mỗi tuần | E03 |
| **OKR-5 — Sheet đổi cột** | Việc phải làm khi sheet Team thêm hoặc đổi chỗ cột | Phải sửa code | Admin sửa ánh xạ cột trong cài đặt, không sửa code | App tự nhận cột theo tên tiêu đề | App tự nhận và báo cột mới chưa ánh xạ | Đọc ở lần sheet đổi cột kế tiếp | E03, E05 |

**Mục tiêu 3 — Code dễ sửa.**

| ID | Thước đo | Hiện tại | Passable | Good | Excellent | Đo thế nào, khi nào | Epic |
|---|---|---|---|---|---|---|---|
| **OKR-6 — Quy tắc có test** | Phần quy tắc nghiệp vụ có test tự động | Có test cho phần thuần, chưa có cho ghi Google | Mọi quy tắc ở mục 4 bản phân tích có test | Thêm test luồng đồng bộ với sheet giả | Đổi một quy tắc chỉ chạm một module | Chạy test mỗi lần đẩy code | Mọi epic |

**Chỉ số giữ cân bằng:**
- Giữ OKR-1 trung thực: OKR-2 và OKR-4. Nhanh mà sai thì không tính.
- Giữ OKR-2 trung thực: số dòng đã ghi sổ mà sau đó người phải sửa màu, loại hoặc số mặt. Mục tiêu: không tăng so với tuần đầu.

## Scope and non-goals

**Làm ngay:**
- Chỉ web app. App có cơ sở dữ liệu riêng và đồng bộ dòng ra sheet Team.
- Lấy file từ extension: người dùng chọn thư mục `Fullfill` một lần, app tự đọc thư mục ngày mới. Không kéo thả thư mục. Không có công cụ chạy riêng trên máy.
- Tài khoản riêng cho từng người, ba vai trò.
- Giữ toàn bộ quy tắc nghiệp vụ đã kiểm chứng ở app cũ.

**Để sau (và điều kiện để đưa vào):**
- Trang báo cáo, thống kê trong app: khi team cần số liệu mà sheet Team không cho.
- Lấy đơn trực tiếp, không qua thư mục: khi extension được viết lại.
- Dùng trên điện thoại: khi có người cần làm fulfill ngoài máy tính.

**Không bao giờ:**
- App không đăng listing, không trả lời khách, không xử lý offer, không follow. Đó là việc của extension.
- App không tải label trên Poshmark và không đổi trạng thái đơn trên Poshmark.
- App không tạo tab trong sheet Team.

**So với app cũ:**

| Giữ nguyên | Thay đổi | Thêm mới | Không được đổi |
|---|---|---|---|
| Extension và định dạng `orders.json` | Kéo thư mục → chọn thư mục một lần | Nhật ký ai làm gì | Nội dung và định dạng dòng sheet Team mà team đang đọc |
| Thư mục `Fullfill/<ngày>/<shop>/` | Lưu trên trình duyệt → cơ sở dữ liệu | Trạng thái đồng bộ từng dòng | Số kiểu VN (`13,6`), ngày `d/m`, công thức cột ID Order |
| Label 4×6 trên Drive, thư mục `dd/mm/yyyy` | Một mật khẩu chung → tài khoản riêng | Đối chiếu sổ ↔ sheet | Gộp ô của đơn bundle |
| Các quy tắc đoán loại, màu, 1/2 mặt, zip | Ghi theo vị trí cột → ghi theo tên cột | | Cột app không ghi (ROI, Trạng thái…) |

**Cân đối phạm vi.** Năm epic là nhiều với team 2–5 người. Đề xuất bản đầu gồm E05, E01, E02, E03. E04 (điền design) để sau, vì app cũ đã có công cụ này. Trong lúc chờ E04, designer điền design thẳng trên sheet Team; app lấy giá trị đó về (INV-12).

## Invariants

Viết theo mẫu EARS: "App Posh Fulfill phải …" (Ubiquitous) hoặc "NẾU …, THÌ app Posh Fulfill phải …" (Unwanted).

- **INV-1 — Không tạo tab sheet Team:** App Posh Fulfill phải không tạo, đổi tên hoặc xoá tab nào trong sheet Team.
- **INV-2 — Một áo một dòng:** NẾU đã có dòng fulfill cùng `orderId` và cùng số thứ tự áo, THÌ app Posh Fulfill phải từ chối tạo dòng thứ hai.
- **INV-3 — Cột theo tên:** App Posh Fulfill phải tìm mỗi cột của sheet Team theo tên tiêu đề cột.
- **INV-4 — Thiếu cột thì dừng:** NẾU sheet Team thiếu một tiêu đề cột bắt buộc, THÌ app Posh Fulfill phải dừng đồng bộ và hiện tên cột thiếu.
- **INV-5 — Người sửa thắng máy đoán:** App Posh Fulfill phải không thay giá trị do người nhập bằng giá trị tự đoán.
- **INV-6 — Ghi lại người làm:** App Posh Fulfill phải ghi người dùng và thời điểm của mỗi thay đổi trên dòng fulfill.
- **INV-7 — Không chạm Poshmark:** App Posh Fulfill phải không đổi trạng thái đơn trên Poshmark.
- **INV-8 — Bundle đủ áo:** NẾU một áo của đơn bundle thiếu dữ liệu bắt buộc, THÌ app Posh Fulfill phải giữ mọi dòng của đơn đó lại.
- **INV-9 — Cột không thuộc app:** App Posh Fulfill phải không ghi vào cột sheet Team nằm ngoài ánh xạ cột.
- **INV-10 — Cài đặt chung chỉ admin sửa:** NẾU người dùng không có vai trò admin sửa cài đặt chung, THÌ app Posh Fulfill phải từ chối thay đổi.
- **INV-11 — Giữ label gốc:** App Posh Fulfill phải lưu label PDF gốc cùng label đã cắt. [ASSUMPTION]
- **INV-12 — Sheet thắng:** NẾU một ô sheet Team do người sửa khác với giá trị trong app, THÌ app Posh Fulfill phải lấy giá trị của sheet.

## Shared nouns and seams

| Danh từ | Là gì | Trạng thái chính | Bản ghi nằm ở |
|---|---|---|---|
| **Người dùng** | Thành viên team, có vai trò | hoạt động, đã khoá | DB app |
| **Shop** | Closet Poshmark + mã acc (vd danielle78999 = DE40) | | DB app |
| **Lô nạp** | Một thư mục `<ngày>/<shop>` app đã đọc | mới, đang đọc, xong, có lỗi | DB app |
| **Đơn** | Đơn Poshmark từ `orders.json`, khoá `orderId` | | DB app (nguồn: extension) |
| **Dòng fulfill** | Một áo của một đơn; bundle n áo = n dòng | xem sơ đồ dưới | DB app |
| **Label** | PDF gốc + bản cắt 4×6 + tracking | chưa đọc, đã đọc, cần kiểm tra | DB app + Drive |
| **Mẫu** | Catalog của một listing: màu, loại, công nghệ in, design, mockup MS, variant | | DB app. Khoá: OQ-3 |
| **Design** | File design trên Drive, mặt trước (MT) / mặt sau (MS) | | Google Drive |
| **Bảng màu** | Loại phôi → danh sách màu (tên, mã, hex) | | DB app (nguồn: FlashPOD) |
| **Giá vốn** | Loại áo + size → giá | | DB app |
| **Ánh xạ cột** | Trường của dòng fulfill → tên tiêu đề cột sheet Team | | DB app |
| **Dòng sheet Team** | Một dòng trong tab Team, gắn với một dòng fulfill | | Google Sheet |

```mermaid
erDiagram
  SHOP ||--o{ LO_NAP : "có"
  LO_NAP ||--o{ DON : "chứa"
  DON ||--|{ DONG_FULFILL : "tách thành"
  DON ||--o| LABEL : "dùng chung"
  MAU ||--o{ DONG_FULFILL : "tự điền cho"
  DESIGN }o--o{ MAU : "gắn với"
  NGUOI_DUNG ||--o{ DONG_FULFILL : "ghi sổ"
  DONG_FULFILL ||--o| DONG_SHEET_TEAM : "đồng bộ ra"
```

```mermaid
stateDiagram-v2
  [*] --> Nhap: nạp từ lô (E01)
  Nhap --> ThieuThongTin: tự điền chưa đủ (E02)
  Nhap --> SanSang: đủ thông tin (E02)
  ThieuThongTin --> SanSang: người điền (E02)
  SanSang --> DaGhiSo: người ghi sổ (E03)
  DaGhiSo --> DaDongBo: ghi sheet Team xong (E03)
  DaDongBo --> Lech: đối chiếu thấy khác (E03)
  Lech --> DaDongBo: lấy giá trị từ sheet (E03)
  DaDongBo --> DaDongBo: điền design (E04)
```

**Hệ thống bên ngoài (seams):**

| Hệ thống | Đi qua | Bên kia do ai giữ |
|---|---|---|
| Extension Posh NFG → thư mục `Fullfill` | `orders.json`, label PDF (app chỉ đọc) | Bạn (người giữ extension) |
| Google Sheet Team | Dòng fulfill (app ghi theo ánh xạ cột) | Quản lý team |
| Google Drive: thư mục label | Label đã cắt (app ghi) | Quản lý team |
| Google Drive: thư mục design | File design (app đọc) | Designer |
| Poshmark: trang listing + ảnh cloudfront | Tên, mô tả, ảnh listing (app đọc) | Poshmark, không cam kết gì |
| Sheet FlashPOD Variant ID | Bảng màu (app đọc) | FlashPOD |

```mermaid
flowchart LR
  EXT[Extension Posh NFG] -->|orders.json + PDF| DIR[(Thư mục Fullfill trên máy)]
  DIR -->|đọc| APP[App Posh Fulfill v2]
  PM[Poshmark listing + ảnh] -->|tên, mô tả, ảnh| APP
  FP[Sheet FlashPOD] -->|bảng màu| APP
  DD[Drive: design] -->|file design| APP
  APP -->|label đã cắt| DL[Drive: label]
  APP -->|dòng fulfill| ST[Sheet Team]
  APP <--> DB[(DB app)]
```

## Journeys

**UJ-1 — Người làm fulfill ghi sổ đơn trong ngày.** Người làm fulfill của shop DE40 mở app trên Chrome, ở chính máy SunBrowser vừa tải label về. Kết quả: mọi đơn của ngày nằm trong sổ và trên sheet Team, label đã cắt nằm trên Drive.

```mermaid
flowchart TD
  A[Mở app, đăng nhập - E05] --> B[App thấy thư mục ngày mới của shop - E01]
  B --> C[Cắt label 4x6, đọc tracking, ghép label với đơn, tách bundle - E01]
  C --> D[Tự điền loại, màu, 1/2 mặt, zip, design cũ, giá vốn - E02]
  D --> E{Còn ô thiếu?}
  E -- có --> F[Người điền, app nhớ mẫu - E02]
  F --> G
  E -- không --> G[Ghi sổ - E03]
  G --> H[Tải label lên Drive, đồng bộ sheet Team - E03]
  H --> I[In label đã cắt - E01]
```

**UJ-2 — Designer điền design còn thiếu.** Designer mở danh sách dòng đã ghi sổ còn thiếu design. Designer chọn file trên Drive, app ghép mặt trước với mặt sau (E04). App cập nhật dòng fulfill và dòng sheet Team (E03). Kết quả: mọi dòng có Design MT/MS.

**UJ-3 — Quản lý cài đặt và theo dõi.** Quản lý thêm người, gán vai trò, sửa shop → mã acc, giá vốn, ánh xạ cột (E05). Quản lý xem các dòng lệch giữa sổ và sheet Team, rồi xử lý (E03). Kết quả: sheet Team khớp sổ, không ai phải sửa code.

## Capabilities Matrix

| ID | Capability | Owning Epics | OKRs Moved |
|---|---|---|---|
| CAP-1 | **Nạp lô từ thư mục:** đọc thư mục ngày/shop, tạo đơn và dòng | E01 | OKR-1 |
| CAP-2 | **Xử lý label:** cắt 4×6, đọc tracking, ghép với đơn | E01 | OKR-1, OKR-3 |
| CAP-3 | **Tự điền thông tin áo:** loại, màu, 1/2 mặt, zip, design cũ | E02 | OKR-1, OKR-2 |
| CAP-4 | **Dữ liệu tham chiếu:** catalog mẫu, bảng màu, giá vốn | E02, E05 | OKR-2 |
| CAP-5 | **Sổ fulfill:** dòng fulfill, trạng thái, chống trùng, nhật ký | E03 | OKR-4 |
| CAP-6 | **Đồng bộ ra Google:** label lên Drive, dòng ra sheet Team, đối chiếu | E03 | OKR-4, OKR-5 |
| CAP-7 | **Điền design:** tìm file trên Drive, ghép MT/MS | E04 | OKR-2 |
| CAP-8 | **Tài khoản và cài đặt:** đăng nhập, vai trò, cài đặt chung, ánh xạ cột | E05 | OKR-4, OKR-5 |
| CAP-9 | **Quy tắc có test:** quy tắc nghiệp vụ tách module, có test | E01, E02, E03, E04, E05 | OKR-6 |

## Epic map

### E01: Nạp đơn và label
- Sở hữu: CAP-1, CAP-2, CAP-9.
- Giao cho người làm fulfill: chọn thư mục `Fullfill` một lần; app tự đọc thư mục ngày mới, cắt label, đọc tracking, tách bundle thành dòng.
- Kiểm được khi xong: thả lô ngày 08-12-2026 thật, mọi label có tracking đúng, mọi đơn có dòng.
- Đẩy: OKR-1, OKR-3. Cần từ E05: người dùng đăng nhập để gắn lô với người.

Saved for this epic:
- Chọn thư mục `Fullfill` một lần, app tự đọc thư mục ngày mới (hướng a).
- Giữ cách cắt label và đọc tracking của app cũ (quy tắc 1–3 trong bản phân tích).
- Bỏ đơn có `labelDownloaded = false`; label không có trong `orders.json` thì tạo dòng trống để nhập tay.

### E02: Tự điền và catalog
- Sở hữu: CAP-3, CAP-4, CAP-9.
- Giao cho người làm fulfill: dòng mới đã có sẵn loại, màu, số mặt, zip, design cũ, giá vốn; người chỉ sửa ô thiếu.
- Kiểm được khi xong: trên một tuần đơn thật, OKR-2 đạt mức Passable.
- Đẩy: OKR-1, OKR-2. Cần từ E01: dòng fulfill.

Saved for this epic:
- Giữ quy tắc 4–7, 9, 10 của bản phân tích. Thứ tự tin: tay > catalog > tự động; tự động chỉ nâng 1 mặt lên 2 mặt.
- Chuyển catalog, bảng màu, giá vốn từ app cũ sang (OQ-4).

### E03: Ghi sổ và đồng bộ sheet Team
- Sở hữu: CAP-5, CAP-6, CAP-9.
- Giao cho người làm fulfill và quản lý: ghi sổ dòng sẵn sàng, tải label lên Drive, đồng bộ ra sheet Team theo tên cột, báo lệch.
- Kiểm được khi xong: ghi 50 dòng, kể cả bundle; sheet Team giống hệt cách team ghi tay; ghi lần hai không ra dòng trùng.
- Đẩy: OKR-4, OKR-5. Cần từ E01/E02: dòng sẵn sàng. Cần từ E05: ánh xạ cột.

Saved for this epic:
- Giữ định dạng: số kiểu VN, ngày `d/m` (khác năm thì `d/m/yyyy`), công thức cột ID Order, tracking có `'` đứng trước, gộp ô G/H/K/L/Q/AB cho bundle.
- Drive: thư mục `dd/mm/yyyy`; tên file label `<buyer>_<tracking>.pdf`.

### E04: Điền design còn thiếu
- Sở hữu: CAP-7, CAP-9.
- Giao cho designer: danh sách dòng thiếu design, chọn file Drive, tự ghép file `X` với `X ms`.
- Kiểm được khi xong: designer điền design cho 20 dòng mà không mở sheet Team.
- Đẩy: OKR-2. Cần từ E03: dòng đã ghi sổ và đồng bộ.

Saved for this epic:
- Giữ cách quét thư mục design theo tên tháng/ngày và tìm theo tên trên Drive của app cũ.

### E05: Tài khoản và cài đặt
- Sở hữu: CAP-4, CAP-8, CAP-9.
- Giao cho quản lý: thêm người, gán vai trò, sửa cài đặt chung và ánh xạ cột sheet Team.
- Kiểm được khi xong: một người mới đăng nhập được, chỉ thấy đúng quyền của vai trò mình.
- Đẩy: OKR-4, OKR-5.

Saved for this epic:
- Seller trên sheet Team = người đang đăng nhập ghi sổ.

**Thứ tự đã chốt:** E05 (phần đăng nhập tối thiểu) → E01 → E02 → E03 → E04. Làm E01 trước, vì đó là epic rủi ro kỹ thuật nhất: quyền đọc thư mục và xử lý label. Epic khó nhất là E03: đối chiếu hai chiều với sheet Team (INV-12).

## Deferred decisions and risks

| ID | Quyết định hoặc câu hỏi | Ai quyết | Cần trước |
|---|---|---|---|
| **OQ-1 — Sửa tay trên sheet** | Đã quyết: sheet thắng (INV-12). Còn mở: app phát hiện sửa tay bằng cách đọc lại định kỳ hay bằng thông báo thay đổi của Google? | Kiến trúc, E03 | Lúc bắt đầu E03 |
| **OQ-2 — Cách đăng nhập** | Tài khoản Google hay email + mật khẩu riêng? | Kiến trúc, E05 | Lúc bắt đầu E05 |
| **OQ-3 — Khoá catalog** | Nhớ mẫu theo tên listing (như cũ) hay theo mã listing? | E02 | Lúc bắt đầu E02 |
| **OQ-4 — Dữ liệu cũ** | Chuyển catalog, bảng màu, cài đặt từ app cũ (localStorage, tab `PF_*`) sang DB không? | Bạn, E02/E05 | Trước khi team dùng thật |
| **OQ-5 — Chuyển đổi** | Chạy song song app cũ và v2 bao lâu? Ngày nào tắt app cũ? | Bạn | Trước khi phát hành |
| **OQ-6 — Số đo hiện tại** | Đã có: một lô 50 đơn khoảng 15 phút (bạn ước). Còn mở: bao nhiêu dòng phải sửa tay mỗi tuần? | Bạn, đo 1 tuần | Trước khi bắt đầu E01 |
| **OQ-7 — Đọc trang Poshmark** | Giữ cách đọc tên/mô tả listing từ trang Poshmark, hay để extension ghi thêm vào `orders.json`? | Kiến trúc, E02 | Lúc bắt đầu E02 |
| **OQ-8 — Host và DB** | Host ở đâu, dùng cơ sở dữ liệu gì? | Kiến trúc | Trước E01 |

**Rủi ro:**

| Rủi ro | Cách xử lý |
|---|---|
| Chọn thư mục một lần chỉ chạy trên Chrome/Edge máy tính, có thể phải cho phép lại sau mỗi lần mở trình duyệt | Thử sớm ngay đầu E01 trên máy thật; nếu hỏi lại thì một cú bấm là đủ |
| Poshmark đổi trang listing → đoán 2 mặt / zip sai | Đoán sai không chặn việc ghi; người sửa tay (INV-5); OQ-7 |
| Người sửa tay trên sheet Team làm sổ và sheet lệch nhau | Sheet thắng (INV-12); đối chiếu mỗi ngày (OKR-4) |
| Google OAuth đang ở chế độ Testing, mỗi người phải được thêm tay | Quyết trong OQ-2 |
| 5 epic là nhiều với team nhỏ | Bản đầu không có E04 (xem Scope) |

## Assumptions

Bạn bảo John tự đoán phần còn thiếu. Những chỗ dưới đây chưa được bạn xác nhận:

- **Các mức của OKRs** (trừ mức hiện tại của OKR-1): John đề xuất. Người chấm là bạn.
- **Người đọc sheet Team** không cần dùng app ([Problem and users](#problem-and-users)).
- **Bản đầu không có E04** ([Scope and non-goals](#scope-and-non-goals)).
- **INV-11** giữ label PDF gốc ([Invariants](#invariants)).
