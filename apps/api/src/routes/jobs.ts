// Cửa cho lịch chạy (pg_cron + pg_net, AD-7, AD-9): khoá bí mật `PF_JOB_SECRET`, không cần phiên đăng nhập.
// `/sync` mỗi phút (outbox), `/reconcile` mỗi 5 phút (đối chiếu sheet Team).
import { Hono, type Context } from 'hono'
import { safeEqual } from '../auth/crypto.ts'
import type { AppEnv, Deps } from '../env.ts'
import { fail, log } from '../errors.ts'
import { runReconcile } from '../jobs/reconcile.ts'
import { SYNC_BUDGET_MS, runSync } from '../jobs/sync.ts'

export function jobRoutes(deps: Deps) {
  const authorized = (c: Context) => safeEqual(c.req.header('authorization') ?? '', `Bearer ${deps.config.jobSecret}`)
  return new Hono<AppEnv>()
    .post('/sync', async (c) => {
      if (!authorized(c)) return fail(c, 401, 'UNAUTHORIZED', 'Sai khoá bí mật.')
      const result = await runSync(deps, { deadline: Date.now() + SYNC_BUDGET_MS })
      log('jobs.sync', { ...result })
      return c.json(result)
    })
    .post('/reconcile', async (c) => {
      if (!authorized(c)) return fail(c, 401, 'UNAUTHORIZED', 'Sai khoá bí mật.')
      return c.json(await runReconcile(deps, { deadline: Date.now() + SYNC_BUDGET_MS }))
    })
}
