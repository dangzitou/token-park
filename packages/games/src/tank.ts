import type { BotDecision, GamePlugin, Side, StepResult } from '@token-park/shared';

export type TankDir = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';
export type TankCmd = TankDir | 'FIRE' | 'WAIT';

export const TANK_ROWS = 11;
export const TANK_COLS = 15;

// Tile codes: 0 = dirt, 1 = brick (destructible), 2 = steel (indestructible, reflects shell!), 3 = bush (camouflage)
export const TILE_DIRT = 0;
export const TILE_BRICK = 1;
export const TILE_STEEL = 2;
export const TILE_BUSH = 3;

export interface TankUnit {
  side: Side;
  r: number;
  c: number;
  prevR: number;
  prevC: number;
  dir: TankDir;
  hp: number; // 0..3
  alive: boolean;
  kills: number;
  lastCmd: TankCmd;
}

export interface TankShell {
  id: number;
  owner: Side;
  r: number;
  c: number;
  prevR: number;
  prevC: number;
  dir: TankDir;
  bouncesLeft: number;
}

export interface TankExplosion {
  r: number;
  c: number;
  kind: 'brick' | 'steel' | 'hit' | 'kill';
}

export interface TankBeatFrame {
  beatIndex: number;
  tanks: Partial<Record<Side, TankUnit>>;
  shells: TankShell[];
  explosions: TankExplosion[];
  board: number[][];
}

export interface TankState {
  rows: number;
  cols: number;
  turn: number;
  activeSides: Side[];
  board: number[][];
  tanks: Partial<Record<Side, TankUnit>>;
  shells: TankShell[];
  nextShellId: number;
  lastBeats: TankBeatFrame[];
  lastHeadline: string;
}

const DIR_DELTA: Record<TankDir, [number, number]> = {
  UP: [-1, 0],
  DOWN: [1, 0],
  LEFT: [0, -1],
  RIGHT: [0, 1],
};

const OPPOSITE_DIR: Record<TankDir, TankDir> = {
  UP: 'DOWN',
  DOWN: 'UP',
  LEFT: 'RIGHT',
  RIGHT: 'LEFT',
};

const TANK_CMD_CN: Record<TankCmd, string> = {
  UP: '上移',
  DOWN: '下移',
  LEFT: '左移',
  RIGHT: '右移',
  FIRE: '开炮',
  WAIT: '埋伏',
};

function createRandomMap(): number[][] {
  const map = Array.from({ length: TANK_ROWS }, () => Array<number>(TANK_COLS).fill(TILE_DIRT));

  // Keep 2-tile safe clear zones around all 3 spawn corners so tanks never spawn trapped
  const safeSpawns: [number, number][] = [
    [9, 1],
    [0, 13],
    [10, 13],
  ];
  const isNearSpawn = (r: number, c: number) =>
    safeSpawns.some(([sr, sc]) => Math.abs(sr - r) <= 1 && Math.abs(sc - c) <= 1);

  const setTile = (r: number, c: number, tile: number) => {
    if (inBounds(r, c) && !isNearSpawn(r, c)) {
      map[r][c] = tile;
    }
  };

  // 1. Place 2..3 structured steel ricochet bunkers (1x3, 3x1, or 2x2)
  const steelCount = 2 + Math.floor(Math.random() * 2);
  for (let i = 0; i < steelCount; i++) {
    const r = 1 + Math.floor(Math.random() * (TANK_ROWS - 3));
    const c = 2 + Math.floor(Math.random() * (TANK_COLS - 5));
    const shape = Math.floor(Math.random() * 3);
    if (shape === 0) {
      setTile(r, c, TILE_STEEL);
      setTile(r, c + 1, TILE_STEEL);
      setTile(r, c + 2, TILE_STEEL);
    } else if (shape === 1) {
      setTile(r, c, TILE_STEEL);
      setTile(r + 1, c, TILE_STEEL);
      setTile(r, c + 1, TILE_STEEL);
      setTile(r + 1, c + 1, TILE_STEEL);
    } else {
      setTile(r, c, TILE_STEEL);
      setTile(r + 1, c, TILE_STEEL);
      setTile(r + 2, c, TILE_STEEL);
    }
  }

  // 2. Place 3..4 organic green jungle bush clusters (2x3 / 3x2)
  const bushCount = 3 + Math.floor(Math.random() * 2);
  for (let i = 0; i < bushCount; i++) {
    const r = Math.floor(Math.random() * (TANK_ROWS - 3));
    const c = Math.floor(Math.random() * (TANK_COLS - 3));
    const h = 2 + Math.floor(Math.random() * 2);
    const w = 2 + Math.floor(Math.random() * 2);
    for (let dr = 0; dr < h; dr++) {
      for (let dc = 0; dc < w; dc++) {
        if (Math.random() < 0.85 && map[r + dr]?.[c + dc] === TILE_DIRT) {
          setTile(r + dr, c + dc, TILE_BUSH);
        }
      }
    }
  }

  // 3. Place 6..9 classic destructible red brick walls (horizontal, vertical, L-shaped)
  const brickCount = 6 + Math.floor(Math.random() * 4);
  for (let i = 0; i < brickCount; i++) {
    const r = Math.floor(Math.random() * (TANK_ROWS - 2));
    const c = Math.floor(Math.random() * (TANK_COLS - 2));
    const len = 2 + Math.floor(Math.random() * 3);
    const pattern = Math.floor(Math.random() * 3);
    for (let k = 0; k < len; k++) {
      if (pattern === 0) setTile(r, c + k, TILE_BRICK);
      else if (pattern === 1) setTile(r + k, c, TILE_BRICK);
      else {
        setTile(r, c + k, TILE_BRICK);
        setTile(r + k, c, TILE_BRICK);
      }
    }
  }

  return map;
}

function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < TANK_ROWS && c >= 0 && c < TANK_COLS;
}

function parseSingleTankCmd(raw: string): TankCmd | null {
  const up = raw.trim().toUpperCase();
  if (up === 'UP' || up === 'W' || up === 'NORTH' || raw.includes('上')) return 'UP';
  if (up === 'DOWN' || up === 'S' || up === 'SOUTH' || raw.includes('下')) return 'DOWN';
  if (up === 'LEFT' || up === 'A' || up === 'WEST' || raw.includes('左')) return 'LEFT';
  if (up === 'RIGHT' || up === 'D' || up === 'EAST' || raw.includes('右')) return 'RIGHT';
  if (up === 'FIRE' || up === 'SHOOT' || up === 'F' || raw.includes('炮') || raw.includes('射')) return 'FIRE';
  if (up === 'WAIT' || up === 'HOLD' || raw.includes('停') || raw.includes('伏')) return 'WAIT';
  return null;
}

function parseTankPlan(raw: string): TankCmd[] {
  const parts = raw
    .replace(/[\[\]"']/g, '')
    .split(/[,|>\s/+→]+/)
    .map((p) => parseSingleTankCmd(p))
    .filter((c): c is TankCmd => c !== null);
  if (parts.length === 0) return [];
  const plan = parts.slice(0, 3);
  while (plan.length < 3) plan.push('FIRE');
  return plan;
}

function cloneTanks(tanks: Partial<Record<Side, TankUnit>>): Partial<Record<Side, TankUnit>> {
  const out: Partial<Record<Side, TankUnit>> = {};
  for (const s of ['red', 'blue', 'green'] as Side[]) {
    if (tanks[s]) out[s] = { ...tanks[s]! };
  }
  return out;
}

export const tankPlugin: GamePlugin<TankState, string> = {
  id: 'tank',
  name: '像素坦克大战',
  shortName: '坦克大战',
  turnMode: 'simultaneous',
  minPlayers: 2,
  maxPlayers: 3,
  allowedPlayerCounts: [2, 3],
  maxTurns: 25,
  turnTimeoutMs: 60000,
  demoStepDelayMs: 2200,

  initState(activeSides: Side[] = ['red', 'blue']): TankState {
    const sides: Side[] = activeSides.length >= 2 ? activeSides : ['red', 'blue'];
    const spawns: Partial<Record<Side, { r: number; c: number; dir: TankDir }>> = {
      red: { r: 9, c: 1, dir: 'UP' },
      blue: { r: 0, c: 13, dir: 'DOWN' },
      green: { r: 10, c: 13, dir: 'LEFT' },
    };

    const tanks: Partial<Record<Side, TankUnit>> = {};
    for (const s of sides) {
      const sp = spawns[s];
      if (!sp) continue;
      tanks[s] = {
        side: s,
        r: sp.r,
        c: sp.c,
        prevR: sp.r,
        prevC: sp.c,
        dir: sp.dir,
        hp: 3,
        alive: true,
        kills: 0,
        lastCmd: 'WAIT',
      };
    }

    return {
      rows: TANK_ROWS,
      cols: TANK_COLS,
      turn: 0,
      activeSides: sides,
      board: createRandomMap(),
      tanks,
      shells: [],
      nextShellId: 1,
      lastBeats: [],
      lastHeadline: sides.length === 3 ? '三方坦克混战就绪' : '红蓝坦克对决就绪',
    };
  },

  getActiveSide(): 'all' {
    return 'all';
  },

  getLegalActions(state: TankState, side: Side): string[] {
    const t = state.tanks[side];
    if (!t || !t.alive) return ['WAIT,WAIT,WAIT'];
    return ['UP', 'DOWN', 'LEFT', 'RIGHT', 'FIRE', 'WAIT'];
  },

  serializeForLLM(state: TankState, side: Side): string {
    const me = state.tanks[side];
    const grid = state.board.map((row, r) =>
      row
        .map((cell, c) => {
          for (const s of state.activeSides) {
            const t = state.tanks[s];
            if (t && t.alive && t.r === r && t.c === c) {
              return s === 'red' ? 'R' : s === 'blue' ? 'B' : 'G';
            }
          }
          if (state.shells.some((sh) => sh.r === r && sh.c === c)) return '*';
          if (cell === TILE_BRICK) return '#';
          if (cell === TILE_STEEL) return 'S';
          if (cell === TILE_BUSH) return '~';
          return '.';
        })
        .join(' '),
    );

    const statusLines = state.activeSides
      .map((s) => {
        const t = state.tanks[s];
        if (!t) return '';
        return `${s.toUpperCase()}: pos=(${t.r},${t.c}) dir=${t.dir} HP=${t.hp}/3 ${t.alive ? 'ALIVE' : 'OUT'} kills=${t.kills}`;
      })
      .filter(Boolean)
      .join(' | ');

    const tileLabel = (r: number, c: number) => {
      if (!inBounds(r, c)) return 'WALL';
      const v = state.board[r][c];
      if (v === TILE_BRICK) return 'BRICK(destructible)';
      if (v === TILE_STEEL) return 'STEEL(reflects)';
      if (v === TILE_BUSH) return 'BUSH(passable)';
      return 'OPEN';
    };

    const neighborInfo = me
      ? `Adjacent tiles: UP=${tileLabel(me.r - 1, me.c)}, DOWN=${tileLabel(me.r + 1, me.c)}, LEFT=${tileLabel(me.r, me.c - 1)}, RIGHT=${tileLabel(me.r, me.c + 1)}`
      : '';

    const enemyHints = me
      ? state.activeSides
          .filter((s) => s !== side && state.tanks[s]?.alive)
          .map((s) => {
            const e = state.tanks[s]!;
            const dr = e.r - me.r;
            const dc = e.c - me.c;
            return `${s.toUpperCase()} is ${Math.abs(dr)} ${dr <= 0 ? 'UP' : 'DOWN'}, ${Math.abs(dc)} ${dc <= 0 ? 'LEFT' : 'RIGHT'}`;
          })
          .join(' | ')
      : '';

    return [
      `Game: Pixel Tank Battle (${state.rows}x${state.cols} grid, ${state.activeSides.length === 3 ? '1v1v1 FFA' : '1v1'}, 3-Beat Plan per turn!). Last tank standing wins.`,
      `Turn: ${state.turn + 1}/25 | YOU are ${side.toUpperCase()} at (row=${me?.r}, col=${me?.c}) facing ${me?.dir}.`,
      `Status: ${statusLines}`,
      neighborInfo,
      enemyHints ? `Enemy radar: ${enemyHints}` : '',
      `Map Legend: .=open, #=brick(shoot to destroy), S=steel(reflects shells), ~=bush(passable), *=shell, R/B/G=tanks`,
      ...grid.map((line, r) => `${String(r).padStart(2, ' ')} ${line}`),
      `Commands: UP, DOWN, LEFT, RIGHT (turn & move 1 tile), FIRE (shoot in facing dir), WAIT.`,
      `Submit a 3-BEAT PLAN separated by commas, e.g. "UP,RIGHT,FIRE" or "LEFT,FIRE,DOWN".`,
      `Reply strictly in JSON: {"action":"UP,FIRE,RIGHT","thought":"brief plan","taunt":"short Chinese taunt"}`,
    ]
      .filter(Boolean)
      .join('\n');
  },

  parseAction(raw: string): string | null {
    const plan = parseTankPlan(raw);
    if (plan.length === 0) return null;
    return plan.join(',');
  },

  step(state: TankState, actions: Partial<Record<Side, string>>): StepResult<TankState> {
    const board = state.board.map((row) => [...row]);
    const tanks = cloneTanks(state.tanks);
    let shells: TankShell[] = state.shells.map((s) => ({ ...s }));
    let nextShellId = state.nextShellId;

    const plans: Partial<Record<Side, TankCmd[]>> = {};
    for (const s of state.activeSides) {
      plans[s] = parseTankPlan(actions[s] ?? 'WAIT,WAIT,WAIT');
    }

    const beats: TankBeatFrame[] = [];
    const notes: string[] = [];

    for (let beat = 0; beat < 3; beat++) {
      const explosions: TankExplosion[] = [];

      // Record previous positions
      for (const s of state.activeSides) {
        const t = tanks[s];
        if (t) {
          t.prevR = t.r;
          t.prevC = t.c;
        }
      }

      // 1. Tank actions (move or fire)
      for (const s of state.activeSides) {
        const t = tanks[s];
        if (!t || !t.alive) continue;
        const cmd = plans[s]?.[beat] ?? 'WAIT';
        t.lastCmd = cmd;

        if (cmd === 'UP' || cmd === 'DOWN' || cmd === 'LEFT' || cmd === 'RIGHT') {
          t.dir = cmd;
          const [dr, dc] = DIR_DELTA[cmd];
          const nr = t.r + dr;
          const nc = t.c + dc;
          if (inBounds(nr, nc) && board[nr][nc] !== TILE_BRICK && board[nr][nc] !== TILE_STEEL) {
            const occupied = state.activeSides.some((other) => {
              const ot = tanks[other];
              return other !== s && ot && ot.alive && ot.r === nr && ot.c === nc;
            });
            if (!occupied) {
              t.r = nr;
              t.c = nc;
            }
          }
        } else if (cmd === 'FIRE') {
          const [dr, dc] = DIR_DELTA[t.dir];
          const sr = t.r + dr;
          const sc = t.c + dc;
          if (inBounds(sr, sc)) {
            shells.push({
              id: nextShellId++,
              owner: s,
              r: t.r,
              c: t.c,
              prevR: t.r,
              prevC: t.c,
              dir: t.dir,
              bouncesLeft: 1,
            });
          }
        }
      }

      // 2. Advance all shells 2 sub-steps per beat
      for (const sh of shells) {
        sh.prevR = sh.r;
        sh.prevC = sh.c;
      }

      for (let sub = 0; sub < 2; sub++) {
        const survivors: TankShell[] = [];
        for (const sh of shells) {
          const [dr, dc] = DIR_DELTA[sh.dir];
          const nr = sh.r + dr;
          const nc = sh.c + dc;
          if (!inBounds(nr, nc)) {
            explosions.push({ r: sh.r, c: sh.c, kind: 'steel' });
            continue;
          }

          // Check tank hit
          let hitTank = false;
          for (const s of state.activeSides) {
            const t = tanks[s];
            if (!t || !t.alive) continue;
            // Prevent point-blank self-hit on spawn sub-step
            if (s === sh.owner && sh.bouncesLeft === 1 && sub === 0 && t.r === nr && t.c === nc) continue;
            if (t.r === nr && t.c === nc) {
              t.hp = Math.max(0, t.hp - 1);
              hitTank = true;
              if (t.hp === 0) {
                t.alive = false;
                if (tanks[sh.owner] && sh.owner !== s) tanks[sh.owner]!.kills += 1;
                explosions.push({ r: nr, c: nc, kind: 'kill' });
                notes.push(`${sh.owner.toUpperCase()} 击毁 ${s.toUpperCase()}`);
              } else {
                explosions.push({ r: nr, c: nc, kind: 'hit' });
                notes.push(`${sh.owner.toUpperCase()} 命中 ${s.toUpperCase()}`);
              }
              break;
            }
          }
          if (hitTank) continue;

          // Check terrain
          const tile = board[nr][nc];
          if (tile === TILE_BRICK) {
            board[nr][nc] = TILE_DIRT;
            explosions.push({ r: nr, c: nc, kind: 'brick' });
            continue;
          }
          if (tile === TILE_STEEL) {
            explosions.push({ r: nr, c: nc, kind: 'steel' });
            if (sh.bouncesLeft > 0) {
              sh.bouncesLeft -= 1;
              sh.dir = OPPOSITE_DIR[sh.dir];
              survivors.push(sh);
            }
            continue;
          }

          sh.r = nr;
          sh.c = nc;
          survivors.push(sh);
        }
        shells = survivors;
      }

      beats.push({
        beatIndex: beat,
        tanks: cloneTanks(tanks),
        shells: shells.map((s) => ({ ...s })),
        explosions,
        board: board.map((row) => [...row]),
      });

      const aliveNow = state.activeSides.filter((s) => tanks[s]?.alive);
      if (aliveNow.length <= 1) break;
    }

    const nextTurn = state.turn + 1;
    const aliveList = state.activeSides.filter((s) => tanks[s]?.alive);
    let winner: Side | 'draw' | null = null;
    let winReason: string | undefined;

    if (aliveList.length === 1) {
      winner = aliveList[0];
      winReason = '全歼对手吃鸡';
    } else if (aliveList.length === 0) {
      winner = 'draw';
      winReason = '同归于尽平局';
    } else if (nextTurn >= 25) {
      aliveList.sort((a, b) => {
        const ta = tanks[a]!;
        const tb = tanks[b]!;
        return tb.hp * 10 + tb.kills - (ta.hp * 10 + ta.kills);
      });
      const best = tanks[aliveList[0]]!;
      const second = tanks[aliveList[1]]!;
      if (best.hp * 10 + best.kills > second.hp * 10 + second.kills) {
        winner = aliveList[0];
        winReason = '回合结束装甲占优胜';
      } else {
        winner = 'draw';
        winReason = '激战平局';
      }
    }

    const nextState: TankState = {
      rows: TANK_ROWS,
      cols: TANK_COLS,
      turn: nextTurn,
      activeSides: state.activeSides,
      board,
      tanks,
      shells,
      nextShellId,
      lastBeats: beats,
      lastHeadline:
        notes.length > 0
          ? notes.slice(-2).join(' · ')
          : state.activeSides
              .map((s) => `${s.toUpperCase()}:${TANK_CMD_CN[tanks[s]?.lastCmd ?? 'WAIT']}`)
              .join(' / '),
    };

    return {
      nextState,
      winner,
      winReason,
      events: beats.flatMap((b) =>
        b.explosions.map((ex) => ({ type: `tank_${ex.kind}`, payload: { r: ex.r, c: ex.c } })),
      ),
    };
  },

  chooseDemoAction(state: TankState, side: Side): BotDecision<string> {
    const me = state.tanks[side];
    if (!me || !me.alive) return { action: 'WAIT,WAIT,WAIT', thought: '已阵亡', taunt: '...' };
    const enemies = state.activeSides
      .filter((s) => s !== side && state.tanks[s]?.alive)
      .map((s) => state.tanks[s]!);
    const target = enemies[0];
    if (!target) return { action: 'FIRE,WAIT,WAIT', thought: '清场', taunt: '还有谁！' };

    const dr = target.r - me.r;
    const dc = target.c - me.c;
    const move1: TankCmd = Math.abs(dr) > Math.abs(dc) ? (dr > 0 ? 'DOWN' : 'UP') : dc > 0 ? 'RIGHT' : 'LEFT';
    const move2: TankCmd = dr === 0 || dc === 0 ? 'FIRE' : Math.random() < 0.5 ? 'FIRE' : move1;
    const plan: TankCmd[] = [move1, move2, 'FIRE'];
    return {
      action: plan.join(','),
      thought: `向敌方 (${target.r},${target.c}) 推进并开火`,
      taunt: '炮口已经锁定你了！',
    };
  },
};
