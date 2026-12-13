import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Side } from '@token-park/shared';
import type { XiangqiState } from '@token-park/games';
import { sfx } from '../utils/sfx';
import { scaleCanvasForRetina } from '../utils/canvasScale';

const XIANGQI_FILES = 'abcdefghi';

interface Props {
  state: XiangqiState;
  compact?: boolean;
  interactiveSide?: Side | null;
  legalActions?: string[];
  onMove?: (action: string) => void;
}

interface PixelSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  lifeMs: number;
  delayMs: number;
  gravity: number;
}

interface CaptureStamp {
  x: number;
  y: number;
  text: string;
  accent: string;
  startAt: number;
  durationMs: number;
}

interface CheckBanner {
  startAt: number;
  durationMs: number;
  checkedSide: Side;
  fromPos: { x: number; y: number } | null;
  kingPos: { x: number; y: number } | null;
}

interface MoveAnim {
  piece: string;
  captured: string;
  fromR: number;
  fromC: number;
  toR: number;
  toC: number;
  startAt: number;
  durationMs: number;
  isJump: boolean;
}

interface VfxState {
  move: MoveAnim | null;
  sparks: PixelSpark[];
  sparksOriginAt: number;
  captureRing: { x: number; y: number; color: string; startAt: number; durationMs: number } | null;
  captureStamp: CaptureStamp | null;
  checkBanner: CheckBanner | null;
  shake: { startAt: number; durationMs: number; amp: number } | null;
}

const PIECE_CN: Record<string, string> = {
  R: '车',
  N: '马',
  B: '相',
  A: '仕',
  K: '帅',
  C: '炮',
  P: '兵',
  r: '車',
  n: '馬',
  b: '象',
  a: '士',
  k: '將',
  c: '砲',
  p: '卒',
};

const MAJOR_PIECES = new Set(['R', 'r', 'N', 'n', 'C', 'c']);

function findKingSquare(board: string[][], side: Side): [number, number] | null {
  const target = side === 'red' ? 'K' : 'k';
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      if (board[r]?.[c] === target) return [r, c];
    }
  }
  return null;
}

function easeOutCubic(t: number): number {
  const u = 1 - Math.max(0, Math.min(1, t));
  return 1 - u * u * u;
}

function drawPieceDisc(
  ctx: CanvasRenderingContext2D,
  piece: string,
  x: number,
  y: number,
  rad: number,
  compact: boolean,
  scale = 1,
  alpha = 1,
): void {
  const red = piece === piece.toUpperCase();
  const r = rad * scale;
  ctx.save();
  ctx.globalAlpha = alpha;

  // Drop shadow
  ctx.fillStyle = '#243628';
  ctx.beginPath();
  ctx.arc(x, y + (compact ? 1 : 2.2 * scale), r + (compact ? 0.5 : 1.2), 0, Math.PI * 2);
  ctx.fill();

  // Token disc body
  ctx.fillStyle = red ? '#fdf1db' : '#e8f1fb';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();

  // Inner carved ring
  ctx.strokeStyle = red ? '#c9473d' : '#2f65a3';
  ctx.lineWidth = compact ? 1 : 2;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(2, r - (compact ? 0.8 : 2.5)), 0, Math.PI * 2);
  ctx.stroke();

  if (!compact) {
    ctx.fillStyle = red ? '#b83228' : '#23528a';
    ctx.font = `bold ${Math.round(17 * scale)}px "Songti SC", "SimSun", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(PIECE_CN[piece] ?? piece, x, y + 1);
  }
  ctx.restore();
}

export const XiangqiCanvas: React.FC<Props> = ({
  state,
  compact = false,
  interactiveSide = null,
  legalActions = [],
  onMove,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastMoveCountRef = useRef<number>(state?.moveCount ?? 0);
  const stateRef = useRef<XiangqiState>(state);
  stateRef.current = state;
  const [selectedSq, setSelectedSq] = useState<[number, number] | null>(null);
  const [hoverSq, setHoverSq] = useState<[number, number] | null>(null);

  const canInteract = Boolean(!compact && interactiveSide && onMove && legalActions.length > 0);

  const movesByFrom = useMemo(() => {
    const map = new Map<string, Array<{ toR: number; toC: number; action: string }>>();
    if (!canInteract) return map;
    for (const raw of legalActions) {
      const m = raw.trim().toLowerCase();
      if (m.length !== 4) continue;
      const fromC = XIANGQI_FILES.indexOf(m[0]);
      const fromR = 9 - Number(m[1]);
      const toC = XIANGQI_FILES.indexOf(m[2]);
      const toR = 9 - Number(m[3]);
      if (fromC < 0 || toC < 0 || Number.isNaN(fromR) || Number.isNaN(toR)) continue;
      const key = `${fromR},${fromC}`;
      const list = map.get(key) ?? [];
      list.push({ toR, toC, action: raw });
      map.set(key, list);
    }
    return map;
  }, [canInteract, legalActions]);

  useEffect(() => {
    setSelectedSq(null);
    setHoverSq(null);
  }, [state?.moveCount, canInteract]);

  const vfxRef = useRef<VfxState>({
    move: null,
    sparks: [],
    sparksOriginAt: 0,
    captureRing: null,
    captureStamp: null,
    checkBanner: null,
    shake: null,
  });

  const width = compact ? 110 : 416;
  const height = compact ? 118 : 456;
  const padX = compact ? 10 : 32;
  const padY = compact ? 10 : 28;
  const cellX = (width - padX * 2) / 8;
  const cellY = (height - padY * 2) / 9;

  useEffect(() => {
    const moveCount = state?.moveCount ?? 0;
    const prevCount = lastMoveCountRef.current;
    lastMoveCountRef.current = moveCount;

    if (compact || !state) return;

    // Reset VFX cleanly when a new match starts
    if (moveCount < prevCount || moveCount === 0) {
      vfxRef.current = {
        move: null,
        sparks: [],
        sparksOriginAt: 0,
        captureRing: null,
        captureStamp: null,
        checkBanner: null,
        shake: null,
      };
      return;
    }

    if (moveCount > prevCount && state.lastMove) {
      const now = performance.now();
      const { from, to, piece, captured } = state.lastMove;
      const toX = padX + to[1] * cellX;
      const toY = padY + to[0] * cellY;
      const isJump = piece === 'N' || piece === 'n' || piece === 'C' || piece === 'c';
      const slideDuration = captured ? 175 : 210;

      const vfx = vfxRef.current;
      vfx.move = {
        piece,
        captured,
        fromR: from[0],
        fromC: from[1],
        toR: to[0],
        toC: to[1],
        startAt: now,
        durationMs: slideDuration,
        isJump,
      };

      const sparks: PixelSpark[] = [];
      const impactDelay = slideDuration * 0.72;
      const isMajorCapture = Boolean(captured && MAJOR_PIECES.has(captured));

      // Sound effects
      if (captured && state.inCheck) {
        sfx.chessCapture(isMajorCapture);
        window.setTimeout(() => sfx.chessCheck(), 95);
      } else if (state.inCheck) {
        sfx.chessCheck();
      } else if (captured) {
        sfx.chessCapture(isMajorCapture);
      } else {
        sfx.stonePlace();
      }

      // === Capture VFX (吃子特效) ===
      if (captured) {
        const capRed = captured === captured.toUpperCase();
        const palette = capRed
          ? ['#ffcf56', '#ff6b4a', '#fdf1db', '#c9473d', '#ffe89e']
          : ['#ffcf56', '#67b7ff', '#e8f1fb', '#2f65a3', '#a6dcff'];

        const count = isMajorCapture ? 22 : 15;
        for (let i = 0; i < count; i++) {
          const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
          const speed = (isMajorCapture ? 75 : 55) + Math.random() * 105;
          sparks.push({
            x: toX,
            y: toY,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 28,
            size: Math.random() > 0.45 ? 4 : 3,
            color: palette[i % palette.length],
            lifeMs: 420 + Math.random() * 260,
            delayMs: impactDelay,
            gravity: 220,
          });
        }

        vfx.captureRing = {
          x: toX,
          y: toY,
          color: isMajorCapture ? '#ffcf56' : capRed ? '#e05344' : '#4a90d9',
          startAt: now + impactDelay,
          durationMs: 480,
        };

        const capLabel = isMajorCapture ? `吃${PIECE_CN[captured] ?? ''}!` : '吃!';
        vfx.captureStamp = {
          x: Math.max(46, Math.min(width - 46, toX)),
          y: toY < 76 ? toY + 36 : toY - 34,
          text: capLabel,
          accent: capRed ? '#b83228' : '#23528a',
          startAt: now + impactDelay,
          durationMs: 920,
        };

        vfx.shake = {
          startAt: now + impactDelay,
          durationMs: isMajorCapture ? 240 : 170,
          amp: isMajorCapture ? 4.5 : 2.8,
        };
      }

      // === Check VFX (将军特效) ===
      if (state.inCheck) {
        const kingSq = findKingSquare(state.board, state.inCheck);
        const kingPos = kingSq ? { x: padX + kingSq[1] * cellX, y: padY + kingSq[0] * cellY } : null;

        // Golden-crimson banner sparks bursting from center river band
        for (let i = 0; i < 20; i++) {
          const dir = i % 2 === 0 ? 1 : -1;
          sparks.push({
            x: width / 2 + dir * (22 + Math.random() * 44),
            y: padY + cellY * 4.5 + (Math.random() - 0.5) * 20,
            vx: dir * (70 + Math.random() * 140),
            vy: (Math.random() - 0.5) * 90 - 15,
            size: Math.random() > 0.4 ? 4 : 3,
            color: i % 3 === 0 ? '#ffe47a' : i % 3 === 1 ? '#ff5442' : '#fff8de',
            lifeMs: 520 + Math.random() * 260,
            delayMs: impactDelay + 40,
            gravity: 110,
          });
        }

        vfx.checkBanner = {
          startAt: now + impactDelay * 0.6,
          durationMs: 1350,
          checkedSide: state.inCheck,
          fromPos: { x: toX, y: toY },
          kingPos,
        };

        vfx.shake = {
          startAt: now + impactDelay * 0.6,
          durationMs: 320,
          amp: 5.5,
        };
      }

      if (sparks.length > 0) {
        vfx.sparks = sparks;
        vfx.sparksOriginAt = now;
      }
    }
  }, [state, compact, padX, padY, cellX, cellY, width]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !state?.board) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const renderFrame = (now: number) => {
      const cur = stateRef.current;
      if (!cur?.board) return;
      scaleCanvasForRetina(canvas, ctx, width, height, compact);

      const vfx = vfxRef.current;
      let needsNextFrame = false;

      // Compute micro screen-shake offset
      let shakeX = 0;
      let shakeY = 0;
      if (!compact && vfx.shake) {
        const dt = now - vfx.shake.startAt;
        if (dt >= 0 && dt < vfx.shake.durationMs) {
          const decay = 1 - dt / vfx.shake.durationMs;
          const amp = vfx.shake.amp * decay;
          shakeX = Math.round((Math.random() * 2 - 1) * amp);
          shakeY = Math.round((Math.random() * 2 - 1) * amp);
          needsNextFrame = true;
        } else if (dt >= vfx.shake.durationMs) {
          vfx.shake = null;
        } else {
          needsNextFrame = true;
        }
      }

      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#5e3c1c';
      ctx.fillRect(0, 0, width, height);
      ctx.translate(shakeX, shakeY);

      // Board wood texture
      ctx.fillStyle = '#e4c283';
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = '#5e3c1c';
      ctx.lineWidth = compact ? 1 : 3;
      const borderInset = compact ? 3 : 8;
      ctx.strokeRect(
        padX - borderInset,
        padY - borderInset,
        width - (padX - borderInset) * 2,
        height - (padY - borderInset) * 2,
      );

      // River band
      ctx.fillStyle = '#d3e3d8';
      ctx.fillRect(padX, padY + 4 * cellY, cellX * 8, cellY);

      ctx.strokeStyle = '#6f4824';
      ctx.lineWidth = 1;

      // Horizontal lines
      for (let r = 0; r < 10; r++) {
        const y = Math.round(padY + r * cellY) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padX, y);
        ctx.lineTo(padX + 8 * cellX, y);
        ctx.stroke();
      }

      // Vertical lines (split by river)
      for (let c = 0; c < 9; c++) {
        const x = Math.round(padX + c * cellX) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, padY);
        ctx.lineTo(x, padY + (c === 0 || c === 8 ? 9 : 4) * cellY);
        ctx.stroke();

        if (c > 0 && c < 8) {
          ctx.beginPath();
          ctx.moveTo(x, padY + 5 * cellY);
          ctx.lineTo(x, padY + 9 * cellY);
          ctx.stroke();
        }
      }

      // Palace diagonals
      const drawDiag = (r1: number, c1: number, r2: number, c2: number) => {
        ctx.beginPath();
        ctx.moveTo(padX + c1 * cellX, padY + r1 * cellY);
        ctx.lineTo(padX + c2 * cellX, padY + r2 * cellY);
        ctx.stroke();
      };
      drawDiag(0, 3, 2, 5);
      drawDiag(0, 5, 2, 3);
      drawDiag(7, 3, 9, 5);
      drawDiag(7, 5, 9, 3);

      if (!compact) {
        ctx.fillStyle = '#4e6f5b';
        ctx.font = 'bold 16px serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('楚 河', padX + cellX * 2, padY + cellY * 4.5);
        ctx.fillText('汉 界', padX + cellX * 6, padY + cellY * 4.5);
      }

      // Highlight last move
      if (cur.lastMove) {
        const { from, to } = cur.lastMove;
        ctx.strokeStyle = '#f5ce54';
        ctx.lineWidth = compact ? 1.5 : 3;
        const rBox = Math.max(4, cellX * 0.44);
        for (const [mr, mc] of [from, to]) {
          ctx.strokeRect(padX + mc * cellX - rBox, padY + mr * cellY - rBox, rBox * 2, rBox * 2);
        }
      }

      // Active move animation state
      let animMove: MoveAnim | null = null;
      let moveT = 1;
      if (!compact && vfx.move) {
        const elapsed = now - vfx.move.startAt;
        if (elapsed < vfx.move.durationMs) {
          animMove = vfx.move;
          moveT = Math.max(0, Math.min(1, elapsed / vfx.move.durationMs));
          needsNextFrame = true;
        } else {
          vfx.move = null;
        }
      }

      // Persistent crimson danger aura under checked General
      const checkedKingSq = cur.inCheck ? findKingSquare(cur.board, cur.inCheck) : null;
      if (checkedKingSq) {
        const kx = padX + checkedKingSq[1] * cellX;
        const ky = padY + checkedKingSq[0] * cellY;
        const pulse = compact ? 0.65 : 0.55 + 0.45 * Math.sin(now * 0.011);
        const rad = Math.max(4, Math.min(cellX, cellY) * 0.44);

        ctx.save();
        ctx.fillStyle = `rgba(220, 42, 34, ${(0.24 + pulse * 0.24).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(kx, ky, rad + (compact ? 2.5 : 6 + pulse * 3), 0, Math.PI * 2);
        ctx.fill();

        if (!compact) {
          // Pixel corner target reticle around checked General
          const b = rad + 6 + Math.round(pulse * 2);
          const arm = 6;
          ctx.strokeStyle = pulse > 0.65 ? '#ffe169' : '#e6392e';
          ctx.lineWidth = 2.5;
          const corners: Array<[number, number, number, number]> = [
            [-1, -1, 1, 1],
            [1, -1, -1, 1],
            [-1, 1, 1, -1],
            [1, 1, -1, -1],
          ];
          for (const [sx, sy, dx, dy] of corners) {
            const cx = Math.round(kx + sx * b);
            const cy = Math.round(ky + sy * b);
            ctx.beginPath();
            ctx.moveTo(cx, cy + dy * arm);
            ctx.lineTo(cx, cy);
            ctx.lineTo(cx + dx * arm, cy);
            ctx.stroke();
          }
          needsNextFrame = true;
        }
        ctx.restore();
      }

      // Draw static pieces (skip destination piece while it's mid-slide)
      const rad = Math.max(4, Math.min(cellX, cellY) * 0.44);
      for (let r = 0; r < 10; r++) {
        for (let c = 0; c < 9; c++) {
          const p = cur.board[r]?.[c];
          if (!p) continue;
          if (animMove && r === animMove.toR && c === animMove.toC) {
            // Keep captured victim visible until impact moment
            if (animMove.captured && moveT < 0.72) {
              drawPieceDisc(ctx, animMove.captured, padX + c * cellX, padY + r * cellY, rad, compact);
            }
            continue;
          }
          drawPieceDisc(ctx, p, padX + c * cellX, padY + r * cellY, rad, compact);
        }
      }

      // Draw sliding / jumping piece on top
      if (animMove) {
        const e = easeOutCubic(moveT);
        const fx = padX + animMove.fromC * cellX;
        const fy = padY + animMove.fromR * cellY;
        const tx = padX + animMove.toC * cellX;
        const ty = padY + animMove.toR * cellY;
        const arcLift = Math.sin(moveT * Math.PI) * (animMove.isJump ? 14 : 5);
        const scale = 1 + Math.sin(moveT * Math.PI) * (animMove.isJump ? 0.14 : 0.06);
        drawPieceDisc(ctx, animMove.piece, fx + (tx - fx) * e, fy + (ty - fy) * e - arcLift, rad, compact, scale);
      }

      // === Capture Shockwave Ring + Cross Flash ===
      if (!compact && vfx.captureRing) {
        const dt = now - vfx.captureRing.startAt;
        if (dt >= 0 && dt < vfx.captureRing.durationMs) {
          const t = dt / vfx.captureRing.durationMs;
          const e = easeOutCubic(t);
          const alpha = 1 - t;
          const { x, y, color } = vfx.captureRing;

          ctx.save();
          // Outer gold/colored ring
          ctx.strokeStyle = color;
          ctx.globalAlpha = alpha * 0.95;
          ctx.lineWidth = Math.max(1.5, 4 * (1 - t));
          ctx.beginPath();
          ctx.arc(x, y, rad * 0.7 + e * 30, 0, Math.PI * 2);
          ctx.stroke();

          // Inner white flash ring
          if (t < 0.45) {
            const ft = t / 0.45;
            ctx.strokeStyle = '#fff9e6';
            ctx.globalAlpha = (1 - ft) * 0.9;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(x, y, rad * 0.4 + ft * 18, 0, Math.PI * 2);
            ctx.stroke();

            // 4-point impact cross flash
            const arm = 12 + ft * 16;
            ctx.fillStyle = '#fff6c4';
            ctx.fillRect(x - arm, y - 2, arm * 2, 4);
            ctx.fillRect(x - 2, y - arm, 4, arm * 2);
          }
          ctx.restore();
          needsNextFrame = true;
        } else if (dt >= vfx.captureRing.durationMs) {
          vfx.captureRing = null;
        } else {
          needsNextFrame = true;
        }
      }

      // === Check Attack Trajectory Beam + Crimson Edge Flash ===
      if (!compact && vfx.checkBanner) {
        const dt = now - vfx.checkBanner.startAt;
        if (dt >= 0 && dt < vfx.checkBanner.durationMs) {
          const t = dt / vfx.checkBanner.durationMs;
          needsNextFrame = true;

          // Crimson-gold vignette border flash in first 550ms
          if (dt < 550) {
            const ft = 1 - dt / 550;
            ctx.save();
            ctx.strokeStyle = `rgba(220, 42, 34, ${(ft * 0.85).toFixed(2)})`;
            ctx.lineWidth = 10;
            ctx.strokeRect(5, 5, width - 10, height - 10);
            ctx.strokeStyle = `rgba(255, 224, 102, ${(ft * 0.7).toFixed(2)})`;
            ctx.lineWidth = 3;
            ctx.strokeRect(11, 11, width - 22, height - 22);
            ctx.restore();
          }

          // Attack line beam from checking piece to threatened General in first 720ms
          if (dt < 720 && vfx.checkBanner.fromPos && vfx.checkBanner.kingPos) {
            const bt = dt / 720;
            const { fromPos, kingPos } = vfx.checkBanner;
            ctx.save();
            ctx.globalAlpha = (1 - bt) * 0.9;
            ctx.strokeStyle = '#ff4938';
            ctx.lineWidth = 5 * (1 - bt * 0.5);
            ctx.setLineDash([8, 5]);
            ctx.lineDashOffset = -dt * 0.08;
            ctx.beginPath();
            ctx.moveTo(fromPos.x, fromPos.y);
            ctx.lineTo(kingPos.x, kingPos.y);
            ctx.stroke();

            ctx.strokeStyle = '#ffe97d';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(fromPos.x, fromPos.y);
            ctx.lineTo(kingPos.x, kingPos.y);
            ctx.stroke();
            ctx.restore();
          }

          // Dramatic arcade pixel scroll banner 「将 军 !」 across the river band
          const inScale = t < 0.14 ? 1.75 - easeOutCubic(t / 0.14) * 0.75 : 1;
          const outAlpha = t > 0.75 ? Math.max(0, 1 - (t - 0.75) / 0.25) : 1;
          const bannerY = padY + cellY * 4.5;

          ctx.save();
          ctx.translate(width / 2, bannerY);
          ctx.scale(inScale, inScale);
          ctx.globalAlpha = outAlpha;

          const bw = 204;
          const bh = 48;
          // Heavy pixel drop shadow
          ctx.fillStyle = 'rgba(20, 16, 12, 0.75)';
          ctx.fillRect(-bw / 2 + 5, -bh / 2 + 5, bw, bh);

          // Crimson scroll ribbon with gold trim
          ctx.fillStyle = '#9e1f1b';
          ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
          ctx.fillStyle = '#c42b23';
          ctx.fillRect(-bw / 2 + 3, -bh / 2 + 3, bw - 6, bh - 10);

          ctx.strokeStyle = '#24140e';
          ctx.lineWidth = 3;
          ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
          ctx.strokeStyle = '#ffd85c';
          ctx.lineWidth = 2;
          ctx.strokeRect(-bw / 2 + 4, -bh / 2 + 4, bw - 8, bh - 8);

          // Decorative pixel corner studs
          ctx.fillStyle = '#ffe994';
          for (const sx of [-1, 1]) {
            for (const sy of [-1, 1]) {
              ctx.fillRect(sx * (bw / 2 - 10) - 2, sy * (bh / 2 - 10) - 2, 4, 4);
            }
          }

          // Bold calligraphy text
          ctx.font = 'bold 26px "Songti SC", "STSong", "SimSun", serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#2b0d09';
          ctx.fillText('将  军 !', 2, 2);
          ctx.fillStyle = '#fff3b8';
          ctx.fillText('将  军 !', 0, 0);
          ctx.restore();
        } else if (dt >= vfx.checkBanner.durationMs) {
          vfx.checkBanner = null;
        } else {
          needsNextFrame = true;
        }
      }

      // === Square Pixel Sparks (for Capture & Check) ===
      if (!compact && vfx.sparks.length > 0) {
        let aliveCount = 0;
        for (const sp of vfx.sparks) {
          const dt = now - (vfx.sparksOriginAt + sp.delayMs);
          if (dt < 0) {
            aliveCount++;
            continue;
          }
          if (dt >= sp.lifeMs) continue;
          aliveCount++;
          const sec = dt / 1000;
          const px = Math.round(sp.x + sp.vx * sec);
          const py = Math.round(sp.y + sp.vy * sec + 0.5 * sp.gravity * sec * sec);
          const alpha = 1 - dt / sp.lifeMs;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = '#24140e';
          ctx.fillRect(px - 1, py - 1, sp.size + 2, sp.size + 2);
          ctx.fillStyle = sp.color;
          ctx.fillRect(px, py, sp.size, sp.size);
          ctx.restore();
        }
        if (aliveCount > 0) {
          needsNextFrame = true;
        } else {
          vfx.sparks = [];
        }
      }

      // === Pixel Capture Seal Stamp (吃! / 吃车!) ===
      if (!compact && vfx.captureStamp) {
        const dt = now - vfx.captureStamp.startAt;
        if (dt >= 0 && dt < vfx.captureStamp.durationMs) {
          const t = dt / vfx.captureStamp.durationMs;
          const scale = t < 0.18 ? 1.6 - easeOutCubic(t / 0.18) * 0.6 : 1;
          const floatY = -easeOutCubic(t) * 14;
          const alpha = t > 0.7 ? Math.max(0, 1 - (t - 0.7) / 0.3) : 1;

          ctx.save();
          ctx.translate(vfx.captureStamp.x, vfx.captureStamp.y + floatY);
          ctx.scale(scale, scale);
          ctx.globalAlpha = alpha;

          const sw = vfx.captureStamp.text.length > 2 ? 64 : 44;
          const sh = 28;
          ctx.fillStyle = 'rgba(24, 20, 16, 0.72)';
          ctx.fillRect(-sw / 2 + 3, -sh / 2 + 3, sw, sh);
          ctx.fillStyle = '#fff5d4';
          ctx.fillRect(-sw / 2, -sh / 2, sw, sh);
          ctx.strokeStyle = vfx.captureStamp.accent;
          ctx.lineWidth = 2.5;
          ctx.strokeRect(-sw / 2, -sh / 2, sw, sh);

          ctx.fillStyle = vfx.captureStamp.accent;
          ctx.font = 'bold 16px "Songti SC", "SimSun", serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(vfx.captureStamp.text, 0, 1);
          ctx.restore();
          needsNextFrame = true;
        } else if (dt >= vfx.captureStamp.durationMs) {
          vfx.captureStamp = null;
        } else {
          needsNextFrame = true;
        }
      }

      // === Interactive Human Selection & Legal Destination Highlights ===
      if (canInteract) {
        if (hoverSq && !selectedSq) {
          const [hr, hc] = hoverSq;
          if (movesByFrom.has(`${hr},${hc}`)) {
            const hx = padX + hc * cellX;
            const hy = padY + hr * cellY;
            ctx.strokeStyle = 'rgba(255, 230, 128, 0.85)';
            ctx.lineWidth = 2;
            ctx.strokeRect(hx - cellX * 0.45, hy - cellY * 0.45, cellX * 0.9, cellY * 0.9);
          }
        }
        if (selectedSq) {
          const [sr, sc] = selectedSq;
          const sx = padX + sc * cellX;
          const sy = padY + sr * cellY;
          ctx.save();
          ctx.strokeStyle = '#ffe680';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(sx, sy, Math.min(cellX, cellY) * 0.48, 0, Math.PI * 2);
          ctx.stroke();

          const targets = movesByFrom.get(`${sr},${sc}`) ?? [];
          for (const t of targets) {
            const tx = padX + t.toC * cellX;
            const ty = padY + t.toR * cellY;
            const hasEnemy = Boolean(cur.board[t.toR]?.[t.toC]);
            if (hasEnemy) {
              ctx.strokeStyle = '#ff4d42';
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.arc(tx, ty, Math.min(cellX, cellY) * 0.46, 0, Math.PI * 2);
              ctx.stroke();
              ctx.strokeStyle = '#ffe680';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(tx, ty, Math.min(cellX, cellY) * 0.52, 0, Math.PI * 2);
              ctx.stroke();
            } else {
              ctx.fillStyle = '#243628';
              ctx.beginPath();
              ctx.arc(tx, ty, 7.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#5ee07a';
              ctx.beginPath();
              ctx.arc(tx, ty, 5.5, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.restore();
        }
      }

      // Referee alert strip on board when repetition / perpetual-check warning is active
      if (!compact && cur.ruleWarning) {
        const barH = 22;
        ctx.fillStyle = 'rgba(184, 50, 40, 0.92)';
        ctx.fillRect(0, 0, width, barH);
        ctx.fillStyle = '#fff9e6';
        ctx.font = 'bold 11px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const label = cur.ruleWarning.length > 34 ? `${cur.ruleWarning.slice(0, 33)}…` : cur.ruleWarning;
        ctx.fillText(label, width / 2, barH / 2 + 0.5);
      }

      ctx.restore();

      if (needsNextFrame) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [state, compact, width, height, padX, padY, cellX, cellY, canInteract, selectedSq, hoverSq, movesByFrom]);

  const resolveSquare = (e: React.MouseEvent<HTMLCanvasElement>): [number, number] | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((e.clientX - rect.left) / rect.width) * width;
    const y = ((e.clientY - rect.top) / rect.height) * height;
    const c = Math.round((x - padX) / cellX);
    const r = Math.round((y - padY) / cellY);
    if (r < 0 || r > 9 || c < 0 || c > 8) return null;
    const dx = x - (padX + c * cellX);
    const dy = y - (padY + r * cellY);
    if (Math.hypot(dx, dy) > Math.max(cellX, cellY) * 0.52) return null;
    return [r, c];
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canInteract) return;
    setHoverSq(resolveSquare(e));
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canInteract || !onMove) return;
    const sq = resolveSquare(e);
    if (!sq) {
      setSelectedSq(null);
      return;
    }
    const [r, c] = sq;
    if (selectedSq) {
      const targets = movesByFrom.get(`${selectedSq[0]},${selectedSq[1]}`) ?? [];
      const hit = targets.find((t) => t.toR === r && t.toC === c);
      if (hit) {
        setSelectedSq(null);
        onMove(hit.action);
        return;
      }
    }
    if (movesByFrom.has(`${r},${c}`)) {
      setSelectedSq([r, c]);
      sfx.cardPlay();
    } else {
      setSelectedSq(null);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className="hd-canvas"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverSq(null)}
      onClick={handleClick}
      style={{
        maxWidth: '100%',
        height: 'auto',
        display: 'block',
        border: compact ? 'none' : '3px solid #243628',
        cursor: canInteract ? 'pointer' : 'default',
        touchAction: 'manipulation',
        userSelect: 'none',
      }}
    />
  );
};
