import { redirect } from 'next/navigation';
import { getDatabase } from '@/src/lib/db';
import { getSettings, updateSettings } from '@/src/services/settings-service';

export const dynamic = 'force-dynamic';

function parsePositiveInteger(raw: FormDataEntryValue | null, fallback: number): number {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

async function updateSettingsAction(formData: FormData) {
  'use server';
  const database = getDatabase();
  const pollIntervalSeconds = parsePositiveInteger(formData.get('pollIntervalSeconds'), 3);
  const payWindowSeconds = parsePositiveInteger(formData.get('payWindowSeconds'), 90);
  const settlementGraceSeconds = parsePositiveInteger(formData.get('settlementGraceSeconds'), 20);
  const lateReceiptGraceSeconds = parsePositiveInteger(formData.get('lateReceiptGraceSeconds'), 120);
  updateSettings(database, {
    pollIntervalSeconds: Math.max(1, pollIntervalSeconds),
    payWindowSeconds: Math.min(300, Math.max(30, payWindowSeconds)),
    settlementGraceSeconds: Math.min(120, settlementGraceSeconds),
    lateReceiptGraceSeconds: Math.min(600, lateReceiptGraceSeconds)
  });
  redirect('/admin/settings');
}

export default async function SettingsPage() {
  const database = getDatabase();
  const settings = getSettings(database);
  return (
    <>
      <header className="wopay-page-header">
        <span className="wopay-kicker">设置</span>
        <h1 className="wopay-heading">运行设置</h1>
        <p className="wopay-subheading">
          控制 Worker 轮询频率、支付窗口、确认窗与迟到流水捕获窗口。
        </p>
      </header>
      <section className="wopay-panel">
        <div className="wopay-panel-header">
          <div>
            <h2>全局参数</h2>
            <p className="wopay-panel-description">
              修改后需等待下一轮 Worker 轮询生效；支付窗口类设置只影响之后新建的订单。
            </p>
          </div>
        </div>
        <form action={updateSettingsAction} className="wopay-form">
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="settings-poll-interval">
              轮询间隔（秒）
            </label>
            <input
              id="settings-poll-interval"
              name="pollIntervalSeconds"
              type="number"
              min={1}
              defaultValue={settings.pollIntervalSeconds}
            />
            <p className="wopay-field-hint">Worker 每隔多少秒查询一次支付宝账务流水。</p>
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="settings-pay-window">
              支付窗口（秒）
            </label>
            <input
              id="settings-pay-window"
              name="payWindowSeconds"
              type="number"
              min={30}
              max={300}
              defaultValue={settings.payWindowSeconds}
            />
            <p className="wopay-field-hint">
              建议用户完成付款的窗口（pay_deadline），默认 90 秒；到点第三方应隐藏收款码。
            </p>
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="settings-settlement-grace">
              确认窗（秒）
            </label>
            <input
              id="settings-settlement-grace"
              name="settlementGraceSeconds"
              type="number"
              min={0}
              max={120}
              defaultValue={settings.settlementGraceSeconds}
            />
            <p className="wopay-field-hint">
              支付窗口结束后的结算确认时间，默认 20 秒；lock_expires_at = pay_deadline + 确认窗。
            </p>
          </div>
          <div className="wopay-field">
            <label className="wopay-field-label" htmlFor="settings-late-receipt-grace">
              迟到流水捕获窗口（秒）
            </label>
            <input
              id="settings-late-receipt-grace"
              name="lateReceiptGraceSeconds"
              type="number"
              min={0}
              max={600}
              defaultValue={settings.lateReceiptGraceSeconds}
            />
            <p className="wopay-field-hint">
              订单过期后继续轮询该账号的时长，用于捕获迟到流水并记为孤立流水供人工关联，默认 120 秒。
            </p>
          </div>
          <div className="wopay-form-actions">
            <button className="wopay-button" type="submit">
              保存设置
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
