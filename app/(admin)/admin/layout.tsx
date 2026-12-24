import { redirect } from 'next/navigation';
import { requireAdminSession } from '@/src/services/admin-session';
import { AdminNavigation } from './admin-navigation';
import { signOutAdminAction } from './sign-out-action';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const authenticated = await requireAdminSession();
  if (!authenticated) redirect('/login');
  return (
    <div className="wopay-shell">
      <aside className="wopay-sidebar">
        <div className="wopay-brand-area">
          <div className="wopay-brand">
            WO<span className="wopay-brand-accent">PAY</span>
          </div>
          <p className="wopay-brand-tagline">个人收款事件平台</p>
        </div>
        <AdminNavigation />
        <div className="wopay-sidebar-footer">
          <form action={signOutAdminAction}>
            <button className="wopay-logout-button" type="submit">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M15 4.5h3A1.5 1.5 0 0 1 19.5 6v12a1.5 1.5 0 0 1-1.5 1.5h-3" />
                <path d="M10 8l-4 4 4 4" />
                <path d="M6 12h9" />
              </svg>
              退出登录
            </button>
          </form>
        </div>
      </aside>
      <main className="wopay-main">{children}</main>
    </div>
  );
}
