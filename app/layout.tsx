import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'WoPay — 个人收款事件平台',
  description: '支付宝个人收款码账务流水轮询、订单匹配与 Webhook 事件广播平台'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
