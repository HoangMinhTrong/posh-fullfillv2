---
title: 'Worker đồng bộ tải label lên Drive'
type: feature
ticket: '2'
created: '2026-12-08'
status: built
baseline_revision: 'c40bf5138bd56c4ce7cdd8a3d56b0e0b13b84722'
route: full
route_source: auto
risk: high
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - _bmad-output/initiative-posh-fulfill-v2/arch-spine-posh-fulfill-v2/arch-spine-posh-fulfill-v2.md
  - AGENTS.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E03-REQ-10, E03-REQ-11, E03-REQ-12, E03-REQ-13, E03-REQ-14, E03-REQ-15, E03-REQ-16, E03-REQ-30, INV-6, INV-11, OKR-4, OKR-6

**Problem:** Story 3.1 ghi sổ và để mỗi đơn một việc `sync_order` trong `outbox_jobs`, nhưng chưa có gì xử lý việc đó: label đã cắt chưa lên Drive, chưa có link cho cột Label của sheet (3.3).

**Approach:** Một hàm worker dùng chung: nhận việc `pending` đến hạn, gọi Drive bằng token của người ghi sổ, tải bản cắt vào thư mục `dd/mm/yyyy` (ngày lô) và bản gốc vào `goc/`, lưu id + link vào label, đánh dấu việc xong; lỗi thì hẹn thử lại. Chạy qua hai cửa: `/api/jobs/sync` (khoá bí mật, cho lịch mỗi phút) và `/api/rows/sync` (người đăng nhập, trình duyệt gọi ngay sau ghi sổ). Bảng dòng hiện trạng thái đồng bộ.

## Boundaries & Constraints

**Always:** AD-6 (gọi Google ở server, token của `outbox_jobs.created_by` = người ghi sổ), AD-7 (việc không bao giờ bị xoá khi lỗi), INV-11 (bản gốc lên `goc/`), INV-6 (ghi nhật ký khi label lên Drive). Hai worker chạy cùng lúc không xử lý trùng một việc. Một lần chạy dừng trước 45 giây (hàm Vercel tối đa 60). Không thêm dependency: Drive REST bằng `fetch` trong `apps/api/src/adapters/drive.ts`, theo mẫu `adapters/sheets.ts`. Không log token hay nội dung PDF.

**Never:** Không ghi sheet Team (story 3.3); việc xong sau bước Drive, 3.3 sẽ thêm bước sheet. Không xoá byte PDF trong Postgres. Không tạo thư mục gốc label (chỉ tạo thư mục ngày và `goc/` bên dưới `labelFolderId`). Không tự cài `pg_cron`: chỉ viết file SQL để người chạy một lần.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E03-REQ-13, 14 | Tải lần đầu | 1 việc pending, đơn buyer `anna`, tracking `9400…`, lô 08-12-2026 | Drive có `08/12/2026/anna_9400….pdf` (bản cắt) và `08/12/2026/goc/anna_9400….pdf`; label lưu id + link; việc `done`; 1 dòng nhật ký | — |
| E03-REQ-13 | Thư mục ngày đã có | Thư mục `08/12/2026` có sẵn | Dùng lại, không tạo thư mục thứ hai | — |
| E03-REQ-15 | Label đã có file Drive | `labels.drive_file_id` có giá trị | Không gọi tải lên; việc `done` | — |
| E03-REQ-15 | Lần trước tải xong nhưng chưa kịp lưu | File cùng tên đã có trong thư mục ngày | Dùng lại file đó, không tải lần hai | — |
| E03-REQ-10 | Hai worker cùng lúc | 2 lần chạy song song, 1 việc | Việc được xử lý đúng 1 lần | — |
| E03-REQ-10 | Khoá bí mật sai | `/api/jobs/sync` thiếu hoặc sai `Authorization: Bearer` | Không xử lý gì | 401 |
| E03-REQ-11, 12 | Token người ghi sổ hết hạn | Google `invalid_grant`, hoặc người đó chưa có token | Việc vẫn `pending`, `last_error_code = relogin`, không tăng `attempts`, hẹn 15 phút | Dòng hiện "Cần đăng nhập lại: <tên người ghi sổ>" |
| E03-REQ-12 | Người đó đăng nhập lại | Việc đang chờ vì `relogin` | Việc của người đó đến hạn ngay | — |
| E03-REQ-16 | Google lỗi tạm / không có quyền thư mục | 5xx, 429, 403, 404 thư mục gốc | `attempts + 1`, lỗi tiếng Việt lưu `last_error`, hẹn thử lại `min(2^attempts, 60)` phút; sau 8 lần → `failed` | Dòng hiện "Lỗi đồng bộ: <lý do>" |
| E03-REQ-16 | Trạng thái dòng | Dòng đã ghi sổ | `GET /api/imports` trả `sync`: chờ / xong (link Drive) / lỗi + lý do / cần đăng nhập lại | — |
| E03-REQ-10 | Ghi sổ xong | Người bấm Ghi sổ | Trình duyệt gọi `/api/rows/sync` tới khi hết việc của người đó còn hạn | Lỗi mạng không chặn; lịch mỗi phút làm tiếp |

</frozen-after-approval>

## Code Map

- `apps/api/src/adapters/sheets.ts` -- mẫu adapter: `fetch`, lớp lỗi có `reason`, đổi refresh → access token qua `GoogleOAuth`. Drive làm giống.
- `apps/api/src/auth/google.ts` -- `GoogleAuthError` (invalid_grant), `accessToken()`; scope đã có `drive`.
- `apps/api/src/auth/crypto.ts` -- `decrypt` refresh token, `safeEqual` so khoá bí mật.
- `apps/api/src/routes/auth.ts` (callback, đoạn lưu `googleTokens`) -- thêm: đặt `next_attempt_at = now()` cho việc `relogin` của người vừa đăng nhập.
- `apps/api/src/routes/labels.ts` -- `labelByOrder`, `labelsOfOrders` (một label mỗi đơn, có `cropped`/`original` byte cần đọc riêng).
- `apps/api/src/routes/rows.ts` -- route ghi sổ tạo việc `OUTBOX_SYNC`; thêm `POST /sync`.
- `apps/api/src/routes/imports.ts` `readWindow` -- thêm `sync` cho dòng đã ghi sổ.
- `apps/api/src/routes/settings.ts` -- `readSetting('general')` → `labelFolderId`.
- `apps/api/src/env.ts`, `server.ts`, `app.ts` -- `Deps` thêm `drive`; `AppConfig.jobSecret` từ `PF_JOB_SECRET` (bắt buộc); route `/api/jobs` không qua `guard`.
- `apps/api/test/helpers.ts` -- `fakeGoogle`, `fakeSheets`: thêm `fakeDrive` (thư mục + file trong bộ nhớ, `failNext`).
- `packages/db/src/schema.ts` -- `outboxJobs` thêm `next_attempt_at`, `locked_until`, `last_error_code`, `updated_at`; `labels` thêm `drive_file_id`, `drive_link`, `drive_original_id`. Migration 0005.
- `scripts/push-env.sh` -- thêm `PF_JOB_SECRET` vào danh sách biến đẩy lên Vercel.

## Tasks & Acceptance

**Execution:**
- [x] `packages/db/src/schema.ts` -- thêm cột như Code Map; `npm run db:generate` ra 0005.
- [x] `apps/api/src/adapters/drive.ts` -- `DriveClient`: `ensureFolder(token, parentId, name)`, `findFile(token, folderId, name)`, `uploadPdf(token, folderId, name, bytes)` → `{ id, link }`; lỗi `DriveError` với reason `relogin | no_access | not_found | unavailable`. Escape `'` và `\` trong truy vấn `q`.
- [x] `packages/core/src/ledger/sync.ts` -- hàm thuần: `driveFileName(buyer, tracking)` (bỏ ký tự cấm `/\:*?"<>|`, rỗng → `label`), `dayFolder(batchDate)` → `dd/mm/yyyy`, `nextAttempt(attempts, reason)` (relogin 15 phút, còn lại `min(2^n, 60)` phút, `failed` sau 8). Test trong `sync.test.ts`.
- [x] `apps/api/src/jobs/sync.ts` -- `runSync(deps, { userId?, deadline })`: nhận việc bằng `update … set locked_until = now()+2 min where id in (select … for update skip locked limit 5) returning`; mỗi việc: đọc label + lô + buyer, token người ghi sổ, tạo thư mục, tìm-hoặc-tải 2 file, lưu label + nhật ký, việc `done`; lỗi → `nextAttempt`. Trả `{ done, failed, pending }`.
- [x] `apps/api/src/routes/jobs.ts` + `app.ts` -- `POST /api/jobs/sync` kiểm `Bearer PF_JOB_SECRET` bằng `safeEqual`; `POST /api/rows/sync` (guard fulfill) chạy `runSync` cho việc của chính người gọi.
- [x] `apps/api/src/routes/auth.ts` -- đăng nhập lưu token mới → việc `relogin` của người đó đến hạn ngay.
- [x] `apps/api/src/routes/imports.ts` -- `sync` cho dòng đã ghi sổ: `{ state: 'pending'|'done'|'failed'|'relogin', error, driveLink, ledgeredBy }`.
- [x] `apps/api/test/sync.test.ts` + `helpers.ts` -- test mọi hàng I/O Matrix với `fakeDrive`, cả 2 lần chạy song song.
- [x] `apps/web/src/api.ts`, `ImportPage.tsx` -- sau ghi sổ gọi `/api/rows/sync` lặp tới khi `pending = 0` hoặc lỗi, rồi tải lại bảng; cột trạng thái đồng bộ trên dòng đã ghi sổ (link Drive khi xong).
- [x] `scripts/schedule-sync.sql`, `scripts/push-env.sh` -- SQL `pg_cron` + `pg_net` gọi `/api/jobs/sync` mỗi phút với khoá lấy từ Supabase Vault (không ghi khoá vào file); thêm `PF_JOB_SECRET`.

**Acceptance Criteria:**
- E03-REQ-30: WHEN chạy `npm test`, bộ test shall kiểm tải lên, không tải trùng, khoá bí mật, cần đăng nhập lại, thử lại và hai worker song song với Drive giả, và đều xanh.
- E03-REQ-14, INV-11: WHEN một việc xong, Drive shall có cả bản cắt và bản gốc của label.
- WHEN thiếu `PF_JOB_SECRET`, the API shall không khởi động (như các biến bắt buộc khác).

## Implementation Notes

- Migration đặt tên `0005_label_drive_sync`. `DriveClient` nhận access token: worker đổi refresh token một lần mỗi việc (`google.accessToken`), `invalid_grant` → `relogin`; Drive 401 → `relogin`, 403 `rateLimitExceeded` → `unavailable`.
- Thư mục ngày là một thư mục tên `dd/mm/yyyy`. `ensureFolder` tạo xong thì liệt kê lại và dùng thư mục cũ nhất (theo `createdTime`): hai worker cùng tạo vẫn dùng chung một thư mục (có thể để lại một thư mục rỗng).
- `findFile` chỉ dùng lại file cùng tên và cùng MD5: label sửa (PDF mới, cùng tên) được tải bản mới; bản cũ vẫn nằm trên Drive.
- Label đổi PDF/tracking/đơn → xoá `drive_*` và mở lại việc `sync_order` (trong `routes/labels.ts`). Ghi kết quả việc chỉ khi còn giữ đúng `locked_until`; lời gọi Google bị huỷ lúc `deadline + 10 s`.
- Thư mục ngày lấy theo lô của label. Trạng thái đồng bộ hiện trong cột **Thiếu** (cột trạng thái) của dòng đã ghi sổ, không thêm cột mới. `pending` kèm `error` = lỗi tạm đang chờ thử lại.

## Plan Change Log

## Review Triage Log

### Pass 1 (quick) — high 0, medium 4, low 3, false 0, maybe-false 0, deferred 1

| # | Finding | Verdict | Route | Evidence / action |
|---|---------|---------|-------|-------------------|
| 1 | Label đổi PDF/tracking/đơn sau khi lên Drive: `drive_*` cũ giữ lại, việc vẫn `done` | medium | patch | Upsert và PATCH trong `labels.ts` không đụng `drive_*`; `syncJob` trả sớm khi có `driveFileId`. Xoá `drive_*` + mở lại việc. |
| 2 | Hạn 45 giây chỉ kiểm trước mỗi việc; `fetch` Drive không có timeout | medium | patch | `adapters/drive.ts` không có signal; job kẹt không bao giờ `failed`. Thêm AbortSignal theo hạn. |
| 3 | Ghi kết quả việc theo `id`, không kiểm còn giữ khoá | medium | patch | Worker hết khoá có thể ghi đè. Điều kiện `locked_until` = giá trị đã nhận. |
| 4 | Lỗi "đơn không có label" hiện như lỗi thư mục Drive; lỗi lạ hiện như lỗi Google | low | patch | `SYNC_ERROR_TEXT.not_found` nói về thư mục. Thêm lý do `label_missing`, `internal`. |
| 5 | Test song song không kiểm `skip locked` (PGlite một kết nối) | low | defer | `testing.ts` một PGlite. Ghi vào deferred-work. |
| 6 | Nhánh trả việc khi hết giờ giữa lô không có test | low | patch | Thêm test. |
| 7 | Bảng kẹt "Đang đồng bộ…"; drain chạy cả khi ghi sổ 0 đơn | low | patch | `pending` không đếm việc đang bị cron giữ. Refetch 15 giây khi còn dòng chờ. |
| 8 | Khoá advisory giữ transaction (kết nối duy nhất, pool max 1) suốt lời gọi Drive | medium | patch | `client.ts` max 1. Bỏ khoá; `ensureFolder` chọn thư mục cũ nhất. |

## Design Notes

- Một việc = một đơn = một label (bundle dùng chung label). Việc xong khi label lên Drive; 3.3 sẽ thêm bước sheet sau bước Drive trong cùng `runSync`.
- Nhận việc bằng `locked_until` thay vì giữ transaction suốt lúc gọi Google: không giữ kết nối DB 45 giây, worker chết thì 2 phút sau việc tự mở lại.
- Tìm file theo tên trước khi tải (E03-REQ-15) che trường hợp tải xong mà chưa kịp lưu id.
- `relogin` không tăng `attempts`: chờ người đăng nhập lại không làm việc `failed`.

## Verification

**Commands:**
- `npm run db:generate` -- expected: thêm đúng migration 0005.
- `npx vitest run packages/core/src/ledger apps/api/test/sync.test.ts apps/api/test/rows.test.ts` -- expected: xanh.
- `npm test && npm run typecheck && npm run build` -- expected: xanh.

**Manual checks (if no CLI):**
- HITL: trên bản deploy với `PF_JOB_SECRET` và lịch đã cài, ghi sổ 5 đơn thật: thư mục label trên Drive có 5 bản cắt trong `dd/mm/yyyy` và 5 bản gốc trong `goc/`; chạy lại không thêm file.
