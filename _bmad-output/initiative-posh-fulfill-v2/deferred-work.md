# Deferred work

- source_plan: `_bmad-output/initiative-posh-fulfill-v2/tickets/epic-tai-khoan-cai-dat/tickets/story-thanh-vien-dang-nhap-google-plan.md`
  summary: Kết nối Postgres Supabase tắt kiểm chứng chỉ TLS (`rejectUnauthorized: false` trong `packages/db/src/client.ts` và `migrate.ts`); nên nạp CA gốc của Supabase và bật kiểm.
  evidence: Code đặt `ssl: { rejectUnauthorized: false }` cho mọi URL không chứa "localhost". Kết nối có mã hoá nhưng không kiểm danh tính máy chủ. Sửa cần CA của Supabase (Dashboard → Database → SSL) và chỗ đặt nó (file hoặc biến môi trường).
