// OAuth Google (authorization code) chạy ở server. Trình duyệt không thấy token (AD-6).

export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/spreadsheets',
]

export interface GoogleIdentity {
  email: string
  emailVerified: boolean
  name: string
  /** Google có thể không trả refresh token; khi đó giữ token cũ. */
  refreshToken?: string
  scope: string
}

export interface GoogleOAuth {
  authUrl(state: string, redirectUri: string): string
  exchangeCode(code: string, redirectUri: string): Promise<GoogleIdentity>
}

export function googleOAuth(clientId: string, clientSecret: string): GoogleOAuth {
  return {
    authUrl(state, redirectUri) {
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: GOOGLE_SCOPES.join(' '),
        access_type: 'offline',
        prompt: 'consent', // luôn cấp refresh token mới (E05-REQ-06)
        include_granted_scopes: 'true',
        state,
      })
      return `https://accounts.google.com/o/oauth2/v2/auth?${q}`
    },
    async exchangeCode(code, redirectUri) {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      })
      if (!res.ok) throw new Error(`Google token endpoint ${res.status}`)
      const body = (await res.json()) as { id_token?: string; refresh_token?: string; scope?: string }
      if (!body.id_token) throw new Error('Google không trả id_token')
      // id_token nhận thẳng từ Google qua TLS nên không cần kiểm chữ ký (OIDC Core 3.1.3.7).
      const claims = JSON.parse(Buffer.from(body.id_token.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
        email?: string
        email_verified?: boolean
        name?: string
        aud?: string
      }
      if (claims.aud !== clientId || !claims.email) throw new Error('id_token không hợp lệ')
      return {
        email: claims.email,
        emailVerified: claims.email_verified === true,
        name: claims.name || claims.email,
        refreshToken: body.refresh_token,
        scope: body.scope ?? '',
      }
    },
  }
}
