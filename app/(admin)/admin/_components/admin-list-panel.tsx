import type { ReactNode } from 'react';
import type { ListFilterDefinition, ListPage } from '@/src/lib/list-query';
import { ListPagination } from './list-pagination';
import { ClearListFiltersButton, ClearListSearchButton, ListSearchBox } from './list-search-box';
import { ListFilterSelect } from './list-filter-select';

export interface AdminListColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  headerClassName?: string;
  cellClassName?: string;
}

export interface AdminListSearchConfig {
  /** Describes the searchable columns, e.g. "搜索订单号 / 商户订单号 / 状态". */
  placeholder: string;
  /** Namespaces URL params when a page hosts more than one list. */
  paramPrefix?: string;
}

export interface AdminListPaginationConfig {
  paramPrefix?: string;
  /** Unit used in "共 N 个/条/笔". */
  itemUnit: string;
}

export interface AdminListEmptyState {
  icon: ReactNode;
  title: string;
  description: ReactNode;
}

export interface AdminListFilterConfig {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  defaultValue?: string;
}

/** Strips server-only SQL from filter definitions so they can cross into client components. */
export function toAdminListFilters(filters: ListFilterDefinition[]): AdminListFilterConfig[] {
  return filters.map(({ key, label, options, defaultValue }) => ({
    key,
    label,
    options,
    defaultValue
  }));
}

interface AdminListPanelProps<T> {
  title: string;
  description?: ReactNode;
  /** Extra controls rendered next to the total count badge (e.g. "新增账号"). */
  headerActions?: ReactNode;
  countLabel: (total: number) => string;
  columns: AdminListColumn<T>[];
  list: ListPage<T>;
  rowKey: (row: T) => string;
  tableClassName?: string;
  search?: AdminListSearchConfig;
  /** Single-select filters rendered next to the search box. */
  filters?: AdminListFilterConfig[];
  pagination: AdminListPaginationConfig;
  emptyState: AdminListEmptyState;
}

const SEARCH_EMPTY_ICON = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.7}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4 4" />
  </svg>
);

export function AdminListPanel<T>({
  title,
  description,
  headerActions,
  countLabel,
  columns,
  list,
  rowKey,
  tableClassName = 'wopay-table-wide',
  search,
  filters,
  pagination,
  emptyState
}: AdminListPanelProps<T>) {
  const activeFilters = filters ?? [];
  const isSearching = list.search.length > 0;
  const isFiltering = activeFilters.some(
    (filter) =>
      (list.filters[filter.key] ?? filter.defaultValue ?? '') !== (filter.defaultValue ?? '')
  );
  const isNarrowed = isSearching || isFiltering;
  const toolbarParamPrefix = search?.paramPrefix ?? pagination.paramPrefix;
  return (
    <section className="wopay-panel">
      <div className="wopay-panel-header">
        <div>
          <h2>{title}</h2>
          {description ? <p className="wopay-panel-description">{description}</p> : null}
        </div>
        <div className="wopay-panel-actions">
          <span className="wopay-panel-count">{countLabel(list.total)}</span>
          {headerActions}
        </div>
      </div>
      {search || activeFilters.length > 0 ? (
        <div className="wopay-list-toolbar">
          {search ? (
            <ListSearchBox
              paramPrefix={search.paramPrefix}
              value={list.search}
              placeholder={search.placeholder}
            />
          ) : null}
          {activeFilters.map((filter) => (
            <ListFilterSelect
              key={filter.key}
              filterKey={filter.key}
              paramPrefix={toolbarParamPrefix}
              label={filter.label}
              options={filter.options}
              defaultValue={filter.defaultValue}
              currentValue={list.filters[filter.key] ?? filter.defaultValue ?? ''}
            />
          ))}
        </div>
      ) : null}
      {list.total === 0 ? (
        isNarrowed ? (
          <div className="wopay-empty">
            <span className="wopay-empty-icon" aria-hidden="true">
              {SEARCH_EMPTY_ICON}
            </span>
            <p className="wopay-empty-title">没有匹配的记录</p>
            <p className="wopay-empty-description">
              {isSearching
                ? `没有找到与「${list.search}」匹配的结果，换个关键词试试，或清除搜索查看全部。`
                : '当前筛选条件下没有匹配的结果，试试调整或重置筛选条件。'}
            </p>
            <div className="wopay-row-actions">
              {isSearching ? <ClearListSearchButton paramPrefix={toolbarParamPrefix} /> : null}
              {isFiltering ? (
                <ClearListFiltersButton
                  paramPrefix={toolbarParamPrefix}
                  filterKeys={activeFilters.map((filter) => filter.key)}
                />
              ) : null}
            </div>
          </div>
        ) : (
          <div className="wopay-empty">
            <span className="wopay-empty-icon" aria-hidden="true">
              {emptyState.icon}
            </span>
            <p className="wopay-empty-title">{emptyState.title}</p>
            <p className="wopay-empty-description">{emptyState.description}</p>
          </div>
        )
      ) : (
        <>
          <div className="wopay-table-scroll">
            <table className={`wopay-table ${tableClassName}`}>
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column.key} className={column.headerClassName}>
                      {column.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.items.map((row) => (
                  <tr key={rowKey(row)}>
                    {columns.map((column) => (
                      <td key={column.key} className={column.cellClassName}>
                        {column.render(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ListPagination
            paramPrefix={pagination.paramPrefix}
            page={list.page}
            pageSize={list.pageSize}
            total={list.total}
            totalPages={list.totalPages}
            itemUnit={pagination.itemUnit}
          />
        </>
      )}
    </section>
  );
}
