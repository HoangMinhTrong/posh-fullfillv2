// Chạy API trên máy: npm run dev:api (cổng 8787, Vite proxy /api về đây).
import { serve } from '@hono/node-server'
import { createServerApp } from './server.ts'

serve({ fetch: createServerApp().fetch, port: 8787 }, (i) => console.log(`API chạy ở http://localhost:${i.port}`))
