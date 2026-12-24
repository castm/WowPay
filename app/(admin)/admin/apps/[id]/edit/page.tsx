import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import { getAppById, updateApp } from '@/src/services/app-service';

export const dynamic = 'force-dynamic';

async function updateAppAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const appId = String(formData.get('id') ?? '');
  const name = String(formData.get('name') ?? '').trim() || '未命名应用';
  const callbackUrl = String(formData.get('callbackUrl') ?? '').trim() || null;
  const enabled = formData.get('enabled') === 'on';
  let errorCode: string | null = null;
  try {
    updateApp(database, appId, { name, callbackUrl, enabled });
  } catch (error) {
    errorCode = error instanceof Error ? error.message : 'UNKNOWN';
  }
  if (errorCode) {
    createLogger('AdminAppAction').warn('App update failed', { appRecordId: appId, errorCode });
    redirect(`/admin/apps/${encodeURIComponent(appId)}/edit?error=${encodeURIComponent(errorCode)}`);
  }
  redirect('/admin/apps?updated=1');
}

function resolveAppErrorMessage(errorCode: string): string {
  if (errorCode === 'APP_NOT_FOUND') return '保存失败：应用不存在或已被删除。';
  return '保存失败：请检查应用名称与回调 URL。';
}

interface AppEditPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

export default async function AppEditPage({ params, searchParams }: AppEditPageProps) {
  const { id } = await params;
  const { error } = await searchParams;
  const database = getDatabase();
  const app = getAppById(database, id);
  if (!app) notFound();
  return (
    <>
      <header className="wopay-page-header">
        <Link href="/admin/apps" className="wopay-back-link">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M14.5 5.5 8 12l6.5 6.5" />
          </svg>
          返回应用列表
        </Link>
        <span className="wopay-kicker">编辑应用</span>
        <h1 className="wopay-heading">{app.name}</h1>
        <p className="wopay-subheading">
          修改应用名称、Webhook 回调 URL 与启用状态。停用后该应用将无法再调用下单接口。
        </p>
      </header>
      {error ? (
        <div className="wopay-msg error" role="alert">
          {resolveAppErrorMessage(error)}
        </div>
      ) : null}
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>应用信息</h2>
            <p className="wopay-panel-description">
              AppID 为 {app.appId}；回调 URL 的修改只影响之后创建的事件投递，已有投递仍使用创建时的地址。
            </p>
          </div>
        </div>
        <form action={updateAppAction} className="wopay-form">
          <input type="hidden" name="id" value={app.id} />
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="app-edit-name">
              应用名称
            </label>
            <input id="app-edit-name" name="name" required defaultValue={app.name} />
          </div>
          <div className="wopay-field wopay-field-span">
            <label className="wopay-field-label" htmlFor="app-edit-callback-url">
              回调 URL
            </label>
            <input
              id="app-edit-callback-url"
              name="callbackUrl"
              className="wopay-input-mono"
              defaultValue={app.callbackUrl ?? ''}
              placeholder="https://your-app.example.com/webhook"
            />
            <p className="wopay-field-hint">留空表示清除回调地址，清除后将不再投递 Webhook 事件。</p>
          </div>
          <label className="wopay-checkbox-field" htmlFor="app-edit-enabled">
            <input
              id="app-edit-enabled"
              type="checkbox"
              name="enabled"
              defaultChecked={app.enabled}
            />
            启用该应用
          </label>
          <div className="wopay-form-actions">
            <button className="wopay-button" type="submit">
              保存修改
            </button>
            <Link href="/admin/apps" className="wopay-button secondary">
              取消
            </Link>
          </div>
        </form>
      </section>
    </>
  );
}
