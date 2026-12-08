// Entry hàm Vercel (Node). scripts/build-vercel.mjs đóng gói file này.
import { getRequestListener } from '@hono/node-server'
import { createServerApp } from './server.ts'

export default getRequestListener(createServerApp().fetch)
