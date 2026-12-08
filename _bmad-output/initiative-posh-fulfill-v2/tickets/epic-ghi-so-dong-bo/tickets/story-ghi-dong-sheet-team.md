---
id: 3
type: story
title: "Worker ghi dòng ra sheet Team theo tên cột"
parent: epic-ghi-so-dong-bo
covers: [E03-REQ-17, E03-REQ-18, E03-REQ-19, E03-REQ-20, E03-REQ-21, E03-REQ-22, E03-REQ-23, E03-REQ-24, E03-REQ-25, E03-REQ-30]
okrs: [OKR-4, OKR-5, OKR-6]
invariants: [INV-1, INV-2, INV-3, INV-4, INV-8, INV-9]
context: [_bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md]
after: [2]
refined: false
hitl: true
risk: high
---

# Worker ghi dòng ra sheet Team theo tên cột

## Description

Worker ghi mỗi dòng đã ghi sổ ra sheet Team theo Ánh xạ cột, đúng định dạng team ghi tay, gộp ô bundle, gắn pf_row_id để ghi lại không trùng; thiếu cột thì dừng và báo.

## Requirements

- **E03-REQ-17 — Cột theo tên:** WHEN worker ghi sheet Team, worker phải tìm cột theo Ánh xạ cột trên dòng tiêu đề (INV-3).
- **E03-REQ-18 — Thiếu cột thì dừng:** NẾU sheet Team thiếu một tiêu đề trong ánh xạ, THÌ worker phải dừng ghi sheet, giữ việc, và hiện tên cột thiếu (INV-4).
- **E03-REQ-19 — Chỉ cột của app:** Worker phải chỉ ghi các cột app ghi trong ánh xạ và không tạo tab (INV-1, INV-9, AD-14).
- **E03-REQ-20 — Định dạng như ghi tay:** WHEN worker ghi một dòng, worker phải ghi tháng, ngày `d/m` (khác năm: `d/m/yyyy`), Team, Seller = tên người ghi sổ, mã acc, buyer, công thức ID Order, số kiểu VN (`13,6`), SL = 1, link label, tracking có `'` đứng trước.
- **E03-REQ-21 — Bundle liền và gộp ô:** WHEN worker ghi đơn bundle, worker phải ghi các áo liền nhau theo `item_no`, dòng đầu giữ tổng Earning và Cost, và gộp ô Buyer, ID Order, Earning, Cost, Label, Tracking.
- **E03-REQ-22 — Định danh dòng:** WHEN worker ghi một dòng mới, worker phải gắn developer metadata `pf_row_id` vào dòng sheet đó (AD-8).
- **E03-REQ-23 — Không dòng trùng:** NẾU dòng fulfill đã có dòng sheet mang `pf_row_id` của nó, THÌ worker phải cập nhật dòng đó thay vì thêm dòng mới (INV-2).
- **E03-REQ-24 — Ảnh chụp lần ghi:** WHEN worker ghi xong, app phải lưu giá trị từng ô đã ghi làm ảnh chụp.
- **E03-REQ-25 — Sửa sau khi đồng bộ:** WHEN người sửa ô của dòng đã ghi sổ, app phải thêm việc ghi lại ô đó lên sheet.
- **E03-REQ-30 (OKR-6) — Test đồng bộ:** Bộ test tự động phải kiểm ghi sổ, định dạng dòng sheet, gộp bundle, chống trùng và đối chiếu với adapter Google giả.

## Invariants & Boundaries

- Binding invariants: `INV-1` (Không tạo tab sheet Team), `INV-2` (Một áo một dòng), `INV-3` (Cột theo tên), `INV-4` (Thiếu cột thì dừng), `INV-8` (Bundle đủ áo), `INV-9` (Cột không thuộc app)

## Verification

Verify: Ghi 50 dòng thật có bundle vào bản sao sheet Team: từng ô giống dòng team ghi tay; ghi lại cùng lô không ra dòng mới; đổi chỗ hai cột vẫn ghi đúng.

Bảng case chi tiết viết khi refine story này.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/tickets/epic-ghi-so-dong-bo/epic-ghi-so-dong-bo.md, section Requirements (S3)
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-6, AD-7, AD-8, AD-14)

## Notes

- Từ 3.1: đơn đã ghi sổ mà lần nạp sau thêm áo bị giữ với ô thiếu 'ledgeredOrder' (core/ledger planLedger); 3.3 phải cho ghi sổ áo thêm và đồng bộ lại cả bundle (outbox unique(order_id, kind) đang chặn việc thứ hai).
