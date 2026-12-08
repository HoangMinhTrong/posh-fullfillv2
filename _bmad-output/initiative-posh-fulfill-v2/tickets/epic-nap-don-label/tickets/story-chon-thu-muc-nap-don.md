---
id: 1
type: story
title: "Chọn thư mục một lần, app tự nạp đơn của ngày"
parent: epic-nap-don-label
covers: [E01-REQ-01, E01-REQ-02, E01-REQ-03, E01-REQ-04, E01-REQ-05, E01-REQ-06, E01-REQ-07, E01-REQ-08, E01-REQ-09, E01-REQ-10, E01-REQ-11, E01-REQ-12, E01-REQ-13, E01-REQ-25]
okrs: [OKR-1, OKR-6]
invariants: [INV-2, INV-6, INV-7]
context: [_bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md]
after: ['5.1']
refined: true
hitl: false
risk: medium
---

# Chọn thư mục một lần, app tự nạp đơn của ngày

## Description

Người làm fulfill chọn thư mục `Fullfill` một lần trên máy mình; mỗi lần mở app, đơn trong thư mục ngày mới thành Dòng fulfill trong sổ, bundle tách theo áo, không trùng. Story này chưa xử lý label (story 2).

## Requirements

- **E01-REQ-01 — Chọn thư mục:** WHEN người dùng chọn thư mục `Fullfill`, app phải lưu quyền đọc thư mục đó trên máy này.
- **E01-REQ-02 — Tự quét:** WHEN app mở và quyền đọc còn hiệu lực, app phải quét các thư mục `<dd-mm-yyyy>/<shop>/`.
- **E01-REQ-03 — Quét tay:** WHEN người dùng bấm quét, app phải quét lại thư mục `Fullfill`.
- **E01-REQ-04 — Xin lại quyền:** NẾU trình duyệt yêu cầu cấp lại quyền, THÌ app phải hiện nút "Cho phép đọc thư mục".
- **E01-REQ-05 — Không hỗ trợ:** NẾU trình duyệt không có File System Access, THÌ app phải báo dùng Chrome hoặc Edge trên máy tính.
- **E01-REQ-06 — Lô nạp:** WHEN app thấy thư mục `<ngày>/<shop>` có file chưa nạp, app phải tạo hoặc cập nhật Lô nạp có khoá (shop, ngày).
- **E01-REQ-07 — Người nạp:** WHEN app tạo Lô nạp, app phải ghi người dùng đã nạp lô.
- **E01-REQ-08 — Bỏ đơn chưa có label:** WHEN app đọc `orders.json`, app phải bỏ qua đơn có `labelDownloaded = false`.
- **E01-REQ-09 — Báo đơn bị bỏ:** WHEN app bỏ qua đơn, app phải hiện số đơn bị bỏ và buyer của từng đơn.
- **E01-REQ-10 — File hỏng:** NẾU `orders.json` không đọc được hoặc sai định dạng, THÌ app phải đánh dấu lô có lỗi và hiện tên file.
- **E01-REQ-11 — Tách bundle:** WHEN đơn có nhiều hơn một áo trong `items`, app phải tạo một Dòng fulfill cho mỗi áo, `item_no` từ 1.
- **E01-REQ-11 — Đơn một áo:** WHEN đơn có đúng một áo trong `items`, app phải lấy tên, size, ảnh của áo đó cho Dòng fulfill.
- **E01-REQ-12 — Không trùng:** NẾU đã có Dòng fulfill cùng `order_id` và `item_no`, THÌ app phải giữ dòng cũ và không tạo dòng mới.
- **E01-REQ-13 (OKR-1) — Mốc nạp:** WHEN app nạp xong một Lô nạp, app phải ghi thời điểm `scanned_at` của lô.
- **E01-REQ-25 (OKR-6) — Test nạp:** Bộ test tự động phải kiểm đọc `orders.json` của extension 1.4.2 và 1.4.4, tách bundle và chống trùng.

## Invariants & Boundaries

- Binding invariants: `INV-2` (Một áo một dòng), `INV-6` (Ghi lại người làm), `INV-7` (Không chạm Poshmark)
- Must not change: thư mục `Fullfill` và file trong đó; app chỉ đọc.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-01, 02 | Chọn thư mục, đóng và mở lại app | App tự quét, không hỏi chọn thư mục lần nữa | Thử tay trên Chrome |
| E01-REQ-04 | Mở trình duyệt mới, quyền bị thu | Nút "Cho phép đọc thư mục"; bấm xong thì quét | Thử tay |
| E01-REQ-05 | Mở bằng Safari | Thông báo dùng Chrome hoặc Edge | Thử tay |
| E01-REQ-06, 07, 13 | Lô thật 08-12-2026, 2 shop | Hai Lô nạp (shop, ngày), có người nạp và `scanned_at` | Thử tay + DB |
| E01-REQ-08, 09 | `orders.json` có một đơn `labelDownloaded = false` | Đơn đó không có dòng; app hiện buyer của nó | Test tự động |
| E01-REQ-10 | `orders.json` sai JSON | Lô có lỗi, hiện tên file | Test tự động |
| E01-REQ-11 | Đơn bundle 3 áo | 3 dòng, `item_no` 1, 2, 3 | Test tự động |
| E01-REQ-12 | Quét lại cùng thư mục | Số dòng không đổi | Test tự động + thử tay |

Verify: Chọn thư mục `~/Documents/Fullfill` có lô 08-12-2026: mọi đơn có dòng, bundle tách đúng số áo; bấm quét lại không thêm dòng nào.

## References

- parent — _bmad-output/initiative-posh-fulfill-v2/tickets/epic-nap-don-label/epic-nap-don-label.md, section Requirements
- analysis — _bmad-output/initiative-posh-fulfill-v2/analysis/phan-tich-app-cu.md, section 3 (định dạng `orders.json`)
- architecture — _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md, section Invariants and decisions (AD-3, AD-4)

## Notes

- Assumption: logic tách bundle port từ `expandOrder` trong `~/Documents/Build Tool/posh-fulfill/app/src/rows.ts`.
- Assumption: chưa có thiết kế giao diện; bảng đơn lấy app cũ làm mẫu.
