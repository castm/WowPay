'use client';

import { useCallback, useEffect, useState } from 'react';
import { withWopayBasePath } from '@/src/lib/base-path';

interface AppSecretCellProps {
  appRecordId: string;
  maskedSecret: string;
  shouldRevealOnMount?: boolean;
}

type CopyState = 'idle' | 'copied' | 'failed';

export function AppSecretCell({
  appRecordId,
  maskedSecret,
  shouldRevealOnMount = false
}: AppSecretCellProps) {
  const [plainSecret, setPlainSecret] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<CopyState>('idle');

  const revealSecret = useCallback(async (): Promise<string | null> => {
    if (plainSecret) return plainSecret;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await fetch(withWopayBasePath(`/api/admin/apps/${encodeURIComponent(appRecordId)}/secret`), {
        cache: 'no-store'
      });
      if (!response.ok) {
        setErrorMessage(response.status === 401 ? '登录已失效，请重新登录' : '读取 AppSecret 失败');
        return null;
      }
      const payload = (await response.json()) as { appSecret?: unknown };
      if (typeof payload.appSecret !== 'string' || payload.appSecret === '') {
        setErrorMessage('读取 AppSecret 失败');
        return null;
      }
      setPlainSecret(payload.appSecret);
      return payload.appSecret;
    } catch {
      setErrorMessage('读取 AppSecret 失败');
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [appRecordId, plainSecret]);

  useEffect(() => {
    if (!shouldRevealOnMount) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('reveal');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    void revealSecret();
  }, [shouldRevealOnMount, revealSecret]);

  async function handleCopyClick(): Promise<void> {
    const secret = await revealSecret();
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 2000);
    } catch {
      setCopyState('failed');
      window.setTimeout(() => setCopyState('idle'), 2000);
    }
  }

  function handleHideClick(): void {
    setPlainSecret(null);
    setErrorMessage(null);
    setCopyState('idle');
  }

  const copyButtonLabel =
    copyState === 'copied' ? '已复制' : copyState === 'failed' ? '复制失败' : '复制';

  return (
    <div className="wopay-secret-cell">
      <span className="wopay-secret-value" data-revealed={plainSecret ? 'true' : 'false'}>
        {plainSecret ?? maskedSecret}
      </span>
      <div className="wopay-secret-actions">
        {plainSecret ? (
          <button
            className="wopay-button secondary wopay-button-compact"
            type="button"
            onClick={handleHideClick}
          >
            隐藏
          </button>
        ) : (
          <button
            className="wopay-button secondary wopay-button-compact"
            type="button"
            disabled={isLoading}
            onClick={() => void revealSecret()}
          >
            {isLoading ? '读取中…' : '显示明文'}
          </button>
        )}
        <button
          className="wopay-button secondary wopay-button-compact"
          type="button"
          disabled={isLoading}
          onClick={() => void handleCopyClick()}
        >
          {copyButtonLabel}
        </button>
      </div>
      {errorMessage ? (
        <p className="wopay-field-error" role="alert">
          {errorMessage}
        </p>
      ) : null}
      {plainSecret && shouldRevealOnMount ? (
        <p className="wopay-field-hint">新 AppSecret 已生成，请立即复制保存，离开页面后不再明文展示。</p>
      ) : null}
    </div>
  );
}
