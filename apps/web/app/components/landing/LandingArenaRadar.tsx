"use client";

import React, { useEffect, useState } from 'react';
import { ArenaLaunchConfig } from '@/hooks/useDesktopLandingGate';
import { EyeSpectateIcon } from '../icons';

interface LandingArenaRadarProps {
  onEnterArena: (config?: ArenaLaunchConfig) => void;
}

interface LeaderboardItem {
  username?: string;
  player_id: string;
  profit?: number;
  wins?: number;
}

interface PublicActivity {
  id: string;
  actor_id?: string;
  type: string;
  actor?: { username?: string | null; wallet_address?: string } | null;
  created_at: string;
}

export default function LandingArenaRadar({ onEnterArena }: LandingArenaRadarProps) {
  const [leaders, setLeaders] = useState<LeaderboardItem[]>([]);
  const [activities, setActivities] = useState<PublicActivity[]>([]);
  const [spectateCode, setSpectateCode] = useState('');

  useEffect(() => {
    fetch('/api/predictors/board', { signal: AbortSignal.timeout(6000) })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data)) {
          setLeaders(data.slice(0, 5));
        }
      })
      .catch(() => {});

    fetch('/api/activities', { signal: AbortSignal.timeout(6000) })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data)) {
          setActivities(data.slice(0, 4));
        }
      })
      .catch(() => {});
  }, []);

  const handleSpectateRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = spectateCode.trim().replace(/^#/, '').toUpperCase();
    if (!clean) return;
    onEnterArena({ spectateRoomCode: clean });
  };

  return (
    <section id="leaderboard" className="w-full max-w-7xl mx-auto px-6 lg:px-8 py-20 lg:py-24 border-t border-line-soft">
      <div className="flex flex-col gap-2 max-w-xl mb-10">
        <span className="text-ludo-xs font-mono uppercase tracking-[0.18em] text-accent">
          Live Arena &amp; Predictions
        </span>
        <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-ink-strong">
          Watch live tables. Predict every turn.
        </h2>
        <p className="text-sm sm:text-base text-ink-muted leading-relaxed">
          Spectate the 24/7 AI broadcast room, tune into a live room code, or climb the daily predictor standings.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Cols: Live Broadcast & Spectate */}
        <div className="lg:col-span-7 landing-card p-7 flex flex-col gap-5">
          <div className="flex items-center justify-between border-b border-line-soft pb-4">
            <div className="flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-positive" />
              <span className="text-ludo-lg font-bold text-ink-strong">
                24/7 Exhibition Broadcast
              </span>
            </div>
            <span className="text-ludo-xs font-mono text-ink-faint">Realtime Stream</span>
          </div>

          <div className="p-4 rounded-[12px] bg-surface-recessed border border-line-strong flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-col gap-1">
              <span className="font-mono text-ludo-md font-bold text-ink-strong">
                #ARENA-POWER-4P
              </span>
              <span className="text-ludo-xs text-ink-muted">
                Power Arena · 4-Seat AI Exhibition · Live Spectator Predictions
              </span>
            </div>

            <button
              type="button"
              onClick={() => onEnterArena({ spectateRoomCode: 'ARENA-POWER-4P' })}
              className="h-9 px-4 rounded-lg bg-accent text-accent-ink text-ludo-xs font-bold inline-flex items-center gap-1.5 hover:brightness-105 transition-opacity cursor-pointer"
            >
              <EyeSpectateIcon className="w-3.5 h-3.5" active />
              <span>Watch Live</span>
            </button>
          </div>

          <form onSubmit={handleSpectateRoom} className="flex items-center gap-2">
            <input
              type="text"
              value={spectateCode}
              onChange={(e) => setSpectateCode(e.target.value)}
              placeholder="Enter room code to spectate"
              maxLength={12}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="flex-1 h-10 px-3.5 rounded-[10px] bg-surface-recessed border border-line-soft focus:border-accent focus:outline-none text-ludo-xs font-mono text-ink-strong placeholder:text-ink-faint"
            />
            <button
              type="submit"
              disabled={!spectateCode.trim()}
              className="h-10 px-4 rounded-[10px] text-ludo-xs font-bold bg-surface-panel text-ink-strong border border-line-soft hover:border-accent disabled:opacity-40 transition-colors cursor-pointer"
            >
              Spectate
            </button>
          </form>

          {activities.length > 0 && (
            <div className="flex flex-col gap-2 pt-3 border-t border-line-soft">
              <span className="text-ludo-xs font-mono text-ink-faint">Recent Arena Feed</span>
              {activities.map((act) => (
                <div
                  key={act.id}
                  className="px-3.5 py-2.5 rounded-[10px] bg-surface-recessed/60 border border-line-soft flex items-center justify-between gap-3 text-ludo-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
                    <span className="font-semibold text-ink-strong truncate">
                      {act.actor?.username || (act.actor_id ? `${act.actor_id.slice(0, 8)}…` : 'Operator')}
                    </span>
                    <span className="text-ink-muted truncate">
                      {act.type.replace(/_/g, ' ').toLowerCase()}
                    </span>
                  </div>
                  <span className="font-mono text-ink-faint shrink-0 tabular-nums">
                    {new Date(act.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right 5 Cols: Predictor Standings */}
        <div className="lg:col-span-5 landing-card p-7 flex flex-col gap-5">
          <div className="flex items-center justify-between border-b border-line-soft pb-4">
            <span className="text-ludo-lg font-bold text-ink-strong">
              Top Predictors
            </span>
            <span className="text-ludo-xs font-mono text-accent">Today (UTC)</span>
          </div>

          <div className="flex flex-col gap-2">
            {leaders.length === 0 ? (
              <div className="p-5 rounded-[12px] bg-surface-recessed/60 border border-line-soft text-ludo-xs text-ink-muted text-center">
                No settled predictions yet today — watch live to claim #1.
              </div>
            ) : (
              leaders.map((p, idx) => (
                <div
                  key={p.player_id}
                  className="flex items-center justify-between p-3 rounded-[10px] bg-surface-recessed border border-line-soft text-ludo-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-md flex items-center justify-center font-bold font-mono shrink-0 ${
                        idx === 0
                          ? 'bg-accent text-accent-ink'
                          : 'bg-surface-panel text-ink-muted border border-line-soft'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="font-bold text-ink-strong truncate">
                        {p.username || p.player_id.slice(0, 10)}
                      </span>
                      <span className="font-mono text-ink-faint">
                        {p.wins !== undefined ? `${p.wins} wins` : 'Predictor'}
                      </span>
                    </div>
                  </div>

                  <span
                    className={`font-mono font-bold tabular-nums shrink-0 ${
                      (p.profit ?? 0) >= 0 ? 'text-positive' : 'text-warn'
                    }`}
                  >
                    {(p.profit ?? 0) >= 0 ? '+' : ''}
                    {typeof p.profit === 'number' ? p.profit.toLocaleString() : '0'} pts
                  </span>
                </div>
              ))
            )}
          </div>

          <button
            type="button"
            onClick={() => onEnterArena()}
            className="w-full h-10 rounded-[10px] text-ludo-xs font-bold bg-surface-recessed border border-line-soft hover:border-accent text-ink-strong transition-colors cursor-pointer"
          >
            Open Full Rankings →
          </button>
        </div>
      </div>
    </section>
  );
}
