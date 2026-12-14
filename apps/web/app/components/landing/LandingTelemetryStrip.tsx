"use client";

import React, { useEffect, useState } from 'react';

export default function LandingTelemetryStrip() {
  const [onlineCount, setOnlineCount] = useState<number | null>(null);
  const [openQueueCount, setOpenQueueCount] = useState<number | null>(null);

  useEffect(() => {
    const fetchTelemetry = async () => {
      try {
        const [onlineRes, poolsRes] = await Promise.allSettled([
          fetch('/api/presence/online?limit=50', { signal: AbortSignal.timeout(6000) }),
          fetch('/api/matchmaking/pools?gameMode=power&matchType=2v2', {
            signal: AbortSignal.timeout(6000),
          }),
        ]);

        if (onlineRes.status === 'fulfilled' && onlineRes.value.ok) {
          const data = await onlineRes.value.json();
          if (Array.isArray(data.players)) {
            setOnlineCount(data.players.length);
          }
        }

        if (poolsRes.status === 'fulfilled' && poolsRes.value.ok) {
          const data = await poolsRes.value.json();
          if (data?.pools && typeof data.pools === 'object') {
            const total = Object.values(data.pools as Record<string, number>).reduce(
              (sum, n) => sum + (Number(n) || 0),
              0,
            );
            setOpenQueueCount(total);
          }
        }
      } catch {
        /* keep fallback display */
      }
    };

    void fetchTelemetry();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchTelemetry();
      }
    }, 30000);

    return () => clearInterval(interval);
  }, []);

  const stats = [
    {
      label: 'Live Arena Presence',
      value: onlineCount !== null ? `${onlineCount} Active Operators` : 'Realtime Synced',
      sub: openQueueCount !== null && openQueueCount > 0 ? `${openQueueCount} queued now` : '24/7 matchmaking',
    },
    {
      label: 'Deterministic Modes',
      value: '5 Rule Engines',
      sub: 'Power · Classic · Quicky · Snakes · CTF',
    },
    {
      label: 'Match Authority',
      value: 'Durable Object Rooms',
      sub: 'Server-authoritative CSPRNG dice',
    },
    {
      label: 'Onchain Escrow',
      value: 'Zero-Gas Vaults',
      sub: 'Non-custodial CHIPS pools on Base',
    },
  ] as const;

  return (
    <div className="w-full border-y border-line-soft bg-surface-panel/45 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-6 lg:px-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line-soft">
        {stats.map((item) => (
          <div key={item.label} className="py-6 sm:px-6 first:sm:pl-0 last:sm:pr-0 flex flex-col gap-1">
            <span className="text-ludo-xs font-mono text-ink-faint">{item.label}</span>
            <span className="text-ludo-lg font-bold text-ink-strong tabular-nums">
              {item.value}
            </span>
            <span className="text-ludo-xs text-ink-muted">{item.sub}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
