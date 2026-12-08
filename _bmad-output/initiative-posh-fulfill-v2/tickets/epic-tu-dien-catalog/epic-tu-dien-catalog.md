---
type: epic
title: "E02 — Tự điền và catalog"
parent: initiative-posh-fulfill-v2
covers: [E02, CAP-3, CAP-4, CAP-9]
okrs: [OKR-1, OKR-2]
invariants: [INV-5, INV-6]
sources:
  - _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md
companions:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
after: [epic-nap-don-label]
refined: false
risk: medium
---

# E02 — Tự điền và catalog

## Description

Dòng fulfill mới tự có loại áo, màu, số mặt, zip, design của đơn cũ cùng mẫu và giá vốn; người chỉ sửa ô còn thiếu, app nhớ mẫu cho lần sau.

## Outcome

Người làm fulfill ghi sổ tối thiểu 70% số dòng mà không sửa ô nào (OKR-2 Passable).

## OKRs

Xem bảng OKR của [nhóm việc](../../initiative-posh-fulfill-v2.md#okrs): OKR-1, OKR-2.

## Invariants

- `INV-5 — Người sửa thắng máy đoán`
- `INV-6 — Ghi lại người làm`

## Done when

- Trên một tuần đơn thật, OKR-2 đạt mức Passable (70%).
- Mọi quy tắc đoán 4–7, 9, 10 trong bản phân tích có test tự động (OKR-6).
- Giá trị người nhập không bị giá trị tự đoán thay (INV-5).

## Boundaries

- Non-goal: ghi sổ và đồng bộ sheet (E03).
- Touch point: Dòng fulfill — đọc và điền; owner: epic-nap-don-label.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/initiative-posh-fulfill-v2.md, section Capabilities
- prd — _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md, section Epic map
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Capability map

## Notes

- Open question: khoá catalog theo tên listing hay mã listing (OQ-3 của PRD).
- Open question: chuyển catalog, bảng màu, giá vốn từ app cũ (OQ-4 của PRD).
