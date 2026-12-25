import Link from 'next/link';
import { redirect } from 'next/navigation';
import { withWopayBasePath } from '@/src/lib/base-path';
import { loadConfig } from '@/src/lib/config';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import {
  describeEnabledState,
  describeReceiptDirection
} from '@/src/lib/admin-display-formatters';
import {
  deleteAccount,
  getAccountById,
  listAccounts
} from '@/src/services/account-service';
import { applyAccountCreate } from '@/src/services/account-admin-edit-service';
import { deleteAccountQrCodeImage } from '@/src/services/account-qr-storage-service';
import { listApps } from '@/src/services/app-service';
import { runAlipayTestQuery } from '@/src/services/alipay-test-query-service';
import { countPendingOrdersForAccount } from '@/src/services/order-service';
import { DeleteAccountConfirmButton } from './delete-account-confirm-button';
import { QrCodeImageUploadField } from './qr-code-image-upload-field';
import { resolveAccountErrorMessage } from './account-error-messages';
import { readAccountFormValues, readUploadedQrCodeImage } from './account-form-data';
import { decodeTestQueryPreview, encodeTestQueryPreview } from './test-query-preview-codec';

export const dynamic = 'force-dynamic';

async function createAccountAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const config = loadConfig();
  const values = readAccountFormValues(formData);
  const uploadedImage = await readUploadedQrCodeImage(formData);
  let errorCode: string | null = null;
  try {
    applyAccountCreate(database, config, {
      name: values.name,
      appId: values.appId,
      billUserId: values.billUserId,
      openId: values.openId,
      businessAppId: values.businessAppId,
      alipayPublicKey: values.alipayPublicKey,
      appPrivateKey: values.appPrivateKey,
      enabled: values.enabled,
      qrCodeImage: uploadedImage ?? undefined
    });
  } catch (error) {
    errorCode = error instanceof Error ? error.message : 'UNKNOWN';
  }
  if (errorCode) {
    createLogger('AdminAccountAction').warn('Account create failed', { errorCode });
    redirect(`/admin/accounts?error=${encodeURIComponent(errorCode)}`);
  }
  redirect('/admin/accounts?created=1');
}

async function deleteAccountAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const accountId = String(formData.get('id') ?? '');
  if (countPendingOrdersForAccount(database, accountId) > 0) {
    createLogger('AdminAccountAction').warn('Account delete rejected: pending orders exist', {
      accountId
    });
    redirect(`/admin/accounts?error=${encodeURIComponent('ACCOUNT_HAS_PENDING_ORDERS')}`);
  }
  const account = getAccountById(database, accountId);
  deleteAccount(database, accountId);
  if (account?.qrCodePath) {
    deleteAccountQrCodeImage(account.qrCodePath);
  }
  database.prepare('DELETE FROM operation_runtime_state WHERE key = ?').run(`poll:${accountId}`);
  createLogger('AdminAccountAction').info('Account deleted', {
    accountId,
    accountName: account?.name
  });
  redirect('/admin/accounts?deleted=1');
}

async function testQueryAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const config = loadConfig();
  const accountId = String(formData.get('id') ?? '');
  const accounts = listAccounts(database);
  const account = accounts.find((item) => item.id === accountId);
  const result = account ? await runAlipayTestQuery({ account, config }) : { ok: false, error: 'ACCOUNT_NOT_FOUND' };
  if (result.ok) {
    createLogger('AdminAccountAction').info('Alipay test query succeeded', {
      accountId,
      entryCount: result.entryCount
    });
  } else {
    createLogger('AdminAccountAction').warn('Alipay test query failed', {
      accountId,
      error: result.error
    });
  }
  const encodedPreview = result.ok && result.preview ? encodeTestQueryPreview(result.preview) : '';
  const previewParameter = encodedPreview ? `&preview=${encodedPreview}` : '';
  redirect(
    `/admin/accounts?test=${encodeURIComponent(result.ok ? `OK entries=${result.entryCount}` : `ERR ${result.error}`)}${previewParameter}`
  );
}

interface AccountsPageSearchParams {
  error?: string;
  test?: string;
  preview?: string;
  created?: string;
  updated?: string;
  deleted?: string;
}

function describeTestQueryResult(rawResult: string): { ok: boolean; message: string } {
  if (rawResult.startsWith('OK entries=')) {
    return {
      ok: true,
      message: `连通成功，已读取到 ${rawResult.slice('OK entries='.length)} 条账务流水。`
    };
  }
  if (rawResult.startsWith('ERR ')) {
    return { ok: false, message: `查询失败：${rawResult.slice('ERR '.length)}` };
  }
  return { ok: true, message: `测试查询结果：${rawResult}` };
}

export default async function AccountsPage({
  searchParams
}: {
  searchParams: Promise<AccountsPageSearchParams>;
}) {
  const { error, test, preview, created, updated, deleted } = await searchParams;
  const database = getDatabase();
  const accounts = listAccounts(database);
  const apps = listApps(database);
  const appNameById = new Map(apps.map((app) => [app.id, app.name]));
  const testQueryResult = test ? describeTestQueryResult(test) : null;
  const testQueryPreview = testQueryResult?.ok && preview ? decodeTestQueryPreview(preview) : null;
  const successMessage =
    created === '1'
      ? '账号已创建。'
      : updated === '1'
        ? '账号已保存修改。'
        : deleted === '1'
          ? '账号已删除。'
          : null;
  return (
    <>
      <header className="wopay-page-header">
        <span className="wopay-kicker">支付宝账号</span>
        <h1 className="wopay-heading">收款账号与凭证</h1>
        <p className="wopay-subheading">
          配置你的个人支付宝应用凭证、账单账号标识、所属业务应用与静态收款码，WoPay 会据此轮询账务流水。
        </p>
      </header>
      {error ? (
        <div className="wopay-msg error" role="alert">
          {resolveAccountErrorMessage(error)}
        </div>
      ) : null}
      {successMessage ? (
        <div className="wopay-msg success" role="status">
          {successMessage}
        </div>
      ) : null}
      {testQueryResult ? (
        <div className={`wopay-msg ${testQueryResult.ok ? 'success' : 'error'}`} role="status">
          {testQueryResult.message}
        </div>
      ) : null}
      {testQueryPreview && testQueryPreview.length > 0 ? (
        <section className="wopay-panel">
          <div className="wopay-panel-header">
            <div>
              <h2>最近流水预览</h2>
              <p className="wopay-panel-description">
                最近 24 小时内查询到的前 {testQueryPreview.length} 条账务流水，用于核对字段与金额。
              </p>
            </div>
          </div>
          <div className="wopay-table-scroll">
            <table className="wopay-table wopay-table-detail">
              <thead>
                <tr>
                  <th>流水号</th>
                  <th>方向</th>
                  <th>金额</th>
                  <th>入账时间</th>
                </tr>
              </thead>
              <tbody>
                {testQueryPreview.map((entry) => (
                  <tr key={entry.accountLogId}>
                    <td className="wopay-cell-mono">{entry.accountLogId}</td>
                    <td>{describeReceiptDirection(entry.direction)}</td>
                    <td className="wopay-amount">{entry.amount}</td>
                    <td className="wopay-cell-mono">{entry.transDt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>新增账号</h2>
            <p className="wopay-panel-description">
              凭证只保存在本地数据库中，应用私钥会加密存储。每个账号只能绑定一个业务应用；启用账号前必须绑定业务应用并上传静态收款码。
            </p>
          </div>
        </div>
        <form action={createAccountAction} className="wopay-form">
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-name">
              名称
            </label>
            <input id="account-name" name="name" required defaultValue="我的支付宝" />
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-app-id">
              支付宝 AppID
            </label>
            <input
              id="account-app-id"
              name="appId"
              className="wopay-input-mono"
              required
              placeholder="2021000000000000"
            />
            <p className="wopay-field-hint">
              支付宝开放平台应用的 AppID，不是 WoPay 业务应用的 AppID。
            </p>
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-bill-user-id">
              bill_user_id
            </label>
            <input id="account-bill-user-id" name="billUserId" placeholder="2088..." />
            <p className="wopay-field-hint">支付宝商家平台「对账中心」页面地址中的 billUserId 参数。</p>
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-open-id">
              open_id
            </label>
            <input id="account-open-id" name="openId" placeholder="可选" />
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-business-app">
              所属业务应用
            </label>
            <select id="account-business-app" name="businessAppId" defaultValue="">
              <option value="">未绑定</option>
              {apps.map((app) => (
                <option key={app.id} value={app.id}>
                  {app.name}
                </option>
              ))}
            </select>
            <p className="wopay-field-hint">
              一个账号只能属于一个业务应用；该应用下单时只会从绑定的账号中分配。
            </p>
          </div>
          <QrCodeImageUploadField
            inputId="account-qr-code-image"
            inputName="qrCodeImage"
            hint="启用账号前必须上传静态收款码；同账号同一时间只允许 1 笔待支付订单。"
          />
          <div className="wopay-field wopay-field-span">
            <label className="wopay-field-label" htmlFor="account-app-private-key">
              应用私钥（RSA2）
            </label>
            <textarea id="account-app-private-key" name="appPrivateKey" rows={3} required />
          </div>
          <div className="wopay-field wopay-field-span">
            <label className="wopay-field-label" htmlFor="account-alipay-public-key">
              支付宝公钥
            </label>
            <textarea id="account-alipay-public-key" name="alipayPublicKey" rows={3} required />
          </div>
          <label className="wopay-checkbox-field" htmlFor="account-enabled">
            <input id="account-enabled" type="checkbox" name="enabled" defaultChecked />
            立即启用该账号
          </label>
          <div className="wopay-form-actions">
            <button className="wopay-button" type="submit">
              保存账号
            </button>
          </div>
        </form>
      </section>
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>账号列表</h2>
            <p className="wopay-panel-description">当前已接入的收款账号及其连通状态。</p>
          </div>
          <span className="wopay-panel-count">共 {accounts.length} 个账号</span>
        </div>
        {accounts.length === 0 ? (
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
                <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
                <path d="M2.5 10h19" />
              </svg>
            </span>
            <p className="wopay-empty-title">还没有配置收款账号</p>
            <p className="wopay-empty-description">
              先在上方表单填好支付宝应用凭证，保存后即可测试账务流水查询是否连通。
            </p>
          </div>
        ) : (
          <div className="wopay-table-scroll">
            <table className="wopay-table wopay-table-wide">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>支付宝 AppID</th>
                  <th>bill_user_id / open_id</th>
                  <th>所属业务应用</th>
                  <th>收款码</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => {
                  const enabledStateBadge = describeEnabledState(account.enabled);
                  const pendingOrderCount = countPendingOrdersForAccount(database, account.id);
                  const businessAppName = account.businessAppId
                    ? appNameById.get(account.businessAppId) ?? '未知应用'
                    : null;
                  return (
                    <tr key={account.id}>
                      <td>
                        <span className="wopay-cell-strong">{account.name}</span>
                      </td>
                      <td className="wopay-cell-mono">{account.appId}</td>
                      <td className="wopay-cell-mono">
                        {account.billUserId || account.openId || '—'}
                      </td>
                      <td>
                        {businessAppName ? (
                          <span className="wopay-badge" data-tone="info">
                            {businessAppName}
                          </span>
                        ) : (
                          <span className="wopay-muted-text">未绑定</span>
                        )}
                      </td>
                      <td>
                        {account.qrCodePath ? (
                          <a
                            className="wopay-table-link"
                            href={withWopayBasePath(`/api/public/qr/account/${account.id}`)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            查看图片
                          </a>
                        ) : (
                          <span className="wopay-muted-text">未上传</span>
                        )}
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
                            href={`/admin/accounts/${account.id}/edit`}
                          >
                            编辑
                          </Link>
                          <form action={testQueryAction} className="wopay-inline-form">
                            <input type="hidden" name="id" value={account.id} />
                            <button className="wopay-button secondary wopay-button-compact" type="submit">
                              测试查询
                            </button>
                          </form>
                          <DeleteAccountConfirmButton
                            accountId={account.id}
                            accountName={account.name}
                            pendingOrderCount={pendingOrderCount}
                            deleteAction={deleteAccountAction}
                          />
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
