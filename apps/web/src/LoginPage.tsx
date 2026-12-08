export const TEST_USERS_HINT = 'Nhờ admin thêm email của bạn vào Test users'

const ERRORS: Record<string, string> = {
  access_denied: `Google không cho đăng nhập. ${TEST_USERS_HINT}.`,
  state: 'Phiên đăng nhập đã hết hạn. Bấm đăng nhập lại.',
  google: 'Không nói chuyện được với Google. Thử lại sau ít phút.',
  server: 'Máy chủ lỗi khi lưu đăng nhập. Thử lại sau ít phút.',
}

export function LoginPage() {
  const error = new URLSearchParams(location.search).get('error')
  return (
    <main className="desk">
      <section className="stock signin" aria-labelledby="signin-title">
        <span className="signin__mark">Posh Fulfill</span>
        <h1 id="signin-title">Vào sổ fulfill của team</h1>
        <p className="signin__lede">Đăng nhập bằng tài khoản Google của bạn.</p>
        {error && (
          <p className="notice signin__error" role="alert">
            {ERRORS[error] ?? `${TEST_USERS_HINT}.`}
          </p>
        )}
        <a className="btn btn--ink signin__action" href="/api/auth/google">
          Đăng nhập bằng Google
        </a>
        <div className="signin__note">
          <p>App sẽ xin quyền Google Drive và Google Sheets để lưu label và ghi sheet Team.</p>
          <p>Nếu Google báo “Access blocked” hoặc lỗi 403: {TEST_USERS_HINT}.</p>
        </div>
      </section>
    </main>
  )
}
