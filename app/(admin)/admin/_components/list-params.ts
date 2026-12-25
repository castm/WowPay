import { DEFAULT_LIST_PAGE_SIZE, listParamKey, type ListPageSize } from '@/src/lib/list-query';

export interface ListParamUpdates {
  search?: string;
  page?: number;
  pageSize?: ListPageSize;
}

/**
 * Returns the current URL with list state applied. Search/page-size changes reset
 * the page back to 1; page 1 and the default page size are omitted for clean URLs.
 */
export function withListParams(
  pathname: string,
  currentParams: URLSearchParams,
  paramPrefix: string | undefined,
  updates: ListParamUpdates
): string {
  const params = new URLSearchParams(currentParams.toString());
  if (updates.search !== undefined) {
    const value = updates.search.trim();
    if (value) params.set(listParamKey(paramPrefix, 'q'), value);
    else params.delete(listParamKey(paramPrefix, 'q'));
    params.delete(listParamKey(paramPrefix, 'page'));
  }
  if (updates.pageSize !== undefined) {
    if (updates.pageSize === DEFAULT_LIST_PAGE_SIZE) {
      params.delete(listParamKey(paramPrefix, 'size'));
    } else {
      params.set(listParamKey(paramPrefix, 'size'), String(updates.pageSize));
    }
    params.delete(listParamKey(paramPrefix, 'page'));
  }
  if (updates.page !== undefined) {
    if (updates.page <= 1) params.delete(listParamKey(paramPrefix, 'page'));
    else params.set(listParamKey(paramPrefix, 'page'), String(updates.page));
  }
  const queryString = params.toString();
  return queryString ? `${pathname}?${queryString}` : pathname;
}
