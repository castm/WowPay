'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { withListParams } from './list-params';

const SEARCH_DEBOUNCE_MS = 350;

interface ListSearchBoxProps {
  paramPrefix?: string;
  value: string;
  placeholder: string;
}

export function ListSearchBox({ paramPrefix, value, placeholder }: ListSearchBoxProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [inputValue, setInputValue] = useState(value);
  const [isPending, startTransition] = useTransition();
  const appliedValueRef = useRef(value);

  useEffect(() => {
    appliedValueRef.current = value;
    setInputValue(value);
  }, [value]);

  function applySearch(rawValue: string): void {
    const nextValue = rawValue.trim();
    if (nextValue === appliedValueRef.current) return;
    appliedValueRef.current = nextValue;
    const href = withListParams(
      pathname,
      new URLSearchParams(searchParams.toString()),
      paramPrefix,
      { search: nextValue }
    );
    startTransition(() => {
      router.replace(href, { scroll: false });
    });
  }

  useEffect(() => {
    if (inputValue.trim() === appliedValueRef.current) return;
    const timer = window.setTimeout(() => applySearch(inputValue), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputValue]);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    applySearch(inputValue);
  }

  function handleClear(): void {
    setInputValue('');
    applySearch('');
  }

  return (
    <form className="wopay-list-search" role="search" onSubmit={handleSubmit}>
      <input
        type="search"
        className="wopay-list-search-input"
        value={inputValue}
        onChange={(event) => setInputValue(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
      />
      {inputValue ? (
        <button
          type="button"
          className="wopay-list-search-clear"
          aria-label="清除搜索"
          title="清除搜索"
          onClick={handleClear}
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
      ) : null}
      {isPending ? (
        <span className="wopay-list-search-pending" aria-hidden="true" />
      ) : (
        <span className="wopay-list-search-icon" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
        </span>
      )}
    </form>
  );
}

interface ClearListSearchButtonProps {
  paramPrefix?: string;
  label?: string;
}

export function ClearListSearchButton({
  paramPrefix,
  label = '清除搜索'
}: ClearListSearchButtonProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  function handleClear(): void {
    const href = withListParams(
      pathname,
      new URLSearchParams(searchParams.toString()),
      paramPrefix,
      { search: '' }
    );
    startTransition(() => {
      router.replace(href, { scroll: false });
    });
  }

  return (
    <button
      type="button"
      className="wopay-button secondary wopay-button-compact"
      disabled={isPending}
      onClick={handleClear}
    >
      {label}
    </button>
  );
}

interface ClearListFiltersButtonProps {
  paramPrefix?: string;
  filterKeys: string[];
  label?: string;
}

export function ClearListFiltersButton({
  paramPrefix,
  filterKeys,
  label = '重置筛选'
}: ClearListFiltersButtonProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  function handleClear(): void {
    const href = withListParams(
      pathname,
      new URLSearchParams(searchParams.toString()),
      paramPrefix,
      {
        search: '',
        filters: Object.fromEntries(filterKeys.map((key) => [key, '']))
      }
    );
    startTransition(() => {
      router.replace(href, { scroll: false });
    });
  }

  return (
    <button
      type="button"
      className="wopay-button secondary wopay-button-compact"
      disabled={isPending}
      onClick={handleClear}
    >
      {label}
    </button>
  );
}
