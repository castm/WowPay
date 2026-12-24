import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import { describeEnabledState, maskAppSecret } from '@/src/lib/admin-display-formatters';
import { listAccounts } from '@/src/services/account-service';
import { createApp, listApps, rotateAppSecret } from '@/src/services/app-service';
import { AppSecretCell } from './app-secret-cell';

export const dynamic = 'force-dynamic';

async function createAppAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  createApp(database, {
    name: String(formData.get('name') ?? '').trim() || '未命名应用',
    callbackUrl: String(formData.get('callbackUrl') ?? '').trim() || null
  });
  redirect('/admin/apps?created=1');
}

async function rotateSecretAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const rotatedAppRecordId = String(formData.get('id') ?? '');
  rotateAppSecret(database, rotatedAppRecordId);
  createLogger('AdminAppAction').info('App secret rotated from admin', {
    appRecordId: rotatedAppRecordId
  });
  redirect(`/admin/apps?rotated=1&reveal=${encodeURIComponent(rotatedAppRecordId)}`);
}

interface AppsPageSearchParams {
  created?: string;
  updated?: string;
  rotated?: string;
  reveal?: string;
}

export default async function AppsPage({
  searchParams
}: {
  searchParams: Promise<AppsPageSearchParams>;
}) {
  const { created, updated, rotated, reveal } = await searchParams;
  const database = getDatabase();
  const apps = listApps(database);
  const accounts = listAccounts(database);
  const boundAccountNamesByAppId = new Map<string, string[]>();
  for (const account of accounts) {
    if (!account.businessAppId) continue;
    const names = boundAccountNamesByAppId.get(account.businessAppId) ?? [];
    names.push(account.name);
    boundAccountNamesByAppId.set(account.businessAppId, names);
  }
  const successMessage =
    created === '1'
      ? '应用已创建。'
      : updated === '1'
        ? '应用已保存修改。'
        : rotated === '1'
          ? 'AppSecret 已轮换，请尽快更新你的服务端配置。'
          : null;
  return (
    <>
      <header className="wopay-page-header">
        <span className="wopay-kicker">业务应用</span>
        <h1 className="wopay-heading">注册接收事件的业务应用</h1>
        <p className="wopay-subheading">
          每个业务应用拥有独立的 AppID 与 AppSecret，用于调用下单接口并接收 Webhook 事件通知。
        </p>
      </header>
      {successMessage ? (
        <div className="wopay-msg success" role="status">
          {successMessage}
        </div>
      ) : null}
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>创建应用</h2>
            <p className="wopay-panel-description">
              创建后会生成 AppID 与 AppSecret，回调 URL 用于接收 order.paid / order.expired / order.canceled 事件。
            </p>
          </div>
        </div>
        <form action={createAppAction} className="wopay-form">
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="app-name">
              应用名称
            </label>
            <input id="app-name" name="name" required placeholder="例如：我的博客" />
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="app-callback-url">
              回调 URL
            </label>
            <input
              id="app-callback-url"
              name="callbackUrl"
              placeholder="https://your-app.example.com/webhook"
            />
            <p className="wopay-field-hint">需能接收 POST 请求并返回 2xx 状态码，可稍后再补。</p>
          </div>
          <div className="wopay-form-actions">
            <button className="wopay-button" type="submit">
              创建应用
            </button>
          </div>
        </form>
      </section>
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>应用列表</h2>
            <p className="wopay-panel-description">
              AppSecret 默认脱敏展示，点「显示明文」查看或复制；泄露后可在此轮转。账号绑定请在「支付宝账号」页面选择「所属业务应用」。
            </p>
          </div>
          <span className="wopay-panel-count">共 {apps.length} 个应用</span>
        </div>
        {apps.length === 0 ? (
          <div className="wopay-empty">
            <span className="wopay-empty-icon" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
                <path d="M9 10.5 7 12l2 1.5" />
                <path d="m15 10.5 2 1.5-2 1.5" />
              </svg>
            </span>
            <p className="wopay-empty-title">还没有注册业务应用</p>
            <p className="wopay-empty-description">
              先创建一个应用拿到 AppID 与 AppSecret，才能调用下单接口。
            </p>
          </div>
        ) : (
          <div className="wopay-table-scroll">
            <table className="wopay-table wopay-table-wide wopay-table-apps">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>业务应用 AppID</th>
                  <th>AppSecret</th>
                  <th>回调 URL</th>
                  <th>绑定账号</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((app) => {
                  const enabledStateBadge = describeEnabledState(app.enabled);
                  const boundAccountNames = boundAccountNamesByAppId.get(app.id) ?? [];
                  return (
                    <tr key={app.id}>
                      <td>
                        <span className="wopay-cell-strong">{app.name}</span>
                      </td>
                      <td className="wopay-cell-mono">{app.appId}</td>
                      <td>
                        <AppSecretCell
                          appRecordId={app.id}
                          maskedSecret={maskAppSecret(app.appSecret)}
                          shouldRevealOnMount={reveal === app.id}
                        />
                      </td>
                      <td>
                        {app.callbackUrl ? (
                          <span className="wopay-cell-url">{app.callbackUrl}</span>
                        ) : (
                          <span className="wopay-muted-text">未设置</span>
                        )}
                      </td>
                      <td>
                        <div className="wopay-cell-stack">
                          {boundAccountNames.length > 0 ? (
                            <span>{boundAccountNames.join('、')}</span>
                          ) : (
                            <span className="wopay-muted-text">未绑定</span>
                          )}
                          <Link className="wopay-table-link" href="/admin/accounts">
                            {boundAccountNames.length > 0 ? '管理账号' : '去绑定'}
                          </Link>
                        </div>
                      </td>
                      <td>
                        <span className="wopay-badge" data-tone={enabledStateBadge.tone}>
                          {enabledStateBadge.label}
                        </span>
                      </td>
                      <td>
                        <div className="wopay-row-actions">
                          <Link
                            className="wopay-button secondary wopay-button-compact"
                            href={`/admin/apps/${app.id}/edit`}
                          >
                            编辑
                          </Link>
                          <form action={rotateSecretAction} className="wopay-inline-form">
                            <input type="hidden" name="id" value={app.id} />
                            <button className="wopay-button secondary wopay-button-compact" type="submit">
                              轮转
                            </button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
