# Deferred work

- source_plan: `_bmad-output/initiative-posh-fulfill-v2/tickets/epic-tai-khoan-cai-dat/tickets/story-thanh-vien-dang-nhap-google-plan.md`
  summary: Kết nối Postgres Supabase tắt kiểm chứng chỉ TLS (`rejectUnauthorized: false` trong `packages/db/src/client.ts` và `migrate.ts`); nên nạp CA gốc của Supabase và bật kiểm.
  evidence: Code đặt `ssl: { rejectUnauthorized: false }` cho mọi URL không chứa "localhost". Kết nối có mã hoá nhưng không kiểm danh tính máy chủ. Sửa cần CA của Supabase (Dashboard → Database → SSL) và chỗ đặt nó (file hoặc biến môi trường).

- source_plan: `_bmad-output/initiative-posh-fulfill-v2/tickets/epic-ghi-so-dong-bo/tickets/story-tai-label-len-drive-plan.md`
  summary: Test "hai worker song song" của worker đồng bộ chạy trên PGlite (một kết nối) nên không kiểm `for update skip locked`; cần test với Postgres thật (hai kết nối).
  evidence: `packages/db/src/testing.ts` dùng một PGlite; hai câu claim không bao giờ chạy chồng nhau, test vẫn xanh nếu bỏ `skip locked`.
- source_plan: `_bmad-output/initiative-posh-fulfill-v2/tickets/epic-ghi-so-dong-bo/tickets/story-doi-chieu-sheet-team-plan.md`
  summary: Khi cùng một ô vừa sửa trong app (việc pending) vừa sửa trên sheet, worker ghi đè giá trị của người trên sheet và đối chiếu không phát hiện.
  evidence: reconcile bỏ đơn pending; sync.ts xoá khoá vừa ghi khỏi read_back nên lượt sau lấy giá trị worker làm mốc. INV-12 đòi sheet thắng; cách sửa: worker đọc ô hiện tại, so read_back trước khi ghi, ô khác thì bỏ ghi (thêm một lần đọc mỗi việc).
