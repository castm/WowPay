'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface AddAccountDrawerProps {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

const DRAWER_ID = 'add-account-drawer';
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function AddAccountDrawer({ title, defaultOpen = false, children }: AddAccountDrawerProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [isClosing, setIsClosing] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!isOpen) return;
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    drawerRef.current?.focus();
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      triggerRef.current?.focus();
    };
  }, [isOpen]);

  function openDrawer(): void {
    setIsClosing(false);
    setIsOpen(true);
  }

  function requestClose(): void {
    if (!isOpen || isClosing) return;
    setIsClosing(true);
  }

  function handleScrimAnimationEnd(event: React.AnimationEvent<HTMLDivElement>): void {
    if (event.target !== event.currentTarget || !isClosing) return;
    setIsOpen(false);
    setIsClosing(false);
  }

  function handleDrawerKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      requestClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusableElements = drawerRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    if (!focusableElements || focusableElements.length === 0) return;
    const firstElement = focusableElements[0];
    const lastElement = focusableElements[focusableElements.length - 1];
    if (
      event.shiftKey &&
      (document.activeElement === firstElement || document.activeElement === drawerRef.current)
    ) {
      event.preventDefault();
      lastElement.focus();
    } else if (!event.shiftKey && document.activeElement === lastElement) {
      event.preventDefault();
      firstElement.focus();
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="wopay-button wopay-button-compact"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={DRAWER_ID}
        disabled={isOpen}
        onClick={openDrawer}
      >
        {title}
      </button>
      {isOpen
        ? createPortal(
            <div
              className="wopay-drawer-scrim"
              data-state={isClosing ? 'closing' : 'open'}
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) requestClose();
              }}
              onAnimationEnd={handleScrimAnimationEnd}
            >
              <div
                ref={drawerRef}
                id={DRAWER_ID}
                className="wopay-drawer"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                onKeyDown={handleDrawerKeyDown}
              >
                <div className="wopay-drawer-header">
                  <div>
                    <p className="wopay-drawer-kicker">支付宝账号</p>
                    <h2 className="wopay-drawer-title" id={titleId}>
                      {title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    className="wopay-drawer-close"
                    aria-label="关闭新增账号"
                    onClick={requestClose}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.9}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M6 6l12 12" />
                      <path d="M18 6L6 18" />
                    </svg>
                  </button>
                </div>
                <div className="wopay-drawer-body">{children}</div>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
