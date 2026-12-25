import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { withWopayBasePath } from '@/src/lib/base-path';
import { loadConfig } from '@/src/lib/config';
import { getDatabase } from '@/src/lib/db';
import { createLogger } from '@/src/lib/logger';
import { getAccountById } from '@/src/services/account-service';
import { applyAccountEdit } from '@/src/services/account-admin-edit-service';
import { listApps } from '@/src/services/app-service';
import { QrCodeImageUploadField } from '../../qr-code-image-upload-field';
import { resolveAccountErrorMessage } from '../../account-error-messages';
import { readAccountFormValues, readUploadedQrCodeImage } from '../../account-form-data';

export const dynamic = 'force-dynamic';

async function updateAccountAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const config = loadConfig();
  const accountId = String(formData.get('id') ?? '');
  const values = readAccountFormValues(formData);
  const uploadedImage = await readUploadedQrCodeImage(formData);
  let errorCode: string | null = null;
  try {
    applyAccountEdit(database, config, {
      id: accountId,
      name: values.name,
      appId: values.appId,
      billUserId: values.billUserId,
      openId: values.openId,
      businessAppId: values.businessAppId,
      alipayPublicKey: values.alipayPublicKey,
      appPrivateKey: values.appPrivateKey || undefined,
      enabled: values.enabled,
      qrCodeImage: uploadedImage ?? undefined,
      removeExistingQrCode: formData.get('removeQrCode') === '1'
    });
  } catch (error) {
    errorCode = error instanceof Error ? error.message : 'UNKNOWN';
  }
  if (errorCode) {
    createLogger('AdminAccountAction').warn('Account edit failed', { accountId, errorCode });
    redirect(
      `/admin/accounts/${encodeURIComponent(accountId)}/edit?error=${encodeURIComponent(errorCode)}`
    );
  }
  redirect('/admin/accounts?updated=1');
}

interface AccountEditPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

export default async function AccountEditPage({ params, searchParams }: AccountEditPageProps) {
  const { id } = await params;
  const { error } = await searchParams;
  const database = getDatabase();
  const account = getAccountById(database, id);
  if (!account) notFound();
  const apps = listApps(database);
  return (
    <>
      <header className="wopay-page-header">
        <Link href="/admin/accounts" className="wopay-back-link">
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
          返回账号列表
        </Link>
        <span className="wopay-kicker">编辑账号</span>
        <h1 className="wopay-heading">{account.name}</h1>
        <p className="wopay-subheading">
          修改账号凭证、所属业务应用与收款码。应用私钥不会回显，留空表示沿用已配置的私钥。
        </p>
      </header>
      {error ? (
        <div className="wopay-msg error" role="alert">
          {resolveAccountErrorMessage(error)}
        </div>
      ) : null}
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>账号信息</h2>
            <p className="wopay-panel-description">
              账号存在待支付订单时，不能停用、换绑业务应用或替换/移除收款码。
            </p>
          </div>
        </div>
        <form action={updateAccountAction} className="wopay-form">
          <input type="hidden" name="id" value={account.id} />
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-edit-name">
              名称
            </label>
            <input id="account-edit-name" name="name" required defaultValue={account.name} />
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-edit-app-id">
              支付宝 AppID
            </label>
            <input
              id="account-edit-app-id"
              name="appId"
              className="wopay-input-mono"
              required
              defaultValue={account.appId}
            />
            <p className="wopay-field-hint">
              支付宝开放平台应用的 AppID，不是 WoPay 业务应用的 AppID。
            </p>
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-edit-bill-user-id">
              bill_user_id
            </label>
            <input
              id="account-edit-bill-user-id"
              name="billUserId"
              defaultValue={account.billUserId ?? ''}
              placeholder="2088..."
            />
            <p className="wopay-field-hint">
              与 open_id 至少填写一项；支付宝商家平台「对账中心」页面地址中的 billUserId 参数。
            </p>
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-edit-open-id">
              open_id
            </label>
            <input
              id="account-edit-open-id"
              name="openId"
              defaultValue={account.openId ?? ''}
              placeholder="可选"
            />
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="account-edit-business-app">
              所属业务应用
            </label>
            <select
              id="account-edit-business-app"
              name="businessAppId"
              defaultValue={account.businessAppId ?? ''}
            >
              <option value="">未绑定</option>
              {apps.map((app) => (
                <option key={app.id} value={app.id}>
                  {app.name}
                </option>
              ))}
            </select>
            <p className="wopay-field-hint">一个账号只能属于一个业务应用；启用账号前必须绑定。</p>
          </div>
          <QrCodeImageUploadField
            inputId="account-edit-qr-code-image"
            inputName="qrCodeImage"
            existingImageUrl={account.qrCodePath ? withWopayBasePath(`/api/public/qr/account/${account.id}`) : null}
            existingImageLabel="当前收款码"
            removeInputName="removeQrCode"
            hint="选择新图片将替换原收款码；点击「移除」并保存则清空收款码。"
          />
          <div className="wopay-field wopay-field-span">
            <label className="wopay-field-label" htmlFor="account-edit-app-private-key">
              应用私钥（RSA2）
            </label>
            <textarea
              id="account-edit-app-private-key"
              name="appPrivateKey"
              rows={3}
              placeholder="已配置。留空则沿用原私钥，填写则替换为新私钥。"
            />
            <p className="wopay-field-hint">出于安全考虑不回显已保存的私钥。</p>
          </div>
          <div className="wopay-field wopay-field-span">
            <label className="wopay-field-label" htmlFor="account-edit-alipay-public-key">
              支付宝公钥
            </label>
            <textarea
              id="account-edit-alipay-public-key"
              name="alipayPublicKey"
              rows={3}
              required
              defaultValue={account.alipayPublicKey}
            />
          </div>
          <label className="wopay-checkbox-field" htmlFor="account-edit-enabled">
            <input
              id="account-edit-enabled"
              type="checkbox"
              name="enabled"
              defaultChecked={account.enabled}
            />
            启用该账号
          </label>
          <div className="wopay-form-actions">
            <button className="wopay-button" type="submit">
              保存修改
            </button>
            <Link href="/admin/accounts" className="wopay-button secondary">
              取消
            </Link>
          </div>
        </form>
      </section>
    </>
  );
}
