/**
 * 120fps Skia Cubic-Bézier Snakes & Ladders Overlay (`apps/mobile/src/board/SnakesBezier.tsx`).
 *
 * Consumes `SNAKES_ALL_LINKS`, `SNAKES_SVG_SIZE`, and `computeSnakesCubicBezier`
 * directly from `@3077/engine` so every ladder rung and S-coiled serpent matches
 * the authoritative `snakes10` jump graph pixel-for-pixel.
 */

import React, { useMemo } from 'react';
import { Circle, Group, Line, Path, Skia } from '@shopify/react-native-skia';
import {
  SNAKES_ALL_LINKS,
  SNAKES_SVG_SIZE,
  computeSnakesCubicBezier,
  type SnakesLink,
} from '@3077/engine/engine/snakes';

export interface SnakesBezierProps {
  boardSizePx: number;
}

interface CompiledLinkGeometry {
  link: SnakesLink;
  skiaPath: ReturnType<typeof Skia.Path.Make>;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  rungs: Array<{ x1: number; y1: number; x2: number; y2: number }>;
}

export function SnakesBezier({ boardSizePx }: SnakesBezierProps) {
  const scale = boardSizePx / SNAKES_SVG_SIZE;

  const compiled = useMemo<CompiledLinkGeometry[]>(() => {
    return SNAKES_ALL_LINKS.map((link) => {
      const segs = computeSnakesCubicBezier(link);
      const builder = Skia.PathBuilder.Make();
      const first = segs[0];
      const last = segs[segs.length - 1];
      const sx = (first?.p0.x ?? 0) * scale;
      const sy = (first?.p0.y ?? 0) * scale;
      const ex = (last?.p3.x ?? 0) * scale;
      const ey = (last?.p3.y ?? 0) * scale;

      if (first) {
        builder.moveTo(sx, sy);
        for (const seg of segs) {
          builder.cubicTo(
            seg.p1.x * scale,
            seg.p1.y * scale,
            seg.p2.x * scale,
            seg.p2.y * scale,
            seg.p3.x * scale,
            seg.p3.y * scale,
          );
        }
      }
      const path = builder.build();

      const rungs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      if (link.kind === 'ladder') {
        const dx = ex - sx;
        const dy = ey - sy;
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * (8 * scale * 10);
        const ny = (dx / len) * (8 * scale * 10);
        const rungCount = Math.max(4, Math.round(len / (22 * scale * 10)));
        for (let i = 1; i < rungCount; i++) {
          const t = i / rungCount;
          const cx = sx + dx * t;
          const cy = sy + dy * t;
          rungs.push({
            x1: cx - nx * 0.5,
            y1: cy - ny * 0.5,
            x2: cx + nx * 0.5,
            y2: cy + ny * 0.5,
          });
        }
      }

      return {
        link,
        skiaPath: path,
        startX: sx,
        startY: sy,
        endX: ex,
        endY: ey,
        rungs,
      };
    });
  }, [scale]);

  return (
    <Group>
      {compiled.map((item) => {
        if (item.link.kind === 'ladder') {
          return (
            <Group key={item.link.id}>
              <Path
                path={item.skiaPath}
                color="rgba(250, 204, 21, 0.9)"
                style="stroke"
                strokeWidth={Math.max(3, boardSizePx * 0.011)}
                strokeCap="round"
              />
              {item.rungs.map((r, idx) => (
                <Line
                  key={`${item.link.id}-r-${idx}`}
                  p1={{ x: r.x1, y: r.y1 }}
                  p2={{ x: r.x2, y: r.y2 }}
                  color="#FDE047"
                  strokeWidth={Math.max(2, boardSizePx * 0.006)}
                />
              ))}
            </Group>
          );
        }

        const isBoss = item.link.id === 'S3';
        return (
          <Group key={item.link.id}>
            <Path
              path={item.skiaPath}
              color={isBoss ? '#F59E0B' : '#EF4444'}
              style="stroke"
              strokeWidth={Math.max(4.5, boardSizePx * (isBoss ? 0.018 : 0.013))}
              strokeCap="round"
            />
            <Circle
              cx={item.startX}
              cy={item.startY}
              r={Math.max(5, boardSizePx * (isBoss ? 0.018 : 0.014))}
              color={isBoss ? '#FBBF24' : '#F87171'}
            />
            <Circle
              cx={item.endX}
              cy={item.endY}
              r={Math.max(3, boardSizePx * 0.008)}
              color="#7F1D1D"
            />
          </Group>
        );
      })}
    </Group>
  );
}
