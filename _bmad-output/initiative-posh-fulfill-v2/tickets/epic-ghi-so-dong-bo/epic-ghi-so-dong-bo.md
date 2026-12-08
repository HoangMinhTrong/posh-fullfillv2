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
refined: false
risk: high
---

# E03 — Ghi sổ và đồng bộ sheet Team

## Description

Người làm fulfill ghi sổ các dòng sẵn sàng; worker tải label lên Drive, ghi dòng ra sheet Team theo tên cột, gộp ô bundle, và đối chiếu định kỳ với sheet.

## Outcome

Sheet Team khớp sổ của app: tối đa 2 dòng lệch mỗi tuần (OKR-4 Passable), và sheet đổi cột không cần sửa code (OKR-5 Passable).

## OKRs

Xem bảng OKR của [nhóm việc](../../initiative-posh-fulfill-v2.md#okrs): OKR-4, OKR-5.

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

## Done when

- Ghi 50 dòng thật, có bundle, vào bản sao sheet Team; từng ô giống cách team ghi tay.
- Ghi lại cùng lô không sinh dòng trùng (INV-2).
- Người sửa tay một ô trên sheet; trong 5 phút app lấy giá trị đó (INV-12).
- Một tuần dùng thật có tối đa 2 dòng lệch (OKR-4 Passable).

## Boundaries

- Non-goal: tạo tab hay thêm cột trong sheet Team (INV-1, INV-9).
- Touch point: Ánh xạ cột — đọc; owner: epic-tai-khoan-cai-dat.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/initiative-posh-fulfill-v2.md, section Capabilities
- prd — _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md, section Epic map
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Capability map

## Notes

- Open question: dữ liệu cũ đã ghi trước v2 có cần gắn `pf_row_id` không; chủ sở hữu: bạn.
