import React, { useEffect, useRef } from 'react';
import type { Side } from '@token-park/shared';
import {
  mahjongTileLabel,
  type MahjongMeld,
  type MahjongNumberSuit,
  type MahjongState,
  type MahjongTile,
} from '@token-park/games';
import { MAHJONG_REGION_I18N, t, type Lang } from '../utils/i18n';

interface Props {
  state: MahjongState;
  compact?: boolean;
  lang?: Lang;
  playerNames?: Partial<Record<Side, string>>;
  interactiveSide?: Side | null;
  legalActions?: string[];
  onMove?: (action: string) => void;
}

const SIDE_THEME: Record<Side, { label: string; main: string; light: string; dark: string }> = {
  red: { label: '东家', main: '#d6473c', light: '#fca5a5', dark: '#7c211b' },
  blue: { label: '南家', main: '#3878c4', light: '#93c5fd', dark: '#1c406e' },
  green: { label: '西家', main: '#3d9970', light: '#86efac', dark: '#1b4d38' },
  yellow: { label: '北家', main: '#d4a72c', light: '#fde68a', dark: '#715310' },
  purple: { label: '紫', main: '#7b4fa8', light: '#d6b8f5', dark: '#422661' },
  orange: { label: '橙', main: '#d46c2b', light: '#f7c49e', dark: '#733410' },
  cyan: { label: '青', main: '#1e8a9c', light: '#b2e8f0', dark: '#124f59' },
  pink: { label: '粉', main: '#c44d86', light: '#f5bdd9', dark: '#6e2348' },
  teal: { label: '碧', main: '#258a6d', light: '#b2ebd9', dark: '#145240' },
  indigo: { label: '靛', main: '#4d58b5', light: '#c3c8f5', dark: '#272d66' },
  lime: { label: '翠', main: '#6c9c24', light: '#d5edaa', dark: '#3d5911' },
  amber: { label: '琥', main: '#b87414', light: '#f5d6a4', dark: '#663f08' },
};

const SUIT_CN: Record<MahjongNumberSuit, string> = {
  W: '万',
  T: '筒',
  S: '条',
};

const TILE_SHORT: Record<MahjongTile, { top: string; bot: string; color: string }> = {
  E: { top: '东', bot: '', color: '#1d4ed8' },
  S: { top: '南', bot: '', color: '#1d4ed8' },
  W: { top: '西', bot: '', color: '#1d4ed8' },
  N: { top: '北', bot: '', color: '#1d4ed8' },
  Z: { top: '中', bot: '', color: '#b91c1c' },
  F: { top: '發', bot: '', color: '#15803d' },
  B: { top: '白', bot: '', color: '#475569' },
};

function getTileGlyph(tile: MahjongTile): { top: string; bot: string; color: string } {
  if (TILE_SHORT[tile]) return TILE_SHORT[tile]!;
  if (tile.length === 2) {
    const num = tile[0]!;
    const suit = tile[1]!;
    if (suit === 'W') return { top: num, bot: '万', color: '#b91c1c' };
    if (suit === 'T') return { top: num, bot: '筒', color: '#1d4ed8' };
    if (suit === 'S') return { top: num, bot: '条', color: '#15803d' };
  }
  return { top: tile, bot: '', color: '#1e293b' };
}

function drawTileFace(
  ctx: CanvasRenderingContext2D,
  tile: MahjongTile,
  x: number,
  y: number,
  w: number,
  h: number,
  options?: { highlight?: boolean; wildcard?: boolean; dimmed?: boolean; small?: boolean },
) {
  const rx = Math.round(x);
  const ry = Math.round(y);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(rx + 1, ry + 2, w, h);

  ctx.fillStyle = options?.highlight ? '#fef08a' : options?.wildcard ? '#fef9c3' : '#f8f5e9';
  ctx.fillRect(rx, ry, w, h);

  ctx.strokeStyle = options?.highlight ? '#eab308' : options?.wildcard ? '#d97706' : '#cbd5e1';
  ctx.lineWidth = options?.highlight || options?.wildcard ? 1.5 : 1;
  ctx.strokeRect(rx + 0.5, ry + 0.5, w - 1, h - 1);

  // Bottom 3D jade edge
  ctx.fillStyle = '#3b8c66';
  ctx.fillRect(rx, ry + h - 2, w, 2);

  if (options?.dimmed) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.fillRect(rx, ry, w, h);
  }

  const g = getTileGlyph(tile);
  ctx.fillStyle = g.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (g.bot) {
    const topSize = options?.small ? Math.max(8, Math.round(w * 0.48)) : Math.max(10, Math.round(w * 0.52));
    const botSize = options?.small ? Math.max(7, Math.round(w * 0.38)) : Math.max(8, Math.round(w * 0.42));
    ctx.font = `bold ${topSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(g.top, rx + w / 2, ry + h * 0.34);
    ctx.font = `bold ${botSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(g.bot, rx + w / 2, ry + h * 0.69);
  } else {
    const sz = options?.small ? Math.max(9, Math.round(w * 0.54)) : Math.max(11, Math.round(w * 0.58));
    ctx.font = `bold ${sz}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(g.top, rx + w / 2, ry + h * 0.47);
  }

  if (options?.wildcard) {
    ctx.fillStyle = '#d97706';
    ctx.fillRect(rx + 1, ry + 1, 4, 4);
  }
}

function drawTileBack(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const rx = Math.round(x);
  const ry = Math.round(y);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(rx + 1, ry + 2, w, h);
  ctx.fillStyle = '#2d7a56';
  ctx.fillRect(rx, ry, w, h);
  ctx.strokeStyle = '#194d34';
  ctx.lineWidth = 1;
  ctx.strokeRect(rx + 0.5, ry + 0.5, w - 1, h - 1);
  ctx.fillStyle = '#3ea172';
  ctx.fillRect(rx + 2, ry + 2, Math.max(2, w - 4), Math.max(2, h - 5));
}

export const MahjongCanvas: React.FC<Props> = ({
  state,
  compact = false,
  lang = 'zh',
  playerNames,
  interactiveSide = null,
  legalActions = [],
  onMove,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef(state);
  const playerNamesRef = useRef(playerNames);
  const interactiveRef = useRef(interactiveSide);
  stateRef.current = state;
  playerNamesRef.current = playerNames;
  interactiveRef.current = interactiveSide;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const logicalW = compact ? 240 : 640;
    const logicalH = compact ? 126 : 440;

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const rectW = canvas.clientWidth || logicalW;
    const rectH = canvas.clientHeight || logicalH;
    const fitScale = Math.min(rectW / logicalW, rectH / logicalH);
    const renderScale = compact ? Math.max(dpr, 2) : Math.min(4, Math.max(dpr, fitScale * dpr));
    const targetW = Math.max(logicalW, Math.round(logicalW * renderScale));
    const targetH = Math.max(logicalH, Math.round(logicalH * renderScale));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(targetW / logicalW, 0, 0, targetH / logicalH, 0, 0);

    const s = stateRef.current;
    const names = playerNamesRef.current;
    const inter = interactiveRef.current;

    // Wooden outer border + green felt table
    ctx.fillStyle = '#4a2e19';
    ctx.fillRect(0, 0, logicalW, logicalH);
    const pad = compact ? 5 : 10;
    ctx.fillStyle = '#1b4d35';
    ctx.fillRect(pad, pad, logicalW - pad * 2, logicalH - pad * 2);
    ctx.strokeStyle = '#2d7552';
    ctx.lineWidth = compact ? 1 : 2;
    ctx.strokeRect(pad + 3, pad + 3, logicalW - (pad + 3) * 2, logicalH - (pad + 3) * 2);

    const sides = s.activeSides?.length === 4 ? s.activeSides : (['red', 'blue', 'green', 'yellow'] as Side[]);
    // Rotate so interactive player is at bottom (index 0)
    const interIdx = inter ? sides.indexOf(inter) : -1;
    const ordered: Side[] =
      interIdx >= 0
        ? [sides[interIdx]!, sides[(interIdx + 1) % 4]!, sides[(interIdx + 2) % 4]!, sides[(interIdx + 3) % 4]!]
        : sides;

    const [botSide, rightSide, topSide, leftSide] = ordered as [Side, Side, Side, Side];
    const preset = MAHJONG_REGION_I18N[s.rules?.region ?? 'guobiao'][lang];

    if (compact) {
      // Compact lobby preview
      ctx.fillStyle = '#123624';
      ctx.fillRect(46, 30, 148, 66);
      ctx.strokeStyle = '#3a8c63';
      ctx.strokeRect(46.5, 30.5, 147, 65);

      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 10px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${preset.shortName} · ${t(lang, 'mjWallRemain', { n: s.wallCount ?? 0 })}`, 120, 48);

      const botHand = (s.hands?.[botSide] ?? []).slice(0, 8);
      botHand.forEach((t, i) => {
        drawTileFace(ctx, t, 36 + i * 21, 98, 19, 24, {
          small: true,
          wildcard: s.rules?.baibanWildcard && t === 'B',
        });
      });
      if (s.lastDiscard) {
        drawTileFace(ctx, s.lastDiscard.tile, 110, 60, 20, 26, { highlight: true, small: true });
      }
      return;
    }

    // Center table info box
    const cx = logicalW / 2;
    const cy = logicalH / 2;
    ctx.fillStyle = '#133a27';
    ctx.fillRect(cx - 86, cy - 42, 172, 84);
    ctx.strokeStyle = '#3b8c66';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - 86, cy - 42, 172, 84);

    // Region & wall count
    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 12px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(preset.name, cx, cy - 23);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px "PingFang SC", sans-serif';
    ctx.fillText(`${t(lang, 'mjStep', { n: s.turn })} · ${t(lang, 'mjWallRemain', { n: s.wallCount })}`, cx, cy - 6);

    if (s.lastDiscard) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '10px "PingFang SC", sans-serif';
      ctx.fillText(t(lang, 'mjLatestDiscard'), cx - 22, cy + 16);
      drawTileFace(ctx, s.lastDiscard.tile, cx + 12, cy + 2, 22, 29, {
        highlight: true,
        wildcard: s.rules?.baibanWildcard && s.lastDiscard.tile === 'B',
        small: true,
      });
    } else {
      ctx.fillStyle = '#86efac';
      ctx.font = '11px "PingFang SC", sans-serif';
      ctx.fillText(s.phase === 'dingque' ? t(lang, 'mjDingquePhase') : t(lang, 'mjPlayingPhase'), cx, cy + 16);
    }

    // Helper to draw seat label badge
    const drawSeatBadge = (side: Side, bx: number, by: number, align: CanvasTextAlign) => {
      const theme = SIDE_THEME[side];
      const isActive = s.activeSide === side && s.phase !== 'finished';
      const isWon = s.wonSides?.includes(side);
      const wind = s.seatWinds?.[side] ?? '';
      const rawName = names?.[side] || s.seatNames?.[side] || theme.label;
      const shortName = rawName.length > 9 ? `${rawName.slice(0, 8)}…` : rawName;
      const que = s.missingSuit?.[side];
      const queTag = que ? ` [缺${SUIT_CN[que]}]` : '';
      const wonTag = isWon ? ' [已胡]' : '';
      const score = s.scores?.[side] ?? 0;
      const scoreStr = score === 0 ? '' : ` ${score > 0 ? '+' : ''}${score}`;
      const text = `${wind ? `${wind}·` : ''}${shortName}${queTag}${wonTag}${scoreStr}`;

      ctx.font = 'bold 11px "PingFang SC", sans-serif';
      const tw = ctx.measureText(text).width + 14;
      const rx = align === 'center' ? bx - tw / 2 : align === 'right' ? bx - tw : bx;
      ctx.fillStyle = isWon ? '#92400e' : isActive ? theme.main : '#112e20';
      ctx.fillRect(rx, by, tw, 18);
      ctx.strokeStyle = isActive ? '#fde047' : theme.light;
      ctx.lineWidth = isActive ? 1.5 : 1;
      ctx.strokeRect(rx, by, tw, 18);

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, rx + tw / 2, by + 9.5);
    };

    const drawMelds = (melds: MahjongMeld[], startX: number, startY: number, small = true) => {
      let mx = startX;
      for (const m of melds) {
        m.tiles.forEach((t) => {
          drawTileFace(ctx, t, mx, startY, 17, 23, { small, wildcard: s.rules?.baibanWildcard && t === 'B' });
          mx += 18;
        });
        mx += 4;
      }
    };

    // 1. Bottom Seat (Human or East)
    {
      drawSeatBadge(botSide, cx, logicalH - 68, 'center');
      const hand = s.hands?.[botSide] ?? [];
      const melds = s.melds?.[botSide] ?? [];
      const count = hand.length || s.handCounts?.[botSide] || 0;
      const tw = 24;
      const th = 33;
      const gap = 2;
      const meldsW = melds.reduce((acc, m) => acc + m.tiles.length * 18 + 4, 0);
      const handW = count * (tw + gap);
      let sx = cx - (handW + meldsW) / 2;
      const sy = logicalH - 46;
      if (hand.length > 0) {
        hand.forEach((t, i) => {
          const isLastDrawn = s.activeSide === botSide && s.lastDrawnTile === t && i === hand.lastIndexOf(t);
          drawTileFace(ctx, t, sx + i * (tw + gap) + (isLastDrawn ? 4 : 0), sy, tw, th, {
            highlight: isLastDrawn,
            wildcard: s.rules?.baibanWildcard && t === 'B',
          });
        });
      } else {
        for (let i = 0; i < count; i++) {
          drawTileBack(ctx, sx + i * (tw + gap), sy, tw, th);
        }
      }
      if (melds.length > 0) {
        drawMelds(melds, sx + handW + 8, sy + 5, true);
      }

      // Bottom discards (above center-bottom)
      const disc = (s.discards?.[botSide] ?? []).slice(-18);
      disc.forEach((t, idx) => {
        const col = idx % 6;
        const row = Math.floor(idx / 6);
        const isNewest = s.lastDiscard?.side === botSide && idx === disc.length - 1;
        drawTileFace(ctx, t, cx - 58 + col * 19, cy + 50 + row * 25, 18, 24, {
          small: true,
          highlight: isNewest,
        });
      });
    }

    // 2. Top Seat
    {
      drawSeatBadge(topSide, cx, 14, 'center');
      const hand = s.hands?.[topSide] ?? [];
      const melds = s.melds?.[topSide] ?? [];
      const count = hand.length || s.handCounts?.[topSide] || 0;
      const tw = 19;
      const th = 26;
      const meldsW = melds.reduce((acc, m) => acc + m.tiles.length * 18 + 4, 0);
      const handW = count * 20;
      const sx = cx - (handW + meldsW) / 2;
      const sy = 36;
      if (hand.length > 0 && !inter) {
        hand.forEach((t, i) => {
          drawTileFace(ctx, t, sx + i * 20, sy, tw, th, {
            small: true,
            wildcard: s.rules?.baibanWildcard && t === 'B',
          });
        });
      } else {
        for (let i = 0; i < count; i++) {
          drawTileBack(ctx, sx + i * 20, sy, tw, th);
        }
      }
      if (melds.length > 0) {
        drawMelds(melds, sx + handW + 6, sy + 2, true);
      }

      // Top discards
      const disc = (s.discards?.[topSide] ?? []).slice(-18);
      disc.forEach((t, idx) => {
        const col = idx % 6;
        const row = Math.floor(idx / 6);
        const isNewest = s.lastDiscard?.side === topSide && idx === disc.length - 1;
        drawTileFace(ctx, t, cx - 58 + col * 19, cy - 72 - row * 25, 18, 24, {
          small: true,
          highlight: isNewest,
        });
      });
    }

    // 3. Left Seat
    {
      drawSeatBadge(leftSide, 16, 44, 'left');
      const hand = s.hands?.[leftSide] ?? [];
      const count = hand.length || s.handCounts?.[leftSide] || 0;
      const maxShow = Math.min(count, 14);
      for (let i = 0; i < maxShow; i++) {
        if (hand.length > 0 && !inter) {
          drawTileFace(ctx, hand[i]!, 18, 70 + i * 20, 24, 18, {
            small: true,
            wildcard: s.rules?.baibanWildcard && hand[i] === 'B',
          });
        } else {
          drawTileBack(ctx, 18, 70 + i * 20, 24, 18);
        }
      }
      // Left discards
      const disc = (s.discards?.[leftSide] ?? []).slice(-12);
      disc.forEach((t, idx) => {
        const col = Math.floor(idx / 4);
        const row = idx % 4;
        const isNewest = s.lastDiscard?.side === leftSide && idx === disc.length - 1;
        drawTileFace(ctx, t, 52 + col * 20, cy - 48 + row * 25, 18, 24, {
          small: true,
          highlight: isNewest,
        });
      });
    }

    // 4. Right Seat
    {
      drawSeatBadge(rightSide, logicalW - 16, 44, 'right');
      const hand = s.hands?.[rightSide] ?? [];
      const count = hand.length || s.handCounts?.[rightSide] || 0;
      const maxShow = Math.min(count, 14);
      for (let i = 0; i < maxShow; i++) {
        if (hand.length > 0 && !inter) {
          drawTileFace(ctx, hand[i]!, logicalW - 42, 70 + i * 20, 24, 18, {
            small: true,
            wildcard: s.rules?.baibanWildcard && hand[i] === 'B',
          });
        } else {
          drawTileBack(ctx, logicalW - 42, 70 + i * 20, 24, 18);
        }
      }
      // Right discards
      const disc = (s.discards?.[rightSide] ?? []).slice(-12);
      disc.forEach((t, idx) => {
        const col = Math.floor(idx / 4);
        const row = idx % 4;
        const isNewest = s.lastDiscard?.side === rightSide && idx === disc.length - 1;
        drawTileFace(ctx, t, logicalW - 70 - col * 20, cy - 48 + row * 25, 18, 24, {
          small: true,
          highlight: isNewest,
        });
      });
    }

    // Headline banner at top-right / bottom-top
    if (s.lastHeadline) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.fillRect(cx - 170, logicalH - 92, 340, 20);
      ctx.fillStyle = s.lastVfx === 'hu' || s.lastVfx === 'zimo' ? '#fde047' : '#e2e8f0';
      ctx.font = 'bold 11px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.lastHeadline, cx, logicalH - 82);
    }
  }, [state, compact, lang, playerNames, interactiveSide]);

  const showHumanControls = Boolean(interactiveSide && onMove && legalActions.length > 0 && state.phase !== 'finished');
  const discardActions = showHumanControls ? legalActions.filter((a) => a.startsWith('DISCARD ')) : [];
  const otherActions = showHumanControls ? legalActions.filter((a) => !a.startsWith('DISCARD ')) : [];

  const formatActionLabel = (act: string): string => {
    if (act === 'HU') return t(lang, 'mjHuBtn');
    if (act === 'PASS') return t(lang, 'mjPassBtn');
    if (act === 'QUE W') return t(lang, 'mjQueW');
    if (act === 'QUE T') return t(lang, 'mjQueT');
    if (act === 'QUE S') return t(lang, 'mjQueS');
    if (act.startsWith('PONG ')) return `${t(lang, 'mjPongBtn')} ${mahjongTileLabel(act.slice(5))}`;
    if (act.startsWith('KONG ')) return `${t(lang, 'mjKongBtn')} ${mahjongTileLabel(act.slice(5))}`;
    if (act.startsWith('CHI ')) {
      const parts = act.split(' ');
      return `${t(lang, 'mjChiBtn')} ${mahjongTileLabel(parts[1] ?? '')}·${mahjongTileLabel(parts[2] ?? '')}`;
    }
    if (act.startsWith('DISCARD ')) return `${mahjongTileLabel(act.slice(8))}`;
    return act;
  };

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <canvas
        ref={canvasRef}
        width={compact ? 240 : 640}
        height={compact ? 126 : 440}
        className={compact ? 'stage-canvas mini' : 'stage-canvas'}
      />
      {showHumanControls && (
        <div
          style={{
            position: 'absolute',
            left: 8,
            right: 8,
            bottom: 6,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 4,
            justifyContent: 'center',
            background: 'rgba(15, 28, 21, 0.88)',
            border: '2px solid #5b8a6b',
            padding: '5px 8px',
            zIndex: 12,
          }}
        >
          {otherActions.map((act) => (
            <button
              key={act}
              type="button"
              className={`px-btn sm ${act === 'HU' ? 'gold' : act === 'PASS' ? 'subtle' : ''}`}
              onClick={() => onMove?.(act)}
            >
              {formatActionLabel(act)}
            </button>
          ))}
          {discardActions.map((act) => (
            <button
              key={act}
              type="button"
              className="px-btn sm subtle"
              onClick={() => onMove?.(act)}
              title={`打出 ${mahjongTileLabel(act.slice(8))}`}
            >
              {mahjongTileLabel(act.slice(8))}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
