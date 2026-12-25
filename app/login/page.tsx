import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { WOPAY_COOKIE_PATH } from '@/src/lib/base-path';
import { loadConfig } from '@/src/lib/config';
import { getDatabase } from '@/src/lib/db';
import { loginAdmin } from '@/src/services/admin-auth-service';

async function loginAction(formData: FormData) {
  'use server';
  const username = String(formData.get('username') ?? '');
  const password = String(formData.get('password') ?? '');
  const database = getDatabase();
  const config = loadConfig();
  const token = loginAdmin(database, config, username, password);
  if (!token) redirect('/login?error=1');
  const store = await cookies();
  store.set('wopay_admin_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    path: WOPAY_COOKIE_PATH,
    maxAge: 86400
  });
  redirect('/admin');
}

export default async function LoginPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <main className="wopay-login">
      <form action={loginAction} className="wopay-login-card">
        <div className="wopay-login-brand-area">
          <div className="wopay-login-brand">
            WO<span className="wopay-brand-accent">PAY</span>
          </div>
          <p className="wopay-login-helper">
            使用管理员账号登录，管理支付宝收款账号、业务应用与 Webhook 事件投递。
          </p>
        </div>
        <h1 className="wopay-heading wopay-heading-compact">登录后台</h1>
        <div className="wopay-form wopay-form-single">
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="login-username">
              用户名
            </label>
            <input id="login-username" name="username" required autoComplete="username" />
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="login-password">
              密码
            </label>
            <input
              id="login-password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </div>
        </div>
        {error ? (
          <div className="wopay-msg error" role="alert">
            用户名或密码错误，请确认使用管理员账号密码并重新输入。
          </div>
        ) : null}
        <button className="wopay-button wopay-button-block" type="submit">
          登录
        </button>
      </form>
    </main>
  );
}
