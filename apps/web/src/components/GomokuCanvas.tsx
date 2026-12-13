import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Side } from '@token-park/shared';
import type { GomokuState } from '@token-park/games';
import { sfx } from '../utils/sfx';
import { scaleCanvasForRetina } from '../utils/canvasScale';

const GOMOKU_COLS = 'ABCDEFGHIJKLMNO';

interface Props {
  state: GomokuState;
  compact?: boolean;
  interactiveSide?: Side | null;
  legalActions?: string[];
  onMove?: (action: string) => void;
}

export const GomokuCanvas: React.FC<Props> = ({
  state,
  compact = false,
  interactiveSide = null,
  legalActions = [],
  onMove,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastMoveCountRef = useRef<number>(state?.moveCount ?? 0);
  const [hoverCell, setHoverCell] = useState<[number, number] | null>(null);
  const pixelSize = compact ? 116 : 440;
  const size = state?.size || 15;
  const pad = compact ? 8 : 26;
  const cell = (pixelSize - pad * 2) / (size - 1);

  const canInteract = Boolean(!compact && interactiveSide && onMove && legalActions.length > 0);
  const legalSet = useMemo(() => new Set(legalActions.map((a) => a.trim().toUpperCase())), [legalActions]);

  useEffect(() => {
    if (!canInteract) setHoverCell(null);
  }, [canInteract, state?.moveCount]);

  useEffect(() => {
    if (!compact && state && state.moveCount > lastMoveCountRef.current) {
      if (state.winningLine) sfx.victoryFanfare();
      else sfx.stonePlace();
    }
    lastMoveCountRef.current = state?.moveCount ?? 0;
  }, [state?.moveCount, state?.winningLine, compact]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !state?.board) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = () => {
      scaleCanvasForRetina(canvas, ctx, pixelSize, pixelSize, compact);
      ctx.imageSmoothingEnabled = false;

    // Warm wooden pixel board background
    ctx.fillStyle = '#dcb575';
    ctx.fillRect(0, 0, pixelSize, pixelSize);
    ctx.fillStyle = '#c89b55';
    ctx.fillRect(0, pixelSize - (compact ? 4 : 8), pixelSize, compact ? 4 : 8);
    ctx.strokeStyle = '#6f4824';
    ctx.lineWidth = compact ? 1 : 2;
    ctx.strokeRect(pad - (compact ? 3 : 8), pad - (compact ? 3 : 8), pixelSize - (pad - (compact ? 3 : 8)) * 2, pixelSize - (pad - (compact ? 3 : 8)) * 2);

    // Grid lines
    ctx.strokeStyle = '#7c552b';
    ctx.lineWidth = 1;
    for (let i = 0; i < size; i++) {
      const p = Math.round(pad + i * cell) + 0.5;
      ctx.beginPath();
      ctx.moveTo(pad, p);
      ctx.lineTo(pixelSize - pad, p);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(p, pad);
      ctx.lineTo(p, pixelSize - pad);
      ctx.stroke();
    }

    // Star points
    const stars = [3, 7, 11];
    ctx.fillStyle = '#5e3c1c';
    for (const r of stars) {
      for (const c of stars) {
        const x = Math.round(pad + c * cell);
        const y = Math.round(pad + r * cell);
        const s = compact ? 2 : 5;
        ctx.fillRect(x - Math.floor(s / 2), y - Math.floor(s / 2), s, s);
      }
    }

    // Coordinate labels on full view
    if (!compact) {
      const cols = 'ABCDEFGHIJKLMNO';
      ctx.fillStyle = '#5e3c1c';
      ctx.font = 'bold 10px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < size; i++) {
        ctx.fillText(cols[i], pad + i * cell, 11);
        ctx.fillText(String(size - i), 11, pad + i * cell);
      }
    }

    // Stones (crisp octagonal pixel stones)
    const rStone = Math.max(2.5, cell * 0.42);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const v = state.board[r]?.[c] ?? 0;
        if (v === 0) continue;
        const x = Math.round(pad + c * cell);
        const y = Math.round(pad + r * cell);

        ctx.fillStyle = '#243628';
        ctx.beginPath();
        ctx.arc(x, y, rStone + (compact ? 0.5 : 1.4), 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = v === 1 ? '#d1493e' : '#3574b8';
        ctx.beginPath();
        ctx.arc(x, y, rStone, 0, Math.PI * 2);
        ctx.fill();

        // Pixel specular highlight
        if (!compact) {
          ctx.fillStyle = v === 1 ? '#f59c93' : '#96c5f7';
          ctx.fillRect(x - Math.round(rStone * 0.45), y - Math.round(rStone * 0.45), 4, 4);
        }
      }
    }

    // Last move corner marker
    if (state.lastMove) {
      const [lr, lc] = state.lastMove;
      const x = Math.round(pad + lc * cell);
      const y = Math.round(pad + lr * cell);
      const m = compact ? 2 : 5;
      ctx.fillStyle = '#ffe688';
      ctx.fillRect(x - Math.floor(m / 2), y - Math.floor(m / 2), m, m);
    }

    // Hover preview stone for interactive human turn
    if (canInteract && hoverCell) {
      const [hr, hc] = hoverCell;
      const label = `${GOMOKU_COLS[hc]}${size - hr}`;
      if (legalSet.has(label) && (state.board[hr]?.[hc] ?? 0) === 0) {
        const hx = Math.round(pad + hc * cell);
        const hy = Math.round(pad + hr * cell);
        ctx.save();
        ctx.globalAlpha = 0.58;
        ctx.fillStyle = interactiveSide === 'red' ? '#d1493e' : '#3574b8';
        ctx.beginPath();
        ctx.arc(hx, hy, rStone, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = '#ffe688';
        ctx.lineWidth = 2;
        ctx.strokeRect(hx - Math.round(rStone) - 1, hy - Math.round(rStone) - 1, Math.round(rStone * 2) + 2, Math.round(rStone * 2) + 2);
        ctx.restore();
      }
    }

    // Winning line highlight
    if (state.winningLine && state.winningLine.length >= 2) {
      const first = state.winningLine[0];
      const last = state.winningLine[state.winningLine.length - 1];
      ctx.strokeStyle = '#ffe688';
      ctx.lineWidth = compact ? 2 : 4;
      ctx.beginPath();
      ctx.moveTo(pad + first[1] * cell, pad + first[0] * cell);
      ctx.lineTo(pad + last[1] * cell, pad + last[0] * cell);
      ctx.stroke();
    }
    };

    draw();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => draw()) : null;
    ro?.observe(canvas);
    return () => ro?.disconnect();
  }, [state, compact, pixelSize, size, pad, cell, canInteract, hoverCell, legalSet, interactiveSide]);

  const resolveCellFromEvent = (e: React.MouseEvent<HTMLCanvasElement>): [number, number] | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((e.clientX - rect.left) / rect.width) * pixelSize;
    const y = ((e.clientY - rect.top) / rect.height) * pixelSize;
    const c = Math.round((x - pad) / cell);
    const r = Math.round((y - pad) / cell);
    if (r < 0 || r >= size || c < 0 || c >= size) return null;
    const dx = x - (pad + c * cell);
    const dy = y - (pad + r * cell);
    if (Math.hypot(dx, dy) > cell * 0.48) return null;
    return [r, c];
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canInteract) return;
    const pt = resolveCellFromEvent(e);
    if (!pt) {
      setHoverCell(null);
      return;
    }
    const label = `${GOMOKU_COLS[pt[1]]}${size - pt[0]}`;
    setHoverCell(legalSet.has(label) ? pt : null);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canInteract || !onMove) return;
    const pt = resolveCellFromEvent(e);
    if (!pt) return;
    const label = `${GOMOKU_COLS[pt[1]]}${size - pt[0]}`;
    if (legalSet.has(label)) {
      setHoverCell(null);
      onMove(label);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      width={pixelSize}
      height={pixelSize}
      className="hd-canvas"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverCell(null)}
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
