// Cửa cho lịch chạy (pg_cron + pg_net gọi mỗi phút, AD-7): khoá bí mật `PF_JOB_SECRET`, không cần phiên đăng nhập.
import { Hono } from 'hono'
import { safeEqual } from '../auth/crypto.ts'
import type { AppEnv, Deps } from '../env.ts'
import { fail, log } from '../errors.ts'
import { SYNC_BUDGET_MS, runSync } from '../jobs/sync.ts'

export function jobRoutes(deps: Deps) {
  return new Hono<AppEnv>().post('/sync', async (c) => {
    if (!safeEqual(c.req.header('authorization') ?? '', `Bearer ${deps.config.jobSecret}`)) return fail(c, 401, 'UNAUTHORIZED', 'Sai khoá bí mật.')
    const result = await runSync(deps, { deadline: Date.now() + SYNC_BUDGET_MS })
    log('jobs.sync', { ...result })
    return c.json(result)
  })
}
