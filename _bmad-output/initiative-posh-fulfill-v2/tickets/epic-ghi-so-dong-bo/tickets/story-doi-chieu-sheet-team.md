---
id: 4
type: story
title: "Đối chiếu sổ với sheet Team, sheet thắng"
parent: epic-ghi-so-dong-bo
covers: [E03-REQ-26, E03-REQ-27, E03-REQ-28, E03-REQ-29, E03-REQ-30]
okrs: [OKR-4, OKR-6]
invariants: [INV-6, INV-12]
context: [_bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md]
after: [3]
refined: false
hitl: false
risk: medium
---

# Đối chiếu sổ với sheet Team, sheet thắng

## Description

Mỗi 5 phút worker đọc lại các dòng đã đồng bộ trong 60 ngày; ô người sửa trên sheet được lấy về app; dòng mất trên sheet bị đánh dấu lệch; admin thấy số lệch, việc lỗi, lô chưa ghi sổ.

## Requirements

- **E03-REQ-26 — Đọc định kỳ:** Worker phải mỗi 5 phút đọc các cột trong ánh xạ của các dòng có `pf_row_id` trong 60 ngày gần nhất (AD-9).
- **E03-REQ-27 — Sheet thắng:** NẾU ô trên sheet khác ảnh chụp lần ghi cuối, THÌ app phải lấy giá trị sheet, lưu nguồn `nguoi` (sheet), cập nhật ảnh chụp và ghi nhật ký (INV-12).
- **E03-REQ-28 — Dòng mất:** NẾU không còn dòng sheet mang `pf_row_id` của một dòng đã đồng bộ, THÌ app phải đánh dấu dòng đó "lệch" và không tự thêm lại.
- **E03-REQ-29 (OKR-4) — Báo lệch:** App phải đếm số dòng lệch mỗi ngày và hiện cho admin: việc outbox lỗi, dòng lệch, lô chưa ghi sổ.
- **E03-REQ-30 (OKR-6) — Test đồng bộ:** Bộ test tự động phải kiểm ghi sổ, định dạng dòng sheet, gộp bundle, chống trùng và đối chiếu với adapter Google giả.

## Invariants & Boundaries

- Binding invariants: `INV-6` (Ghi lại người làm), `INV-12` (Sheet thắng)

## Verification

Verify: Sửa tay một ô Màu trên bản sao sheet: trong 5 phút app có giá trị đó, nguồn người, nhật ký ghi lại; xoá một dòng sheet: app báo lệch.

Bảng case chi tiết viết khi refine story này.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/tickets/epic-ghi-so-dong-bo/epic-ghi-so-dong-bo.md, section Requirements (S4)
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-9, AD-11)
