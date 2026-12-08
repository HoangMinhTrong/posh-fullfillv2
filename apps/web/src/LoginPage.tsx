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
    <div className="center">
      <div className="card login">
        <img className="logo" src="/logo.svg" alt="" />
        <h1>Posh Fulfill</h1>
        <p className="muted">Đăng nhập bằng tài khoản Google của bạn</p>
        {error && <div className="err">{ERRORS[error] ?? `${TEST_USERS_HINT}.`}</div>}
        <a className="btn" href="/api/auth/google">
          Đăng nhập bằng Google
        </a>
        <p className="hint">
          App sẽ xin quyền Google Drive và Google Sheets để lưu label và ghi sheet Team.
          Nếu Google báo “Access blocked” hoặc lỗi 403: {TEST_USERS_HINT}.
        </p>
      </div>
    </div>
  )
}
