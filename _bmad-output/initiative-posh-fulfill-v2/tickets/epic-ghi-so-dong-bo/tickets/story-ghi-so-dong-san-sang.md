---
id: 1
type: story
title: "Người điền ô thiếu và ghi sổ dòng sẵn sàng"
parent: epic-ghi-so-dong-bo
covers: [E03-REQ-01, E03-REQ-02, E03-REQ-03, E03-REQ-04, E03-REQ-05, E03-REQ-06, E03-REQ-07, E03-REQ-08, E03-REQ-09, E03-REQ-30]
okrs: [OKR-1, OKR-6]
invariants: [INV-2, INV-5, INV-6, INV-8]
context: [_bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md]
after: []
refined: true
hitl: false
risk: medium
---

# Người điền ô thiếu và ghi sổ dòng sẵn sàng

## Description

Trên bảng làm việc của lô, người làm fulfill sửa các ô còn thiếu của từng Dòng fulfill, thấy dòng nào đã sẵn sàng, rồi bấm ghi sổ. Ghi sổ là một transaction: dòng sang "đã ghi sổ" và mỗi đơn có một việc đồng bộ trong outbox (AD-7). Chưa có E02, nên mọi ô thiếu do người điền tay; E02 sau này điền sẵn với nguồn thấp hơn (AD-11).

## Requirements

- **E03-REQ-01 — Ô sửa được:** WHEN người làm fulfill sửa một ô của Dòng fulfill chưa ghi sổ (size, màu, loại áo, công nghệ in, Design MT/MS, Mockup MT/MS, variant, ghi chú, earning, giá vốn), app phải lưu giá trị mới.
- **E03-REQ-02 — Nguồn ô:** WHEN người sửa một ô, app phải lưu nguồn `nguoi` cho ô đó.
- **E03-REQ-03 — Nhật ký sửa:** WHEN một ô của Dòng fulfill đổi, app phải ghi người, thời điểm, giá trị cũ và mới.
- **E03-REQ-04 — Giá vốn theo bảng:** WHEN dòng có loại áo và size mà giá vốn chưa do người nhập, app phải lấy giá vốn từ bảng Giá vốn.
- **E03-REQ-05 — Dòng sẵn sàng:** App phải coi một dòng là sẵn sàng khi có label, tracking, mã acc của shop, size, màu, loại áo, và earning (riêng dòng 1 của bundle); dòng chưa sẵn sàng hiện tên các ô thiếu.
- **E03-REQ-06 — Bundle đủ áo:** NẾU một áo của đơn bundle chưa sẵn sàng, THÌ app phải không ghi sổ dòng nào của đơn đó.
- **E03-REQ-07 — Ghi sổ:** WHEN người bấm ghi sổ, app phải, trong một transaction, chuyển các dòng sẵn sàng sang "đã ghi sổ", ghi người và thời điểm, và thêm một việc đồng bộ vào outbox cho mỗi đơn.
- **E03-REQ-08 — Ghi sổ một lần:** NẾU dòng đã ghi sổ, THÌ app phải không ghi sổ lại và không thêm việc đồng bộ thứ hai.
- **E03-REQ-09 (OKR-1) — Mốc ghi sổ:** WHEN dòng cuối cùng của một Lô nạp được ghi sổ, app phải ghi `ledgered_at` của lô.
- **E03-REQ-30 (OKR-6) — Test:** Bộ test tự động phải kiểm quy tắc sẵn sàng, bundle đủ áo, giá vốn theo bảng, nguồn ô và ghi sổ một lần.

## Invariants & Boundaries

- Binding invariants: `INV-2` (Một áo một dòng), `INV-5` (Người sửa thắng máy đoán), `INV-6` (Ghi lại người làm), `INV-8` (Bundle đủ áo)
- Must not change: cách nạp đơn và cắt label của E01; dòng chỉ được thêm cột, không đổi khoá.
- Non-goal: sửa dòng đã ghi sổ (S3, E03-REQ-25); worker đồng bộ (S2).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E03-REQ-01, 02, 03 | Sửa Màu của một dòng | Dòng có màu mới, nguồn `nguoi`, một dòng nhật ký | Test tích hợp API |
| E03-REQ-04 | Đặt loại Hoodie, size L; bảng có Hoodie|L = 11,5 | Giá vốn 11.50; người nhập giá rồi đổi loại thì giữ giá người | Test tự động |
| E03-REQ-05 | Dòng thiếu màu và tracking | Ô thiếu: màu, tracking | Test tự động |
| E03-REQ-06 | Bundle 3 áo, áo 2 thiếu màu | Không dòng nào của đơn được ghi sổ | Test tự động |
| E03-REQ-07 | Ghi sổ 2 đơn sẵn sàng (1 bundle 2 áo) | 3 dòng "đã ghi sổ", 2 việc outbox, có người + thời điểm | Test tích hợp API |
| E03-REQ-08 | Bấm ghi sổ lần hai | 0 dòng mới ghi sổ, vẫn 2 việc outbox | Test tích hợp API |
| E03-REQ-09 | Ghi sổ dòng cuối của lô | Lô có `ledgered_at` | Test tích hợp API |

Verify: Với lô thật 08-12-2026, điền tay ô thiếu rồi ghi sổ cả lô; bấm ghi sổ lần hai không thêm việc outbox nào.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/tickets/epic-ghi-so-dong-bo/epic-ghi-so-dong-bo.md, section Requirements (S1)
- analysis — _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md, section 3 và 4 (quy tắc 9)
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-4, AD-7, AD-11)

## Notes

- Assumption: quy tắc "thiếu" port từ `missing()` trong `rows.ts` app cũ, thêm loại áo.
- Assumption: công nghệ in mặc định trống; người chọn (E02 sẽ có mặc định).
