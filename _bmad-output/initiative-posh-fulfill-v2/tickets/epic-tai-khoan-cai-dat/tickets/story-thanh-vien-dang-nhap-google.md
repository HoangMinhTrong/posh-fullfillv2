---
id: 1
type: story
title: "Thành viên đăng nhập bằng Google trên app đã deploy"
parent: epic-tai-khoan-cai-dat
covers: [E05-REQ-01, E05-REQ-02, E05-REQ-03, E05-REQ-04, E05-REQ-05, E05-REQ-06, E05-REQ-07, E05-REQ-08, E05-REQ-09, E05-REQ-10, E05-REQ-11, E05-REQ-17]
okrs: [OKR-6]
invariants: [INV-6, INV-10]
context: [_bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md]
after: []
refined: true
hitl: true
risk: medium
---

# Thành viên đăng nhập bằng Google trên app đã deploy

## Description

Dựng nền app theo khung thư mục của kiến trúc (SPA, API, `core`, DB) trên Vercel + Supabase, rồi cho mỗi thành viên đăng nhập bằng Google của mình; admin xem và quản lý người dùng. Bước của người: tạo project Supabase, thêm redirect URI vào OAuth client `posh-fulfill` trong Google Cloud Console, đặt biến môi trường trên Vercel.

## Requirements

- **E05-REQ-01 — Đăng nhập Google:** WHEN người dùng bấm đăng nhập, app phải mở đăng nhập Google qua OAuth client của project `posh-fulfill`.
- **E05-REQ-01 — Phạm vi quyền:** WHEN app xin quyền Google, app phải xin quyền Sheets và Drive cùng lúc đăng nhập.
- **E05-REQ-02 — Email chưa được cấp:** NẾU Google từ chối đăng nhập, THÌ app phải hiện "Nhờ admin thêm email của bạn vào Test users".
- **E05-REQ-03 — Người dùng mới:** WHEN một email đăng nhập lần đầu, app phải tạo Người dùng có vai trò người làm fulfill.
- **E05-REQ-04 — Admin đầu tiên:** WHEN email trong `PF_ADMIN_EMAIL` đăng nhập, app phải gán vai trò admin cho Người dùng đó.
- **E05-REQ-05 — Lưu quyền Google:** WHEN người dùng đăng nhập xong, server phải lưu refresh token Google của người đó ở dạng mã hoá.
- **E05-REQ-05 — Không lộ token:** API phải không trả refresh token cho trình duyệt.
- **E05-REQ-06 — Token mới:** WHEN người dùng đăng nhập lại, server phải thay refresh token cũ bằng token mới.
- **E05-REQ-07 — Chưa đăng nhập:** NẾU lệnh API không có phiên hợp lệ, THÌ API phải trả lỗi 401.
- **E05-REQ-08 — Bị khoá:** NẾU Người dùng bị khoá gọi API, THÌ API phải trả lỗi 403.
- **E05-REQ-09 — Lệnh admin:** NẾU người không có vai trò admin gọi lệnh admin, THÌ API phải trả lỗi 403.
- **E05-REQ-10 — Quản lý người dùng:** WHEN admin đổi vai trò, tên hiển thị hoặc trạng thái khoá, app phải lưu thay đổi đó.
- **E05-REQ-10 — Không tự hạ quyền:** NẾU admin cuối cùng tự bỏ vai trò admin, THÌ app phải từ chối thay đổi.
- **E05-REQ-11 — Nhật ký:** WHEN admin lưu thay đổi người dùng, app phải ghi người làm, thời điểm, giá trị cũ và giá trị mới.
- **E05-REQ-17 (OKR-6) — Test phân quyền:** Bộ test tự động phải kiểm các trường hợp 401, 403 và admin cuối cùng.

## Invariants & Boundaries

- Binding invariants: `INV-6` (Ghi lại người làm), `INV-10` (Cài đặt chung chỉ admin sửa)
- Must not change: OAuth client và Test users hiện có của project `posh-fulfill`; app cũ vẫn chạy song song.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E05-REQ-01, 03 | Email trong Test users đăng nhập lần đầu | Vào app; bảng Người dùng có email đó, vai trò người làm fulfill | Thử tay trên bản deploy |
| E05-REQ-02 | Email không trong Test users | Thông báo nhờ admin thêm email | Thử tay |
| E05-REQ-04 | Email = `PF_ADMIN_EMAIL` | Vai trò admin, thấy trang quản lý người dùng | Thử tay |
| E05-REQ-05, 06 | Đăng nhập hai lần | DB có đúng một token mã hoá, là token mới | Test tích hợp với DB |
| E05-REQ-07 | Gọi API không cookie | 401, không có dữ liệu | Test tự động |
| E05-REQ-08, 09 | Người bị khoá / người làm fulfill gọi lệnh admin | 403 | Test tự động |
| E05-REQ-10 | Admin cuối cùng tự bỏ quyền admin | Bị từ chối, vai trò giữ nguyên | Test tự động |
| E05-REQ-11 | Admin khoá một người | Nhật ký có người làm, thời điểm, giá trị cũ, mới | Test tự động |

Verify: Trên bản deploy Vercel, admin đăng nhập, khoá một thành viên; thành viên đó tải lại trang và bị chặn.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/tickets/epic-tai-khoan-cai-dat/epic-tai-khoan-cai-dat.md, section Requirements
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-1, AD-5, AD-6, AD-13)
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Structural seed and operations (khung thư mục, môi trường)

## Notes

- Assumption: dựng khung repo và deploy nằm trong story này, không có story setup riêng.
- Assumption: chưa có thiết kế giao diện; trang đăng nhập lấy app cũ làm mẫu.
