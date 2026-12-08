---
id: 2
type: story
title: "Label được cắt 4×6, đọc tracking và gắn vào đơn"
parent: epic-nap-don-label
covers: [E01-REQ-14, E01-REQ-15, E01-REQ-16, E01-REQ-17, E01-REQ-18, E01-REQ-19, E01-REQ-20, E01-REQ-21, E01-REQ-22, E01-REQ-23, E01-REQ-24, E01-REQ-25]
okrs: [OKR-1, OKR-3, OKR-6]
invariants: [INV-2, INV-7, INV-11]
context: [_bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md]
after: [1]
refined: true
hitl: false
risk: high
---

# Label được cắt 4×6, đọc tracking và gắn vào đơn

## Description

Mỗi label PDF trong lô được cắt thành trang 4×6, đọc tracking từ mã vạch, gắn vào các dòng của đơn; bản gốc và bản cắt lên server, và người dùng tải được bản cắt để in. Thuật toán port từ app cũ.

## Requirements

- **E01-REQ-14 — Cắt 4×6:** WHEN app nạp một label PDF, app phải cắt khung label thành một trang 288×432 pt.
- **E01-REQ-15 — Xoay label ngang:** NẾU khung label rộng hơn cao, THÌ app phải xoay label 90°.
- **E01-REQ-16 — Không thấy khung:** NẾU app không thấy khung kín tỷ lệ 2:3, THÌ app phải cắt theo biên nội dung.
- **E01-REQ-16 — Cờ kiểm tra:** NẾU app cắt theo biên nội dung, THÌ app phải đánh dấu label "cần kiểm tra".
- **E01-REQ-17 — Đọc tracking:** WHEN app cắt xong label, app phải đọc tracking USPS hoặc UPS từ mã vạch Code128 trong khung label.
- **E01-REQ-17 — Bỏ tiền tố:** WHEN mã vạch có tiền tố IMpb `420` + ZIP, app phải bỏ tiền tố đó khỏi tracking.
- **E01-REQ-18 — Không đọc được:** NẾU app không đọc được tracking, THÌ app phải đánh dấu label "cần kiểm tra".
- **E01-REQ-18 — Nhập tay:** NẾU label không có tracking, THÌ app phải cho người dùng nhập tracking cho label đó.
- **E01-REQ-19 (OKR-3) — Nguồn tracking:** WHEN tracking của label được đặt, app phải ghi nguồn tracking: tự đọc hoặc nhập tay.
- **E01-REQ-20 — Gắn với đơn:** WHEN tên file label chứa `order_id` có trong lô, app phải gắn label với mọi Dòng fulfill của đơn đó.
- **E01-REQ-21 — Label lạc:** NẾU label không khớp đơn nào, THÌ app phải tạo Dòng fulfill trống gắn label đó.
- **E01-REQ-22 — Lưu hai bản:** WHEN app cắt xong label, app phải gửi PDF gốc và PDF đã cắt lên server.
- **E01-REQ-23 (OKR-1) — Tốc độ:** App phải xử lý một lô 50 label trong tối đa 3 phút trên máy của team.
- **E01-REQ-24 — Tải để in:** WHEN người dùng chọn tải label, app phải tải PDF 4×6 của các dòng đã chọn.
- **E01-REQ-25 (OKR-6) — Test label:** Bộ test tự động phải kiểm cắt khung, xoay, cắt theo biên và đọc tracking trên label thật đã ẩn tên.

## Invariants & Boundaries

- Binding invariants: `INV-2` (Một áo một dòng), `INV-7` (Không chạm Poshmark), `INV-11` (Giữ label gốc)
- Must not change: Dòng fulfill do story 1 tạo; story này chỉ gắn label và tracking.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-14 | Label USPS khổ thư có khung 4×6 | PDF ra đúng 288×432 pt, đủ nội dung label | Test tự động |
| E01-REQ-15 | Label nằm ngang | PDF ra dọc, đọc được | Test tự động |
| E01-REQ-16 | PDF không có khung kín | Cắt theo biên, cờ "cần kiểm tra" | Test tự động |
| E01-REQ-17 | Mã vạch `420<ZIP>9400…` | Tracking chỉ còn `9400…` | Test tự động |
| E01-REQ-18, 19 | Label mờ, không đọc được | Cờ "cần kiểm tra"; nhập tay thì nguồn = nhập tay | Test tự động + thử tay |
| E01-REQ-20 | Bundle 3 áo, 1 label | Cả 3 dòng cùng label và tracking | Test tự động |
| E01-REQ-21 | PDF có `order_id` không có trong `orders.json` | Một dòng trống có label | Test tự động |
| E01-REQ-22 | Cắt xong 1 label | Server có 2 file: gốc và đã cắt | Test tích hợp |
| E01-REQ-23 | 50 label thật | Xong trong ≤ 3 phút | Đo tay trên máy team |
| E01-REQ-24 | Chọn 5 dòng, tải label | 5 file PDF 4×6 | Thử tay |

Verify: Với lô thật 08-12-2026, mọi label có tracking khớp cột Tracking của các dòng team đã ghi tay trong sheet Team.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/tickets/epic-nap-don-label/epic-nap-don-label.md, section Requirements
- analysis — _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md, section 4 (quy tắc 1–3)
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-2, AD-12)

## Notes

- Assumption: thuật toán port từ `~/Documents/Build Tool/posh-fulfill/app/src/label.ts` (`detect`, `cropPdf`, `parseTracking`).
- Assumption: fixture test lấy từ label thật trong `~/Documents/Fullfill/`, đã che tên và địa chỉ khách.
- Rủi ro cao: kiểm thêm ngoài tiêu chí — chạy cả lô 28-11 đến 08-12-2026 và so tracking với sheet Team trước khi dùng thật.
