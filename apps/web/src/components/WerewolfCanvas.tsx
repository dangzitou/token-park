import React, { useEffect, useRef } from 'react';
import type { GameEvent, PlayerSlot, Side } from '@token-park/shared';
import { sfx } from '../utils/sfx';
import { scaleCanvasForRetina } from '../utils/canvasScale';

type WerewolfRole = 'werewolf' | 'seer' | 'witch' | 'hunter' | 'guard' | 'villager' | 'unknown';
type WerewolfPhase =
  | 'night_guard'
  | 'night_wolf'
  | 'night_seer'
  | 'night_witch'
  | 'hunter_shot'
  | 'last_words'
  | 'day_speech'
  | 'day_vote'
  | 'finished';

interface DeathRecord {
  day: number;
  cause: 'wolf' | 'poison' | 'vote' | 'hunter';
}

interface SeerCheckRecord {
  day: number;
  target: Side;
  targetNum: number;
  result: 'good' | 'wolf';
}

interface WolfChatEntry {
  day: number;
  senderSide: Side;
  senderNum: number;
  senderName: string;
  targetNum: number;
  text: string;
}

interface PublicLogEntry {
  id: number;
  day: number;
  phase: WerewolfPhase;
  kind: 'system' | 'speech' | 'last_words' | 'vote';
  speakerSide?: Side;
  speakerNum?: number;
  speakerName?: string;
  text: string;
}

interface WerewolfState {
  activeSides: Side[];
  day: number;
  turn: number;
  phase: WerewolfPhase;
  activeSide: Side;
  roles: Record<Side, WerewolfRole>;
  alive: Record<Side, boolean>;
  deathInfo: Partial<Record<Side, DeathRecord>>;
  seatNames?: Partial<Record<Side, string>>;
  wolfChat?: WolfChatEntry[];
  pendingWolfTarget?: Side | null;
  pendingGuardTarget?: Side | null;
  witchAntidote?: boolean | null;
  witchPoison?: boolean | null;
  seerChecks?: SeerCheckRecord[];
  nightDeaths?: Side[];
  dayVotes?: Partial<Record<Side, Side | 'ABSTAIN'>>;
  publicLog?: PublicLogEntry[];
  lastHeadline?: string;
  winnerCamp?: 'good' | 'wolf' | null;
  winnerSides?: Side[];
}

interface Props {
  state: WerewolfState;
  slots?: Partial<Record<Side, PlayerSlot | null>>;
  events?: GameEvent[];
  mini?: boolean;
  /** When true, hides roles, night whispers, seer checks, potions & night acting indicators until match finishes */
  blindView?: boolean;
}

const ALL_WW_SIDES: Side[] = [
  'red',
  'blue',
  'green',
  'yellow',
  'purple',
  'orange',
  'cyan',
  'pink',
  'teal',
  'indigo',
  'lime',
  'amber',
];

const SEAT_COLORS: Record<Side, { main: string; soft: string; border: string }> = {
  red: { main: '#c9473d', soft: '#fbe7e4', border: '#9c322a' },
  blue: { main: '#3875b5', soft: '#e4eef9', border: '#255284' },
  green: { main: '#4d8c4a', soft: '#e5f3e3', border: '#326130' },
  yellow: { main: '#c9971c', soft: '#faf2da', border: '#8f6912' },
  purple: { main: '#7b4fa8', soft: '#efe7f8', border: '#543375' },
  orange: { main: '#d46c2b', soft: '#fbece1', border: '#964717' },
  cyan: { main: '#1e8a9c', soft: '#e0f5f8', border: '#14606e' },
  pink: { main: '#c44d86', soft: '#fce6f1', border: '#8f305e' },
  teal: { main: '#258a6d', soft: '#e1f5ef', border: '#17614c' },
  indigo: { main: '#4d58b5', soft: '#e8eafc', border: '#323a82' },
  lime: { main: '#6c9c24', soft: '#eef7dc', border: '#4b6e15' },
  amber: { main: '#b87414', soft: '#faf0dc', border: '#804f0a' },
};

const ROLE_META: Record<WerewolfRole, { label: string; bg: string; fg: string }> = {
  werewolf: { label: '狼人', bg: '#a62626', fg: '#fff4f2' },
  seer: { label: '预言家', bg: '#3e4ea8', fg: '#eef1ff' },
  witch: { label: '女巫', bg: '#2c7d6e', fg: '#e8fff9' },
  hunter: { label: '猎人', bg: '#8a4c20', fg: '#fff3e6' },
  guard: { label: '守卫', bg: '#2c5c8a', fg: '#e8f4ff' },
  villager: { label: '村民', bg: '#8a6c40', fg: '#fff8e8' },
  unknown: { label: '未知', bg: '#4e5952', fg: '#e4ebe5' },
};

const PHASE_LABEL: Record<WerewolfPhase, string> = {
  night_guard: '守卫守护',
  night_wolf: '狼人密谋',
  night_seer: '预言家查验',
  night_witch: '女巫用药',
  hunter_shot: '猎人开枪',
  last_words: '遗言阶段',
  day_speech: '白天发言',
  day_vote: '公投放逐',
  finished: '对局终结',
};

function isNightPhase(phase: WerewolfPhase): boolean {
  return (
    phase === 'night_guard' ||
    phase === 'night_wolf' ||
    phase === 'night_seer' ||
    phase === 'night_witch'
  );
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const ch of text) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      lines.push(line);
      line = ch;
      if (lines.length >= maxLines) break;
    } else {
      line = test;
    }
  }
  if (line && lines.length < maxLines) {
    lines.push(line);
  } else if (lines.length === maxLines && text.length > lines.join('').length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -1)}…`;
  }
  return lines;
}

function drawRoleSprite(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  role: WerewolfRole,
  alive: boolean,
  sideColor: string,
): void {
  // 24x24 pixel character bust rendered at 2x block clarity
  ctx.save();
  ctx.translate(x, y);

  if (!alive) {
    // Pixel Tombstone
    ctx.fillStyle = '#5c6662';
    ctx.fillRect(6, 4, 16, 20);
    ctx.fillRect(8, 2, 12, 2);
    ctx.fillStyle = '#7e8a85';
    ctx.fillRect(8, 6, 12, 16);
    ctx.fillStyle = '#2d3632';
    ctx.fillRect(13, 8, 2, 10);
    ctx.fillRect(10, 11, 8, 2);
    ctx.fillStyle = '#3f4a45';
    ctx.fillRect(4, 22, 20, 4);
    ctx.restore();
    return;
  }

  // Cloak / shoulders tinted by seat color
  ctx.fillStyle = '#202924';
  ctx.fillRect(4, 18, 20, 8);
  ctx.fillStyle = sideColor;
  ctx.fillRect(6, 19, 16, 7);

  if (role === 'werewolf') {
    // Wolf ears & snarling snout
    ctx.fillStyle = '#4e5669';
    ctx.fillRect(5, 2, 4, 6);
    ctx.fillRect(19, 2, 4, 6);
    ctx.fillStyle = '#68738a';
    ctx.fillRect(6, 6, 16, 12);
    ctx.fillStyle = '#9ea8be';
    ctx.fillRect(9, 13, 10, 5);
    // Glowing crimson eyes
    ctx.fillStyle = '#ff4238';
    ctx.fillRect(8, 9, 4, 2);
    ctx.fillRect(16, 9, 4, 2);
    // Fangs
    ctx.fillStyle = '#fffdf4';
    ctx.fillRect(10, 16, 2, 2);
    ctx.fillRect(16, 16, 2, 2);
  } else if (role === 'seer') {
    // Mystic hood + glowing crystal orb
    ctx.fillStyle = '#35428f';
    ctx.fillRect(6, 2, 16, 14);
    ctx.fillStyle = '#5368c9';
    ctx.fillRect(8, 4, 12, 4);
    ctx.fillStyle = '#f5d7b0';
    ctx.fillRect(9, 8, 10, 8);
    ctx.fillStyle = '#202924';
    ctx.fillRect(10, 11, 2, 2);
    ctx.fillRect(16, 11, 2, 2);
    // Glowing crystal star on brow
    ctx.fillStyle = '#7ce8ff';
    ctx.fillRect(13, 5, 2, 3);
  } else if (role === 'witch') {
    // Pointed hat + emerald potion glow
    ctx.fillStyle = '#254a42';
    ctx.fillRect(11, 0, 6, 4);
    ctx.fillRect(8, 4, 12, 3);
    ctx.fillRect(4, 7, 20, 2);
    ctx.fillStyle = '#f5d7b0';
    ctx.fillRect(9, 9, 10, 8);
    ctx.fillStyle = '#202924';
    ctx.fillRect(10, 12, 2, 2);
    ctx.fillRect(16, 12, 2, 2);
    // Tiny potion flask
    ctx.fillStyle = '#4be3a8';
    ctx.fillRect(20, 18, 4, 6);
    ctx.fillStyle = '#fffdf4';
    ctx.fillRect(21, 16, 2, 2);
  } else if (role === 'hunter') {
    // Ranger hat + musket barrel
    ctx.fillStyle = '#6b3a1b';
    ctx.fillRect(6, 2, 16, 5);
    ctx.fillRect(3, 6, 22, 2);
    ctx.fillStyle = '#c9473d';
    ctx.fillRect(18, 1, 3, 4);
    ctx.fillStyle = '#f5d7b0';
    ctx.fillRect(9, 8, 10, 8);
    ctx.fillStyle = '#202924';
    ctx.fillRect(10, 11, 2, 2);
    ctx.fillRect(16, 11, 2, 2);
    // Musket barrel on right
    ctx.fillStyle = '#5c6669';
    ctx.fillRect(21, 10, 3, 12);
    ctx.fillStyle = '#8a5228';
    ctx.fillRect(20, 19, 4, 5);
  } else if (role === 'guard') {
    // Steel helm + blue-gold kite shield
    ctx.fillStyle = '#6e7f91';
    ctx.fillRect(6, 2, 16, 7);
    ctx.fillStyle = '#a9b8c7';
    ctx.fillRect(8, 3, 12, 3);
    ctx.fillStyle = '#f5d7b0';
    ctx.fillRect(9, 9, 10, 8);
    ctx.fillStyle = '#202924';
    ctx.fillRect(10, 11, 2, 2);
    ctx.fillRect(16, 11, 2, 2);
    // Kite shield on right
    ctx.fillStyle = '#2c5c8a';
    ctx.fillRect(18, 15, 8, 9);
    ctx.fillStyle = '#f5ce54';
    ctx.fillRect(21, 17, 2, 5);
    ctx.fillRect(19, 19, 6, 1);
  } else if (role === 'unknown') {
    // Mystery hooded figure for Blind Deduction mode
    ctx.fillStyle = '#3b4642';
    ctx.fillRect(6, 2, 16, 15);
    ctx.fillStyle = '#202924';
    ctx.fillRect(8, 6, 12, 10);
    ctx.fillStyle = '#f5ce54';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('?', 14, 15);
  } else {
    // Villager straw hat / tunic
    ctx.fillStyle = '#d4a74e';
    ctx.fillRect(6, 3, 16, 4);
    ctx.fillRect(4, 7, 20, 2);
    ctx.fillStyle = '#b57f2c';
    ctx.fillRect(8, 6, 12, 1);
    ctx.fillStyle = '#f5d7b0';
    ctx.fillRect(9, 9, 10, 8);
    ctx.fillStyle = '#202924';
    ctx.fillRect(10, 12, 2, 2);
    ctx.fillRect(16, 12, 2, 2);
  }

  ctx.restore();
}

export const WerewolfCanvas: React.FC<Props> = ({ state, slots, events = [], mini = false, blindView = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef(state);
  const slotsRef = useRef(slots);
  const blindRef = useRef(blindView);
  const lastTurnRef = useRef(-1);

  stateRef.current = state;
  slotsRef.current = slots;
  blindRef.current = blindView;

  // Trigger 16-bit Web Audio SFX on turn events
  useEffect(() => {
    if (mini || !state) return;
    if (state.turn === lastTurnRef.current) return;
    lastTurnRef.current = state.turn;
    if (events.some((e) => e.type === 'werewolf_death' || e.type === 'werewolf_exile')) {
      sfx.werewolfDeath();
    } else if (events.some((e) => e.type === 'werewolf_night')) {
      sfx.werewolfNight();
    } else if (events.some((e) => e.type === 'werewolf_dawn')) {
      sfx.werewolfDawn();
    } else if (events.some((e) => e.type === 'werewolf_vote')) {
      sfx.werewolfVote();
    } else if (events.some((e) => e.type === 'werewolf_speech')) {
      sfx.werewolfSpeech();
    }
  }, [events, mini, state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const logicalW = mini ? 240 : 640;
    const logicalH = mini ? 126 : 440;
    const render = (now: number) => {
      const s = stateRef.current;
      const curSlots = slotsRef.current;
      const hideSecrets = Boolean(blindRef.current && s.phase !== 'finished');
      const t = now / 1000;
      scaleCanvasForRetina(canvas, ctx, logicalW, logicalH, mini);
      ctx.imageSmoothingEnabled = false;

      if (mini) {
        const W = 240;
        const H = 126;
        const night = isNightPhase(s.phase);
        ctx.fillStyle = night ? '#161c38' : '#78b5cf';
        ctx.fillRect(0, 0, W, 44);
        ctx.fillStyle = night ? '#21332b' : '#4a7d44';
        ctx.fillRect(0, 44, W, H - 44);

        // Moon or Sun
        ctx.fillStyle = night ? '#f5ce54' : '#ffe47a';
        ctx.fillRect(202, 10, 14, 14);
        if (night) {
          ctx.fillStyle = '#161c38';
          ctx.fillRect(208, 10, 8, 9);
        }

        // Mini village ring + campfire
        ctx.fillStyle = night ? '#36403c' : '#b5a889';
        ctx.fillRect(70, 56, 100, 44);
        ctx.fillStyle = night ? '#f27d2e' : '#7c532c';
        ctx.fillRect(114, 72, 12, 12);
        if (night) {
          ctx.fillStyle = Math.sin(t * 9) > 0 ? '#ffe680' : '#ff9933';
          ctx.fillRect(117, 68, 6, 8);
        }

        // Mini seats (supports 6 / 9 / 12 seats cleanly)
        const miniSides = s.activeSides && s.activeSides.length > 0 ? s.activeSides : ALL_WW_SIDES.slice(0, 6);
        const leftCount = Math.ceil(miniSides.length / 2);
        const rightCount = miniSides.length - leftCount;
        const miniTop = 44;
        const miniSpan = 74;
        miniSides.forEach((side, idx) => {
          const isLeft = idx < leftCount;
          const colIdx = isLeft ? idx : rightCount - 1 - (idx - leftCount);
          const colTotal = isLeft ? leftCount : rightCount;
          const stepY = colTotal > 1 ? miniSpan / (colTotal - 1) : 0;
          const px = isLeft ? 32 : 208;
          const py = colTotal > 1 ? miniTop + colIdx * stepY : miniTop + miniSpan / 2;
          const boxH = miniSides.length > 6 ? 11 : 15;
          const alive = s.alive?.[side] ?? true;
          ctx.fillStyle = alive ? SEAT_COLORS[side].main : '#5c6662';
          ctx.fillRect(px - 10, py - boxH / 2, 20, boxH);
          ctx.strokeStyle = s.activeSide === side ? '#ffe680' : '#243628';
          ctx.lineWidth = s.activeSide === side ? 2 : 1;
          ctx.strokeRect(px - 10, py - boxH / 2, 20, boxH);
          ctx.fillStyle = '#fffdf4';
          ctx.font = miniSides.length > 6 ? 'bold 8px monospace' : 'bold 9px monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`${idx + 1}`, px, py + 3);
        });

        ctx.fillStyle = 'rgba(20, 26, 38, 0.82)';
        ctx.fillRect(48, 12, 144, 20);
        ctx.fillStyle = '#f5e9c8';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${miniSides.length}人·第${s.day || 1}天 ${PHASE_LABEL[s.phase] ?? '狼人杀'}`, 120, 26);

        rafId = requestAnimationFrame(render);
        return;
      }

      // === Full 640x440 16-bit Pixel Village Council Stage ===
      const W = 640;
      const H = 440;
      const night = isNightPhase(s.phase);

      // 1. Sky & Village Ground Backdrop
      ctx.fillStyle = night ? '#141933' : '#79b8d4';
      ctx.fillRect(0, 0, W, 118);
      ctx.fillStyle = night ? '#1c2445' : '#9ed4df';
      ctx.fillRect(0, 76, W, 42);

      // Stars or Clouds
      if (night) {
        const stars = [
          [42, 48], [94, 62], [148, 44], [218, 56], [288, 42],
          [356, 58], [412, 46], [486, 52], [542, 66], [608, 46],
        ];
        stars.forEach(([sx, sy], i) => {
          const twinkle = Math.sin(t * 3 + i * 1.7) > -0.2;
          ctx.fillStyle = twinkle ? '#fff2b2' : '#6e7da8';
          ctx.fillRect(sx, sy, 3, 3);
        });
        // Glowing Crescent Moon
        ctx.fillStyle = 'rgba(245, 206, 84, 0.18)';
        ctx.fillRect(390, 44, 34, 34);
        ctx.fillStyle = '#f5ce54';
        ctx.fillRect(396, 50, 22, 22);
        ctx.fillStyle = '#141933';
        ctx.fillRect(406, 48, 14, 14);
      } else {
        const drift = Math.floor((t * 10) % 700);
        const clouds = [[(60 + drift) % 680 - 40, 50], [(280 + drift) % 680 - 40, 64], [(490 + drift) % 680 - 40, 48]];
        ctx.fillStyle = '#f8f4e6';
        for (const [cx, cy] of clouds) {
          ctx.fillRect(cx, cy, 36, 10);
          ctx.fillRect(cx + 8, cy - 6, 20, 6);
        }
        // Pixel Sun
        ctx.fillStyle = '#ffe47a';
        ctx.fillRect(396, 48, 22, 22);
        ctx.fillStyle = '#fff5b8';
        ctx.fillRect(400, 52, 14, 14);
      }

      // Pine tree horizon silhouette
      for (let tx = 0; tx < W; tx += 28) {
        const th = 22 + ((tx * 13) % 16);
        ctx.fillStyle = night ? '#152625' : '#2f5d38';
        ctx.fillRect(tx + 8, 118 - th, 12, th);
        ctx.fillRect(tx + 4, 118 - th + 8, 20, th - 8);
      }

      // Village meadow floor
      ctx.fillStyle = night ? '#1f2e28' : '#4a7d44';
      ctx.fillRect(0, 118, W, H - 118);
      ctx.fillStyle = night ? '#263830' : '#588f50';
      for (let gx = 16; gx < W; gx += 48) {
        for (let gy = 132; gy < H; gy += 44) {
          ctx.fillRect(gx, gy, 10, 4);
        }
      }

      // 2. Top Phase & Status Banner (y: 0..38)
      ctx.fillStyle = night ? '#101526' : '#243628';
      ctx.fillRect(0, 0, W, 38);
      ctx.fillStyle = night ? '#3c4a75' : '#527054';
      ctx.fillRect(0, 36, W, 2);

      // Phase badge
      ctx.fillStyle = night ? '#483b7a' : '#c9971c';
      ctx.fillRect(10, 7, 178, 24);
      ctx.strokeStyle = '#f5e9c8';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(10, 7, 178, 24);
      ctx.fillStyle = '#fffdf4';
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'center';
      const displayPhaseLabel =
        hideSecrets && night ? '黑夜请闭眼' : PHASE_LABEL[s.phase] ?? s.phase;
      ctx.fillText(`第 ${s.day || 1} 天 · ${displayPhaseLabel}`, 99, 23);

      // Alive counters (dynamic for 6 / 9 / 12 players)
      const activeSides = s.activeSides && s.activeSides.length > 0 ? s.activeSides : ALL_WW_SIDES.slice(0, 6);
      const totalPlayers = activeSides.length;
      const totalWolves = totalPlayers >= 12 ? 4 : totalPlayers >= 9 ? 3 : 2;
      const aliveCount = activeSides.filter((side) => s.alive?.[side]).length;
      const aliveWolves = activeSides.filter((side) => s.alive?.[side] && s.roles?.[side] === 'werewolf').length;
      ctx.fillStyle = '#e7ebd8';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`存活 ${aliveCount}/${totalPlayers}`, 196, 23);
      if (!hideSecrets && s.roles && Object.values(s.roles).some((r) => r === 'werewolf')) {
        ctx.fillStyle = '#f28b82';
        ctx.fillText(`狼人 ${aliveWolves}/${totalWolves}`, 276, 23);
      }

      // God-View Witch Potions & Turn pill on right
      const potionX = 368;
      if (!hideSecrets && s.witchAntidote !== undefined && s.witchAntidote !== null) {
        ctx.fillStyle = s.witchAntidote ? '#2c7d6e' : '#3a4240';
        ctx.fillRect(potionX, 9, 54, 20);
        ctx.fillStyle = s.witchAntidote ? '#c8fff1' : '#85918d';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(s.witchAntidote ? '解药:1' : '解药:0', potionX + 27, 22);
      }
      if (!hideSecrets && s.witchPoison !== undefined && s.witchPoison !== null) {
        ctx.fillStyle = s.witchPoison ? '#7b388c' : '#3a4240';
        ctx.fillRect(potionX + 60, 9, 54, 20);
        ctx.fillStyle = s.witchPoison ? '#f5d4ff' : '#85918d';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(s.witchPoison ? '毒药:1' : '毒药:0', potionX + 87, 22);
      }

      ctx.fillStyle = hideSecrets ? '#a8e6cf' : '#f5ce54';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${hideSecrets ? '闭眼推理' : '上帝视角'} · R${s.turn ?? 0}`, W - 12, 23);

      // 3. Central Village Campfire / Council Stage (x: 180, y: 48, w: 280, h: 158)
      const cx = 180;
      const cy = 48;
      const cw = 280;
      const ch = 158;
      ctx.fillStyle = night ? 'rgba(20, 27, 46, 0.86)' : 'rgba(244, 237, 215, 0.9)';
      ctx.fillRect(cx, cy, cw, ch);
      ctx.strokeStyle = night ? '#51608a' : '#243628';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx, cy, cw, ch);

      // Center visual: Campfire at night / Council Table at day / Victory crest at finished
      const midX = cx + cw / 2;
      if (s.phase === 'finished') {
        const isGoodWin = s.winnerCamp === 'good';
        ctx.fillStyle = isGoodWin ? '#2d6e4e' : '#8c2323';
        ctx.fillRect(cx + 14, cy + 16, cw - 28, 52);
        ctx.strokeStyle = '#f5ce54';
        ctx.lineWidth = 2;
        ctx.strokeRect(cx + 14, cy + 16, cw - 28, 52);
        ctx.fillStyle = '#fff6d1';
        ctx.font = 'bold 18px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(isGoodWin ? '好人阵营获胜!' : '狼人阵营获胜!', midX, cy + 48);
      } else if (night) {
        // Stone ring + Animated Pixel Campfire
        ctx.fillStyle = '#474f5c';
        ctx.fillRect(midX - 30, cy + 68, 60, 14);
        ctx.fillStyle = '#6b4226';
        ctx.fillRect(midX - 18, cy + 64, 36, 8);
        const flick = Math.floor((Math.sin(t * 11) + 1) * 3);
        ctx.fillStyle = '#e85d24';
        ctx.fillRect(midX - 14, cy + 44 - flick, 28, 22 + flick);
        ctx.fillStyle = '#f5a623';
        ctx.fillRect(midX - 9, cy + 48 - flick, 18, 16 + flick);
        ctx.fillStyle = '#fff199';
        ctx.fillRect(midX - 4, cy + 54, 8, 10);
        // Rising embers
        for (let e = 0; e < 4; e++) {
          const ey = cy + 42 - (((t * 28 + e * 14) % 34));
          const ex = midX - 10 + e * 7 + Math.sin(t * 4 + e) * 3;
          ctx.fillStyle = e % 2 === 0 ? '#ffe680' : '#ff7b3b';
          ctx.fillRect(Math.round(ex), Math.round(ey), 3, 3);
        }
      } else {
        // Daytime Village Stone Dais & Vote/Speech Status
        ctx.fillStyle = '#c8ba98';
        ctx.fillRect(midX - 46, cy + 36, 92, 42);
        ctx.strokeStyle = '#5e4b34';
        ctx.lineWidth = 2;
        ctx.strokeRect(midX - 46, cy + 36, 92, 42);
        ctx.fillStyle = '#243628';
        ctx.font = 'bold 12px monospace';
        ctx.textAlign = 'center';
        const actNum = activeSides.indexOf(s.activeSide) + 1;
        const centerTitle =
          s.phase === 'day_vote'
            ? '村落公投中'
            : s.phase === 'last_words'
              ? `${actNum}号 遗言`
              : `${actNum}号 发言中`;
        ctx.fillText(centerTitle, midX, cy + 61);
      }

      // Headline & Seer Check Pills inside Center Panel
      const headline =
        hideSecrets && night
          ? '夜幕降临，村庄陷入沉睡（闭眼模式隐藏夜间行动）'
          : s.lastHeadline || '等待 6 名 AI 玩家落座开局…';
      ctx.fillStyle = night ? '#e4eaf8' : '#243628';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      const headLines = wrapText(ctx, headline, cw - 20, 2);
      headLines.forEach((line, idx) => {
        ctx.fillText(line, midX, cy + 104 + idx * 15);
      });

      // Seer check badges (God-View only)
      if (!hideSecrets && s.seerChecks && s.seerChecks.length > 0) {
        const recentChecks = s.seerChecks.slice(-3);
        const pillW = 82;
        const startX = midX - (recentChecks.length * (pillW + 6) - 6) / 2;
        recentChecks.forEach((chk, i) => {
          const px = startX + i * (pillW + 6);
          const py = cy + 132;
          ctx.fillStyle = chk.result === 'wolf' ? '#8c2323' : '#2c6b4f';
          ctx.fillRect(px, py, pillW, 18);
          ctx.fillStyle = '#fffdf4';
          ctx.font = 'bold 9.5px monospace';
          ctx.textAlign = 'center';
          ctx.fillText(
            `验${chk.targetNum}号:${chk.result === 'wolf' ? '查杀' : '金水'}`,
            px + pillW / 2,
            py + 12,
          );
        });
      }

      // 4. Lower Center: 16-bit GBA RPG Speech & Village Chronicle Box (x: 180, y: 204, w: 280, h: 224)
      const bx = 180;
      const by = 204;
      const bw = 280;
      const bh = 224;
      ctx.fillStyle = '#f6eed9';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = '#243628';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.strokeStyle = '#c8945c';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx + 3, by + 3, bw - 6, bh - 6);

      // Chronicle title strip
      ctx.fillStyle = '#243628';
      ctx.fillRect(bx + 5, by + 5, bw - 10, 20);
      ctx.fillStyle = '#f5ce54';
      ctx.font = 'bold 10.5px monospace';
      ctx.textAlign = 'left';
      const boxTitle =
        !hideSecrets && night && s.wolfChat && s.wolfChat.length > 0
          ? '暗夜密报 & 村落日志'
          : '最新完整发言（全史见左侧）';
      ctx.fillText(boxTitle, bx + 11, by + 19);

      // Render latest speech in FULL (up to 9 lines so 200+ chars never truncate!) plus compact earlier logs below
      let cursorY = by + 39;
      const maxCursorY = by + bh - 8;

      if (!hideSecrets && night && s.wolfChat && s.wolfChat.length > 0) {
        const lastWolf = s.wolfChat[s.wolfChat.length - 1];
        ctx.font = 'bold 10px monospace';
        const wolfActionLabel = lastWolf.targetNum > 0 ? `刀${lastWolf.targetNum}号` : '空刀';
        const wolfLines = wrapText(
          ctx,
          `[狼队密聊] ${lastWolf.senderNum}号(${wolfActionLabel}): ${lastWolf.text}`,
          bw - 28,
          4,
        );
        const wolfH = wolfLines.length * 13 + 7;
        ctx.fillStyle = '#fde6e4';
        ctx.fillRect(bx + 9, cursorY - 11, bw - 18, wolfH);
        ctx.strokeStyle = '#a62626';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 9, cursorY - 11, bw - 18, wolfH);
        ctx.fillStyle = '#8c1d18';
        ctx.textAlign = 'left';
        wolfLines.forEach((wl, i) => {
          ctx.fillText(wl, bx + 14, cursorY + i * 13);
        });
        cursorY += wolfH + 4;
      }

      const logs = (s.publicLog ?? []).slice(-6).reverse();
      logs.forEach((entry, logIdx) => {
        if (cursorY > maxCursorY - 10) return;
        const prefix =
          entry.kind === 'system'
            ? '[系统] '
            : `${entry.speakerNum ?? '?'}号${entry.kind === 'last_words' ? '[遗言]' : entry.kind === 'vote' ? '[票]' : ''}: `;
        const isFeaturedSpeech = logIdx === 0 && (entry.kind === 'speech' || entry.kind === 'last_words');
        const fontSize = isFeaturedSpeech ? 10 : entry.kind === 'speech' || entry.kind === 'last_words' ? 10 : 9.5;
        const lineStep = isFeaturedSpeech ? 12.5 : 12;
        const maxLinesForEntry = isFeaturedSpeech ? 10 : 2;
        ctx.font =
          entry.kind === 'speech' || entry.kind === 'last_words'
            ? `bold ${fontSize}px monospace`
            : `${fontSize}px monospace`;
        const lines = wrapText(ctx, `${prefix}${entry.text}`, bw - 22, maxLinesForEntry);
        const blockH = lines.length * lineStep + 6;
        if (cursorY + blockH > maxCursorY + 4) {
          if (isFeaturedSpeech) {
            const availLines = Math.max(2, Math.floor((maxCursorY - cursorY) / lineStep));
            const trimmed = wrapText(ctx, `${prefix}${entry.text}`, bw - 22, availLines);
            const trimmedH = trimmed.length * lineStep + 6;
            ctx.fillStyle = entry.kind === 'last_words' ? '#f8e6e0' : '#fffdf4';
            ctx.fillRect(bx + 9, cursorY - 10, bw - 18, trimmedH);
            ctx.fillStyle = entry.speakerSide ? SEAT_COLORS[entry.speakerSide].main : '#243628';
            ctx.fillRect(bx + 9, cursorY - 10, 3, trimmedH);
            ctx.fillStyle = '#243628';
            ctx.textAlign = 'left';
            trimmed.forEach((ln, idx) => ctx.fillText(ln, bx + 16, cursorY + idx * lineStep));
            cursorY += trimmedH + 4;
          }
          return;
        }

        if (entry.kind === 'speech' || entry.kind === 'last_words') {
          ctx.fillStyle = entry.kind === 'last_words' ? '#f8e6e0' : '#fffdf4';
          ctx.fillRect(bx + 9, cursorY - 10, bw - 18, blockH);
          ctx.fillStyle = entry.speakerSide ? SEAT_COLORS[entry.speakerSide].main : '#243628';
          ctx.fillRect(bx + 9, cursorY - 10, 3, blockH);
        }

        ctx.fillStyle = entry.kind === 'system' ? '#586b5c' : '#243628';
        ctx.textAlign = 'left';
        lines.forEach((ln, idx) => {
          ctx.fillText(ln, bx + 16, cursorY + idx * lineStep);
        });
        cursorY += blockH + 4;
      });

      // 5. Render Dynamic Pixel Player Seat Cards (6p: 3+3 | 9p: 5+4 | 12p: 6+6, clockwise)
      const cardW = 158;
      const leftCount = Math.ceil(totalPlayers / 2);
      const rightCount = totalPlayers - leftCount;
      const colTop = 48;
      const colAvailH = 374;

      const calcColGeom = (count: number) => {
        const gap = count >= 6 ? 6 : count >= 5 ? 8 : 10;
        const h = Math.floor((colAvailH - gap * Math.max(0, count - 1)) / Math.max(1, count));
        return { h, gap };
      };
      const leftGeom = calcColGeom(leftCount);
      const rightGeom = calcColGeom(rightCount);

      activeSides.forEach((side, idx) => {
        const seatNum = idx + 1;
        const isLeft = idx < leftCount;
        const geom = isLeft ? leftGeom : rightGeom;
        const rowIdx = isLeft ? idx : rightCount - 1 - (idx - leftCount);
        const x = isLeft ? 12 : 470;
        const y = colTop + rowIdx * (geom.h + geom.gap);
        const cardH = geom.h;
        const compact = cardH <= 76;

        const alive = s.alive?.[side] ?? true;
        const role: WerewolfRole = hideSecrets ? 'unknown' : s.roles?.[side] ?? 'unknown';
        const isActive = s.phase !== 'finished' && s.activeSide === side && !(hideSecrets && night);
        const slot = curSlots?.[side];
        const displayName = slot?.name ?? s.seatNames?.[side] ?? `${seatNum}号空位`;
        const col = SEAT_COLORS[side];
        const rMeta = ROLE_META[role] ?? ROLE_META.unknown;

        // Active glowing pulse border
        if (isActive) {
          const pulse = 0.55 + 0.45 * Math.sin(t * 6);
          ctx.fillStyle = `rgba(245, 206, 84, ${pulse.toFixed(2)})`;
          ctx.fillRect(x - 3, y - 3, cardW + 6, cardH + 6);
        }

        // Card background
        ctx.fillStyle = !alive ? '#c9ccc7' : col.soft;
        ctx.fillRect(x, y, cardW, cardH);
        ctx.strokeStyle = isActive ? '#e39b14' : !alive ? '#6c7570' : '#243628';
        ctx.lineWidth = isActive ? 2.5 : 1.6;
        ctx.strokeRect(x, y, cardW, cardH);

        const headerH = compact ? 18 : 22;
        // Top seat header bar
        ctx.fillStyle = !alive ? '#626b67' : col.main;
        ctx.fillRect(x + 1, y + 1, cardW - 2, headerH);
        ctx.fillStyle = '#fffdf4';
        ctx.font = compact ? 'bold 10px monospace' : 'bold 11px monospace';
        ctx.textAlign = 'left';
        const maxNameChars = compact ? 6 : 9;
        const shortName = displayName.length > maxNameChars ? `${displayName.slice(0, maxNameChars - 1)}…` : displayName;
        ctx.fillText(`${seatNum}号 ${shortName}`, x + 6, y + (compact ? 13 : 16));

        const death = s.deathInfo?.[side];
        const causeStr =
          death?.cause === 'vote'
            ? '公投出局'
            : death?.cause === 'hunter'
              ? '猎人带走'
              : !hideSecrets && death?.cause === 'poison'
                ? '被毒出局'
                : '昨夜倒牌';

        const actLabel =
          s.phase === 'day_speech'
            ? '正在发言…'
            : s.phase === 'day_vote'
              ? '正在投票…'
              : s.phase === 'last_words'
                ? '发表遗言…'
                : s.phase === 'hunter_shot'
                  ? '猎人开枪…'
                  : '夜间行动中…';

        const myVote = s.dayVotes?.[side];

        if (compact) {
          // Inline role badge on right side of header bar
          ctx.fillStyle = rMeta.bg;
          ctx.fillRect(x + cardW - 42, y + 2, 39, 14);
          ctx.fillStyle = rMeta.fg;
          ctx.font = 'bold 9px monospace';
          ctx.textAlign = 'center';
          ctx.fillText(rMeta.label, x + cardW - 22.5, y + 12);

          // Compact scaled pixel sprite on left
          ctx.save();
          ctx.translate(x + 6, y + headerH + Math.max(4, Math.floor((cardH - headerH - 22) / 2)));
          ctx.scale(0.82, 0.82);
          drawRoleSprite(ctx, 0, 0, role, alive, col.main);
          ctx.restore();

          // Status line + highlight pill on right
          const infoX = x + 36;
          ctx.textAlign = 'left';
          ctx.font = 'bold 9.5px monospace';
          if (!alive) {
            ctx.fillStyle = '#8c2323';
            ctx.fillText(`D${death?.day ?? '?'} ${causeStr}`, infoX, y + headerH + 14);
          } else if (isActive) {
            ctx.fillStyle = '#a3640a';
            ctx.fillText(actLabel, infoX, y + headerH + 14);
          } else {
            ctx.fillStyle = '#36543d';
            ctx.fillText('存活', infoX, y + headerH + 14);
          }

          const subY = y + cardH - 17;
          if (myVote && s.phase === 'day_vote') {
            const voteStr = myVote === 'ABSTAIN' ? '弃票' : `投 ${activeSides.indexOf(myVote) + 1}号`;
            ctx.fillStyle = '#243628';
            ctx.fillRect(infoX, subY, cardW - 42, 13);
            ctx.fillStyle = '#f5ce54';
            ctx.font = 'bold 9px monospace';
            ctx.textAlign = 'center';
            ctx.fillText(voteStr, infoX + (cardW - 42) / 2, subY + 10);
          } else if (!hideSecrets && night && s.pendingWolfTarget === side) {
            ctx.fillStyle = '#8c2323';
            ctx.fillRect(infoX, subY, cardW - 42, 13);
            ctx.fillStyle = '#fff2f0';
            ctx.font = 'bold 9px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('狼人锁定!', infoX + (cardW - 42) / 2, subY + 10);
          } else if (!hideSecrets && night && s.pendingGuardTarget === side) {
            ctx.fillStyle = '#2c5c8a';
            ctx.fillRect(infoX, subY, cardW - 42, 13);
            ctx.fillStyle = '#e8f4ff';
            ctx.font = 'bold 9px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('守卫守护!', infoX + (cardW - 42) / 2, subY + 10);
          } else if (s.phase === 'finished' && s.winnerSides?.includes(side)) {
            ctx.fillStyle = '#2d6e4e';
            ctx.fillRect(infoX, subY, cardW - 42, 13);
            ctx.fillStyle = '#fff6d1';
            ctx.font = 'bold 9px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('胜利阵营', infoX + (cardW - 42) / 2, subY + 10);
          } else if (slot?.modelLabel) {
            ctx.fillStyle = '#536658';
            ctx.font = '8.5px monospace';
            ctx.textAlign = 'left';
            const shortModel = slot.modelLabel.length > 14 ? `${slot.modelLabel.slice(0, 13)}…` : slot.modelLabel;
            ctx.fillText(shortModel, infoX, y + cardH - 6);
          }
        } else {
          // Classic spacious 6p / 9p-right card layout
          // Role badge pill (top right inside card body)
          ctx.fillStyle = rMeta.bg;
          ctx.fillRect(x + cardW - 50, y + 29, 44, 18);
          ctx.fillStyle = rMeta.fg;
          ctx.font = 'bold 10px monospace';
          ctx.textAlign = 'center';
          ctx.fillText(rMeta.label, x + cardW - 28, y + 42);

          // Pixel character sprite
          drawRoleSprite(ctx, x + 10, y + 32, role, alive, col.main);

          // Status / Vote / Night target indicators
          ctx.textAlign = 'left';
          ctx.font = 'bold 10px monospace';
          const statusY = cardH >= 100 ? y + 66 : y + 58;
          if (!alive) {
            ctx.fillStyle = '#8c2323';
            ctx.fillText(`D${death?.day ?? '?'} ${causeStr}`, x + 46, statusY);
          } else if (isActive) {
            ctx.fillStyle = '#a3640a';
            ctx.fillText(actLabel, x + 46, statusY);
          } else {
            ctx.fillStyle = '#36543d';
            ctx.fillText('存活', x + 46, statusY);
          }

          const pillY = cardH >= 100 ? y + 86 : y + cardH - 22;
          const pillH = cardH >= 100 ? 22 : 17;
          const pillTextY = pillY + (cardH >= 100 ? 15 : 12);

          // Day vote chip
          if (myVote && s.phase === 'day_vote') {
            const voteStr = myVote === 'ABSTAIN' ? '弃票' : `投 ${activeSides.indexOf(myVote) + 1}号`;
            ctx.fillStyle = '#243628';
            ctx.fillRect(x + 8, pillY, cardW - 16, pillH);
            ctx.fillStyle = '#f5ce54';
            ctx.font = 'bold 10.5px monospace';
            ctx.textAlign = 'center';
            ctx.fillText(voteStr, x + cardW / 2, pillTextY);
          } else if (!hideSecrets && night && s.pendingWolfTarget === side) {
            ctx.fillStyle = '#8c2323';
            ctx.fillRect(x + 8, pillY, cardW - 16, pillH);
            ctx.fillStyle = '#fff2f0';
            ctx.font = 'bold 10px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('狼人锁定刀口!', x + cardW / 2, pillTextY);
          } else if (!hideSecrets && night && s.pendingGuardTarget === side) {
            ctx.fillStyle = '#2c5c8a';
            ctx.fillRect(x + 8, pillY, cardW - 16, pillH);
            ctx.fillStyle = '#e8f4ff';
            ctx.font = 'bold 10px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('守卫守护中!', x + cardW / 2, pillTextY);
          } else if (s.phase === 'finished' && s.winnerSides?.includes(side)) {
            ctx.fillStyle = '#2d6e4e';
            ctx.fillRect(x + 8, pillY, cardW - 16, pillH);
            ctx.fillStyle = '#fff6d1';
            ctx.font = 'bold 10.5px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('胜利阵营', x + cardW / 2, pillTextY);
          } else if (slot?.modelLabel) {
            ctx.fillStyle = '#536658';
            ctx.font = '9.5px monospace';
            ctx.textAlign = 'left';
            const shortModel =
              slot.modelLabel.length > 18 ? `${slot.modelLabel.slice(0, 17)}…` : slot.modelLabel;
            ctx.fillText(shortModel, x + 8, pillTextY);
          }
        }
      });

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [mini]);

  return (
    <canvas
      ref={canvasRef}
      width={mini ? 240 : 640}
      height={mini ? 126 : 440}
      className={mini ? 'stage-canvas mini hd-canvas' : 'stage-canvas hd-canvas'}
    />
  );
};
