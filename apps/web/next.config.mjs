/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@infa/shared-types'],
  async headers() {
    return [
      // Tenant/session pages must never be reused from a browser or proxy cache.
      {
        source: '/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store, max-age=0, must-revalidate' },
          { key: 'Pragma', value: 'no-cache' },
          { key: 'Expires', value: '0' },
        ],
      },
      // Keep the same guarantee for CSS/JS assets during local development.
      // A fresh dev process and a fresh asset response avoid stale/missing .next output.
      {
        source: '/_next/static/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store, max-age=0, must-revalidate' },
        ],
      },
    ];
  },
};

export default nextConfig;
