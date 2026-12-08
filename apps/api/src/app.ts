import { Hono } from 'hono'
import { guard } from './auth/guard.ts'
import type { AppEnv, Deps } from './env.ts'
import { fail, log } from './errors.ts'
import { adminRoutes, publicUser } from './routes/admin.ts'
import { authRoutes } from './routes/auth.ts'
import { importRoutes } from './routes/imports.ts'
import { jobRoutes } from './routes/jobs.ts'
import { labelRoutes } from './routes/labels.ts'
import { rowRoutes } from './routes/rows.ts'
import { settingsRoutes } from './routes/settings.ts'

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>().basePath('/api')

  app.get('/health', (c) => c.json({ ok: true }))
  app.route('/auth', authRoutes(deps))
  // Lịch chạy (pg_cron): khoá bí mật thay cho phiên đăng nhập, kiểm trong route.
  app.route('/jobs', jobRoutes(deps))

  // Mọi route bên dưới cần phiên hợp lệ; /admin cần thêm vai trò admin.
  app.use('/me', guard(deps, 'user'))
  app.use('/admin/*', guard(deps, 'admin'))
  // Nạp đơn: admin và người làm fulfill; designer 403.
  app.use('/imports', guard(deps, 'fulfill'))
  app.use('/imports/*', guard(deps, 'fulfill'))
  // Label: gửi, sửa tracking, tải; admin và người làm fulfill; designer 403.
  app.use('/labels', guard(deps, 'fulfill'))
  app.use('/labels/*', guard(deps, 'fulfill'))
  // Sửa ô và ghi sổ dòng fulfill: admin và người làm fulfill; designer 403.
  app.use('/rows', guard(deps, 'fulfill'))
  app.use('/rows/*', guard(deps, 'fulfill'))
  app.get('/me', (c) => c.json({ user: publicUser(c.get('user')) }))
  app.route('/admin', adminRoutes(deps))
  app.route('/admin/settings', settingsRoutes(deps))
  app.route('/imports', importRoutes(deps))
  app.route('/labels', labelRoutes(deps))
  app.route('/rows', rowRoutes(deps))

  app.notFound((c) => fail(c, 404, 'NOT_FOUND', 'Không có đường dẫn này.'))
  app.onError((err, c) => {
    // Không log err.message: lỗi truy vấn của Drizzle chứa SQL và tham số (email, token mã hoá).
    const cause = (err as { cause?: { code?: string } }).cause
    log('api.error', { error: err.name, pg_code: cause?.code, path: c.req.path, user_id: c.get('user')?.id })
    return fail(c, 500, 'INTERNAL', 'Lỗi máy chủ. Thử lại sau.')
  })
  return app
}
