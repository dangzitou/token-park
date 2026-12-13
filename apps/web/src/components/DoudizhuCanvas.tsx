import React, { useEffect, useRef } from 'react';
import type { Side } from '@token-park/shared';
import {
  cardRank,
  cardSuit,
  type DdzCardId,
  type DdzSuit,
  type DdzVfxKind,
  type DoudizhuState,
} from '@token-park/games';
import { sfx } from '../utils/sfx';
import { scaleCanvasForRetina } from '../utils/canvasScale';

interface Props {
  state: DoudizhuState;
  compact?: boolean;
  playerNames?: Partial<Record<Side, string>>;
}

const SIDE_THEME: Record<Side, { label: string; main: string; light: string; dark: string; bg: string }> = {
  red: { label: '红方', main: '#d6473c', light: '#f8a59e', dark: '#7c211b', bg: '#451d1a' },
  blue: { label: '蓝方', main: '#3878c4', light: '#93c5fd', dark: '#1c406e', bg: '#182b45' },
  green: { label: '金方', main: '#d4a72c', light: '#ffe680', dark: '#6b5211', bg: '#3b3012' },
  yellow: { label: '黄方', main: '#c9971c', light: '#fce79c', dark: '#6b5211', bg: '#3b3012' },
  purple: { label: '紫方', main: '#7b4fa8', light: '#d6b8f5', dark: '#422661', bg: '#28183b' },
  orange: { label: '橙方', main: '#d46c2b', light: '#f7c49e', dark: '#733410', bg: '#3d1e0c' },
  cyan: { label: '青方', main: '#1e8a9c', light: '#b2e8f0', dark: '#124f59', bg: '#112e36' },
  pink: { label: '粉方', main: '#c44d86', light: '#f5bdd9', dark: '#6e2348', bg: '#3d152a' },
  teal: { label: '碧方', main: '#258a6d', light: '#b2ebd9', dark: '#145240', bg: '#103028' },
  indigo: { label: '靛方', main: '#4d58b5', light: '#c3c8f5', dark: '#272d66', bg: '#171b3d' },
  lime: { label: '翠方', main: '#6c9c24', light: '#d5edaa', dark: '#3d5911', bg: '#22330a' },
  amber: { label: '琥方', main: '#b87414', light: '#f5d6a4', dark: '#663f08', bg: '#3b2507' },
};

function drawPixelSuit(
  ctx: CanvasRenderingContext2D,
  suit: DdzSuit,
  cx: number,
  cy: number,
  unit: number,
  color: string,
) {
  ctx.fillStyle = color;
  const u = Math.max(1, Math.round(unit));
  const x = Math.round(cx);
  const y = Math.round(cy);

  if (suit === 'H') {
    // Heart
    ctx.fillRect(x - 3 * u, y - 2 * u, 2 * u, 2 * u);
    ctx.fillRect(x + u, y - 2 * u, 2 * u, 2 * u);
    ctx.fillRect(x - 3 * u, y - u, 6 * u, 2 * u);
    ctx.fillRect(x - 2 * u, y + u, 4 * u, u);
    ctx.fillRect(x - u, y + 2 * u, 2 * u, u);
  } else if (suit === 'D') {
    // Diamond
    ctx.fillRect(x - u, y - 3 * u, 2 * u, 6 * u);
    ctx.fillRect(x - 2 * u, y - 2 * u, 4 * u, 4 * u);
    ctx.fillRect(x - 3 * u, y - u, 6 * u, 2 * u);
  } else if (suit === 'S') {
    // Spade
    ctx.fillRect(x - u, y - 3 * u, 2 * u, u);
    ctx.fillRect(x - 2 * u, y - 2 * u, 4 * u, u);
    ctx.fillRect(x - 3 * u, y - u, 6 * u, 2 * u);
    ctx.fillRect(x - 2 * u, y + u, 4 * u, u);
    ctx.fillRect(x - u, y + u, 2 * u, 2 * u);
    ctx.fillRect(x - 2 * u, y + 2 * u, 4 * u, u);
  } else if (suit === 'C') {
    // Club
    ctx.fillRect(x - u, y - 3 * u, 2 * u, 2 * u);
    ctx.fillRect(x - 3 * u, y - u, 2 * u, 2 * u);
    ctx.fillRect(x + u, y - u, 2 * u, 2 * u);
    ctx.fillRect(x - 2 * u, y - u, 4 * u, 2 * u);
    ctx.fillRect(x - u, y + u, 2 * u, 2 * u);
    ctx.fillRect(x - 2 * u, y + 2 * u, 4 * u, u);
  }
}

function drawLandlordHat(ctx: CanvasRenderingContext2D, x: number, y: number, scale = 1) {
  const s = scale;
  // Classic pixel landlord melon cap (black & gold with jade gem)
  ctx.fillStyle = '#243628';
  ctx.fillRect(x + 2 * s, y + 0, 10 * s, 3 * s);
  ctx.fillRect(x + 1 * s, y + 3 * s, 12 * s, 4 * s);
  ctx.fillStyle = '#38464d';
  ctx.fillRect(x + 3 * s, y + 1 * s, 8 * s, 2 * s);
  ctx.fillRect(x + 2 * s, y + 3 * s, 10 * s, 3 * s);
  // Gold rim
  ctx.fillStyle = '#f5ce54';
  ctx.fillRect(x + 0, y + 6 * s, 14 * s, 2 * s);
  // Top button & front emerald gem
  ctx.fillStyle = '#d6473c';
  ctx.fillRect(x + 6 * s, y - 1 * s, 2 * s, 2 * s);
  ctx.fillStyle = '#ffe688';
  ctx.fillRect(x + 6 * s, y + 3 * s, 2 * s, 2 * s);
}

function drawFarmerHat(ctx: CanvasRenderingContext2D, x: number, y: number, scale = 1) {
  const s = scale;
  // Stardew golden straw hat with green ribbon
  ctx.fillStyle = '#243628';
  ctx.fillRect(x + 3 * s, y + 1 * s, 8 * s, 4 * s);
  ctx.fillRect(x + 0, y + 5 * s, 14 * s, 3 * s);
  ctx.fillStyle = '#e5bd62';
  ctx.fillRect(x + 4 * s, y + 2 * s, 6 * s, 3 * s);
  ctx.fillRect(x + 1 * s, y + 6 * s, 12 * s, 1 * s);
  ctx.fillStyle = '#5ca158';
  ctx.fillRect(x + 3 * s, y + 4 * s, 8 * s, 1.5 * s);
}

function drawCardBack(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const rx = Math.round(x);
  const ry = Math.round(y);
  ctx.fillStyle = '#18241c';
  ctx.fillRect(rx + 2, ry + 2, w, h);
  ctx.fillStyle = '#243628';
  ctx.fillRect(rx, ry, w, h);
  ctx.fillStyle = '#f4edd7';
  ctx.fillRect(rx + 1, ry + 1, w - 2, h - 2);
  ctx.fillStyle = '#9c2d26';
  ctx.fillRect(rx + 3, ry + 3, w - 6, h - 6);
  // Diamond pattern
  ctx.fillStyle = '#d19b28';
  const cx = rx + Math.floor(w / 2);
  const cy = ry + Math.floor(h / 2);
  ctx.fillRect(cx - 2, cy - 4, 4, 8);
  ctx.fillRect(cx - 4, cy - 2, 8, 4);
  ctx.fillStyle = '#ffe688';
  ctx.fillRect(cx - 1, cy - 1, 2, 2);
}

function drawPixelCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cardId: DdzCardId,
  options?: { highlight?: string; mini?: boolean },
) {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rank = cardRank(cardId);
  const suit = cardSuit(cardId);
  const isRed = suit === 'H' || suit === 'D' || rank === 'BJ';
  const isJoker = rank === 'SJ' || rank === 'BJ';

  // Crisp pixel drop shadow
  ctx.fillStyle = 'rgba(14, 24, 18, 0.45)';
  ctx.fillRect(rx + 2, ry + 2, w, h);

  // Border (highlight or dark ink)
  ctx.fillStyle = options?.highlight ?? '#243628';
  ctx.fillRect(rx, ry, w, h);

  // Card face
  ctx.fillStyle = isJoker ? (rank === 'BJ' ? '#fff4e6' : '#f0f7ff') : '#fffdf4';
  ctx.fillRect(rx + 1, ry + 1, w - 2, h - 2);

  // Subtle parchment bottom bevel
  ctx.fillStyle = isJoker ? (rank === 'BJ' ? '#f7d8b5' : '#d5e4f5') : '#e9dec2';
  ctx.fillRect(rx + 1, ry + h - 3, w - 2, 2);
  ctx.fillRect(rx + w - 2, ry + 2, 1, h - 4);

  const ink = isRed ? '#c9342b' : '#1e2c3a';

  if (isJoker) {
    // Joker accent stripe & crown/star
    const stripe = rank === 'BJ' ? '#c9342b' : '#2b5d99';
    ctx.fillStyle = stripe;
    ctx.fillRect(rx + 2, ry + 2, w - 4, 3);

    ctx.fillStyle = stripe;
    ctx.font = `700 ${options?.mini ? 9 : w >= 40 ? 12 : 10}px "Silkscreen", "PingFang SC", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(rank === 'BJ' ? '大' : '小', rx + 3, ry + 6);
    ctx.fillText('王', rx + 3, ry + (options?.mini ? 16 : w >= 40 ? 20 : 17));

    // Pixel star / crown icon on lower-right
    const scx = rx + Math.round(w * 0.64);
    const scy = ry + Math.round(h * 0.62);
    const u = w >= 40 ? 2 : 1;
    ctx.fillStyle = rank === 'BJ' ? '#e85d4a' : '#3878c4';
    ctx.fillRect(scx - u, scy - 3 * u, 2 * u, 6 * u);
    ctx.fillRect(scx - 3 * u, scy - u, 6 * u, 2 * u);
    ctx.fillStyle = '#f5ce54';
    ctx.fillRect(scx - u, scy - u, 2 * u, 2 * u);
    return;
  }

  // Top-left rank text
  const fontSize = options?.mini ? (rank === '10' ? 9 : 10) : w >= 40 ? (rank === '10' ? 12 : 13) : (rank === '10' ? 10 : 11);
  ctx.fillStyle = ink;
  ctx.font = `700 ${fontSize}px "Silkscreen", monospace`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(rank, rx + (rank === '10' ? 2 : 3), ry + 3);

  // Small suit right beneath rank
  drawPixelSuit(ctx, suit, rx + 7, ry + (options?.mini ? 18 : w >= 40 ? 22 : 19), 1, ink);

  // Center large emblem for non-mini cards
  if (!options?.mini && w >= 32) {
    drawPixelSuit(
      ctx,
      suit,
      rx + Math.round(w * 0.58),
      ry + Math.round(h * 0.64),
      w >= 42 ? 2 : 1.5,
      ink,
    );
  }
}

function drawRoundedPixelTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  border: string,
) {
  ctx.fillStyle = border;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = fill;
  ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
}

function drawSeatHeader(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  side: Side,
  state: DoudizhuState,
  name: string,
  timeSec: number,
) {
  const theme = SIDE_THEME[side];
  const isTurn = state.phase !== 'finished' && state.activeSide === side;
  const isLandlord = state.landlord === side;
  const count = state.handCounts[side] ?? 0;
  const alert = state.phase === 'playing' && count > 0 && count <= 2;

  const h = 24;
  // Turn glow aura
  if (isTurn) {
    const pulse = 0.55 + 0.45 * Math.sin(timeSec * 6);
    ctx.fillStyle = `rgba(245, 206, 84, ${pulse.toFixed(2)})`;
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  }

  drawRoundedPixelTag(ctx, x, y, w, h, theme.bg, isTurn ? '#ffe688' : '#243628');

  // Side accent bar
  ctx.fillStyle = theme.main;
  ctx.fillRect(x + 2, y + 2, 5, h - 4);

  // Role Hat
  if (state.landlord) {
    if (isLandlord) {
      drawLandlordHat(ctx, x + 11, y + 8, 1);
    } else {
      drawFarmerHat(ctx, x + 11, y + 8, 1);
    }
  } else {
    // Bidding emblem
    ctx.fillStyle = '#f5ce54';
    ctx.fillRect(x + 13, y + 7, 10, 10);
    ctx.fillStyle = '#243628';
    ctx.font = '700 9px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', x + 18, y + 12);
  }

  // Name + Role text
  ctx.fillStyle = '#fffdf4';
  ctx.font = '700 11px "PingFang SC", "Hiragino Sans GB", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const roleTag = state.landlord ? (isLandlord ? '地主' : '农民') : '叫分';
  const maxChars = w >= 400 ? 18 : 11;
  const displayName = name.length > maxChars ? `${name.slice(0, maxChars - 1)}…` : name;
  ctx.fillText(`${theme.label}·${displayName}`, x + 29, y + 12);

  // Role badge chip
  const badgeW = 34;
  const badgeX = x + w - 84;
  ctx.fillStyle = isLandlord ? '#f5ce54' : state.landlord ? '#5ca158' : '#8c5a32';
  ctx.fillRect(badgeX, y + 4, badgeW, 16);
  ctx.fillStyle = isLandlord ? '#243628' : '#fffdf4';
  ctx.font = '700 10px "PingFang SC", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(roleTag, badgeX + badgeW / 2, y + 12);

  // Remaining card count badge (flashes crimson on 1..2 cards!)
  const cntW = 44;
  const cntX = x + w - cntW - 4;
  const alertFlash = alert && Math.floor(timeSec * 5) % 2 === 0;
  ctx.fillStyle = alertFlash ? '#e6493e' : alert ? '#9e241c' : '#18241c';
  ctx.fillRect(cntX, y + 4, cntW, 16);
  ctx.fillStyle = alert ? '#ffe688' : '#f4edd7';
  ctx.font = '700 11px "PingFang SC", "Hiragino Sans GB", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(count === 0 ? '清牌!' : `${count}张`, cntX + cntW / 2, y + 12);
}

function drawTopTwoRowHand(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cards: DdzCardId[],
) {
  const cardW = 26;
  const cardH = 36;
  const perRow = 10;
  const stepX = 24;
  const rowGap = 32;

  for (let i = 0; i < cards.length; i++) {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    drawPixelCard(ctx, x + col * stepX, y + row * rowGap, cardW, cardH, cards[i], { mini: true });
  }
}

function drawBottomFanHand(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  y: number,
  maxWidth: number,
  cards: DdzCardId[],
) {
  if (cards.length === 0) return;
  const cardW = 38;
  const cardH = 54;
  const step = cards.length <= 1 ? 0 : Math.min(28, (maxWidth - cardW) / (cards.length - 1));
  const totalW = cardW + step * Math.max(0, cards.length - 1);
  const startX = centerX - totalW / 2;

  for (let i = 0; i < cards.length; i++) {
    drawPixelCard(ctx, startX + i * step, y, cardW, cardH, cards[i]);
  }
}

function drawActionBubble(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  variant: 'pass' | 'bid' | 'lead',
) {
  ctx.font = '700 11px "PingFang SC", "Silkscreen", monospace';
  const tw = ctx.measureText(text).width;
  const w = Math.max(54, Math.ceil(tw + 18));
  const h = 22;
  const x = Math.round(cx - w / 2);
  const y = Math.round(cy - h / 2);

  const fill = variant === 'pass' ? '#33473a' : variant === 'bid' ? '#f5ce54' : '#f4edd7';
  const fg = variant === 'pass' ? '#cbd9cd' : '#243628';
  const border = variant === 'pass' ? '#1c2b21' : '#243628';

  drawRoundedPixelTag(ctx, x, y, w, h, fill, border);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, Math.round(cx), Math.round(cy));
}

function drawTableBackground(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Outer dark ink + warm oak wood tavern frame
  ctx.fillStyle = '#243628';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#7c4e29';
  ctx.fillRect(3, 3, w - 6, h - 6);
  ctx.fillStyle = '#9c673a';
  ctx.fillRect(5, 5, w - 10, 4);
  ctx.fillRect(5, 5, 4, h - 10);
  ctx.fillStyle = '#57341a';
  ctx.fillRect(5, h - 9, w - 10, 4);
  ctx.fillRect(w - 9, 5, 4, h - 10);

  // Brass corner rivets
  ctx.fillStyle = '#f5ce54';
  const rivets = [
    [6, 6],
    [w - 10, 6],
    [6, h - 10],
    [w - 10, h - 10],
  ];
  for (const [rx, ry] of rivets) {
    ctx.fillRect(rx, ry, 4, 4);
  }

  // Deep emerald green felt baize
  ctx.fillStyle = '#243628';
  ctx.fillRect(10, 10, w - 20, h - 20);
  ctx.fillStyle = '#205638';
  ctx.fillRect(12, 12, w - 24, h - 24);

  // Subtle pixel cloth weave
  ctx.fillStyle = '#266341';
  for (let py = 16; py < h - 16; py += 16) {
    for (let px = 16; px < w - 16; px += 16) {
      if (((px + py) / 16) % 2 === 0) {
        ctx.fillRect(px, py, 8, 8);
      }
    }
  }

  // Gold-trimmed center arena oval/rect
  ctx.strokeStyle = 'rgba(245, 206, 84, 0.32)';
  ctx.lineWidth = 2;
  ctx.strokeRect(26, 174, w - 52, 134);
  ctx.fillStyle = 'rgba(18, 46, 30, 0.45)';
  ctx.fillRect(28, 176, w - 56, 130);
}

function drawVfxOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  vfx: DdzVfxKind,
  elapsedMs: number,
) {
  if (vfx === 'none' || vfx === 'play' || vfx === 'pass' || vfx === 'bid') return;
  const duration = vfx === 'rocket' || vfx === 'spring' ? 850 : 620;
  if (elapsedMs > duration) return;

  const p = elapsedMs / duration;
  const cx = w / 2;
  const cy = 240;

  ctx.save();
  if (vfx === 'bomb' || vfx === 'rocket') {
    // Expanding shockwave ring
    const radius = 26 + p * (vfx === 'rocket' ? 180 : 140);
    ctx.strokeStyle = vfx === 'rocket' ? `rgba(255, 215, 80, ${(1 - p).toFixed(2)})` : `rgba(255, 130, 60, ${(1 - p).toFixed(2)})`;
    ctx.lineWidth = Math.max(2, Math.round((1 - p) * 10));
    ctx.strokeRect(cx - radius, cy - radius * 0.58, radius * 2, radius * 1.16);

    // Flying square pixel sparks
    const count = vfx === 'rocket' ? 24 : 16;
    const palette = vfx === 'rocket' ? ['#ffe688', '#ff6448', '#ffffff', '#f5ce54'] : ['#ff9638', '#ffe688', '#e6493e', '#ffffff'];
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + p * 0.6;
      const dist = 16 + p * (vfx === 'rocket' ? 170 : 125) * (0.7 + (i % 3) * 0.2);
      const sx = Math.round(cx + Math.cos(ang) * dist);
      const sy = Math.round(cy + Math.sin(ang) * dist * 0.65 - (vfx === 'rocket' ? p * 45 : 0));
      ctx.fillStyle = palette[i % palette.length];
      ctx.globalAlpha = Math.max(0, 1 - p * 1.1);
      const sz = i % 2 === 0 ? 6 : 4;
      ctx.fillRect(sx - sz / 2, sy - sz / 2, sz, sz);
    }

    // Hero callout stamp
    ctx.globalAlpha = Math.min(1, (1 - p) * 1.8);
    const stamp = vfx === 'rocket' ? 'ROCKET! 王炸 ×2' : 'BOMB! 炸弹 ×2';
    drawRoundedPixelTag(ctx, cx - 102, cy - 58 - Math.round(p * 14), 204, 30, vfx === 'rocket' ? '#c9342b' : '#d1781c', '#ffe688');
    ctx.fillStyle = '#fffdf4';
    ctx.font = '700 14px "Press Start 2P", "PingFang SC", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(stamp, cx, cy - 43 - Math.round(p * 14));
  } else if (vfx === 'combo') {
    // Sweeping gold pixel stars across the played combo
    for (let i = 0; i < 12; i++) {
      const sx = Math.round(130 + ((i * 38 + p * 220) % 380));
      const sy = Math.round(cy - 34 + Math.sin(i * 1.7 + p * 8) * 28);
      ctx.fillStyle = i % 2 === 0 ? '#ffe688' : '#7ef29d';
      ctx.globalAlpha = Math.max(0, 1 - p);
      ctx.fillRect(sx, sy, 4, 4);
    }
  } else if (vfx === 'landlord' || vfx === 'spring') {
    const label = vfx === 'landlord' ? '地主就位 · 开打!' : '春天大捷 ×2!';
    ctx.globalAlpha = Math.min(1, (1 - p) * 1.7);
    drawRoundedPixelTag(ctx, cx - 100, cy - 54 - Math.round(p * 10), 200, 30, '#f5ce54', '#243628');
    ctx.fillStyle = '#243628';
    ctx.font = '700 14px "PingFang SC", "Silkscreen", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy - 39 - Math.round(p * 10));
  }
  ctx.restore();
}

export const DoudizhuCanvas: React.FC<Props> = ({ state, compact = false, playerNames }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<DoudizhuState>(state);
  const namesRef = useRef(playerNames);
  const lastTurnRef = useRef<number>(state.turn);
  const vfxStartRef = useRef<number>(0);

  stateRef.current = state;
  namesRef.current = playerNames;

  // Trigger SFX & VFX on state turn change
  useEffect(() => {
    if (state.turn === lastTurnRef.current) return;
    lastTurnRef.current = state.turn;
    vfxStartRef.current = performance.now();

    if (compact) return;
    if (state.phase === 'finished') {
      if (state.lastVfx === 'rocket') sfx.cardRocket();
      else if (state.lastVfx === 'bomb') sfx.cardBomb();
      sfx.victoryFanfare();
      return;
    }
    switch (state.lastVfx) {
      case 'rocket':
        sfx.cardRocket();
        break;
      case 'bomb':
        sfx.cardBomb();
        break;
      case 'combo':
        sfx.cardCombo();
        break;
      case 'landlord':
      case 'bid':
        sfx.cardBid();
        break;
      case 'pass':
        sfx.cardPass();
        break;
      case 'play':
        sfx.cardPlay();
        break;
      default:
        break;
    }
  }, [state.turn, state.lastVfx, state.phase, compact]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = compact ? 320 : 640;
    const H = compact ? 200 : 440;

    let rafId = 0;

    const render = (now: number) => {
      const s = stateRef.current;
      const names = namesRef.current ?? {};
      const timeSec = now / 1000;
      const elapsedMs = vfxStartRef.current > 0 ? now - vfxStartRef.current : 9999;

      scaleCanvasForRetina(canvas, ctx, W, H, compact);
      ctx.imageSmoothingEnabled = false;
      ctx.save();

      // Screen shake on bomb / rocket
      if (!compact && (s.lastVfx === 'bomb' || s.lastVfx === 'rocket') && elapsedMs < 420) {
        const mag = s.lastVfx === 'rocket' ? 5 : 3;
        const dx = Math.round((Math.random() * 2 - 1) * mag);
        const dy = Math.round((Math.random() * 2 - 1) * mag);
        ctx.translate(dx, dy);
      }

      if (compact) {
        // === Compact Lobby Preview ===
        drawTableBackground(ctx, W, H);

        // Top multiplier + bottom cards strip
        drawRoundedPixelTag(ctx, 18, 16, 68, 22, s.multiplier >= 4 ? '#c9342b' : '#8c5a32', '#243628');
        ctx.fillStyle = '#ffe688';
        ctx.font = '700 11px "Silkscreen", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`×${s.multiplier}`, 52, 27);

        // 3 mini bottom cards
        for (let i = 0; i < 3; i++) {
          const bx = 114 + i * 24;
          if (s.bottomRevealed && s.bottomCards[i]) {
            drawPixelCard(ctx, bx, 15, 22, 28, s.bottomCards[i], { mini: true, highlight: '#f5ce54' });
          } else {
            drawCardBack(ctx, bx, 15, 22, 28);
          }
        }

        // Phase pill
        drawRoundedPixelTag(ctx, 214, 16, 88, 22, '#18241c', '#243628');
        ctx.fillStyle = '#f4edd7';
        ctx.font = '700 10px "PingFang SC", monospace';
        ctx.fillText(s.phase === 'bidding' ? '叫地主' : s.phase === 'finished' ? '本局结束' : `R${s.turn}`, 258, 27);

        // 3 Compact Seat Pills (Blue left, Green right, Red bottom)
        const drawMiniSeat = (sx: number, sy: number, side: Side) => {
          const theme = SIDE_THEME[side];
          const isTurn = s.phase !== 'finished' && s.activeSide === side;
          drawRoundedPixelTag(ctx, sx, sy, 126, 24, theme.bg, isTurn ? '#ffe688' : '#243628');
          ctx.fillStyle = theme.main;
          ctx.fillRect(sx + 2, sy + 2, 4, 20);
          if (s.landlord === side) drawLandlordHat(ctx, sx + 9, sy + 8, 0.85);
          else if (s.landlord) drawFarmerHat(ctx, sx + 9, sy + 8, 0.85);
          ctx.fillStyle = '#fffdf4';
          ctx.font = '700 10px "PingFang SC", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const role = s.landlord ? (s.landlord === side ? '地主' : '农民') : '叫分';
          ctx.fillText(`${theme.label}·${role}`, sx + 24, sy + 12);
          ctx.textAlign = 'right';
          ctx.fillStyle = '#ffe688';
          ctx.fillText(`${s.handCounts[side] ?? 0}张`, sx + 120, sy + 12);
        };

        drawMiniSeat(18, 48, 'blue');
        drawMiniSeat(176, 48, 'green');
        drawMiniSeat(97, 162, 'red');

        // Center Trick Display
        if (s.tablePlay && s.tablePlay.cards.length > 0) {
          const cards = s.tablePlay.cards;
          const cw = 26;
          const ch = 36;
          const step = Math.min(20, (240 - cw) / Math.max(1, cards.length - 1));
          const totalW = cw + step * Math.max(0, cards.length - 1);
          const startX = W / 2 - totalW / 2;
          for (let i = 0; i < cards.length; i++) {
            drawPixelCard(ctx, startX + i * step, 88, cw, ch, cards[i], { mini: true });
          }
          drawActionBubble(ctx, W / 2, 138, `${SIDE_THEME[s.tablePlay.side].label} ${s.tablePlay.combo.label}`, 'lead');
        } else {
          drawActionBubble(
            ctx,
            W / 2,
            114,
            s.phase === 'bidding' ? '抢地主叫分中' : `${SIDE_THEME[s.activeSide].label}先手出牌`,
            'bid',
          );
        }

        ctx.restore();
        rafId = requestAnimationFrame(render);
        return;
      }

      // === Full 640x440 God's-Eye View ===
      drawTableBackground(ctx, W, H);

      // 1. Top HUD Bar (y: 14..54)
      // Left: Base bid + Multiplier plaque
      const multHot = s.multiplier >= 4;
      drawRoundedPixelTag(ctx, 18, 16, 168, 36, multHot ? '#6e1e1a' : '#3a2a19', multHot ? '#ffe688' : '#243628');
      ctx.fillStyle = '#f4edd7';
      ctx.font = '700 10px "PingFang SC", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`底分 ${s.baseBid} · 炸弹 ${s.bombCount}`, 28, 28);
      ctx.fillStyle = '#ffe688';
      ctx.font = '700 14px "Press Start 2P", "Silkscreen", monospace';
      ctx.fillText(`×${s.multiplier}`, 28, 43);

      // Center: 3 Bottom Cards (底牌)
      drawRoundedPixelTag(ctx, 214, 14, 212, 42, '#183f29', '#d19b28');
      ctx.fillStyle = '#ffe688';
      ctx.font = '700 11px "PingFang SC", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('底牌', 224, 35);
      for (let i = 0; i < 3; i++) {
        const bx = 264 + i * 48;
        if (s.bottomRevealed && s.bottomCards[i]) {
          drawPixelCard(ctx, bx, 17, 36, 36, s.bottomCards[i], { mini: true, highlight: '#f5ce54' });
        } else {
          drawCardBack(ctx, bx, 17, 36, 36);
        }
      }

      // Right: Phase / Spring / Turn status plaque
      drawRoundedPixelTag(ctx, 454, 16, 168, 36, '#182b20', '#243628');
      ctx.fillStyle = '#a3d9a5';
      ctx.font = '700 11px "PingFang SC", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const statusTitle =
        s.phase === 'bidding'
          ? '叫地主阶段'
          : s.isSpring
            ? '春天完胜!'
            : s.isAntiSpring
              ? '农民反春!'
              : s.phase === 'finished'
                ? '牌局结算'
                : `第 ${s.turn} 手 · 出牌中`;
      ctx.fillText(statusTitle, 538, 28);
      ctx.fillStyle = '#f4edd7';
      ctx.font = '700 10px "PingFang SC", monospace';
      const subStatus = s.landlord
        ? `地主:${SIDE_THEME[s.landlord].label}  余牌:${s.handCounts.red}/${s.handCounts.blue}/${s.handCounts.green}`
        : `最高叫分: ${s.highestBid}分`;
      ctx.fillText(subStatus, 538, 43);

      // 2. Top-Left Seat (Blue) & Top-Right Seat (Green)
      drawSeatHeader(ctx, 18, 62, 286, 'blue', s, names.blue ?? '蓝方', timeSec);
      drawTopTwoRowHand(ctx, 22, 90, s.hands.blue ?? []);

      drawSeatHeader(ctx, 336, 62, 286, 'green', s, names.green ?? '金方', timeSec);
      drawTopTwoRowHand(ctx, 340, 90, s.hands.green ?? []);

      // 3. Center Trick & Seat Status Zone (y: 174..308)
      // Show per-seat bid or pass callout bubbles cleanly outside center trick label
      const seatAnchor: Partial<Record<Side, [number, number]>> = {
        blue: [108, 200],
        green: [532, 200],
        red: [108, 266],
      };

      for (const side of ['blue', 'green', 'red'] as const) {
        const act = s.seatAction[side];
        const anchor = seatAnchor[side];
        if (!act || !anchor) continue;
        const [ax, ay] = anchor;
        if (act.kind === 'bid') {
          drawActionBubble(ctx, ax, ay, `${SIDE_THEME[side].label}: ${act.label}`, act.bid ? 'bid' : 'pass');
        } else if (act.kind === 'pass') {
          drawActionBubble(ctx, ax, ay, `${SIDE_THEME[side].label} · 不出`, 'pass');
        }
      }

      if (s.tablePlay && s.tablePlay.cards.length > 0) {
        const cards = s.tablePlay.cards;
        const cw = 44;
        const ch = 60;
        const maxAreaW = 440;
        const step = cards.length <= 1 ? 0 : Math.min(34, (maxAreaW - cw) / (cards.length - 1));
        const totalW = cw + step * Math.max(0, cards.length - 1);
        const startX = W / 2 - totalW / 2;
        // Subtle pop-in lift during first 220ms after a play
        const popOffset = elapsedMs < 220 ? Math.round((1 - elapsedMs / 220) * 10) : 0;
        const baseY = 186 + popOffset;
        const ownerTheme = SIDE_THEME[s.tablePlay.side];

        // Owner aura frame around played trick
        ctx.fillStyle = ownerTheme.main;
        ctx.globalAlpha = 0.22;
        ctx.fillRect(startX - 8, baseY - 5, totalW + 16, ch + 10);
        ctx.globalAlpha = 1;

        for (let i = 0; i < cards.length; i++) {
          const cardHighlight =
            s.tablePlay.combo.kind === 'rocket' || s.tablePlay.combo.kind === 'bomb'
              ? '#f5ce54'
              : ownerTheme.main;
          drawPixelCard(ctx, startX + i * step, baseY, cw, ch, cards[i], { highlight: cardHighlight });
        }

        // Combo callout label right below trick
        const ownerRole = s.landlord === s.tablePlay.side ? '地主' : '农民';
        drawActionBubble(
          ctx,
          W / 2,
          266,
          `${ownerTheme.label}(${ownerRole}) · ${s.tablePlay.combo.label}`,
          s.tablePlay.combo.kind === 'bomb' || s.tablePlay.combo.kind === 'rocket' ? 'bid' : 'lead',
        );
      } else if (s.phase === 'playing') {
        const leaderTheme = SIDE_THEME[s.activeSide];
        const leaderRole = s.landlord === s.activeSide ? '地主' : '农民';
        drawActionBubble(ctx, W / 2, 232, `${leaderTheme.label}(${leaderRole}) 新回合先手出牌`, 'bid');
      } else if (s.phase === 'bidding') {
        drawActionBubble(ctx, W / 2, 232, `轮到 ${SIDE_THEME[s.activeSide].label} 叫地主`, 'bid');
      }

      // Headline ticker strip tucked cleanly inside the inner center box above bottom border
      if (s.lastHeadline) {
        ctx.fillStyle = 'rgba(18, 36, 24, 0.88)';
        ctx.fillRect(28, 286, W - 56, 18);
        ctx.fillStyle = '#dbead8';
        ctx.font = '700 10px "PingFang SC", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const line = s.lastHeadline.length > 52 ? `${s.lastHeadline.slice(0, 51)}…` : s.lastHeadline;
        ctx.fillText(line, W / 2, 295);
      }

      // 4. Bottom Seat (Red) — Full-Width Hero Hand Fan
      drawSeatHeader(ctx, 18, 318, 604, 'red', s, names.red ?? '红方', timeSec);
      drawBottomFanHand(ctx, W / 2, 348, 596, s.hands.red ?? []);

      // 5. Dramatic Pixel VFX Overlay
      drawVfxOverlay(ctx, W, H, s.lastVfx, elapsedMs);

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [compact]);

  return (
    <canvas
      ref={canvasRef}
      className="hd-canvas"
      style={{
        display: 'block',
        width: compact ? 320 : 640,
        height: compact ? 200 : 440,
      }}
    />
  );
};
