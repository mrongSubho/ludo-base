/**
 * 120fps Skia Vector Board Renderer (`apps/mobile/src/board/BoardGrid.tsx`).
 *
 * Renders `standard` (15×15), `mini11_1v1` (11×11 Quicky), and `snakes10` (10×10 Snakes)
 * board geometries directly from `@3077/engine` (`getBoardProfile`, `buildSnakesGridTiles`,
 * `CORNER_SLOTS`) with power-tile indicators and CTF flag beacons.
 */

import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Circle, Group, RoundedRect } from '@shopify/react-native-skia';
import { getBoardProfile, type PlayerColor } from '@3077/engine/core';
import { buildSnakesGridTiles, SNAKES_GRID_SIZE } from '@3077/engine/engine/snakes';
import type { BoardVariant, ColorCorner, CtfFlagState, PowerTilePublic } from '@3077/engine/types';
import { SnakesBezier } from './SnakesBezier';

export const SEAT_PALETTE: Readonly<Record<PlayerColor, string>> = {
  green: '#22C55E',
  yellow: '#EAB308',
  blue: '#3B82F6',
  red: '#EF4444',
};

export interface BoardGridProps {
  sizePx: number;
  variant?: BoardVariant;
  gameMode?: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
  colorCorner?: ColorCorner;
  powerTiles?: readonly PowerTilePublic[];
  ctfState?: CtfFlagState | null;
  children?: React.ReactNode;
}

const DEFAULT_CORNERS: ColorCorner = {
  green: 'BL',
  yellow: 'BR',
  blue: 'TR',
  red: 'TL',
};

export function BoardGrid({
  sizePx,
  variant = 'standard',
  gameMode = 'classic',
  colorCorner = DEFAULT_CORNERS,
  powerTiles = [],
  ctfState = null,
  children,
}: BoardGridProps) {
  const isSnakes = gameMode === 'snakes' || variant === 'snakes10';
  const profile = getBoardProfile(variant);
  const gridDim = isSnakes ? SNAKES_GRID_SIZE : profile.gridSize;
  const cellPx = sizePx / gridDim;

  const snakesTiles = useMemo(() => (isSnakes ? buildSnakesGridTiles() : []), [isSnakes]);

  const cornerColorMap = useMemo(() => {
    const map: Partial<Record<'TL' | 'TR' | 'BL' | 'BR', PlayerColor>> = {};
    (Object.keys(colorCorner) as PlayerColor[]).forEach((color) => {
      const corner = colorCorner[color];
      if (corner) map[corner] = color;
    });
    return map;
  }, [colorCorner]);

  const yardSpan = gridDim === 11 ? 4 : 6;

  return (
    <View style={[styles.container, { width: sizePx, height: sizePx }]}>
      <Canvas style={{ width: sizePx, height: sizePx }}>
        {/* Board base chassis */}
        <RoundedRect
          x={0}
          y={0}
          width={sizePx}
          height={sizePx}
          r={16}
          color="#09131F"
        />

        {isSnakes ? (
          <Group>
            {snakesTiles.map((t) => (
              <RoundedRect
                key={`snk-${t.tile}`}
                x={(t.c - 1) * cellPx + 1.5}
                y={(t.r - 1) * cellPx + 1.5}
                width={cellPx - 3}
                height={cellPx - 3}
                r={5}
                color={
                  t.tile === 100
                    ? 'rgba(34, 197, 94, 0.32)'
                    : t.isAlt
                      ? '#102033'
                      : '#0C1828'
                }
              />
            ))}
            <SnakesBezier boardSizePx={sizePx} />
          </Group>
        ) : (
          <Group>
            {/* Perimeter shared track cells */}
            {profile.sharedPath.map((pt, idx) => {
              const isSafe = profile.safePositions.some((sp) => sp.r === pt.r && sp.c === pt.c);
              return (
                <Group key={`track-${idx}`}>
                  <RoundedRect
                    x={(pt.c - 1) * cellPx + 1}
                    y={(pt.r - 1) * cellPx + 1}
                    width={cellPx - 2}
                    height={cellPx - 2}
                    r={4}
                    color={isSafe ? '#1A2F49' : '#112031'}
                  />
                  {isSafe ? (
                    <Circle
                      cx={(pt.c - 0.5) * cellPx}
                      cy={(pt.r - 0.5) * cellPx}
                      r={cellPx * 0.16}
                      color="#38BDF8"
                    />
                  ) : null}
                </Group>
              );
            })}

            {/* Corner Home Yards + Home Lanes */}
            {(['TL', 'TR', 'BL', 'BR'] as const).map((corner) => {
              const seatColor = cornerColorMap[corner];
              const hex = seatColor ? SEAT_PALETTE[seatColor] : '#334155';
              const slot = profile.cornerSlots[corner];
              const yardColStart = corner === 'TL' || corner === 'BL' ? 0 : gridDim - yardSpan;
              const yardRowStart = corner === 'TL' || corner === 'TR' ? 0 : gridDim - yardSpan;

              return (
                <Group key={`yard-${corner}`}>
                  <RoundedRect
                    x={yardColStart * cellPx + 4}
                    y={yardRowStart * cellPx + 4}
                    width={yardSpan * cellPx - 8}
                    height={yardSpan * cellPx - 8}
                    r={12}
                    color={`${hex}28`}
                  />
                  {slot.homeCells.map((hc, hIdx) => (
                    <RoundedRect
                      key={`hl-${corner}-${hIdx}`}
                      x={(hc.c - 1) * cellPx + 1.5}
                      y={(hc.r - 1) * cellPx + 1.5}
                      width={cellPx - 3}
                      height={cellPx - 3}
                      r={4}
                      color={`${hex}55`}
                    />
                  ))}
                </Group>
              );
            })}

            {/* Center Finish Crown */}
            <RoundedRect
              x={yardSpan * cellPx + 2}
              y={yardSpan * cellPx + 2}
              width={(gridDim - yardSpan * 2) * cellPx - 4}
              height={(gridDim - yardSpan * 2) * cellPx - 4}
              r={10}
              color="#172A42"
            />

            {/* Power Mode Tiles */}
            {powerTiles.map((tile, pIdx) => (
              <Circle
                key={`pow-${pIdx}-${tile.r}-${tile.c}`}
                cx={(tile.c - 0.5) * cellPx}
                cy={(tile.r - 0.5) * cellPx}
                r={cellPx * 0.28}
                color="#A855F7"
              />
            ))}

            {/* Capture-the-Flag Beacons */}
            {ctfState?.tileIndex != null && profile.sharedPath[ctfState.tileIndex] ? (
              <Circle
                cx={(profile.sharedPath[ctfState.tileIndex].c - 0.5) * cellPx}
                cy={(profile.sharedPath[ctfState.tileIndex].r - 0.5) * cellPx}
                r={cellPx * 0.32}
                color="#FACC15"
              />
            ) : null}
          </Group>
        )}
      </Canvas>
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.25)',
  },
});
