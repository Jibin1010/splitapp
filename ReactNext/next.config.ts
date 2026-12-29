import type { NextConfig } from 'next'

const posthogHost = (process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com')
  .trim()
  .replace(/\/+$/, '')
const posthogAssetsHost = posthogHost.includes('eu.i.posthog.com')
  ? 'https://eu-assets.i.posthog.com'
  : 'https://us-assets.i.posthog.com'

const nextConfig: NextConfig = {
  reactStrictMode: true,
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      {
        source: '/ingest/static/:path*',
        destination: `${posthogAssetsHost}/static/:path*`,
      },
      {
        source: '/ingest/:path*',
        destination: `${posthogHost}/:path*`,
      },
    ]
  },
}

export default nextConfig
