import localFont from 'next/font/local';

/**
 * Self-hosted webfonts.
 *
 * These were previously three separate `@import url('https://fonts.googleapis.com/…')`
 * calls in globals.css. `next/font` self-hosts the files at build time so they are
 * served from our own origin, preloaded, and cacheable by Cloudflare like any
 * other hashed asset.
 *
 * The woff2 files under app/fonts/ are committed on purpose: `next/font/google`
 * downloads from fonts.googleapis.com during the build, and in the OpenNext
 * build environment Google can answer with a font URL that has no file
 * extension, which crashes the loader (`Cannot read properties of null
 * (reading '1')`). Local files make the build deterministic and offline-safe.
 * Same families, same weights, same typography.
 */
export const inter = localFont({
    src: [
        { path: './fonts/inter-400.woff2', weight: '400', style: 'normal' },
        { path: './fonts/inter-500.woff2', weight: '500', style: 'normal' },
        { path: './fonts/inter-600.woff2', weight: '600', style: 'normal' },
        { path: './fonts/inter-700.woff2', weight: '700', style: 'normal' },
    ],
    display: 'swap',
    variable: '--font-inter',
});

export const interTight = localFont({
    src: [
        { path: './fonts/inter-tight-500.woff2', weight: '500', style: 'normal' },
        { path: './fonts/inter-tight-600.woff2', weight: '600', style: 'normal' },
        { path: './fonts/inter-tight-700.woff2', weight: '700', style: 'normal' },
        { path: './fonts/inter-tight-800.woff2', weight: '800', style: 'normal' },
    ],
    display: 'swap',
    variable: '--font-inter-tight',
});

export const chakraPetch = localFont({
    src: [
        { path: './fonts/chakra-petch-300.woff2', weight: '300', style: 'normal' },
        { path: './fonts/chakra-petch-400.woff2', weight: '400', style: 'normal' },
        { path: './fonts/chakra-petch-500.woff2', weight: '500', style: 'normal' },
        { path: './fonts/chakra-petch-600.woff2', weight: '600', style: 'normal' },
        { path: './fonts/chakra-petch-700.woff2', weight: '700', style: 'normal' },
    ],
    display: 'swap',
    variable: '--font-chakra',
});

export const russoOne = localFont({
    src: [{ path: './fonts/russo-one-400.woff2', weight: '400', style: 'normal' }],
    display: 'swap',
    variable: '--font-russo',
});

/** Applies every font CSS variable to the document root. */
export const fontVariables = [
    inter.variable,
    interTight.variable,
    chakraPetch.variable,
    russoOne.variable,
].join(' ');
