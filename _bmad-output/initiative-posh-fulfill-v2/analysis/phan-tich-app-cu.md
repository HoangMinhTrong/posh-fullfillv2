# Phân tích app cũ — Posh Fulfill (v1)

- Ngày: 08-12-2026
- Nguồn: `~/Documents/Build Tool/posh-fulfill/` (web app `app/`, extension `extension/` bản Posh NFG 1.4.4, `tests/`)
- Dữ liệu thật đã xem: `~/Documents/Fullfill/<dd-mm-yyyy>/<shop>/` (orders.json + label PDF)
- Mục đích: làm đầu vào cho PRD và kiến trúc của bản v2. Code cũ chỉ để tham khảo.

---

## 1. App cũ làm gì

Quy trình fulfill đơn Poshmark cho các shop áo POD (hiện có 2 shop: `danielle78999` = DE40, `trudismith965` = HT22):

```
SunBrowser (profile mỗi shop) + extension Posh NFG
  Seller Hub → Sales → Quét đơn → Tải label đã chọn   (tải label = Poshmark chuyển đơn sang Shipped)
  ⇒ ~/Documents/Fullfill/<dd-mm-yyyy>/<shop>/orders.json + <orderId>.pdf

Chrome thường + web app https://posh-fulfill.vercel.app
  1. Đăng nhập cổng (1 tài khoản/mật khẩu chung) → Kết nối Google (OAuth)
  2. Kéo cả thư mục ngày vào app
  3. App tự xử lý: cắt label 4×6, đọc tracking từ mã vạch, đoán màu/loại/2 mặt/zip, điền design từ đơn cũ
  4. Người sửa ô viền đỏ (thiếu thông tin) → app nhớ vào catalog theo tên listing
  5. Upload Drive + ghi Sheet: tải label đã cắt lên Drive (thư mục dd/mm/yyyy), ghi 1 dòng/áo vào tab "Team Trọng" của sheet Team
```

### Các tab của web app

| Tab | Chức năng |
|---|---|
| **Fulfill** | Bảng đơn: nạp thư mục, sửa ô, so design, ghi Sheet, tải label / copy TSV / CSV |
| **Catalog** | Mẫu đã nhớ theo tên listing (màu, loại, công nghệ in, Design MT/MS, Mockup MS, Variant) |
| **Bảng màu** | Bảng màu theo loại phôi (mặc định chép từ FlashPOD), so màu hex / ảnh, đồng bộ từ sheet FlashPOD Variant ID |
| **Cài đặt** | Team, Seller, sheet đích + tên tab, thư mục Drive, thư mục design, closet → mã acc, giá vốn theo `Loại|Size` |
| **Điền design còn thiếu** (hộp thoại) | Đọc 400 dòng cuối sheet còn thiếu Design MT, quét thư mục Drive của designer, ghép file `X` / `X ms`, ghi lại cột S/T |

## 2. Công nghệ

| Phần | Công nghệ |
|---|---|
| Frontend | React 19 + Vite 8 + TypeScript 7, SPA, 1 file `App.tsx` 765 dòng chứa phần lớn logic + UI |
| Xử lý PDF | `pdfjs-dist` (render), `pdf-lib` (cắt, xoay về 288×432 pt = 4×6") |
| Đọc mã vạch | `zxing-wasm` Code128, thử 4 độ phân giải; nhận USPS 20/22 số và UPS `1Z…` |
| Máy chủ | Vercel: `middleware.ts` (cổng đăng nhập cookie HMAC), `api/img.ts` (proxy ảnh cloudfront Poshmark), `api/listing.ts` (đọc HTML trang listing Poshmark lấy tên/mô tả/ảnh) |
| Google | Google Identity Services, token ngắn hạn lưu localStorage; Drive API v3 + Sheets API v4 gọi thẳng từ trình duyệt |
| Lưu trữ | localStorage (cài đặt, catalog, bảng màu, token), IndexedDB (danh sách đơn đang làm + PDF đã cắt), tuỳ chọn file sheet riêng `VITE_DATA_SHEET_ID` với tab `PF_Settings` / `PF_Catalog` / `PF_Colors` |
| Test | `node --test` (~85 test: rows, extension, follow, auto, pod-data) + 1 test Python |

Quy mô: web app khoảng 4.200 dòng TS/TSX (trong đó `chart-data.ts` 1.100 dòng là dữ liệu màu), extension khoảng 4.000 dòng JS.

## 3. Mô hình dữ liệu

**Đơn từ extension (`orders.json`)** — `{ extVersion, shop, exportedAt, orders: [...] }`, mỗi đơn có:
`orderId` (24 hex), `shop`, `buyer`, `title`, `size`, `price`, `earning`, `date`, `image`, `items[]` (đơn bundle), `sides`/`imageBack` (áo 2 mặt), `status`, `needsShip`, `labelDownloaded`, `labelAt`, `thanksMsg`.

**Dòng làm việc (`Row`)** — đơn + label + các ô sửa được, cộng nguồn gốc của từng giá trị đoán (`colorSrc`, `typeSrc`, `sidesSrc`: `catalog` | `tên` | `mô tả` | `ảnh` | `sheet` | `tay`). Quy tắc tin cậy: **tay > catalog > tự động**; tự động chỉ nâng 1 mặt → 2 mặt, không tự hạ.

**Đích ghi — tab Team trong Google Sheet (theo vị trí cột, B..AB)**:

| Cột | Nội dung | Cột | Nội dung |
|---|---|---|---|
| B Month | tháng | O Trạng thái | (trống) |
| C Date | `d/m` (khác năm: `d/m/yyyy`) | P Loại | loại áo |
| D Team | cài đặt | Q Label | link Drive |
| E Seller | tên người ghi | R Công nghệ in | MK / OP / DTG… |
| F Tên acc | closet → mã acc | S/T Design MT/MS | link Drive |
| G ID Cus. | buyer | U/V Mockup MT/MS | ảnh Poshmark |
| H ID Order | **công thức** `=F&"_"&G&"_"&TEXT(C)` | W Image MT | (trống) |
| I Size, J Color | | X/Y Sleeve L/R | (trống, thêm 08-12-2026) |
| K Earning, L Cost | số kiểu VN `13,6` | Z Variant, AA Note | |
| M ROI | công thức sheet, không ghi | AB Tracking | `'` + số |
| N SL | 1 | | |

Đơn bundle: mỗi áo 1 dòng, dùng chung label + tracking; dòng đầu giữ tổng Earning/Cost; **gộp ô** G, H, K, L, Q, AB. Bundle thiếu thông tin ở bất kỳ áo nào → giữ lại cả đơn.

## 4. Logic nghiệp vụ đáng giữ (đã kiểm chứng trên dữ liệu thật)

1. **Cắt label**: tìm khung kín tỷ lệ 2:3 lớn nhất (flood-fill trên ảnh xám, đủ 4 cạnh > 80%); không có khung → cắt theo biên nội dung + cờ "cần kiểm tra"; khung nằm ngang → xoay 90°.
2. **Đọc tracking**: Code128 trong vùng label, thử lại ở độ phân giải 1100/1600/2400; bỏ tiền tố IMpb `420+ZIP`.
3. **Ghép label ↔ đơn** bằng Order ID trong tên file PDF; label không có trong orders.json → tạo dòng trống để nhập tay.
4. **Đoán loại áo** từ tên: Zip Hoodie (Gildan 18600) / Hoodie / Sweatshirt / Comfort color T-shirt / Classic T-Shirt; nâng lên zip khi mô tả hoặc ảnh có khoá kéo.
5. **Đoán màu**: catalog → tên màu trong bảng của đúng loại áo nằm cuối tên listing → đo màu vải trên ảnh mockup, chọn màu gần nhất trong bảng (giới hạn theo nhóm màu nếu tên có từ chung như "Green").
6. **Áo 2 mặt**: regex tên/mô tả ("2 sided", "front and back", "on the back"… loại trừ "back to school", "throwback"); đo ảnh xem có 2 áo cạnh nhau (so khớp dịch vs lật gương); ảnh mặt sau = ảnh ngay sau ảnh Mockup MT trong listing (khớp 7/7 đơn team ghi tay).
7. **Nhớ design**: đọc cột S:V của sheet, map theo mã listing (lấy từ link ảnh) → đơn mới cùng mẫu tự có Design MT/MS.
8. **Chống ghi trùng**: tracking đã có trong cột AB, hoặc buyer + `d/m` đã có.
9. **Giá vốn** theo `Loại|Size`, tự tính lại khi đổi loại nếu giá đang là giá tự điền.
10. **Ghép design**: file `X.png` là mặt trước, `X ms.png` là mặt sau.

## 5. Điểm yếu và rủi ro của bản cũ

### Quy trình
- **Hai trình duyệt, chuyển tay qua thư mục**: extension (SunBrowser) ghi file xuống máy → người kéo thư mục vào web app (Chrome). Dễ sai thư mục tải về, phải cài lại cho từng profile, không chạy được trên máy khác máy đã tải label.
- **Tải label = Poshmark chuyển đơn sang Shipped**: hành động không đảo ngược, đang nằm ở extension, tách rời khỏi bước ghi sổ.
- Một phần việc (đơn, label, danh sách đang làm) chỉ nằm trên **một máy**: IndexedDB của trình duyệt đó.

### Dữ liệu và tích hợp
- **Ghi sheet Team theo vị trí cột cứng**: sheet thêm 2 cột ngày 08-12-2026 là phải sửa code. Cột H phụ thuộc công thức của sheet. Số kiểu VN và ngày `d/m` không có năm.
- **Chống trùng yếu**: buyer + `d/m` không có năm → có thể chặn nhầm đơn khác năm; đọc toàn bộ cột mỗi lần ghi.
- **Catalog ghi kiểu xoá hết rồi ghi lại cả tab** → hai người lưu cùng lúc có thể đè nhau. Khoá catalog là tên listing chuẩn hoá (đổi tên listing là mất nhớ).
- Hai chế độ lưu (trình duyệt / sheet dùng chung) → mỗi máy có thể thấy cài đặt khác nhau.
- **Giá trị cứng trong code**: sheet ID, tab "Team Trọng", thư mục Drive, `accMap`, team "Trọng", sheet FlashPOD.

### Bảo mật và tài khoản
- Cổng đăng nhập dùng **1 tài khoản/mật khẩu chung**; không biết ai làm gì. Tên Seller do người tự gõ, lưu ở localStorage.
- Google OAuth ở chế độ **Testing**: mỗi thành viên phải được thêm vào Test users; token lưu localStorage; quyền `drive` toàn bộ (rộng hơn cần).
- Máy chủ đọc HTML trang Poshmark và proxy ảnh: phụ thuộc cấu trúc trang, có thể vỡ bất kỳ lúc nào.

### Code
- `App.tsx` 765 dòng gộp state, hiệu ứng tự đoán, gọi API và UI; các heuristic chạy trong `useEffect` theo từng dòng, khó kiểm soát thứ tự và khó test.
- Lịch sử thay đổi nhanh (extension 0.2 → 1.4.4 trong 12 ngày, nhiều bản sao lưu tay `backups/`), không có git trong thư mục app.
- Test tốt cho phần thuần (rows, garment, label parse), chưa có test cho luồng ghi Google.

## 6. Ngoài phạm vi web app (nhưng liên quan)

Extension Posh NFG còn làm nhiều việc không thuộc fulfill: đăng listing, hộp thư khách, nhắn theo trạng thái, bundle + offer, xử lý offer, auto follow, danh sách "Cần xử lý". Plugin `posh-auto` (Claude) dùng chung dữ liệu `posh-data` (ledger.json) với extension. Bản v2 cần quyết định rõ có đụng tới những phần này không.

## 7. Câu hỏi mở cho PRD

1. Phạm vi v2: chỉ web app fulfill, hay gộp luôn bước lấy đơn/tải label (thay phần fulfill của extension)?
2. Vì sao xây lại — đau nhất là gì (quy trình 2 trình duyệt, ghi sheet hay vỡ, nhiều người dùng, tốc độ, code khó sửa)?
3. Sheet Team vẫn là "sổ cái" bắt buộc, hay v2 được có cơ sở dữ liệu riêng và chỉ xuất ra sheet?
4. Bao nhiêu người dùng / shop, có cần phân quyền và biết ai ghi dòng nào không?
5. Vẫn host trên Vercel và dùng Google Drive cho label?
