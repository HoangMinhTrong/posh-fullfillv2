---
id: 2
type: story
title: "Admin lưu cài đặt chung, giá vốn và ánh xạ cột sheet Team"
parent: epic-tai-khoan-cai-dat
covers: [E05-REQ-11, E05-REQ-12, E05-REQ-13, E05-REQ-14, E05-REQ-15, E05-REQ-16, E05-REQ-17]
okrs: [OKR-5, OKR-6]
invariants: [INV-6, INV-10]
context: [_bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md]
after: [1]
refined: true
hitl: false
risk: medium
---

# Admin lưu cài đặt chung, giá vốn và ánh xạ cột sheet Team

## Description

Admin sửa cài đặt chung, giá vốn và Ánh xạ cột ngay trong app thay cho giá trị ghi cứng trong code cũ, rồi kiểm ánh xạ với dòng tiêu đề sheet Team thật. E03 dùng các cài đặt này để ghi sheet.

## Requirements

- **E05-REQ-12 — Cài đặt chung:** WHEN admin lưu cài đặt chung, app phải lưu Shop → mã acc, Team, ID sheet Team, tên tab, thư mục Drive label, thư mục Drive design.
- **E05-REQ-12 — Giá trị khởi đầu:** WHEN app chưa có cài đặt chung, app phải điền sẵn giá trị đang dùng ở app cũ.
- **E05-REQ-13 — Giá vốn:** WHEN admin lưu bảng giá vốn, app phải lưu giá theo cặp loại áo + size.
- **E05-REQ-14 (OKR-5) — Ánh xạ cột:** WHEN admin lưu Ánh xạ cột, app phải lưu tên tiêu đề cột sheet Team cho mỗi trường của Dòng fulfill.
- **E05-REQ-15 — Kiểm ánh xạ:** WHEN admin bấm kiểm Ánh xạ cột, app phải đọc dòng tiêu đề sheet Team bằng token của admin.
- **E05-REQ-15 — Báo cột thiếu:** NẾU một tên tiêu đề trong Ánh xạ cột không có trong sheet Team, THÌ app phải hiện tên đó.
- **E05-REQ-16 — Ánh xạ mặc định:** WHEN app chưa có Ánh xạ cột, app phải dùng các tiêu đề sheet Team ngày 08-12-2026.
- **E05-REQ-11 — Nhật ký cài đặt:** WHEN admin lưu cài đặt, giá vốn hoặc Ánh xạ cột, app phải ghi người làm, thời điểm, giá trị cũ và giá trị mới.
- **E05-REQ-17 (OKR-6) — Test ánh xạ:** Bộ test tự động phải kiểm việc tìm cột theo tên khi cột đổi chỗ và khi cột thiếu.

## Invariants & Boundaries

- Binding invariants: `INV-6` (Ghi lại người làm), `INV-10` (Cài đặt chung chỉ admin sửa)
- Must not change: sheet Team; story này chỉ đọc dòng tiêu đề, không ghi gì vào sheet (INV-1, INV-9 do E03 giữ).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E05-REQ-12 | Admin mở Cài đặt lần đầu | Thấy sẵn Team, sheet, tab, thư mục Drive, DE40 / HT22 như app cũ | Thử tay |
| E05-REQ-13 | Lưu "Classic T-Shirt + S = 5,49" | Đọc lại đúng 5.49 | Test tự động |
| E05-REQ-14, 15 | Bản sao sheet Team, đổi tên cột "Tracking" | Kiểm báo thiếu "Tracking"; sửa ánh xạ thì hết báo | Thử tay trên bản sao sheet |
| E05-REQ-16 | DB trống | Ánh xạ mặc định có đủ cột B..AB theo bản phân tích | Test tự động |
| E05-REQ-11 | Admin đổi giá vốn | Nhật ký có giá cũ, giá mới, người làm | Test tự động |
| INV-10 | Người làm fulfill lưu cài đặt | 403, cài đặt giữ nguyên | Test tự động |

Verify: Admin đổi tên một cột trong bản sao sheet Team, sửa Ánh xạ cột trong app, bấm kiểm và không còn cột thiếu.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/tickets/epic-tai-khoan-cai-dat/epic-tai-khoan-cai-dat.md, section Requirements
- analysis — _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md, section 3 (bảng cột sheet Team B..AB)
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-8, AD-14)

## Notes

- Assumption: giá trị khởi đầu lấy từ `DEFAULT_SETTINGS` của app cũ (`~/Documents/Build Tool/posh-fulfill/app/src/storage.ts`).
