#!/usr/bin/env bash
# Đẩy biến trong .env lên Vercel (Production) rồi deploy lại. Chạy: bash scripts/push-env.sh
set -euo pipefail
cd "$(dirname "$0")/.."
keys=(DATABASE_URL GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET PF_ADMIN_EMAIL APP_URL PF_SESSION_SECRET PF_TOKEN_KEY PF_JOB_SECRET)
for k in "${keys[@]}"; do
  v=$(grep -E "^${k}=" .env | head -1 | cut -d= -f2-)
  if [ -z "$v" ]; then echo "Thiếu $k trong .env"; exit 1; fi
done
for k in "${keys[@]}"; do
  v=$(grep -E "^${k}=" .env | head -1 | cut -d= -f2-)
  vercel env rm "$k" production --yes >/dev/null 2>&1 || true
  printf '%s' "$v" | vercel env add "$k" production >/dev/null
  echo "✓ $k"
done
vercel deploy --prod --yes >/dev/null
echo "Đã deploy lại: $(grep -E '^APP_URL=' .env | cut -d= -f2-)"
