'use client';

import { useEffect, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  buildPageItems,
  LIST_PAGE_SIZE_OPTIONS,
  type ListPageSize
} from '@/src/lib/list-query';
import { withListParams } from './list-params';

interface ListPaginationProps {
  paramPrefix?: string;
  page: number;
  pageSize: ListPageSize;
  total: number;
  totalPages: number;
  itemUnit: string;
}

export function ListPagination({
  paramPrefix,
  page,
  pageSize,
  total,
  totalPages,
  itemUnit
}: ListPaginationProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [jumpValue, setJumpValue] = useState(String(page));

  useEffect(() => {
    setJumpValue(String(page));
  }, [page]);

  if (total === 0) return null;

  const firstItem = (page - 1) * pageSize + 1;
  const lastItem = Math.min(total, page * pageSize);

  function navigate(updates: { page?: number; pageSize?: ListPageSize }): void {
    const href = withListParams(
      pathname,
      new URLSearchParams(searchParams.toString()),
      paramPrefix,
      updates
    );
    startTransition(() => {
      router.push(href, { scroll: true });
    });
  }

  function handleJumpSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const parsed = Number.parseInt(jumpValue, 10);
    const targetPage = Number.isFinite(parsed)
      ? Math.min(Math.max(1, parsed), totalPages)
      : page;
    setJumpValue(String(targetPage));
    if (targetPage !== page) navigate({ page: targetPage });
  }

  return (
    <div className="wopay-pagination" aria-busy={isPending}>
      <p className="wopay-pagination-summary">
        第 {firstItem}–{lastItem} {itemUnit}，共 {total} {itemUnit}
      </p>
      <div className="wopay-pagination-controls">
        <label className="wopay-pagination-size">
          <span>每页</span>
          <select
            value={pageSize}
            aria-label="每页显示条数"
            disabled={isPending}
            onChange={(event) => navigate({ pageSize: Number(event.target.value) as ListPageSize })}
          >
            {LIST_PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {size} 条
              </option>
            ))}
          </select>
        </label>
        <nav className="wopay-pagination-pages" aria-label="分页导航">
          <button
            type="button"
            className="wopay-pagination-button"
            aria-label="第一页"
            title="第一页"
            disabled={page <= 1 || isPending}
            onClick={() => navigate({ page: 1 })}
          >
            «
          </button>
          <button
            type="button"
            className="wopay-pagination-button"
            aria-label="上一页"
            title="上一页"
            disabled={page <= 1 || isPending}
            onClick={() => navigate({ page: page - 1 })}
          >
            ‹
          </button>
          {buildPageItems(page, totalPages).map((item, index) =>
            item === 'ellipsis' ? (
              <span key={`ellipsis-${index}`} className="wopay-pagination-ellipsis" aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                className="wopay-pagination-button"
                aria-label={`第 ${item} 页`}
                aria-current={item === page ? 'page' : undefined}
                disabled={item === page || isPending}
                onClick={() => navigate({ page: item })}
              >
                {item}
              </button>
            )
          )}
          <button
            type="button"
            className="wopay-pagination-button"
            aria-label="下一页"
            title="下一页"
            disabled={page >= totalPages || isPending}
            onClick={() => navigate({ page: page + 1 })}
          >
            ›
          </button>
          <button
            type="button"
            className="wopay-pagination-button"
            aria-label="最后一页"
            title="最后一页"
            disabled={page >= totalPages || isPending}
            onClick={() => navigate({ page: totalPages })}
          >
            »
          </button>
        </nav>
        {totalPages > 1 ? (
          <form className="wopay-pagination-jump" onSubmit={handleJumpSubmit}>
            <label>
              <span>跳至</span>
              <input
                type="text"
                inputMode="numeric"
                className="wopay-pagination-jump-input"
                value={jumpValue}
                aria-label="跳转页码"
                onChange={(event) => setJumpValue(event.target.value.replace(/[^\d]/g, ''))}
              />
              <span>页</span>
            </label>
            <button
              type="submit"
              className="wopay-button secondary wopay-button-compact"
              disabled={isPending}
            >
              跳转
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
