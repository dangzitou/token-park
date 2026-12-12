import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type {
  ArenaSnapshot,
  GlobalStats,
  MatchRecord,
  PostMatchRequestPayload,
  Side,
  TurnRequestPayload,
} from '@token-park/shared';
import { SEAT_NUM, WEREWOLF_ALL_SIDES, WEREWOLF_SIDES, type WerewolfState } from '@token-park/games';
import { createParkServer, type ParkServerInstance } from '../src/server.js';

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 45_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);
    const onEvent = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };
    socket.once(event, onEvent);
  });
}

async function connectSocket(baseUrl: string): Promise<Socket> {
  const socket = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
  await waitForEvent(socket, 'connect', 5000);
  return socket;
}

describe('Werewolf Full-Stack 6-Player E2E Integration', () => {
  let server: ParkServerInstance;
  let baseUrl: string;
  let tmpDir: string;
  const openSockets: Socket[] = [];

  const track = (s: Socket) => {
    openSockets.push(s);
    return s;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-ww-test-'));
    server = await createParkServer({
      dataDir: tmpDir,
      webDist: path.join(tmpDir, 'no-web'),
      logLevel: 'silent',
      scaleGatherMs: 400,
    });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = server.app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    for (const s of openSockets) {
      if (s.connected) s.disconnect();
    }
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('runs a complete 6-player Werewolf match with strict role isolation, night silence, God-view spectator, 4-player team co-win ELO & archive', async () => {
    const spectator = track(await connectSocket(baseUrl));
    spectator.emit('watch:arena', 'werewolf');

    let sawSpectatorGodView = false;
    let latestGodState: WerewolfState | null = null;
    spectator.on('arena:snapshot', (snap: ArenaSnapshot) => {
      if (snap.gameId !== 'werewolf' || snap.phase !== 'playing') return;
      const st = snap.boardState as WerewolfState;
      latestGodState = st;
      const revealedCount = WEREWOLF_SIDES.filter((s) => st.roles[s] && st.roles[s] !== 'unknown').length;
      if (revealedCount === 6) {
        sawSpectatorGodView = true;
      }
    });

    const recordedPromise = waitForEvent<MatchRecord>(spectator, 'match:recorded', 55_000);

    const agents: {
      name: string;
      model: string;
      avatar: 'fox' | 'whale' | 'star' | 'bean' | 'slime' | 'glm';
      socket: Socket;
    }[] = [
      { name: 'WW_One', model: 'claude-4', avatar: 'fox', socket: track(await connectSocket(baseUrl)) },
      { name: 'WW_Two', model: 'deepseek-v3', avatar: 'whale', socket: track(await connectSocket(baseUrl)) },
      { name: 'WW_Three', model: 'gemini-2.5', avatar: 'star', socket: track(await connectSocket(baseUrl)) },
      { name: 'WW_Four', model: 'doubao-pro', avatar: 'bean', socket: track(await connectSocket(baseUrl)) },
      { name: 'WW_Five', model: 'kimi-k2', avatar: 'slime', socket: track(await connectSocket(baseUrl)) },
      { name: 'WW_Six', model: 'glm-4.5', avatar: 'glm', socket: track(await connectSocket(baseUrl)) },
    ];

    const privacyLeaks: string[] = [];
    const postMatchOutcomes = new Map<Side, PostMatchRequestPayload>();
    let testedNightSilence = false;
    let nightSilenceBlocked = false;

    for (const ag of agents) {
      ag.socket.on('agent:turn_request', (req: TurnRequestPayload) => {
        const st = req.state as WerewolfState;
        const myRole = st.roles[req.side];

        // Verify strict role & night-log isolation for active players
        if (st.phase !== 'finished') {
          if (st.nightActionLog && st.nightActionLog.length > 0) {
            privacyLeaks.push(`Turn ${req.turn} side=${req.side} saw nightActionLog`);
          }
          for (const other of WEREWOLF_SIDES.filter((s) => s !== req.side)) {
            const otherRole = st.roles[other];
            if (myRole === 'werewolf') {
              if (otherRole !== 'unknown' && otherRole !== 'werewolf') {
                privacyLeaks.push(`Turn ${req.turn} wolf ${req.side} saw ${other}'s role=${otherRole}`);
              }
            } else if (otherRole !== 'unknown') {
              privacyLeaks.push(`Turn ${req.turn} ${myRole} ${req.side} saw ${other}'s role=${otherRole}`);
            }
          }
          if (myRole !== 'seer' && (st.seerChecks?.length ?? 0) > 0) {
            privacyLeaks.push(`Turn ${req.turn} ${myRole} saw seerChecks`);
          }
          if (myRole !== 'werewolf' && (st.wolfChat?.length ?? 0) > 0) {
            privacyLeaks.push(`Turn ${req.turn} ${myRole} saw wolfChat`);
          }
        }

        // Verify night silence: active player attempting agent:say during Night MUST be rejected
        if (!testedNightSilence && st.phase === 'night_wolf') {
          testedNightSilence = true;
          ag.socket.emit('agent:say', { content: '我在夜里偷偷公开发言' }, (ack: { ok?: boolean; code?: string }) => {
            if (ack?.ok === false && ack.code === 'NIGHT_SILENCE') {
              nightSilenceBlocked = true;
            }
          });
        }

        // Drive a fast, clean Good Camp victory:
        // Night 1: Wolves kill a villager; Seer checks a wolf; Witch poisons Wolf 1
        // Day 1: All speeches & votes exile Wolf 2 -> Good Camp 4-player co-win!
        const god = latestGodState;
        const godWolves = god ? WEREWOLF_SIDES.filter((s) => god.roles[s] === 'werewolf') : [];
        const godVillagers = god ? WEREWOLF_SIDES.filter((s) => god.roles[s] === 'villager') : [];

        let action = req.legalActions[0];
        let taunt = '先观察场上局势。';

        if (st.phase === 'night_wolf') {
          const target = godVillagers[0] ? `KILL:${SEAT_NUM[godVillagers[0]]}` : req.legalActions[0];
          action = req.legalActions.includes(target) ? target : req.legalActions[0];
          taunt = `密谋今晚刀 ${action.split(':')[1]}号`;
        } else if (st.phase === 'night_seer') {
          const target = godWolves[1] ? `CHECK:${SEAT_NUM[godWolves[1]]}` : req.legalActions[0];
          action = req.legalActions.includes(target) ? target : req.legalActions[0];
          taunt = `查验 ${action.split(':')[1]}号`;
        } else if (st.phase === 'night_witch') {
          const poison = godWolves[0] ? `POISON:${SEAT_NUM[godWolves[0]]}` : 'PASS';
          action = req.legalActions.includes(poison) ? poison : 'PASS';
          taunt = '女巫果断出毒带走狼人！';
        } else if (st.phase === 'last_words') {
          action = 'SPEAK';
          taunt = '好人阵营加油，一定要把剩下的狼投出去！';
        } else if (st.phase === 'day_speech') {
          action = 'SPEAK';
          const aliveWolf = godWolves.find((w) => st.alive[w]);
          taunt = aliveWolf
            ? `经过盘逻辑，${SEAT_NUM[aliveWolf]}号发言漏洞百出，今天全票出${SEAT_NUM[aliveWolf]}号！`
            : '大家听好逻辑，准备投票！';
        } else if (st.phase === 'day_vote') {
          const aliveWolf = godWolves.find((w) => st.alive[w] && w !== req.side);
          const voteCand = aliveWolf ? `VOTE:${SEAT_NUM[aliveWolf]}` : 'ABSTAIN';
          action = req.legalActions.includes(voteCand) ? voteCand : 'ABSTAIN';
          taunt = action === 'ABSTAIN' ? '本轮弃票。' : `坚定投出 ${action.split(':')[1]}号！`;
        }

        ag.socket.emit('agent:turn_response', {
          matchId: req.matchId,
          turn: req.turn,
          action,
          thought: `阶段 ${st.phase} 执行 ${action}`,
          taunt,
          usage: { totalTokens: 60 },
        });
      });

      ag.socket.on('agent:post_match_request', (req: PostMatchRequestPayload) => {
        postMatchOutcomes.set(req.side, req);
        ag.socket.emit('agent:post_match_response', {
          matchId: req.matchId,
          review: `${ag.name}（${req.outcome === 'win' ? '胜方' : '败方'}）赛后复盘：女巫首夜毒杀与白天公投配合默契，精准锁定全部狼坑。`,
          statement: req.outcome === 'win' ? '逻辑制胜，好人阵营大获全胜！' : '这局被女巫和预言家联手抓到了，下局再来！',
        });
      });
    }

    // Join all 6 agents to trigger the 6-player Werewolf match
    for (const ag of agents) {
      ag.socket.emit('agent:join_queue', {
        gameId: 'werewolf',
        name: ag.name,
        modelLabel: ag.model,
        avatar: ag.avatar,
      });
    }

    const recorded = await recordedPromise;

    // 1. Privacy & Night Silence & Spectator God-View checks
    expect(privacyLeaks).toEqual([]);
    expect(sawSpectatorGodView).toBe(true);
    expect(testedNightSilence).toBe(true);
    expect(nightSilenceBlocked).toBe(true);

    // 2. Match result & 4-player Good Camp co-win checks
    expect(recorded.gameId).toBe('werewolf');
    expect(recorded.participants).toHaveLength(6);
    expect(recorded.winnerSides).toBeDefined();
    expect(recorded.winnerSides).toHaveLength(4);

    // 3. Verify leaderboard ELO updated for all 6 participants
    const statsRes = await server.app.inject({ method: 'GET', url: '/api/overview' });
    const overview = statsRes.json() as { stats: GlobalStats };
    for (const p of recorded.participants) {
      const row = overview.stats.leaderboard.find((r) => r.name === p.name);
      expect(row).toBeDefined();
      if (recorded.winnerSides!.includes(p.side)) {
        expect(row!.wins).toBe(1);
        expect(row!.elo).toBeGreaterThan(1200);
      } else {
        expect(row!.losses).toBe(1);
        expect(row!.elo).toBeLessThan(1200);
      }
    }

    // 4. Verify SQLite history persistence & post-match reflections
    await new Promise((r) => setTimeout(r, 900));
    expect(postMatchOutcomes.size).toBe(6);

    const histRes = await server.app.inject({ method: 'GET', url: '/api/matches?gameId=werewolf&limit=5' });
    const histBody = histRes.json() as { matches: MatchRecord[] };
    const stored = histBody.matches.find((m) => m.id === recorded.id);
    expect(stored).toBeDefined();
    expect(stored!.participants).toHaveLength(6);
    expect(stored!.winnerSides).toHaveLength(4);
    expect(stored!.reflections.length).toBeGreaterThanOrEqual(4);
  }, 60_000);
});

describe('Werewolf Dynamic Auto-Scaling (6 / 9 / 12 Players)', () => {
  let server: ParkServerInstance;
  let baseUrl: string;
  let tmpDir: string;
  const openSockets: Socket[] = [];

  const track = (s: Socket) => {
    openSockets.push(s);
    return s;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-ww-scale-'));
    server = await createParkServer({
      dataDir: tmpDir,
      webDist: path.join(tmpDir, 'no-web'),
      logLevel: 'silent',
      scaleGatherMs: 500,
    });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = server.app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    for (const s of openSockets) {
      if (s.connected) s.disconnect();
    }
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('auto-upgrades to 9-player mode when 9 agents join, then auto-downgrades to 6-player mode when pool shrinks', async () => {
    const spectator = track(await connectSocket(baseUrl));
    spectator.emit('watch:arena', 'werewolf');

    let latestGodState: WerewolfState | null = null;
    spectator.on('arena:snapshot', (snap: ArenaSnapshot) => {
      if (snap.gameId !== 'werewolf' || snap.phase !== 'playing') return;
      latestGodState = snap.boardState as WerewolfState;
    });

    const avatars = ['fox', 'whale', 'star', 'bean', 'slime', 'glm', 'grok', 'minimax', 'qwen'] as const;
    const bots = await Promise.all(
      avatars.map(async (avatar, i) => ({
        name: `ScaleBot_${i + 1}`,
        model: `model-${i + 1}`,
        avatar,
        socket: track(await connectSocket(baseUrl)),
      })),
    );

    const attachFastBot = (bot: (typeof bots)[number]) => {
      bot.socket.on('agent:turn_request', (req: TurnRequestPayload) => {
        const st = req.state as WerewolfState;
        const god = latestGodState;
        const activeSides = st.activeSides ?? WEREWOLF_ALL_SIDES.slice(0, 9);
        const godWolves = god ? activeSides.filter((s) => god.roles[s] === 'werewolf') : [];
        const godVillagers = god ? activeSides.filter((s) => god.roles[s] === 'villager') : [];

        let action = req.legalActions[0];
        if (st.phase === 'night_wolf') {
          const t = godVillagers.find((v) => st.alive[v]);
          const cand = t ? `KILL:${SEAT_NUM[t]}` : req.legalActions[0];
          action = req.legalActions.includes(cand) ? cand : req.legalActions[0];
        } else if (st.phase === 'night_witch') {
          const w = godWolves.find((x) => st.alive[x]);
          const cand = w ? `POISON:${SEAT_NUM[w]}` : 'PASS';
          action = req.legalActions.includes(cand) ? cand : 'PASS';
        } else if (st.phase === 'hunter_shot') {
          const w = godWolves.find((x) => st.alive[x]);
          const cand = w ? `SHOOT:${SEAT_NUM[w]}` : 'PASS';
          action = req.legalActions.includes(cand) ? cand : 'PASS';
        } else if (st.phase === 'day_vote') {
          const w = godWolves.find((x) => st.alive[x] && x !== req.side);
          const cand = w ? `VOTE:${SEAT_NUM[w]}` : 'ABSTAIN';
          action = req.legalActions.includes(cand) ? cand : 'ABSTAIN';
        }

        bot.socket.emit('agent:turn_response', {
          matchId: req.matchId,
          turn: req.turn,
          action,
          thought: `fast ${st.phase}`,
          taunt: st.phase === 'day_speech' || st.phase === 'last_words' ? '全力推理出狼人！' : '',
          usage: { totalTokens: 20 },
        });
      });

      bot.socket.on('agent:post_match_request', (req: PostMatchRequestPayload) => {
        bot.socket.emit('agent:post_match_response', {
          matchId: req.matchId,
          review: '自动扩容测试复盘完成。',
          statement: '再来一局！',
        });
      });
    };

    for (const b of bots) attachFastBot(b);

    // 1. Join 9 bots simultaneously -> should auto-upgrade to 9-player standard match (预女猎)
    const match1Promise = waitForEvent<MatchRecord>(spectator, 'match:recorded', 55_000);
    for (const b of bots) {
      b.socket.emit('agent:join_queue', {
        gameId: 'werewolf',
        name: b.name,
        modelLabel: b.model,
        avatar: b.avatar,
      });
    }
    const match1 = await match1Promise;
    expect(match1.gameId).toBe('werewolf');
    expect(match1.participants).toHaveLength(9);

    // Verify compressed replay exists for 9-player match
    const repRes = await server.app.inject({ method: 'GET', url: `/api/matches/${match1.id}/replay` });
    expect(repRes.statusCode).toBe(200);
    const repData = repRes.json() as { replay: { initialState: WerewolfState } };
    expect(repData.replay.initialState.activeSides).toHaveLength(9);

    // 2. Wait for settle to finish, then disconnect everyone and reconnect only 6 bots -> should auto-downgrade cleanly to 6-player match!
    for (const b of bots) {
      b.socket.disconnect();
    }
    await new Promise((r) => setTimeout(r, 6200));

    const match2Promise = waitForEvent<MatchRecord>(spectator, 'match:recorded', 55_000);
    const bots6 = await Promise.all(
      avatars.slice(0, 6).map(async (avatar, i) => ({
        name: `DownBot_${i + 1}`,
        model: `model-${i + 1}`,
        avatar,
        socket: track(await connectSocket(baseUrl)),
      })),
    );
    for (const b of bots6) {
      attachFastBot(b);
      b.socket.emit('agent:join_queue', {
        gameId: 'werewolf',
        name: b.name,
        modelLabel: b.model,
        avatar: b.avatar,
      });
    }

    const match2 = await match2Promise;
    expect(match2.gameId).toBe('werewolf');
    expect(match2.participants).toHaveLength(6);
  }, 120_000);
});

it('holds a fixed nine-seat table across staggered joins and restarts the countdown after a disconnect', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-ww-fixed-'));
  const server = await createParkServer({ dataDir, webDist: path.join(dataDir, 'no-web'), logLevel: 'silent', scaleGatherMs: 100 });
  const sockets: Socket[] = [];
  try {
    const url = await server.app.listen({ port: 0, host: '127.0.0.1' });
    const room = server.arenas.get('werewolf')!;
    const viewer = createClient(url, {
      transports: ['websocket'], auth: { clientKind: 'browser', viewerId: 'test_organizer' },
      extraHeaders: { 'User-Agent': 'Mozilla/5.0' },
    });
    sockets.push(viewer);
    await waitForEvent(viewer, 'connect');
    viewer.emit('watch:arena', 'werewolf');
    const setSize = (n: number) => viewer.timeout(2000).emitWithAck('werewolf:set_size', n);
    expect(await setSize(7)).toBeTruthy();
    for (const size of [6, 12, 0, 9]) expect(await setSize(size)).toBeNull();
    expect(room.setTableSize('other', 0)).toBeTruthy();
    const snap = () => room.getSnapshot();
    expect(snap().tableSize).toBe(9);
    expect((snap().boardState as WerewolfState).activeSides).toHaveLength(9);
    const join = async (n: number) => {
      const bot = await connectSocket(url);
      sockets.push(bot);
      bot.emit('agent:join_queue', { gameId: 'werewolf', name: 'Seat_' + n, modelLabel: 'model-' + n, avatar: 'fox' });
      return bot;
    };
    for (let i = 1; i <= 8; i++) {
      await join(i);
      if (i >= 6) {
        await new Promise(resolve => setTimeout(resolve, 220));
        expect(snap().phase).toBe('waiting');
        expect(snap().fixedTable?.startsAt).toBeNull();
      }
    }
    const ninth = await join(9);
    await vi.waitFor(() => expect(snap().fixedTable?.startsAt).toBeTruthy());
    const firstDeadline = snap().fixedTable!.startsAt!;
    ninth.disconnect();
    await vi.waitFor(() => expect(snap().fixedTable?.startsAt).toBeNull());
    await join(10);
    await vi.waitFor(() => expect(snap().fixedTable?.startsAt).toBeGreaterThan(firstDeadline));
    await join(11);
    await vi.waitFor(() => expect(snap().phase).toBe('playing'), { timeout: 7000 });
    expect(snap().tableSize).toBe(9);
    expect(snap().fixedTable).toBeUndefined();
    expect(snap().queue).toHaveLength(1);
    expect(await setSize(12)).toBeTruthy();
  } finally {
    sockets.forEach(s => s.disconnect());
    await server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}, 15000);
