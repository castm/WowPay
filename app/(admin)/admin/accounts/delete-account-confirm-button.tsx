'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal, useFormStatus } from 'react-dom';

interface DeleteAccountConfirmButtonProps {
  accountId: string;
  accountName: string;
  pendingOrderCount: number;
  deleteAction: (formData: FormData) => Promise<void>;
}

function DeleteAccountSubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button className="wopay-button danger" type="submit" disabled={pending}>
      {pending ? '正在删除…' : '确认删除'}
    </button>
  );
}

export function DeleteAccountConfirmButton({
  accountId,
  accountName,
  pendingOrderCount,
  deleteAction
}: DeleteAccountConfirmButtonProps) {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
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

  function closeDialog(): void {
    setIsDialogOpen(false);
  }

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

  return (
    <>
      <button
        ref={triggerButtonRef}
        type="button"
        className="wopay-button danger wopay-button-compact"
        aria-haspopup="dialog"
        aria-expanded={isDialogOpen}
        onClick={() => setIsDialogOpen(true)}
      >
        删除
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
                    <p className="wopay-modal-kicker">危险操作</p>
                    <h2 className="wopay-modal-title" id={titleId}>
                      删除账号「{accountName}」？
                    </h2>
                  </div>
                </div>
                <div className="wopay-modal-description" id={descriptionId}>
                  <p>
                    删除后会立即移除该账号的应用凭证与收款码图片文件，Worker 也会停止为该账号轮询账务流水。
                  </p>
                  <p>
                    已产生的订单、到账流水与事件记录会保留在数据库中，不会被级联删除，但不再与该账号关联。
                  </p>
                  {pendingOrderCount > 0 ? (
                    <p className="wopay-modal-warning" role="alert">
                      该账号当前还有 {pendingOrderCount} 笔待支付订单；删除后这些订单将无法再自动匹配到账流水，建议先处理或取消。
                    </p>
                  ) : null}
                  <p className="wopay-modal-emphasis">此操作不可恢复。</p>
                </div>
                <form action={deleteAction} className="wopay-modal-actions">
                  <input type="hidden" name="id" value={accountId} />
                  <button
                    ref={cancelButtonRef}
                    type="button"
                    className="wopay-button secondary"
                    onClick={closeDialog}
                  >
                    取消
                  </button>
                  <DeleteAccountSubmitButton />
                </form>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
