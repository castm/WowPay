import type { NextConfig } from 'next';

const basePath = process.env.NEXT_PUBLIC_WOPAY_BASE_PATH || '/wopay';

const nextConfig: NextConfig = {
  basePath,
  experimental: {
    serverActions: { bodySizeLimit: '3mb' }
  }
};

export default nextConfig;
