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

Chạy hai lần. Lần đầu lấy `PF_SESSION_SECRET`, lần sau lấy `PF_TOKEN_KEY`. Giữ `PF_TOKEN_KEY` cố định: đổi khoá này thì mọi refresh token đã lưu không đọc được, cả team phải đăng nhập lại.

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
