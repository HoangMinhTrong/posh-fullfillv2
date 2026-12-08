---
type: epic
title: "E01 — Nạp đơn và label"
parent: initiative-posh-fulfill-v2
covers: [E01, CAP-1, CAP-2, CAP-9]
okrs: [OKR-1, OKR-3, OKR-6]
invariants: [INV-2, INV-6, INV-7, INV-11]
sources:
  - _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md
  - _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
companions:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
after: [epic-tai-khoan-cai-dat]
refined: true
risk: high
---

# E01 — Nạp đơn và label

## Description

Người làm fulfill chọn thư mục `Fullfill` một lần trên máy của mình. Từ đó app tự thấy thư mục ngày mới, nạp đơn từ `orders.json`, tách bundle thành dòng, cắt label 4×6 và đọc tracking. Extension Posh NFG không đổi. Kiến trúc: AD-2, AD-3, AD-4, AD-12 trong [kiến trúc](../../arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md#invariants-and-decisions); quy tắc 1–3 trong [bản phân tích](../../analysis/phan-tich-app-cu.md) (mục 4).

## Outcome

Người làm fulfill mở app và thấy mọi đơn của ngày đã có dòng, label đã cắt và tracking, không kéo thả gì; tối thiểu 95% label có tracking tự đọc (OKR-3 Passable).

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Phút từ lúc app thấy thư mục ngày tới lúc mọi dòng của lô ghi sổ xong, lô 50 đơn | ~15 phút | ≤ 12 phút | ≤ 8 phút | ≤ 3 phút | App ghi mốc nạp và mốc ghi sổ của mỗi lô; đọc mỗi tuần | S1, S2 (mốc nạp; mốc ghi sổ ở E03) |
| OKR-3 | % label app đọc được tracking không cần nhập tay | Chưa đo | 95% | 99% | 99,9% | App đếm label có tracking tự đọc; đọc mỗi tuần | S2 |
| OKR-6 | Quy tắc nghiệp vụ có test tự động | Có test phần thuần | Mọi quy tắc có test | + test đồng bộ với sheet giả | Đổi một quy tắc chỉ chạm một module | Chạy test mỗi lần đẩy code | S1, S2 |

## Invariants

- `INV-2 — Một áo một dòng`
- `INV-6 — Ghi lại người làm`
- `INV-7 — Không chạm Poshmark`
- `INV-11 — Giữ label gốc`

## Requirements

- **E01-REQ-01 — Chọn thư mục một lần:** WHEN người dùng chọn thư mục `Fullfill`, app phải lưu quyền đọc thư mục đó trên máy này.
- **E01-REQ-02 — Tự quét khi mở:** WHEN app mở và quyền đọc thư mục còn hiệu lực, app phải quét các thư mục `<dd-mm-yyyy>/<shop>/`.
- **E01-REQ-03 — Quét lại bằng tay:** WHEN người dùng bấm quét, app phải quét lại thư mục `Fullfill`.
- **E01-REQ-04 — Xin lại quyền:** NẾU trình duyệt yêu cầu cấp lại quyền đọc thư mục, THÌ app phải hiện nút "Cho phép đọc thư mục".
- **E01-REQ-05 — Trình duyệt không hỗ trợ:** NẾU trình duyệt không có File System Access, THÌ app phải báo dùng Chrome hoặc Edge trên máy tính.
- **E01-REQ-06 — Lô nạp:** WHEN app thấy thư mục `<ngày>/<shop>` có file chưa nạp, app phải tạo hoặc cập nhật Lô nạp có khoá (shop, ngày).
- **E01-REQ-07 — Người nạp:** WHEN app tạo Lô nạp, app phải ghi người dùng đã nạp lô đó.
- **E01-REQ-08 — Bỏ đơn chưa có label:** WHEN app đọc `orders.json`, app phải bỏ qua đơn có `labelDownloaded = false`.
- **E01-REQ-09 — Báo đơn bị bỏ:** WHEN app bỏ qua đơn chưa có label, app phải hiện số đơn bị bỏ và buyer của từng đơn.
- **E01-REQ-10 — File đơn hỏng:** NẾU `orders.json` không đọc được hoặc sai định dạng, THÌ app phải đánh dấu Lô nạp có lỗi và hiện tên file.
- **E01-REQ-11 — Tách bundle:** WHEN một đơn có nhiều hơn một áo trong `items`, app phải tạo một Dòng fulfill cho mỗi áo, `item_no` từ 1.
- **E01-REQ-12 — Không nạp trùng:** NẾU đã có Dòng fulfill cùng `order_id` và `item_no`, THÌ app phải giữ dòng cũ và không tạo dòng mới.
- **E01-REQ-13 (OKR-1) — Mốc nạp:** WHEN app nạp xong một Lô nạp, app phải ghi thời điểm `scanned_at` của lô.
- **E01-REQ-14 — Cắt label 4×6:** WHEN app nạp một label PDF, app phải cắt khung label thành một trang 288×432 pt.
- **E01-REQ-15 — Xoay label ngang:** NẾU khung label rộng hơn cao, THÌ app phải xoay label 90°.
- **E01-REQ-16 — Không thấy khung:** NẾU app không thấy khung kín tỷ lệ 2:3, THÌ app phải cắt theo biên nội dung và đánh dấu label "cần kiểm tra".
- **E01-REQ-17 — Đọc tracking:** WHEN app cắt xong label, app phải đọc tracking USPS hoặc UPS từ mã vạch Code128 trong khung label.
- **E01-REQ-18 — Nhập tracking tay:** NẾU app không đọc được tracking, THÌ app phải đánh dấu label "cần kiểm tra" và mở ô nhập tracking.
- **E01-REQ-19 (OKR-3) — Nguồn tracking:** WHEN tracking của label được đặt, app phải ghi nguồn tracking: tự đọc hoặc nhập tay.
- **E01-REQ-20 — Gắn label với đơn:** WHEN tên file label chứa `order_id` có trong lô, app phải gắn label với mọi Dòng fulfill của đơn đó.
- **E01-REQ-21 — Label lạc:** NẾU label không khớp đơn nào trong `orders.json`, THÌ app phải tạo Dòng fulfill trống gắn label đó.
- **E01-REQ-22 — Lưu hai bản label:** WHEN app cắt xong label, app phải gửi PDF gốc và PDF đã cắt lên server.
- **E01-REQ-23 (OKR-1) — Tốc độ xử lý label:** App phải xử lý một lô 50 label trong tối đa 3 phút trên máy của team.
- **E01-REQ-24 — Tải label đã cắt:** WHEN người dùng chọn tải label, app phải tải PDF 4×6 của các dòng đã chọn.
- **E01-REQ-25 (OKR-6) — Test quy tắc nạp:** Bộ test tự động phải kiểm mỗi quy tắc nạp đơn, tách bundle, cắt label và đọc tracking.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Chọn thư mục một lần, app tự nạp đơn của ngày thành Dòng fulfill trong sổ | E01-REQ-01 … E01-REQ-13, E01-REQ-25 | INV-2, INV-6, INV-7 | OKR-1, OKR-6 |
| **S2** | Label được cắt 4×6, đọc tracking, gắn vào đơn, lưu cả hai bản, tải được để in | E01-REQ-14 … E01-REQ-25 | INV-2, INV-7, INV-11 | OKR-1, OKR-3, OKR-6 |

## Done when

- Lô thật ngày 08-12-2026 (2 shop) nạp xong: mọi đơn có dòng, bundle tách đúng số áo, nạp lại không sinh dòng trùng (INV-2).
- Mọi label của lô đó có tracking khớp tracking team đã ghi tay trong sheet Team.
- Trên một tuần dùng thật, tối thiểu 95% label có tracking tự đọc (OKR-3 Passable).
- Lô 50 label xử lý xong trong tối đa 3 phút (E01-REQ-23, góp phần OKR-1).
- Quy tắc cắt label và đọc tracking có test với label thật đã ẩn tên khách (OKR-6).

## Boundaries

- Non-goal: tự điền loại, màu, số mặt, design; thuộc E02.
- Non-goal: ghi sổ, tải label lên Drive, ghi sheet; thuộc E03.
- Non-goal: tải label hay đổi đơn trên Poshmark (INV-7).
- Touch point: thư mục `Fullfill` do extension Posh NFG ghi — app chỉ đọc; owner: epic-nap-don-label.
- Touch point: đăng nhập — cần phiên người dùng; owner: epic-tai-khoan-cai-dat.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/initiative-posh-fulfill-v2.md, section Capabilities
- prd — _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md, section Epic map (E01, Saved for this epic)
- analysis — _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md, section 4 (quy tắc 1–3)
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-2, AD-3, AD-4, AD-12)

## Notes

- Decision: 2026-12-08 — bạn duyệt các story của epic này; đánh dấu đã chốt.
- Decision: 2026-12-08 — không viết PRD riêng cho epic này; PRD, bản phân tích và kiến trúc đã đủ, bạn muốn đoán hợp lý thay vì hỏi dài.
- Assumption: mức 3 phút cho 50 label (E01-REQ-23) là phần của E01 trong ngân sách 12 phút của OKR-1.
- Assumption: chưa có thiết kế giao diện; người code lấy bảng đơn của app cũ làm mẫu.
- Assumption: code cũ để port nằm ngoài repo, ở `~/Documents/Build Tool/posh-fulfill/app/src/label.ts` và `rows.ts`.
