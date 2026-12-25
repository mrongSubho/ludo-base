import { Metadata, Viewport } from 'next';
import './globals.css';
import { Providers } from './Providers';
import { fontVariables } from './fonts';
import { CANONICAL_APP_URL } from '@3077/client/appUrl';

const APP_URL = CANONICAL_APP_URL;

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: 'Ludo 3077 : The Onchain Arena',
  description: 'A futuristic onchain Ludo arena built on Base',
  openGraph: {
    title: 'Ludo 3077 : The Onchain Arena',
    description: 'A futuristic onchain Ludo arena built on Base',
    images: [`${APP_URL}/og-image.png`],
  },
  other: {
    // Farcaster Frame v2
    'fc:frame': JSON.stringify({
      version: "next",
      imageUrl: `${APP_URL}/og-image.png`,
      button: {
        title: "Play Ludo",
        action: {
          type: "launch_frame",
          name: "Ludo 3077 : The Onchain Arena",
          url: APP_URL,
          splashImageUrl: `${APP_URL}/og-image.png`,
          splashBackgroundColor: "#05070A",
        },
      },
    }),
    'fc:frame:image:aspect_ratio': '1:1',
    'base:app_id': '699c46f96a71d5dab092bfb0',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
};

/**
 * Wave 9.3 — Synchronous pre-paint boot script replacing root `await cookies()`.
 * Reconciles `ludo-theme`, `token-style`, and `ludo-motion` cookies onto
 * `document.body.className` before first paint so static routes (`/about`,
 * `/privacy`, `/terms`) can be statically rendered & edge-cached with zero FOUC.
 */
const PREPAINT_PREFS_SCRIPT = `(function(){try{var c=document.cookie||'';var get=function(k){var m=c.match(new RegExp('(?:^|;\\\\s*)'+k+'=([^;]*)'));return m?decodeURIComponent(m[1]):'';};var t=get('ludo-theme')||((typeof localStorage!=='undefined'&&localStorage.getItem('ludo-theme'))||'');var s=get('token-style')||((typeof localStorage!=='undefined'&&localStorage.getItem('token-style'))||'');var mp=get('ludo-motion')||((typeof localStorage!=='undefined'&&localStorage.getItem('ludo-motion'))||'');var tc='theme-3077';if(t==='retro'||t==='dark'||t==='ui')tc='theme-retro-futurism';else if(t==='light'||t==='porcelain')tc='theme-daybreak';else if(!t&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches)tc='theme-daybreak';var tok=s==='pawn'?'':' token-style-orb';var mot=mp==='full'?' motion-force-full':mp==='reduced'?' motion-force-reduced':'';var apply=function(){if(document.body){document.body.className=tc+tok+mot;}};apply();if(!document.body){var obs=new MutationObserver(function(){if(document.body){apply();obs.disconnect();}});obs.observe(document.documentElement,{childList:true,subtree:true});}if(!t&&window.matchMedia){var mq=window.matchMedia('(prefers-color-scheme: dark)');var onChange=function(e){document.body.className=(e.matches?'theme-3077':'theme-daybreak')+tok+mot;};if(mq.addEventListener)mq.addEventListener('change',onChange);}}catch(_){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={fontVariables}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREPAINT_PREFS_SCRIPT }} />
      </head>
      <body className="theme-3077 token-style-orb" suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
