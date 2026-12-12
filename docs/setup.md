# Cài đặt Posh Fulfill v2 (Vercel + Supabase, gói miễn phí)

Các bước dưới đây do người có quyền admin làm một lần. Không đụng tới app cũ: app cũ vẫn chạy song song.

## 1. Tạo project Supabase

1. Vào <https://supabase.com/dashboard>, bấm **New project**. Đặt tên `posh-fulfill`, chọn vùng Singapore (`ap-southeast-1`), đặt mật khẩu DB và lưu lại.
2. Khi project xong, bấm **Connect**, chọn **Transaction pooler** (cổng `6543`). Chép chuỗi kết nối và thay `[YOUR-PASSWORD]` bằng mật khẩu DB. Đây là `DATABASE_URL`.

## 2. Thêm redirect URI cho OAuth client `posh-fulfill`

1. Vào Google Cloud Console, chọn project `posh-fulfill`, mở **APIs & Services → Credentials** và mở OAuth client đang dùng.
2. Ở **Authorized redirect URIs**, **thêm** hai dòng sau. Không xoá dòng nào đang có.
   - `https://posh-fulfill-v2.vercel.app/api/auth/google/callback`
   - `http://localhost:5173/api/auth/google/callback` (để chạy trên máy)
3. Chép **Client ID** và **Client secret**. Nếu chưa có secret, bấm **Add secret**; secret cũ vẫn dùng được.
4. Kiểm **OAuth consent screen**: project vẫn ở chế độ **Testing**, và mỗi thành viên có trong **Test users**.
5. Kiểm **Enabled APIs**: đã bật Google Drive API và Google Sheets API.

## 3. Tạo bí mật

Chạy trên máy:

```bash
openssl rand -base64 32
```

Chạy ba lần: lấy `PF_SESSION_SECRET`, `PF_TOKEN_KEY` và `PF_JOB_SECRET` (khoá cho lịch đồng bộ mỗi phút). Giữ `PF_TOKEN_KEY` cố định: đổi khoá này thì mọi refresh token đã lưu không đọc được, cả team phải đăng nhập lại.

## 4. Deploy lên Vercel

Project Vercel `posh-fulfill-v2` (tách riêng project `posh-fulfill` của app cũ) đã tạo và nối với repo bằng Vercel CLI. Địa chỉ: <https://posh-fulfill-v2.vercel.app>.

1. Điền trong file `.env` ở thư mục repo bốn dòng còn trống: `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PF_ADMIN_EMAIL`. `APP_URL`, `PF_SESSION_SECRET` và `PF_TOKEN_KEY` đã điền sẵn.
2. Đẩy biến lên Vercel và deploy lại:

```bash
bash scripts/push-env.sh
```

Các lần deploy sau, chỉ cần chạy:

```bash
vercel deploy --prod
```

Bảng biến môi trường:

| Biến | Giá trị |
|---|---|
| `DATABASE_URL` | chuỗi ở bước 1 |
| `GOOGLE_CLIENT_ID` | bước 2 |
| `GOOGLE_CLIENT_SECRET` | bước 2 |
| `APP_URL` | `https://posh-fulfill-v2.vercel.app`, không có `/` cuối |
| `PF_ADMIN_EMAIL` | email Google của admin đầu tiên |
| `PF_SESSION_SECRET` | bước 3 |
| `PF_TOKEN_KEY` | bước 3 |
| `PF_JOB_SECRET` | bước 3 |

## 5. Tạo bảng trong DB

Sau khi `.env` đã đủ giá trị (bước 4), chạy trên máy:

```bash
npm install
```

```bash
npm run db:migrate
```

Thấy dòng "Đã chạy migration" là xong. Mỗi lần có migration mới, chạy lại lệnh này.

## 6. Kiểm trên bản deploy

1. Admin (`PF_ADMIN_EMAIL`) mở app, đăng nhập bằng Google và thấy tab **Người dùng**.
2. Một thành viên trong Test users đăng nhập. Admin thấy người đó với vai trò "Người làm fulfill".
3. Admin bấm **Khoá** người đó. Thành viên tải lại trang và thấy "Tài khoản đã bị khoá".
4. Một email không có trong Test users bị Google chặn ("Access blocked"). Trang đăng nhập của app có dòng nhắc nhờ admin thêm email.
5. Chạy `npm run db:migrate` sau khi cập nhật bản có tab **Cài đặt** (migration `0001_settings_costs` tạo bảng `app_settings` và `costs`).
6. Admin mở tab **Cài đặt**. Phần **Cài đặt chung** hiện giá trị app cũ: Team "Trọng", Shop `danielle78999` → DE40, `trudismith965` → HT22, tab "Team Trọng", hai thư mục Drive, kèm dòng "Chưa lưu lần nào". Bấm **Lưu cài đặt chung** một lần.
7. Phần **Giá vốn**: nhập giá theo loại áo + size (gõ `5,49` được), bấm **Lưu giá vốn**, tải lại trang thấy `5,49`.
8. Phần **Ánh xạ cột**: bấm **Kiểm với sheet Team**. Thấy "Đủ cột" là xong. Nếu thấy "thiếu" một cột, sửa tên cột cho khớp dòng 1 của sheet, kiểm lại, rồi bấm **Lưu ánh xạ**. Nút kiểm chỉ đọc dòng 1, không sửa gì trong sheet.
9. Nếu kiểm báo "Quyền Google … hết hạn", đăng xuất rồi đăng nhập lại. Nếu báo không có quyền xem sheet, nhờ chủ sheet chia sẻ quyền cho email admin.
10. Người làm fulfill không thấy tab **Cài đặt**; gọi thẳng `/api/admin/settings/*` bị 403.

### Nạp đơn (story 1.1)

1. Chạy `npm run db:migrate` sau khi cập nhật bản có màn hình **Nạp đơn** (migration `0002_import_orders_rows` tạo bảng `import_batches`, `orders`, `fulfillment_rows`).
2. Mở app bằng Chrome hoặc Edge trên máy tính. Safari, Firefox và điện thoại hiện "Dùng Chrome hoặc Edge trên máy tính để chọn thư mục".
3. Ở **Trang chính**, bấm **Chọn thư mục Fullfill** và chọn `~/Documents/Fullfill` (thư mục chứa các thư mục ngày như `08-12-2026`). Chrome hỏi quyền xem file: bấm **Xem file**. App chỉ đọc, không sửa hay xoá file nào.
4. App quét ngay thư mục của hôm nay, hôm qua và hôm kia (giờ Việt Nam). Bảng **Lô nạp** hiện mỗi Shop của mỗi ngày một dòng; bảng **Dòng fulfill** hiện mỗi áo một dòng (đơn bundle 2 áo thành 2 dòng). Thư mục cũ hơn bị bỏ qua.
5. Bấm **Quét lại**: số dòng giữ nguyên, dòng tóm tắt báo "không đổi".
6. Đóng tab rồi mở lại app: app tự quét, không cần bấm gì. Nếu Chrome đã quên quyền (thường sau khi tắt hẳn trình duyệt), app hiện nút **Cho phép đọc thư mục**; bấm rồi chọn **Cho phép**.
7. Đơn chưa tải label (`labelDownloaded = false`) không có dòng; cột **Chưa có label** của lô ghi buyer của đơn đó. File `orders.json` hỏng hiện lỗi kèm tên file ở dòng của lô.
8. Designer không thấy màn hình nạp; gọi thẳng `/api/imports` bị 403.

### Cắt label và đọc tracking (story 1.2)

1. Chạy `npm run db:migrate` sau khi cập nhật bản có cột **Tracking** (migration `0003_label_tracking` tạo bảng `labels` và thêm cột `orders.placeholder`). PDF gốc và bản cắt lưu trong bảng `labels` (cột `bytea`) tới khi E03 đưa lên Drive; ~80 KB mỗi label, khoảng 8 MB mỗi ngày 50 label.
2. Mở **Trang chính** trên Chrome. Sau khi nạp `orders.json`, app hiện "Đang cắt label 3/6" rồi dòng tóm tắt có phần **Label** (số label mới cắt, không đổi, cần nhập tracking).
3. Cột **Tracking** của mỗi dòng hiện tracking đọc từ mã vạch. Đơn bundle: mọi áo cùng tracking. So với cột Tracking của sheet Team cho lô 08-12-2026: phải khớp cả 6 label.
4. Dòng không đọc được tracking hiện "Cần kiểm tra" và ô **Nhập tracking**. Gõ số sai (ví dụ `12345`) thì báo lỗi, giá trị cũ giữ nguyên; gõ đúng (20 hoặc 22 số USPS, hoặc `1Z…`) rồi **Lưu**: dòng hiện "nhập tay". Quét lại không ghi đè tracking đã nhập tay.
5. Bấm **Quét lại**: tóm tắt báo label "không đổi", app không cắt lại.
6. Tick vài dòng (có bundle) rồi bấm **Tải label (n)**: n là số label khác nhau, mỗi label tải một file `<orderId>-4x6.pdf` khổ 4×6. Chrome có thể hỏi "Cho phép tải nhiều file": bấm **Cho phép**.
7. Label có mã đơn chưa có trong `orders.json` thành một dòng "Label lạc"; khi `orders.json` có đơn đó, dòng được điền. File PDF không có mã đơn trong tên (ví dụ `scan.pdf`) hiện ở cột **Label** của lô: "Không gắn đơn: scan.pdf".
8. Designer gọi thẳng `/api/labels` bị 403.

### Tải label lên Drive (story 3.2)

1. Thêm `PF_JOB_SECRET` vào `.env` (bước 3), chạy `bash scripts/push-env.sh`, rồi `npm run db:migrate` (migration `0005_label_drive_sync` thêm cột `drive_*` của `labels` và lịch thử lại của `outbox_jobs`). Thiếu `PF_JOB_SECRET` thì API không khởi động.
2. Cài lịch mỗi phút, một lần: Supabase → SQL Editor, lưu hai bí mật vào Vault như dòng đầu của `scripts/schedule-sync.sql` (cùng giá trị `PF_JOB_SECRET`), rồi chạy cả file. Kiểm `select * from cron.job_run_details order by start_time desc limit 5`: mỗi phút một dòng `succeeded`.
3. Ghi sổ vài đơn. Cột **Thiếu** của dòng đã ghi sổ hiện "Đang đồng bộ…" rồi link **Label trên Drive**. Trong thư mục label (Cài đặt → thư mục Drive label) có thư mục `dd/mm/yyyy` chứa `<buyer>_<tracking>.pdf` (bản 4×6) và `dd/mm/yyyy/goc/` chứa bản gốc cùng tên. Chạy lại không thêm file.
4. Dòng hiện "Cần đăng nhập lại: <tên>": refresh token của người ghi sổ hết hạn; người đó đăng nhập lại là đồng bộ chạy tiếp. "Lỗi đồng bộ: …": thường là người ghi sổ chưa có quyền sửa thư mục label; app tự thử lại, quá 8 lần thì dừng.

### Đối chiếu sheet Team (story 3.4)

1. Chạy `npm run db:migrate` (migration `0007_reconcile` thêm cột `read_back`, `missing_at`, `reconciled_at` của `sheet_row_links` và bảng `reconcile_runs`).
2. Chạy lại cả file `scripts/schedule-sync.sql` trong Supabase → SQL Editor: thêm lịch `pf-reconcile` gọi `/api/jobs/reconcile` mỗi 5 phút (`*/5 * * * *`), cùng khoá bí mật với `pf-sync`. Kiểm `select jobname, schedule from cron.job`: có `pf-sync` và `pf-reconcile`.
3. Lần đối chiếu đầu của mỗi dòng chỉ lưu giá trị đọc lại, không đổi gì trong app. Sau đó, trên bản sao sheet Team, sửa tay một ô Color: trong 5 phút dòng trong app có màu đó, nhật ký ghi ô đó (không có người, `via: sheet`), và lần đồng bộ sau không ghi đè ô.
4. Xoá một dòng sheet: dòng trong app hiện "Lệch: dòng sheet đã bị xoá", worker không thêm lại dòng.
5. Admin: Cài đặt → **Tình trạng đồng bộ** hiện việc lỗi kèm lý do, số dòng lệch, số ô lấy từ sheet hôm nay và 7 ngày, lô còn dòng chưa ghi sổ, lần đối chiếu gần nhất. Không ai còn token Google hợp lệ thì lần đối chiếu hiện "Cần đăng nhập lại…".

Tạo lại fixture label đã ẩn (khi cần thêm label thật cho test; kiểm mắt từng PNG trước khi commit):

```bash
npx tsx scripts/make-label-fixtures.mts ~/Documents/Fullfill/08-12-2026
```

## Chạy trên máy

Mở hai terminal. Terminal thứ nhất chạy API ở cổng 8787:

```bash
npm run dev:api
```

Terminal thứ hai chạy web ở <http://localhost:5173>:

```bash
npm run dev:web
```

Đặt `APP_URL=http://localhost:5173` trong `.env`.

Test không cần Supabase, vì chạy trên Postgres trong bộ nhớ (PGlite):

```bash
npm test
```

## Lưu ý

- Ở chế độ Testing, refresh token Google hết hạn sau 7 ngày. Ai nghỉ quá 7 ngày phải đăng nhập lại một lần.
- Supabase gói miễn phí tạm dừng project nếu 7 ngày không ai dùng; vào dashboard bấm **Restore** để chạy lại.
- Mọi bảng đã bật Row Level Security mà không có policy nào, nên khoá `anon` của Supabase không đọc được dữ liệu. Chỉ server (qua `DATABASE_URL`) đọc được.
