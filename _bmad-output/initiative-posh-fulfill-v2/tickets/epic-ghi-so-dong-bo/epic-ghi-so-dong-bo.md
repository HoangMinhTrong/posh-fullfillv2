---
type: epic
title: "E03 — Ghi sổ và đồng bộ sheet Team"
parent: initiative-posh-fulfill-v2
covers: [E03, CAP-5, CAP-6, CAP-9]
okrs: [OKR-4, OKR-5]
invariants: [INV-1, INV-2, INV-3, INV-4, INV-6, INV-8, INV-9, INV-11, INV-12]
sources:
  - _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md
companions:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
after: [epic-tu-dien-catalog, epic-tai-khoan-cai-dat]
refined: true
risk: high
---

# E03 — Ghi sổ và đồng bộ sheet Team

## Description

Người làm fulfill điền ô còn thiếu và ghi sổ các dòng sẵn sàng; worker tải label lên Drive, ghi dòng ra sheet Team theo tên cột, gộp ô bundle, và đối chiếu định kỳ với sheet. Kiến trúc: AD-4, AD-6, AD-7, AD-8, AD-9, AD-11, AD-12, AD-14 trong [kiến trúc](../../arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md#invariants-and-decisions); định dạng dòng sheet theo `rows.ts` + `google.ts` của app cũ.

Làm trước E02 (bạn chốt 2026-12-08): chưa có tự điền, nên S1 cho người điền tay mọi ô thiếu. E02 sau này chỉ điền sẵn các ô đó với nguồn `catalog` / `tu_dong`.

## Outcome

Sheet Team khớp sổ của app: tối đa 2 dòng lệch mỗi tuần (OKR-4 Passable), và sheet đổi cột không cần sửa code (OKR-5 Passable).

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-4 | Số dòng trùng, thiếu hoặc lệch giữa sổ và sheet Team mỗi tuần | Chưa đo | ≤ 2 | 0 | 0, và báo lệch trong 1 giờ | Đối chiếu sổ ↔ sheet mỗi 5 phút; app đếm lệch mỗi ngày | S3, S4 |
| OKR-5 | Việc phải làm khi sheet Team thêm hoặc đổi chỗ cột | Phải sửa code | Admin sửa ánh xạ cột | App tự nhận theo tên tiêu đề | Tự nhận và báo cột mới | Đọc ở lần sheet đổi cột kế tiếp | S3 |
| OKR-1 | Phút từ lúc app thấy thư mục ngày tới lúc mọi dòng của lô ghi sổ xong | ~15 phút | ≤ 12 phút | ≤ 8 phút | ≤ 3 phút | Lô ghi `scanned_at` (E01) và `ledgered_at` (S1) | S1 |
| OKR-6 | Quy tắc nghiệp vụ có test tự động | Có test phần thuần | Mọi quy tắc có test | + test đồng bộ với sheet giả | Đổi một quy tắc chỉ chạm một module | Chạy test mỗi lần đẩy code | S1–S4 |

## Invariants

- `INV-1 — Không tạo tab sheet Team`
- `INV-2 — Một áo một dòng`
- `INV-3 — Cột theo tên`
- `INV-4 — Thiếu cột thì dừng`
- `INV-6 — Ghi lại người làm`
- `INV-8 — Bundle đủ áo`
- `INV-9 — Cột không thuộc app`
- `INV-11 — Giữ label gốc`
- `INV-12 — Sheet thắng`

## Requirements

**S1 — Điền ô thiếu và ghi sổ**
- **E03-REQ-01 — Ô sửa được:** WHEN người làm fulfill sửa một ô của Dòng fulfill chưa ghi sổ (size, màu, loại áo, công nghệ in, Design MT/MS, Mockup MT/MS, variant, ghi chú, earning, giá vốn), app phải lưu giá trị mới.
- **E03-REQ-02 — Nguồn ô:** WHEN người sửa một ô, app phải lưu nguồn `nguoi` cho ô đó (AD-11).
- **E03-REQ-03 — Nhật ký sửa:** WHEN một ô của Dòng fulfill đổi, app phải ghi người, thời điểm, giá trị cũ và mới (INV-6).
- **E03-REQ-04 — Giá vốn theo bảng:** WHEN dòng có loại áo và size mà giá vốn chưa do người nhập, app phải lấy giá vốn từ bảng Giá vốn.
- **E03-REQ-05 — Dòng sẵn sàng:** App phải coi một dòng là sẵn sàng khi có label, tracking, mã acc của shop, size, màu, loại áo, và earning (riêng dòng 1 của bundle); dòng chưa sẵn sàng hiện tên các ô thiếu.
- **E03-REQ-06 — Bundle đủ áo:** NẾU một áo của đơn bundle chưa sẵn sàng, THÌ app phải không ghi sổ dòng nào của đơn đó (INV-8).
- **E03-REQ-07 — Ghi sổ:** WHEN người bấm ghi sổ, app phải, trong một transaction, chuyển các dòng sẵn sàng sang "đã ghi sổ", ghi người và thời điểm ghi sổ, và thêm một việc đồng bộ vào outbox cho mỗi đơn (AD-7).
- **E03-REQ-08 — Ghi sổ một lần:** NẾU dòng đã ghi sổ, THÌ app phải không ghi sổ lại và không thêm việc đồng bộ thứ hai.
- **E03-REQ-09 (OKR-1) — Mốc ghi sổ:** WHEN dòng cuối cùng của một Lô nạp được ghi sổ, app phải ghi `ledgered_at` của lô.

**S2 — Worker đồng bộ và label lên Drive**
- **E03-REQ-10 — Worker chạy:** Worker phải xử lý outbox mỗi phút qua `/api/jobs/sync` (có khoá bí mật) và ngay sau mỗi lần ghi sổ.
- **E03-REQ-11 — Token người ghi sổ:** WHEN worker xử lý việc của một dòng, worker phải gọi Google bằng token của người đã ghi sổ dòng đó (AD-6).
- **E03-REQ-12 — Cần đăng nhập lại:** NẾU token của người ghi sổ không dùng được, THÌ worker phải giữ việc trong outbox và hiện "cần đăng nhập lại" cho người đó.
- **E03-REQ-13 — Label lên Drive:** WHEN worker xử lý một đơn, worker phải tải PDF đã cắt vào thư mục `dd/mm/yyyy` (ngày của lô) dưới thư mục label, tên `<buyer>_<tracking>.pdf`, tạo thư mục nếu chưa có.
- **E03-REQ-14 — Label gốc lên Drive:** WHEN worker tải label đã cắt, worker phải tải PDF gốc vào thư mục con `goc/` của cùng ngày (INV-11).
- **E03-REQ-15 — Không tải trùng:** NẾU label đã có file trên Drive, THÌ worker phải dùng lại link đó và không tải lần nữa.
- **E03-REQ-16 — Thử lại và trạng thái:** NẾU một việc lỗi, THÌ worker phải thử lại sau, ghi lỗi gần nhất, và app phải hiện trạng thái đồng bộ của từng dòng (chờ, xong, lỗi + lý do).

**S3 — Ghi dòng ra sheet Team**
- **E03-REQ-17 — Cột theo tên:** WHEN worker ghi sheet Team, worker phải tìm cột theo Ánh xạ cột trên dòng tiêu đề (INV-3).
- **E03-REQ-18 — Thiếu cột thì dừng:** NẾU sheet Team thiếu một tiêu đề trong ánh xạ, THÌ worker phải dừng ghi sheet, giữ việc, và hiện tên cột thiếu (INV-4).
- **E03-REQ-19 — Chỉ cột của app:** Worker phải chỉ ghi các cột app ghi trong ánh xạ và không tạo tab (INV-1, INV-9, AD-14).
- **E03-REQ-20 — Định dạng như ghi tay:** WHEN worker ghi một dòng, worker phải ghi tháng, ngày `d/m` (khác năm: `d/m/yyyy`), Team, Seller = tên người ghi sổ, mã acc, buyer, công thức ID Order, số kiểu VN (`13,6`), SL = 1, link label, tracking có `'` đứng trước.
- **E03-REQ-21 — Bundle liền và gộp ô:** WHEN worker ghi đơn bundle, worker phải ghi các áo liền nhau theo `item_no`, dòng đầu giữ tổng Earning và Cost, và gộp ô Buyer, ID Order, Earning, Cost, Label, Tracking.
- **E03-REQ-22 — Định danh dòng:** WHEN worker ghi một dòng mới, worker phải gắn developer metadata `pf_row_id` vào dòng sheet đó (AD-8).
- **E03-REQ-23 — Không dòng trùng:** NẾU dòng fulfill đã có dòng sheet mang `pf_row_id` của nó, THÌ worker phải cập nhật dòng đó thay vì thêm dòng mới (INV-2).
- **E03-REQ-24 — Ảnh chụp lần ghi:** WHEN worker ghi xong, app phải lưu giá trị từng ô đã ghi làm ảnh chụp.
- **E03-REQ-25 — Sửa sau khi đồng bộ:** WHEN người sửa ô của dòng đã ghi sổ, app phải thêm việc ghi lại ô đó lên sheet.

**S4 — Đối chiếu, sheet thắng**
- **E03-REQ-26 — Đọc định kỳ:** Worker phải mỗi 5 phút đọc các cột trong ánh xạ của các dòng có `pf_row_id` trong 60 ngày gần nhất (AD-9).
- **E03-REQ-27 — Sheet thắng:** NẾU ô trên sheet khác ảnh chụp lần ghi cuối, THÌ app phải lấy giá trị sheet, lưu nguồn `nguoi` (sheet), cập nhật ảnh chụp và ghi nhật ký (INV-12).
- **E03-REQ-28 — Dòng mất:** NẾU không còn dòng sheet mang `pf_row_id` của một dòng đã đồng bộ, THÌ app phải đánh dấu dòng đó "lệch" và không tự thêm lại.
- **E03-REQ-29 (OKR-4) — Báo lệch:** App phải đếm số dòng lệch mỗi ngày và hiện cho admin: việc outbox lỗi, dòng lệch, lô chưa ghi sổ.
- **E03-REQ-30 (OKR-6) — Test đồng bộ:** Bộ test tự động phải kiểm ghi sổ, định dạng dòng sheet, gộp bundle, chống trùng và đối chiếu với adapter Google giả.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Người điền ô thiếu trên bảng làm việc và ghi sổ dòng sẵn sàng; sổ có trạng thái, nhật ký, outbox | E03-REQ-01 … 09, 30 | INV-2, INV-5, INV-6, INV-8 | OKR-1, OKR-6 |
| **S2** | Worker chạy outbox bằng token người ghi sổ, tải label đã cắt và bản gốc lên Drive | E03-REQ-10 … 16, 30 | INV-6, INV-11 | OKR-4, OKR-6 |
| **S3** | Worker ghi dòng ra sheet Team theo tên cột, đúng định dạng ghi tay, gộp ô bundle, không trùng | E03-REQ-17 … 25, 30 | INV-1, INV-2, INV-3, INV-4, INV-8, INV-9 | OKR-4, OKR-5, OKR-6 |
| **S4** | Đối chiếu sổ ↔ sheet mỗi 5 phút, sheet thắng, báo lệch cho admin | E03-REQ-26 … 30 | INV-6, INV-12 | OKR-4, OKR-6 |

## Done when

- Ghi 50 dòng thật, có bundle, vào bản sao sheet Team; từng ô giống cách team ghi tay.
- Ghi lại cùng lô không sinh dòng trùng (INV-2).
- Người sửa tay một ô trên sheet; trong 5 phút app lấy giá trị đó (INV-12).
- Một tuần dùng thật có tối đa 2 dòng lệch (OKR-4 Passable).

## Boundaries

- Non-goal: tạo tab hay thêm cột trong sheet Team (INV-1, INV-9).
- Touch point: Ánh xạ cột — đọc; owner: epic-tai-khoan-cai-dat.
- Touch point: Dòng fulfill, label — đọc và thêm cột; owner: epic-nap-don-label.
- Non-goal: tự điền loại, màu, số mặt, design cũ; thuộc E02.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/initiative-posh-fulfill-v2.md, section Capabilities
- prd — _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md, section Epic map
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Capability map

## Notes

- Decision: 2026-12-08 — bạn chọn làm E03 trước E02; S1 cho người điền tay ô thiếu.
- Assumption: thư mục Drive theo ngày của lô (`batch_date`), không theo ngày ghi sổ.
- Assumption: Seller = tên hiển thị của người ghi sổ (app cũ để người tự gõ).
- Open question: xoá byte PDF trong Postgres sau khi lên Drive (quyết định 2026-12-08 ở E01); chưa làm trong E03 vì tải label để in (E01-REQ-24) còn đọc bản cắt.
- Open question: dữ liệu cũ đã ghi trước v2 có cần gắn `pf_row_id` không; chủ sở hữu: bạn.
