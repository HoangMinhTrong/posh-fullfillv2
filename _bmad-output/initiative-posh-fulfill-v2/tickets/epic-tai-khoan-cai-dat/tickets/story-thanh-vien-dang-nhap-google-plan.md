---
title: 'Thành viên đăng nhập bằng Google trên app đã deploy'
type: feature
ticket: 1
created: '2026-12-08'
status: built
baseline_revision: '2120c38'
route: full
route_source: auto
risk: high
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E05-REQ-01, E05-REQ-02, E05-REQ-03, E05-REQ-04, E05-REQ-05, E05-REQ-06, E05-REQ-07, E05-REQ-08, E05-REQ-09, E05-REQ-10, E05-REQ-11, E05-REQ-17, INV-6, INV-10, OKR-6

**Problem:** Repo v2 chưa có code. App cũ dùng một mật khẩu chung và lưu token Google trong localStorage, nên không biết ai làm gì và không cấp quyền theo người.

**Approach:** Dựng khung monorepo theo kiến trúc (`apps/web`, `apps/api`, `packages/core`, `packages/db`). Server chạy luồng OAuth authorization code với OAuth client `posh-fulfill`, mã hoá và lưu refresh token, rồi cấp cookie phiên. Quyền được kiểm ở mỗi lệnh API theo bảng Người dùng. Admin có trang quản lý người dùng, mỗi thay đổi ghi nhật ký. Cuối cùng deploy lên Vercel + Supabase gói miễn phí.

## Boundaries & Constraints

**Always:**
- INV-6: mọi lệnh ghi lưu `user_id` người làm và thời điểm. Thay đổi người dùng ghi vào `audit_log` (người làm, lúc nào, trường, giá trị cũ, giá trị mới) trong cùng transaction.
- INV-10: lệnh admin chỉ cho vai trò admin chưa bị khoá. Quyết định phân quyền là hàm thuần trong `packages/core` và có test.
- Refresh token chỉ nằm trong DB, mã hoá AES-256-GCM. Không response hay log nào chứa token.
- Mỗi request kiểm trạng thái khoá từ DB, nên khoá có hiệu lực ngay lần gọi kế tiếp.
- Lỗi API theo dạng `{error:{code,message}}`, `message` tiếng Việt. Mọi input được kiểm bằng Zod.

**Never:**
- Không dùng Supabase Auth hay GIS token client ở trình duyệt. Trình duyệt không gọi Google API.
- Không sửa OAuth client hay Test users hiện có, chỉ thêm redirect URI. App cũ vẫn chạy song song.
- Cài đặt chung, giá vốn, Ánh xạ cột thuộc story 5.2, không làm ở đây. Không làm màn hình nạp đơn (E01).
- Không gọi Sheets hay Drive ở story này. Chỉ xin quyền và lưu token.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E05-REQ-01 | Bấm đăng nhập | Chưa có cookie | Chuyển sang Google với scope `openid email profile drive spreadsheets`, `access_type=offline`, `prompt=consent`, có `state` | — |
| E05-REQ-02 | Google trả lỗi | Callback có `error` hoặc state sai | Về trang đăng nhập, hiện "Nhờ admin thêm email của bạn vào Test users" | Không tạo người dùng |
| E05-REQ-03 | Email mới | Email chưa có trong bảng | Tạo Người dùng, vai trò `fulfill`, tên = tên Google | — |
| E05-REQ-04 | Admin đầu tiên | Email khớp `PF_ADMIN_EMAIL` (không phân biệt hoa thường) | Vai trò `admin` | — |
| E05-REQ-05/06 | Đăng nhập hai lần | Đã có token cũ | Đúng một dòng `google_tokens` cho người đó, là token mới, đã mã hoá | Google không trả refresh token: giữ token cũ |
| E05-REQ-07 | Không có phiên | Không cookie, hoặc cookie sai chữ ký hay hết hạn | 401 `UNAUTHENTICATED` | — |
| E05-REQ-08 | Người bị khoá | `locked=true`, gọi bất kỳ API nào | 403 `LOCKED` | — |
| E05-REQ-09 | Không phải admin | Vai trò `fulfill` hoặc `designer` gọi `/api/admin/*` | 403 `FORBIDDEN` | — |
| E05-REQ-10 | Admin sửa | Đổi vai trò, tên hiển thị, khoá | 200, lưu giá trị mới | Zod sai: 400 |
| E05-REQ-10 | Admin cuối cùng | Thay đổi làm số admin chưa khoá về 0 (bỏ vai trò hoặc khoá) | 409 `LAST_ADMIN`, dữ liệu giữ nguyên | — |
| E05-REQ-11 | Nhật ký | Admin khoá một người | `audit_log` có actor, `at`, field `locked`, old `false`, new `true` | — |

</frozen-after-approval>

## Code Map

- Repo hiện chỉ có `_bmad*` và `.claude`. Mọi file dưới đây đều mới.
- `~/Documents/Build Tool/posh-fulfill/app/middleware.ts`: làm mẫu cho giao diện trang đăng nhập (thẻ giữa màn, gradient `#5b4cf0`→`#8b5cf6`, font Be Vietnam Pro, logo SVG) và cho HMAC cookie. Chỉ đọc để lấy mẫu, không chép luồng mật khẩu.
- `~/Documents/Build Tool/posh-fulfill/app/src/google.ts:6`: scope cũ là `drive spreadsheets`, giữ y như vậy (E03 cần ghi vào thư mục Drive có sẵn).
- `~/Documents/Build Tool/posh-fulfill/app/package.json`: chỉ tham khảo phiên bản (React 19.3, Vite 8.4, TS 7.0). Máy có Node 24.22 và npm. Không có pnpm, supabase CLI hay vercel CLI.

## Tasks & Acceptance

**Execution:**
- [x] `package.json`, `tsconfig.base.json`, `.gitignore`, `.env.example`: npm workspaces cho `apps/*` và `packages/*`; script `test`, `typecheck`, `build`, `db:generate`, `db:migrate`.
- [x] `packages/core/src/auth/policy.ts` + `policy.test.ts`: hàm thuần `roleOnLogin`, `authorize(user, need)` (trả 401/403 theo vai trò và trạng thái khoá) và `checkUserPatch(actor, target, patch, activeAdminCount)` (trả lỗi `LAST_ADMIN`).
- [x] `packages/db/src/schema.ts`, `client.ts`, `drizzle.config.ts`, `migrations/`:
  - Bảng `users`: id uuid v7, email unique (chữ thường), display_name, role enum `admin|fulfill|designer`, locked, created_at, last_login_at.
  - Bảng `google_tokens`: user_id là PK, refresh_token_enc, scope, updated_at.
  - Bảng `audit_log`: id, actor_id, entity, entity_id, field, old_value jsonb, new_value jsonb, at.
- [x] `apps/api/src/app.ts`: hàm `createApp(deps)` dựng app Hono, nhận `db`, `google`, `env` qua tham số để test được.
- [x] `apps/api/src/auth/{google,session,crypto}.ts`:
  - `google.ts`: tạo URL OAuth, đổi code lấy token, đọc id_token bằng `fetch`.
  - `session.ts`: cookie `pf_session` (HMAC, httpOnly, Secure, SameSite=Lax, 30 ngày), cookie state.
  - `crypto.ts`: AES-256-GCM với khoá `PF_TOKEN_KEY`.
- [x] `apps/api/src/routes/{auth,me,admin}.ts`:
  - `GET /api/auth/google`, `GET /api/auth/google/callback`, `POST /api/auth/logout`.
  - `GET /api/me`.
  - `GET /api/admin/users`, `PATCH /api/admin/users/:id` (transaction gồm đổi dữ liệu và ghi `audit_log`).
  - Middleware `requireUser` và `requireAdmin` gọi `core/auth/policy`.
- [x] `apps/api/test/*.test.ts`: test tích hợp chạy Hono `app.request` trên PGlite (Postgres trong bộ nhớ), Google giả. Phủ mọi dòng của I/O Matrix.
- [x] `api/[[...route]].ts`, `vercel.json`: entry Vercel bọc `createApp` bằng `hono/vercel`. Build `apps/web` ra `apps/web/dist`. Mọi đường dẫn không phải `/api` rewrite về SPA.
- [x] `apps/web/`: Vite + React + TanStack Query.
  - Trang đăng nhập theo mẫu app cũ, nút "Đăng nhập bằng Google".
  - Hiện lỗi khi URL có `?error=`. Luôn hiện dòng gợi ý nhờ admin thêm email vào Test users.
  - Khung app: tên, vai trò, đăng xuất. Màn hình báo bị khoá khi API trả 403 `LOCKED`.
  - Trang "Người dùng" chỉ admin thấy: bảng email, tên sửa được, chọn vai trò, nút khoá/mở.
- [x] `docs/setup.md`: các bước người làm. Tạo project Supabase và lấy `DATABASE_URL` (pooler). Thêm redirect URI `<APP_URL>/api/auth/google/callback` vào OAuth client. Lấy client secret. Đặt env trên Vercel. Chạy `npm run db:migrate`. Deploy.

**Acceptance Criteria:**
- E05-REQ-05: Không response API nào chứa trường refresh token. Test quét body của `/api/me` và `/api/admin/users`.
- E05-REQ-08: WHEN admin khoá một người, request kế tiếp của người đó phải nhận 403, không phải chờ cookie hết hạn.
- E05-REQ-17 (OKR-6): `npm test` phải chạy xanh test 401, 403 (bị khoá, không phải admin) và admin cuối cùng, ở cả `core` và API.
- WHEN admin mở trang Người dùng trên bản deploy, app phải hiện mọi Người dùng với vai trò và trạng thái khoá.

## Implementation Notes

- Làm trực tiếp trong phiên, không qua subagent: môi trường chỉ mở subagent khi người dùng yêu cầu.
- Lệch plan về entry Vercel: thay vì file `api/[[...route]].ts`, dùng Build Output API v3. `scripts/build-vercel.mjs` đóng gói `apps/api/src/vercel.ts` bằng esbuild thành `.vercel/output/functions/api.func/index.mjs` (Node 24), SPA đặt ở `static/`, `config.json` rewrite `/api/*` về hàm và mọi đường dẫn khác về `index.html`. Lý do: hàm Vercel không tự biên dịch được các gói workspace viết bằng TS. Đã smoke-test bản bundle bằng Node (health 200, me 401, 404 JSON, auth 302).
- DB driver là `pg` (node-postgres), không dùng `postgres` 4.x mới ra major. Pool `max: 1` qua transaction pooler.
- Thêm `enableRLS()` cho cả ba bảng (không policy), để khoá `anon` của Supabase Data API không đọc được `users` hay `google_tokens`.
- Người bị khoá vẫn đăng nhập qua Google được, nhưng server không lưu refresh token của họ và mọi API trả 403 `LOCKED`.
- Lần tạo người dùng và lần nâng lên admin qua `PF_ADMIN_EMAIL` cũng ghi `audit_log` (actor = chính người đó).
- File chính: `packages/core/src/auth/policy.ts`, `packages/db/src/schema.ts`, `packages/db/migrations/0000_users_auth.sql`, `apps/api/src/{app,env,errors,server,dev,vercel}.ts`, `apps/api/src/auth/*`, `apps/api/src/routes/*`, `apps/web/src/*`, `scripts/build-vercel.mjs`, `docs/setup.md`.
- `checkUserPatch(target, patch, activeAdminCount)` không nhận `actor`: quy tắc LAST_ADMIN không cần, YAGNI.
- Sau review: `npm run typecheck` sạch; `npm test` 44/44 xanh; build ra `.vercel/output`.
- Kiểm lần đầu: `npm run typecheck` sạch; `npm test` 43/43 xanh (core 12, API 31); `npm run build` ra `.vercel/output`.

## Plan Change Log

## Review Triage Log

**Lượt 1 (lens quick):** high 0 · medium 2 · low 3 · false 5 · maybe-false 0. Không có intent_gap hay bad_plan. Sửa 4 nhóm (patch), hoãn 1 (defer), bác 6.

| # | Phát hiện | Verdict | Route | Bằng chứng / việc đã làm |
|---|---|---|---|---|
| 1 | `onError` log `err.message`; lỗi Drizzle chứa SQL và params (email, token mã hoá) | medium | patch | `drizzle-orm/errors.js:12` dựng message `Failed query … params`. Giờ chỉ log `err.name`, `pg_code`, `path`, `user_id` |
| 2 | Callback lỗi DB → trang JSON thô | medium | patch | Lỗi transaction rơi vào `onError`. Bọc try/catch, redirect `/login?error=server`, log không chi tiết. Có test mới (drop bảng, kiểm log không chứa email/token) |
| 3 | Hai lần đăng nhập đầu cùng lúc → lỗi unique | low | reject | Hiếm (bấm hai lần ở màn consent Google). Sau sửa #2, lần thua chỉ được đưa về trang đăng nhập, bấm lại là vào. Sửa triệt để phải thêm nhánh |
| 4 | `checkUserPatch` không có tham số `actor` như plan | false | reject | Quy tắc LAST_ADMIN không cần actor. Hành vi khớp dòng E05-REQ-10 của ma trận và có test. Ghi vào Implementation Notes |
| 5 | Ô tên giữ giá trị chưa lưu khi lưu lỗi; không khoá khi đang lưu | low | patch | `useState` chỉ lấy giá trị đầu. Thêm key theo `displayName` và số lần lỗi; thêm `disabled={busy}` cho ô tên |
| 6 | Màn hình bị khoá chỉ hiện khi `/api/me` lỗi | false | reject | PATCH nào cũng gọi `invalidateQueries(['me'])` trong `onSettled`, nên `me` trả 403 LOCKED và màn hình bị khoá hiện ngay sau đó. Ca kiểm của story là tải lại trang |
| 7 | `rejectUnauthorized: false` khi nối Supabase | medium | defer | Có thật. Muốn kiểm chứng chỉ thì phải tải CA gốc của Supabase vào repo hoặc biến môi trường; việc này vượt mức sửa nhỏ |
| 8 | `MIGRATIONS_DIR` dùng `.pathname` nên hỏng khi đường dẫn có dấu cách | low | patch | Đổi sang `fileURLToPath` |
| 9 | `/logout` POST không chống CSRF | low | reject | Hậu quả chỉ là bị đăng xuất. Thêm kiểm Origin là thêm nhánh, mà khó gặp ngoài thực tế |
| 10 | `PF_ADMIN_EMAIL` được nâng lại admin mỗi lần đăng nhập | false | reject | Đây là quyết định thiết kế đã duyệt (Design Notes), có ghi nhật ký |
| 11 | Redirect URI localhost trong docs | false | reject | Reviewer tự kết luận không có lỗi |

## Design Notes

- **Tự làm luồng OAuth, không dùng Supabase Auth:** Supabase Auth trả `provider_refresh_token` về trình duyệt. Như vậy trái E05-REQ-05 và AD-6. Luồng authorization code trên server giữ token ở server. Supabase chỉ dùng làm Postgres. Đây là chỗ lệch nhỏ so với dòng "Supabase JS (Auth)" trong Stack của kiến trúc.
- **Phiên không lưu DB:** cookie ký HMAC mang `uid` và `exp`. Mỗi request vẫn đọc dòng `users` để kiểm khoá và vai trò, nên không cần bảng sessions.
- **Luôn xin `prompt=consent`:** để Google luôn trả refresh token mới ở mỗi lần đăng nhập (E05-REQ-06). Ghi đè token bằng upsert trên khoá chính `user_id`.
- **Giới hạn của E05-REQ-02:** email ngoài Test users bị Google chặn ngay trên trang Google ("Access blocked", lỗi 403) và thường không quay về app. Vì vậy trang đăng nhập luôn hiện dòng gợi ý. Thông báo lỗi chỉ hiện khi Google redirect về với `error`.
- **`PF_ADMIN_EMAIL` nâng lên admin ở mỗi lần đăng nhập**, để người này không bao giờ tự khoá mình khỏi app.
- **Kiểm trên Postgres thật bằng PGlite:** test tích hợp chạy không cần Supabase, migration Drizzle áp thẳng lên PGlite.

## Verification

**Commands:**
- `npm install && npm run typecheck` -- expected: không lỗi
- `npm test` -- expected: test `packages/core` và `apps/api` xanh, gồm các ca 401, 403, LAST_ADMIN, token
- `npm run build` -- expected: có `apps/web/dist`, entry API biên dịch được

**Manual checks (if no CLI):**
- Sau khi bạn làm xong `docs/setup.md`, trên bản deploy Vercel:
  1. Admin đăng nhập và thấy trang Người dùng.
  2. Một thành viên đăng nhập và có vai trò fulfill.
  3. Admin khoá thành viên đó.
  4. Thành viên tải lại trang và thấy màn hình bị khoá.
