---
id: 2
type: story
title: "Worker đồng bộ tải label lên Drive"
parent: epic-ghi-so-dong-bo
covers: [E03-REQ-10, E03-REQ-11, E03-REQ-12, E03-REQ-13, E03-REQ-14, E03-REQ-15, E03-REQ-16, E03-REQ-30]
okrs: [OKR-4, OKR-6]
invariants: [INV-6, INV-11]
context: [_bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md]
after: [1]
refined: false
hitl: true
risk: high
---

# Worker đồng bộ tải label lên Drive

## Description

Worker xử lý outbox mỗi phút và ngay sau ghi sổ, bằng token của người ghi sổ; tải label đã cắt vào thư mục ngày và bản gốc vào goc/, không tải trùng, thử lại khi lỗi, hiện trạng thái đồng bộ từng dòng.

## Requirements

- **E03-REQ-10 — Worker chạy:** Worker phải xử lý outbox mỗi phút qua `/api/jobs/sync` (có khoá bí mật) và ngay sau mỗi lần ghi sổ.
- **E03-REQ-11 — Token người ghi sổ:** WHEN worker xử lý việc của một dòng, worker phải gọi Google bằng token của người đã ghi sổ dòng đó (AD-6).
- **E03-REQ-12 — Cần đăng nhập lại:** NẾU token của người ghi sổ không dùng được, THÌ worker phải giữ việc trong outbox và hiện "cần đăng nhập lại" cho người đó.
- **E03-REQ-13 — Label lên Drive:** WHEN worker xử lý một đơn, worker phải tải PDF đã cắt vào thư mục `dd/mm/yyyy` (ngày của lô) dưới thư mục label, tên `<buyer>_<tracking>.pdf`, tạo thư mục nếu chưa có.
- **E03-REQ-14 — Label gốc lên Drive:** WHEN worker tải label đã cắt, worker phải tải PDF gốc vào thư mục con `goc/` của cùng ngày (INV-11).
- **E03-REQ-15 — Không tải trùng:** NẾU label đã có file trên Drive, THÌ worker phải dùng lại link đó và không tải lần nữa.
- **E03-REQ-16 — Thử lại và trạng thái:** NẾU một việc lỗi, THÌ worker phải thử lại sau, ghi lỗi gần nhất, và app phải hiện trạng thái đồng bộ của từng dòng (chờ, xong, lỗi + lý do).
- **E03-REQ-30 (OKR-6) — Test đồng bộ:** Bộ test tự động phải kiểm ghi sổ, định dạng dòng sheet, gộp bundle, chống trùng và đối chiếu với adapter Google giả.

## Invariants & Boundaries

- Binding invariants: `INV-6` (Ghi lại người làm), `INV-11` (Giữ label gốc)

## Verification

Verify: Ghi sổ 5 đơn thật: Drive có 5 label đã cắt trong dd/mm/yyyy và 5 bản gốc trong goc/; chạy worker lần hai không thêm file nào.

Bảng case chi tiết viết khi refine story này.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/tickets/epic-ghi-so-dong-bo/epic-ghi-so-dong-bo.md, section Requirements (S2)
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-6, AD-7, AD-12)
