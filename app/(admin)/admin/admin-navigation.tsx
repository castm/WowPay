'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

interface AdminNavigationItem {
  href: string;
  label: string;
  icon: ReactNode;
}

const ICON_PROPS = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
};

const ADMIN_NAVIGATION_ITEMS: AdminNavigationItem[] = [
  {
    href: '/admin',
    label: '概览',
    icon: (
      <svg {...ICON_PROPS}>
        <rect x="3" y="3" width="7" height="9" rx="1.5" />
        <rect x="14" y="3" width="7" height="5" rx="1.5" />
        <rect x="14" y="12" width="7" height="9" rx="1.5" />
        <rect x="3" y="16" width="7" height="5" rx="1.5" />
      </svg>
    )
  },
  {
    href: '/admin/accounts',
    label: '支付宝账号',
    icon: (
      <svg {...ICON_PROPS}>
        <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
        <path d="M2.5 10h19" />
        <path d="M6 15h4" />
      </svg>
    )
  },
  {
    href: '/admin/apps',
    label: '业务应用',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
        <path d="M9 10.5 7 12l2 1.5" />
        <path d="m15 10.5 2 1.5-2 1.5" />
      </svg>
    )
  },
  {
    href: '/admin/orders',
    label: '订单',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M6 3.5h9l3 3V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z" />
        <path d="M14.5 3.5V7H18" />
        <path d="M9 12h6" />
        <path d="M9 16h4" />
      </svg>
    )
  },
  {
    href: '/admin/receipts',
    label: '到账流水',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M4 18V9" />
        <path d="M9.5 18V5" />
        <path d="M15 18v-6" />
        <path d="M20.5 18V8" />
      </svg>
    )
  },
  {
    href: '/admin/deliveries',
    label: '事件投递',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M12 3.5v10" />
        <path d="m8.5 10 3.5 3.5 3.5-3.5" />
        <path d="M4.5 16.5v2A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
      </svg>
    )
  },
  {
    href: '/admin/settings',
    label: '设置',
    icon: (
      <svg {...ICON_PROPS}>
        <circle cx="12" cy="12" r="3.2" />
        <path d="M19.4 14.6a1.6 1.6 0 0 0 .32 1.76l.06.06a1.9 1.9 0 1 1-2.7 2.7l-.06-.06a1.6 1.6 0 0 0-2.72 1.14v.18a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-2.78-1.1l-.06.06a1.9 1.9 0 1 1-2.7-2.7l.06-.06a1.6 1.6 0 0 0-1.14-2.72h-.18a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.1-2.78l-.06-.06a1.9 1.9 0 1 1 2.7-2.7l.06.06a1.6 1.6 0 0 0 1.76.32h.08a1.6 1.6 0 0 0 .96-1.46v-.18a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 2.72 1.14l.06-.06a1.9 1.9 0 1 1 2.7 2.7l-.06.06a1.6 1.6 0 0 0-.32 1.76v.08a1.6 1.6 0 0 0 1.46.96h.18a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.46.96z" />
      </svg>
    )
  }
];

function isNavigationItemActive(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminNavigation() {
  const pathname = usePathname();
  return (
    <nav className="wopay-nav" aria-label="后台主导航">
      {ADMIN_NAVIGATION_ITEMS.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="wopay-nav-link"
          aria-current={isNavigationItemActive(pathname, item.href) ? 'page' : undefined}
        >
          <span className="wopay-nav-icon" aria-hidden="true">
            {item.icon}
          </span>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
