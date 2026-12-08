---
type: epic
title: "E05 — Tài khoản và cài đặt"
parent: initiative-posh-fulfill-v2
covers: [E05, CAP-4, CAP-8, CAP-9]
okrs: [OKR-5, OKR-6]
invariants: [INV-6, INV-10]
sources:
  - _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
companions:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
after: []
refined: true
risk: medium
---

# E05 — Tài khoản và cài đặt

## Description

Mỗi thành viên đăng nhập bằng tài khoản Google của mình; app biết người đó là ai và có vai trò gì. Admin quản lý người dùng, cài đặt chung và ánh xạ cột sheet Team mà không sửa code. Epic này cũng dựng nền app (repo, Vercel, Supabase) cho các epic sau. Kiến trúc: AD-5, AD-6 trong [kiến trúc](../../arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md#invariants-and-decisions).

## Outcome

Một người mới được admin thêm vào Test users đăng nhập được và chỉ làm được việc của vai trò mình; admin đổi cài đặt chung và ánh xạ cột mà không sửa code (OKR-5 Passable).

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-5 | Việc phải làm khi sheet Team thêm hoặc đổi chỗ cột | Phải sửa code | Admin sửa ánh xạ cột | App tự nhận theo tên tiêu đề | Tự nhận và báo cột mới | Đọc ở lần sheet đổi cột kế tiếp | S2 |
| OKR-6 | Quy tắc nghiệp vụ có test tự động | Có test phần thuần | Mọi quy tắc có test | + test đồng bộ với sheet giả | Đổi một quy tắc chỉ chạm một module | Chạy test mỗi lần đẩy code | S1, S2 |

Chỉ số "sheet khớp sổ" do E03 đo; epic này chỉ cung cấp ánh xạ cột mà E03 dùng.

## Invariants

- `INV-6 — Ghi lại người làm`
- `INV-10 — Cài đặt chung chỉ admin sửa`

## Requirements

- **E05-REQ-01 — Đăng nhập Google:** WHEN người dùng bấm đăng nhập, app phải mở đăng nhập Google qua OAuth client của project `posh-fulfill`.
- **E05-REQ-02 — Email chưa được cấp:** NẾU Google từ chối đăng nhập, THÌ app phải hiện thông báo "Nhờ admin thêm email của bạn vào Test users".
- **E05-REQ-03 — Người dùng mới:** WHEN một email đăng nhập lần đầu, app phải tạo Người dùng với vai trò người làm fulfill.
- **E05-REQ-04 — Admin đầu tiên:** WHEN email trong biến môi trường `PF_ADMIN_EMAIL` đăng nhập, app phải gán vai trò admin cho Người dùng đó.
- **E05-REQ-05 — Lưu quyền Google:** WHEN người dùng đăng nhập xong, server phải lưu refresh token Google của người đó ở dạng mã hoá.
- **E05-REQ-06 — Token mới khi đăng nhập lại:** WHEN người dùng đăng nhập lại, server phải thay refresh token cũ bằng refresh token mới.
- **E05-REQ-07 — Chặn khi chưa đăng nhập:** NẾU một lệnh API không có phiên đăng nhập hợp lệ, THÌ API phải trả lỗi 401.
- **E05-REQ-08 — Chặn người bị khoá:** NẾU Người dùng đã bị khoá gọi API, THÌ API phải trả lỗi 403.
- **E05-REQ-09 — Chặn lệnh admin:** NẾU người dùng không có vai trò admin gọi lệnh admin, THÌ API phải trả lỗi 403.
- **E05-REQ-10 — Quản lý người dùng:** WHEN admin đổi vai trò, tên hiển thị hoặc trạng thái khoá của một Người dùng, app phải lưu thay đổi đó.
- **E05-REQ-11 — Nhật ký thay đổi:** WHEN admin lưu một thay đổi về người dùng hoặc cài đặt, app phải ghi người làm, thời điểm, giá trị cũ và giá trị mới.
- **E05-REQ-12 — Cài đặt chung:** WHEN admin lưu cài đặt chung, app phải lưu Shop → mã acc, Team, ID sheet Team, tên tab, thư mục Drive label, thư mục Drive design.
- **E05-REQ-13 — Giá vốn:** WHEN admin lưu bảng giá vốn, app phải lưu giá theo cặp loại áo + size.
- **E05-REQ-14 (OKR-5) — Ánh xạ cột:** WHEN admin lưu Ánh xạ cột, app phải lưu tên tiêu đề cột sheet Team cho mỗi trường của Dòng fulfill.
- **E05-REQ-15 — Kiểm ánh xạ cột:** WHEN admin bấm kiểm Ánh xạ cột, app phải đọc dòng tiêu đề sheet Team và hiện tên cột không tìm thấy.
- **E05-REQ-16 — Ánh xạ mặc định:** WHEN app chưa có Ánh xạ cột, app phải dùng ánh xạ mặc định theo tiêu đề sheet Team ngày 08-12-2026.
- **E05-REQ-17 (OKR-6) — Test phân quyền:** Bộ test tự động phải kiểm mỗi quy tắc phân quyền và kiểm ánh xạ cột của epic này.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Thành viên đăng nhập bằng Google trên app đã deploy; admin quản lý người dùng | E05-REQ-01 … E05-REQ-11, E05-REQ-17 | INV-6, INV-10 | OKR-6 |
| **S2** | Admin lưu cài đặt chung, giá vốn và ánh xạ cột sheet Team | E05-REQ-11 … E05-REQ-17 | INV-6, INV-10 | OKR-5, OKR-6 |

## Done when

- Trên bản deploy, một email trong Test users đăng nhập được; email khác bị từ chối với thông báo nhờ admin (E05-REQ-02).
- Người làm fulfill gọi lệnh admin nhận lỗi 403 (INV-10).
- Admin đổi tên một cột trong bản sao sheet Team, sửa Ánh xạ cột, bấm kiểm và thấy không còn cột thiếu, không sửa code (OKR-5 Passable).
- Mọi quyết định phân quyền có test tự động (OKR-6).

## Boundaries

- Non-goal: đăng nhập bằng email + mật khẩu riêng.
- Non-goal: đưa project Google sang chế độ Production (để sau, xem câu hỏi mở của kiến trúc).
- Non-goal: catalog mẫu và bảng màu; thuộc E02.
- Touch point: Ánh xạ cột — E03 đọc để ghi sheet; owner: epic-ghi-so-dong-bo.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/initiative-posh-fulfill-v2.md, section Capabilities
- prd — _bmad-output/initiative-posh-fulfill-v2/prd-posh-fulfill-v2/prd-posh-fulfill-v2.md, section Epic map
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-1, AD-5, AD-6, AD-8)

## Notes

- Decision: 2026-12-08 — bạn duyệt các story của epic này; đánh dấu đã chốt.
- Decision: 2026-12-08 — không viết PRD riêng cho epic này; PRD và kiến trúc đã đủ, bạn muốn đoán hợp lý thay vì hỏi dài.
- Assumption: admin đầu tiên lấy từ biến môi trường `PF_ADMIN_EMAIL` (E05-REQ-04).
- Assumption: chưa có thiết kế giao diện; người code lấy app cũ làm mẫu (trang đăng nhập, tab Cài đặt).
