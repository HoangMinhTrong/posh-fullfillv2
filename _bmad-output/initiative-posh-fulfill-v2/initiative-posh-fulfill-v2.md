---
type: initiative
title: "Posh Fulfill v2"
okrs: [OKR-1, OKR-2, OKR-3, OKR-4, OKR-5, OKR-6]
sources:
  - _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md
  - _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md
companions:
  - _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
risk: medium
---

# Posh Fulfill v2

## Description

Xây lại web app fulfill đơn Poshmark: nạp đơn và label từ thư mục `Fullfill` mà không kéo thả, lưu sổ trong cơ sở dữ liệu riêng, đồng bộ chắc chắn ra sheet Team. Extension Posh NFG giữ nguyên. Chi tiết ở [PRD](prd-posh-fulfill-v2/prd-posh-fulfill-v2.md) và [kiến trúc](arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md).

## Outcome

Team 2–5 người ghi sổ một lô 50 đơn trong tối đa 12 phút, và sheet Team khớp với sổ của app.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Children |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Phút từ lúc app thấy thư mục ngày tới lúc mọi dòng của lô ghi sổ xong, lô 50 đơn | ~15 phút | ≤ 12 phút | ≤ 8 phút | ≤ 3 phút | App ghi mốc nạp và mốc ghi sổ của mỗi lô; đọc mỗi tuần | E01, E02, E03 |
| OKR-2 | % dòng ghi sổ không cần sửa ô nào, trừ cột design | Chưa đo | 70% | 85% | 95% | App đếm ô người sửa so với ô tự điền; đọc mỗi tuần | E02 |
| OKR-3 | % label app đọc được tracking không cần nhập tay | Chưa đo | 95% | 99% | 99,9% | App đếm label có tracking tự đọc; đọc mỗi tuần | E01 |
| OKR-4 | Số dòng trùng, thiếu hoặc lệch giữa sổ và sheet Team mỗi tuần | Chưa đo | ≤ 2 | 0 | 0, và báo lệch trong 1 giờ | Đối chiếu sổ ↔ sheet mỗi ngày; đọc mỗi tuần | E03 |
| OKR-5 | Việc phải làm khi sheet Team thêm hoặc đổi chỗ cột | Phải sửa code | Admin sửa ánh xạ cột | App tự nhận theo tên tiêu đề | Tự nhận và báo cột mới | Đọc ở lần sheet đổi cột kế tiếp | E03, E05 |
| OKR-6 | Quy tắc nghiệp vụ có test tự động | Có test phần thuần | Mọi quy tắc có test | + test đồng bộ với sheet giả | Đổi một quy tắc chỉ chạm một module | Chạy test mỗi lần đẩy code | E01–E05 |

## Capabilities

| ID | Capability / Workstream | Owning Children | OKRs Moved |
| --- | --- | --- | --- |
| CAP-1 | Nạp lô từ thư mục | E01 | OKR-1 |
| CAP-2 | Xử lý label: cắt 4×6, đọc tracking, ghép với đơn | E01 | OKR-1, OKR-3 |
| CAP-3 | Tự điền thông tin áo | E02 | OKR-1, OKR-2 |
| CAP-4 | Dữ liệu tham chiếu: catalog, bảng màu, giá vốn | E02, E05 | OKR-2 |
| CAP-5 | Sổ fulfill: trạng thái, chống trùng, nhật ký | E03 | OKR-4 |
| CAP-6 | Đồng bộ ra Google: Drive, sheet Team, đối chiếu | E03 | OKR-4, OKR-5 |
| CAP-7 | Điền design | E04 | OKR-2 |
| CAP-8 | Tài khoản và cài đặt | E05 | OKR-4, OKR-5 |
| CAP-9 | Quy tắc có test | E01, E02, E03, E04, E05 | OKR-6 |

## Invariants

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
- **INV-11 — Giữ label gốc:** App Posh Fulfill phải lưu label PDF gốc cùng label đã cắt.
- **INV-12 — Sheet thắng:** NẾU một ô sheet Team do người sửa khác với giá trị trong app, THÌ app Posh Fulfill phải lấy giá trị của sheet.

## Done when

- Một lô 50 đơn thật đi từ thư mục tới sheet Team trong tối đa 12 phút (OKR-1 Passable).
- Một tuần dùng thật có tối đa 2 dòng lệch giữa sổ và sheet Team (OKR-4 Passable).
- Sheet Team đổi cột mà không ai sửa code (OKR-5 Passable).
- Mọi quy tắc nghiệp vụ trong bản phân tích có test tự động chạy xanh (OKR-6 Passable).
- Không có lần nào app tạo tab, ghi ngoài ánh xạ cột hay đổi đơn trên Poshmark (INV-1, INV-7, INV-9).

## Boundaries

- Non-goal: đăng listing, hộp thư khách, offer, follow; các việc này thuộc extension.
- Non-goal: tải label hay đổi trạng thái đơn trên Poshmark.
- Non-goal: báo cáo trong app, lấy đơn không qua thư mục, dùng trên điện thoại (để sau).
- Touch point: extension Posh NFG — app chỉ đọc `orders.json` và label PDF nó ghi; owner: E01.
- Touch point: sheet Team, Drive label — app ghi theo ánh xạ cột; owner: E03.

## References

- prd — _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md, section Epic map
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions
- analysis — _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md

## Notes

- Decision: 2026-12-08 — chia thành 5 epic đúng theo bản đồ epic trong PRD; thứ tự E05 → E01 → E02 → E03 → E04 (bạn chốt).
- Assumption: E05 chỉ làm phần đăng nhập tối thiểu trước; cài đặt chung và ánh xạ cột làm trước E03.
- Open question: các câu hỏi mở OQ-3, OQ-4, OQ-5 của PRD vẫn chờ, chủ sở hữu ghi trong PRD.
