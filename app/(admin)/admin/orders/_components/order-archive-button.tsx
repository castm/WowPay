'use client';

import { useCallback, useEffect, useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import type {
  ArchiveOrderResult,
  RestoreOrderResult
} from '@/src/services/order-archive-service';

interface OrderArchiveButtonProps {
  orderNo: string;
  mode: 'archive' | 'restore';
  compact?: boolean;
  archiveAction: (formData: FormData) => Promise<ArchiveOrderResult>;
  restoreAction: (formData: FormData) => Promise<RestoreOrderResult>;
}

function describeArchiveFailure(result: Extract<ArchiveOrderResult, { ok: false }>): string {
  switch (result.reason) {
    case 'INFLIGHT_DELIVERIES':
      return `该订单还有 ${result.inflightDeliveryCount ?? 0} 条进行中的 Webhook 投递，请等待投递完成或放弃后再归档。`;
    case 'ORDER_NOT_TERMINAL':
      return '仅已支付、已过期或已取消的订单可以归档。';
    case 'ALREADY_ARCHIVED':
      return '该订单已归档。';
    case 'ORDER_NOT_FOUND':
      return '订单不存在或已被移除。';
    case 'UNAUTHORIZED':
      return '登录已失效，请重新登录后再试。';
    case 'UNEXPECTED_ERROR':
      return '操作失败，请稍后重试。';
  }
}

function describeRestoreFailure(result: Extract<RestoreOrderResult, { ok: false }>): string {
  switch (result.reason) {
    case 'ALREADY_ACTIVE':
      return '该订单当前未归档。';
    case 'ORDER_NOT_FOUND':
      return '订单不存在或已被移除。';
    case 'UNAUTHORIZED':
      return '登录已失效，请重新登录后再试。';
    case 'UNEXPECTED_ERROR':
      return '操作失败，请稍后重试。';
  }
}

export function OrderArchiveButton({
  orderNo,
  mode,
  compact = false,
  archiveAction,
  restoreAction
}: OrderArchiveButtonProps) {
  const router = useRouter();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const triggerButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!isDialogOpen) return;
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    cancelButtonRef.current?.focus();
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      triggerButtonRef.current?.focus();
    };
  }, [isDialogOpen]);

  const closeDialog = useCallback((): void => {
    setIsDialogOpen(false);
    setErrorMessage(null);
  }, []);

  function handleDialogKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDialog();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusableButtons = dialogRef.current?.querySelectorAll<HTMLButtonElement>(
      'button:not([disabled])'
    );
    if (!focusableButtons || focusableButtons.length === 0) return;
    const firstButton = focusableButtons[0];
    const lastButton = focusableButtons[focusableButtons.length - 1];
    if (event.shiftKey && document.activeElement === firstButton) {
      event.preventDefault();
      lastButton.focus();
    } else if (!event.shiftKey && document.activeElement === lastButton) {
      event.preventDefault();
      firstButton.focus();
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      try {
        const result = await archiveAction(formData);
        if (result.ok) {
          setIsDialogOpen(false);
          setErrorMessage(null);
          router.refresh();
        } else {
          setErrorMessage(describeArchiveFailure(result));
        }
      } catch {
        setErrorMessage('操作失败，请稍后重试。');
      }
    });
  }

  function handleRestore(): void {
    setRestoreError(null);
    const formData = new FormData();
    formData.set('orderNo', orderNo);
    startTransition(async () => {
      try {
        const result = await restoreAction(formData);
        if (result.ok) {
          router.refresh();
        } else {
          setRestoreError(describeRestoreFailure(result));
        }
      } catch {
        setRestoreError('操作失败，请稍后重试。');
      }
    });
  }

  if (mode === 'restore') {
    return (
      <>
        <button
          ref={triggerButtonRef}
          type="button"
          className={compact ? 'wopay-button secondary wopay-button-compact' : 'wopay-button secondary'}
          disabled={isPending}
          onClick={handleRestore}
        >
          {isPending ? '正在恢复…' : '恢复'}
        </button>
        {restoreError ? (
          <span className="wopay-field-error" role="alert">
            {restoreError}
          </span>
        ) : null}
      </>
    );
  }

  return (
    <>
      <button
        ref={triggerButtonRef}
        type="button"
        className={compact ? 'wopay-button secondary wopay-button-compact' : 'wopay-button secondary'}
        aria-haspopup="dialog"
        aria-expanded={isDialogOpen}
        onClick={() => {
          setErrorMessage(null);
          setIsDialogOpen(true);
        }}
      >
        归档
      </button>
      {isDialogOpen
        ? createPortal(
            <div
              className="wopay-modal-scrim"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) closeDialog();
              }}
            >
              <div
                ref={dialogRef}
                className="wopay-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-describedby={descriptionId}
                tabIndex={-1}
                onKeyDown={handleDialogKeyDown}
              >
                <div className="wopay-modal-header">
                  <span className="wopay-modal-icon" aria-hidden="true">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 7h16" />
                      <path d="M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7" />
                      <path d="M6.5 7l.8 11.2A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.8L17.5 7" />
                      <path d="M10.5 11v5" />
                      <path d="M13.5 11v5" />
                    </svg>
                  </span>
                  <div>
                    <p className="wopay-modal-kicker">归档操作</p>
                    <h2 className="wopay-modal-title" id={titleId}>
                      归档订单「{orderNo}」？
                    </h2>
                  </div>
                </div>
                <div className="wopay-modal-description" id={descriptionId}>
                  <p>
                    归档后该订单及其事件、投递与流水会从列表和概览统计中隐藏，数据仍保留，可随时恢复。
                  </p>
                  {errorMessage ? (
                    <p className="wopay-modal-warning" role="alert">
                      {errorMessage}
                    </p>
                  ) : null}
                </div>
                <form className="wopay-modal-actions" onSubmit={handleSubmit}>
                  <input type="hidden" name="orderNo" value={orderNo} />
                  <button
                    ref={cancelButtonRef}
                    type="button"
                    className="wopay-button secondary"
                    disabled={isPending}
                    onClick={closeDialog}
                  >
                    取消
                  </button>
                  <button className="wopay-button" type="submit" disabled={isPending}>
                    {isPending ? '正在归档…' : '确认归档'}
                  </button>
                </form>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
