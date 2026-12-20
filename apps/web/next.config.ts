import type { NextConfig } from "next";
import { execSync } from 'child_process';
import path from 'path';

const getGitHash = () => {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim();
  } catch (_e) {
    return 'unknown';
  }
};

// Monotonic per-commit build number → PATCH in lib/version.ts (v0.1.N-beta).
const getBuildNumber = () => {
  try {
    return execSync('git rev-list --count HEAD').toString().trim();
  } catch (_e) {
    return '';
  }
};

const nextConfig: NextConfig = {
  transpilePackages: [
    '@3077/engine',
    '@3077/tokens',
    '@3077/protocol',
    '@3077/web3',
    '@3077/client',
    '@3077/server',
  ],
  outputFileTracingRoot: path.join(__dirname, '../../'),
  // Phase 6 hygiene: trim the client bundle at the import level. react-icons
  // and framer-motion are barrel packages — without this, one icon import
  // pulls every icon. canvas-confetti is single-entry but listed for intent.
  experimental: {
    optimizePackageImports: ['react-icons', 'framer-motion', 'canvas-confetti'],
  },
  // Strip console.* from production builds, keeping error/warn for the
  // telemetry pipeline (captureException paths log through those).
  compiler: {
    removeConsole: {
      exclude: ['error', 'warn'],
    },
  },
  env: {
    NEXT_PUBLIC_GIT_HASH: getGitHash(),
    NEXT_PUBLIC_BUILD_NUMBER: getBuildNumber(),
  },
  turbopack: {},
  webpack: (config) => {
    config.resolve.fallback = {
      ...config.resolve.fallback,
      'pino-pretty': false,
      'lokijs': false,
      'encoding': false
    };
    config.resolve.alias = {
      ...config.resolve.alias,
      "@react-native-async-storage/async-storage": false,
    };
    return config;
  },

  // Full-project `tsc` is clean (see CI). Keep the gate on.
  typescript: {
    ignoreBuildErrors: false,
  },

  async headers() {
    return [
      {
        // Wave 9.3: Keep root `/` uncached so Farcaster/Coinbase webviews never pin a stale
        // arena shell, while allowing static informational routes (`/about`, `/privacy`, `/terms`)
        // to be statically generated and edge-cached.
        source: '/:path((?!_next/|api/|about$|privacy$|terms$|.*\\.[^/]+$).*)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, no-cache, must-revalidate, max-age=0',
          },
        ],
      },
      {
        // T3-C13: Default no-store on API responses; public cacheable routes set explicit Cache-Control.
        source: '/api/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, no-cache, must-revalidate',
          },
        ],
      },
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains; preload',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
          },
          {
            key: 'Reporting-Endpoints',
            value: 'csp-endpoint="/api/csp-report"',
          },
          {
            // T3-C13: Enforcing CSP so frame-ancestors clickjacking & script-src protections are active.
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://keys.coinbase.com",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data:",
              "media-src 'self' data: blob:",
              "worker-src 'self' blob:",
              // Allow blob: in connect-src so Three.js GLTFLoader/ImageBitmapLoader can decode embedded GLB textures locally (same-origin memory only).
              "connect-src 'self' blob: https://*.supabase.co wss://*.supabase.co wss://play.ludobase.live https://sepolia.base.org https://base-sepolia-rpc.publicnode.com https://mainnet.base.org https://base-rpc.publicnode.com https://*.coinbase.com https://*.cdp.coinbase.com https://*.walletconnect.com https://*.walletconnect.org wss://*.walletconnect.com wss://*.walletconnect.org https://*.reown.com wss://*.reown.com https://*.ingest.us.sentry.io",
              "frame-src 'self' https://keys.coinbase.com https://*.coinbase.com https://verify.walletconnect.com https://verify.walletconnect.org https://secure.walletconnect.org",
              "frame-ancestors 'self' https://warpcast.com https://*.warpcast.com https://farcaster.xyz https://*.farcaster.xyz https://*.coinbase.com https://base.org https://*.base.org",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              'upgrade-insecure-requests',
              'report-uri /api/csp-report',
              'report-to csp-endpoint',
            ].join('; '),
          },
        ],
      },
    ];
  },
};

export default nextConfig;

// Cloudflare Workers local dev: lets `next dev` resolve workerd bindings.
// Inert under `next build` / `next start` / Vercel — only the preview/dev
// path consumes it. (opennext adapter, pinned to Next 16.1.x support.)
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
initOpenNextCloudflareForDev();