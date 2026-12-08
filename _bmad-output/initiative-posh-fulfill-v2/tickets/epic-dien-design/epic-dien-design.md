---
type: epic
title: "E04 — Điền design còn thiếu"
parent: initiative-posh-fulfill-v2
covers: [E04, CAP-7, CAP-9]
okrs: [OKR-2]
invariants: [INV-5, INV-6, INV-9, INV-12]
sources:
  - _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md
companions:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
after: [epic-ghi-so-dong-bo]
refined: false
risk: low
---

# E04 — Điền design còn thiếu

## Description

Designer thấy danh sách dòng đã ghi sổ còn thiếu design, chọn file trên Drive, app tự ghép file `X` với `X ms`, rồi cập nhật sổ và sheet Team.

## Outcome

Designer điền design cho các dòng thiếu mà không mở sheet Team.

## OKRs

Xem bảng OKR của [nhóm việc](../../initiative-posh-fulfill-v2.md#okrs): OKR-2.

## Invariants

- `INV-5 — Người sửa thắng máy đoán`
- `INV-6 — Ghi lại người làm`
- `INV-9 — Cột không thuộc app`
- `INV-12 — Sheet thắng`

## Done when

- Designer điền design cho 20 dòng mà không mở sheet Team.
- Design đã điền tay trên sheet trước E04 được app giữ nguyên (INV-12).

## Boundaries

- Non-goal: trả file design hay sửa file trên Drive.
- Touch point: worker đồng bộ — ghi cột design; owner: epic-ghi-so-dong-bo.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/initiative-posh-fulfill-v2.md, section Capabilities
- prd — _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md, section Epic map
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Capability map

## Notes

- Open question: quyền đọc thư mục design rộng hơn `drive.file`; quyết lúc bắt đầu E04.
