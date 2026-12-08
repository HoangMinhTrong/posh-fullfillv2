-- Lịch gọi worker đồng bộ mỗi phút (AD-7, story 3.2). Chạy MỘT lần trong Supabase → SQL Editor.
-- Khoá bí mật và địa chỉ app nằm trong Supabase Vault, không ghi vào file này.
--
-- Trước khi chạy, lưu hai bí mật (thay giá trị trong <>; chạy riêng, không commit):
--   select vault.create_secret('<giá trị PF_JOB_SECRET>', 'pf_job_secret');
--   select vault.create_secret('https://posh-fulfill-v2.vercel.app', 'pf_app_url');
-- Đổi khoá sau này: select vault.update_secret((select id from vault.secrets where name = 'pf_job_secret'), '<khoá mới>');

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Chạy lại file này không tạo lịch thứ hai.
select cron.unschedule('pf-sync') where exists (select 1 from cron.job where jobname = 'pf-sync');

select cron.schedule(
  'pf-sync',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'pf_app_url') || '/api/jobs/sync',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'pf_job_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);

-- Kiểm: select * from cron.job_run_details order by start_time desc limit 5;
--       select status_code, content from net._http_response order by created desc limit 5;
