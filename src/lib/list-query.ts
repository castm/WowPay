import type { DatabaseSync } from 'node:sqlite';

export const LIST_PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export type ListPageSize = (typeof LIST_PAGE_SIZE_OPTIONS)[number];
export const DEFAULT_LIST_PAGE_SIZE: ListPageSize = 10;

const MAX_SEARCH_LENGTH = 100;

export type ListSearchParamValue = string | string[] | undefined;
export type ListSearchParams = Record<string, ListSearchParamValue>;

export interface ListFilterOption {
  value: string;
  label: string;
}

export interface ListFilterDefinition {
  key: string;
  label: string;
  options: ListFilterOption[];
  // Static, trusted SQL boolean expression with exactly one `?` placeholder.
  columnSql: string;
  defaultValue?: string;
}

export interface ListQuery {
  page: number;
  pageSize: ListPageSize;
  search: string;
  filters: Record<string, string>;
}

export interface ListPage<T> {
  items: T[];
  total: number;
  /** Effective page, clamped to the available range. */
  page: number;
  pageSize: ListPageSize;
  totalPages: number;
  search: string;
  filters: Record<string, string>;
}

export type PageItem = number | 'ellipsis';

/** URL parameter names for one list: `q` / `page` / `size` / `f_<key>`, optionally namespaced per panel. */
export function listParamKey(
  paramPrefix: string | undefined,
  name: 'q' | 'page' | 'size' | `f_${string}`
): string {
  return paramPrefix ? `${paramPrefix}_${name}` : name;
}

function firstParam(value: ListSearchParamValue): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function normalizeListQuery(input: {
  page?: string | number | null;
  pageSize?: string | number | null;
  search?: string | null;
  filters?: Record<string, string | null | undefined>;
}): ListQuery {
  const parsedPage = Number.parseInt(String(input.page ?? ''), 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const parsedPageSize = Number(input.pageSize);
  const pageSize: ListPageSize = (LIST_PAGE_SIZE_OPTIONS as readonly number[]).includes(parsedPageSize)
    ? (parsedPageSize as ListPageSize)
    : DEFAULT_LIST_PAGE_SIZE;
  const search = (input.search ?? '').trim().slice(0, MAX_SEARCH_LENGTH);
  const filters: Record<string, string> = {};
  for (const [key, raw] of Object.entries(input.filters ?? {})) {
    const value = (raw ?? '').trim();
    if (value) filters[key] = value;
  }
  return { page, pageSize, search, filters };
}

export function readListQuery(
  searchParams: ListSearchParams,
  paramPrefix?: string,
  filterKeys: string[] = []
): ListQuery {
  const filters: Record<string, string | null | undefined> = {};
  for (const key of filterKeys) {
    filters[key] = firstParam(searchParams[listParamKey(paramPrefix, `f_${key}`)]);
  }
  return normalizeListQuery({
    page: firstParam(searchParams[listParamKey(paramPrefix, 'page')]),
    pageSize: firstParam(searchParams[listParamKey(paramPrefix, 'size')]),
    search: firstParam(searchParams[listParamKey(paramPrefix, 'q')]),
    filters
  });
}

/** Escapes LIKE wildcards so user input is matched literally (use with `ESCAPE '\'`). */
export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function effectiveFilters(
  query: ListQuery,
  filterDefinitions: ListFilterDefinition[]
): Record<string, string> {
  const effective: Record<string, string> = {};
  for (const definition of filterDefinitions) {
    const allowed = new Set(definition.options.map((option) => option.value));
    const candidate = query.filters[definition.key] ?? definition.defaultValue;
    const value =
      candidate !== undefined && allowed.has(candidate) ? candidate : definition.defaultValue;
    if (value !== undefined && value !== '' && allowed.has(value)) {
      effective[definition.key] = value;
    }
  }
  return effective;
}

export function buildFilterWhere(
  query: ListQuery,
  filterDefinitions: ListFilterDefinition[]
): { whereSql: string; params: string[] } {
  const effective = effectiveFilters(query, filterDefinitions);
  const conditions: string[] = [];
  const params: string[] = [];
  for (const definition of filterDefinitions) {
    const value = effective[definition.key];
    if (value === undefined) continue;
    conditions.push(`(${definition.columnSql})`);
    params.push(value);
  }
  return { whereSql: conditions.join(' AND '), params };
}

export const ARCHIVED_FILTER_KEY = 'archived';

export function archivedFilterDefinition(columnSql: string): ListFilterDefinition {
  return {
    key: ARCHIVED_FILTER_KEY,
    label: '归档状态',
    options: [
      { value: 'active', label: '未归档' },
      { value: 'archived', label: '已归档' }
    ],
    columnSql: `CASE WHEN ${columnSql} IS NULL THEN 'active' ELSE 'archived' END = ?`,
    defaultValue: 'active'
  };
}

export function buildSearchWhere(
  search: string,
  searchColumns: string[]
): { whereSql: string; params: string[] } {
  const term = search.trim();
  if (!term || searchColumns.length === 0) return { whereSql: '', params: [] };
  const pattern = `%${escapeLikePattern(term)}%`;
  const conditions = searchColumns.map((expression) => `${expression} LIKE ? ESCAPE '\\'`);
  return {
    whereSql: `WHERE (${conditions.join(' OR ')})`,
    params: searchColumns.map(() => pattern)
  };
}

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

/**
 * Builds a SQL expression that matches both the raw enum value and its display
 * label (e.g. `paid` and `已支付`). Only pass static, trusted dictionaries.
 */
export function enumSearchExpression(columnSql: string, labels: Record<string, string>): string {
  const whenClauses = Object.entries(labels)
    .map(
      ([value, label]) =>
        `WHEN '${escapeSqlLiteral(value)}' THEN '${escapeSqlLiteral(`${value} ${label}`)}'`
    )
    .join(' ');
  return `(CASE ${columnSql} ${whenClauses} ELSE ${columnSql} END)`;
}

export interface PaginatedQuerySpec {
  /** Trusted SQL fragment, e.g. `SELECT o.*`. */
  selectSql: string;
  /** Trusted SQL fragment including joins, e.g. `FROM orders o LEFT JOIN apps a ON a.id = o.app_id`. */
  fromSql: string;
  /** Trusted ORDER BY fragment with a stable tiebreaker. */
  orderBySql: string;
  /** Trusted SQL expressions searched with a single keyword (OR-ed together). */
  searchColumns: string[];
  filters?: ListFilterDefinition[];
}

export function queryPaginated<Row, T>(
  database: DatabaseSync,
  spec: PaginatedQuerySpec,
  query: ListQuery,
  mapRow: (row: Row) => T
): ListPage<T> {
  const filterDefinitions = spec.filters ?? [];
  const searchWhere = buildSearchWhere(query.search, spec.searchColumns);
  const filterWhere = buildFilterWhere(query, filterDefinitions);
  const whereSql = searchWhere.whereSql && filterWhere.whereSql
    ? `${searchWhere.whereSql} AND (${filterWhere.whereSql})`
    : searchWhere.whereSql || (filterWhere.whereSql ? `WHERE ${filterWhere.whereSql}` : '');
  const params = [...searchWhere.params, ...filterWhere.params];
  const totalRow = database
    .prepare(`SELECT COUNT(*) AS total ${spec.fromSql} ${whereSql}`)
    .get(...params) as { total: number } | undefined;
  const total = Number(totalRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(Math.max(1, query.page), totalPages);
  const offset = (page - 1) * query.pageSize;
  const rows = database
    .prepare(
      `${spec.selectSql} ${spec.fromSql} ${whereSql} ORDER BY ${spec.orderBySql} LIMIT ? OFFSET ?`
    )
    .all(...params, query.pageSize, offset) as Row[];
  return {
    items: rows.map(mapRow),
    total,
    page,
    pageSize: query.pageSize,
    totalPages,
    search: query.search,
    filters: effectiveFilters(query, filterDefinitions)
  };
}

/** Classic pagination window: first/last always, current ±1, ellipsis for gaps. */
export function buildPageItems(currentPage: number, totalPages: number): PageItem[] {
  if (totalPages <= 7) {
    return Array.from({ length: Math.max(0, totalPages) }, (_, index) => index + 1);
  }
  const pages = new Set<number>([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
  if (currentPage <= 4) {
    for (let page = 2; page <= 5; page += 1) pages.add(page);
  }
  if (currentPage >= totalPages - 3) {
    for (let page = totalPages - 4; page <= totalPages - 1; page += 1) pages.add(page);
  }
  const sortedPages = [...pages]
    .filter((page) => page >= 1 && page <= totalPages)
    .sort((left, right) => left - right);
  const items: PageItem[] = [];
  let previousPage = 0;
  for (const page of sortedPages) {
    if (previousPage > 0 && page - previousPage > 1) items.push('ellipsis');
    items.push(page);
    previousPage = page;
  }
  return items;
}
