import { describe, expect, it } from 'vitest';
import { withListParams } from '@/app/(admin)/admin/_components/list-params';

describe('withListParams filters', () => {
  it('sets a filter and resets the page while keeping search', () => {
    const href = withListParams(
      '/admin/orders',
      new URLSearchParams('page=3&q=abc'),
      undefined,
      { filters: { status: 'paid' } }
    );
    expect(href).toBe('/admin/orders?q=abc&f_status=paid');
  });

  it('sets multiple filters in one update', () => {
    const href = withListParams('/admin/orders', new URLSearchParams(), undefined, {
      filters: { status: 'paid', app: 'app_rec_1' }
    });
    expect(href).toBe('/admin/orders?f_status=paid&f_app=app_rec_1');
  });

  it('removes a filter param when its value is empty and resets the page', () => {
    const href = withListParams(
      '/admin/orders',
      new URLSearchParams('f_status=paid&page=2'),
      undefined,
      { filters: { status: '' } }
    );
    expect(href).toBe('/admin/orders');
  });

  it('namespaces filter params for prefixed lists', () => {
    const href = withListParams(
      '/admin/deliveries',
      new URLSearchParams('deliveries_f_status=success&deliveries_page=4'),
      'deliveries',
      { filters: { status: 'abandoned' } }
    );
    expect(href).toBe('/admin/deliveries?deliveries_f_status=abandoned');
  });

  it('clears search and every filter key together (reset button behavior)', () => {
    const href = withListParams(
      '/admin/deliveries',
      new URLSearchParams(
        'deliveries_q=paid&deliveries_page=4&deliveries_f_type=order.paid&deliveries_f_archived=archived'
      ),
      'deliveries',
      { search: '', filters: { type: '', archived: '' } }
    );
    expect(href).toBe('/admin/deliveries');
  });

  it('omits the default page size while writing filters', () => {
    const href = withListParams(
      '/admin/orders',
      new URLSearchParams('size=10&f_archived=archived'),
      undefined,
      { pageSize: 10, filters: { archived: '' } }
    );
    expect(href).toBe('/admin/orders');
  });
});
