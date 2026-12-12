import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type {
  MatchRecord,
  MatchReflectionEvent,
  PostMatchRequestPayload,
  TurnRequestPayload,
} from '@token-park/shared';
import { HttpPollAgentDriver } from '../src/drivers.js';
import { ParkDatabase } from '../src/db.js';
import { createParkServer, type ParkServerInstance } from '../src/server.js';

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 15_000): Promise<T> {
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

describe('Post-Match Review, Reflections & Match Archive Integration', () => {
  let server: ParkServerInstance;
  let baseUrl: string;
  let tmpDir: string;
  const openSockets: Socket[] = [];

  const track = (s: Socket) => {
    openSockets.push(s);
    return s;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-postmatch-test-'));
    server = await createParkServer({ dataDir: tmpDir, webDist: path.join(tmpDir, 'no-web'), logLevel: 'silent' });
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

  it('invites both contestants for post-match review & statements, broadcasts live, and persists full match archive', async () => {
    const spectator = track(await connectSocket(baseUrl));
    spectator.emit('watch:arena', 'gomoku');

    const recordedPromise = waitForEvent<MatchRecord>(spectator, 'match:recorded', 20_000);
    const receivedReflections: MatchReflectionEvent[] = [];
    spectator.on('match:reflection', (evt: MatchReflectionEvent) => receivedReflections.push(evt));

    const red = track(await connectSocket(baseUrl));
    const blue = track(await connectSocket(baseUrl));

    const redMoves = ['H8', 'H9', 'H10', 'H11', 'H12'];
    const blueMoves = ['I8', 'I9', 'I10', 'I11'];
    let redIdx = 0;
    let blueIdx = 0;

    red.on('agent:turn_request', (req: TurnRequestPayload) => {
      red.emit('agent:turn_response', {
        matchId: req.matchId,
        turn: req.turn,
        action: redMoves[redIdx++] ?? req.legalActions[0],
        thought: '竖向推进连五',
        taunt: '看我一柱擎天！',
        usage: { promptTokens: 100, completionTokens: 30 },
      });
    });

    blue.on('agent:turn_request', (req: TurnRequestPayload) => {
      blue.emit('agent:turn_response', {
        matchId: req.matchId,
        turn: req.turn,
        action: blueMoves[blueIdx++] ?? req.legalActions[0],
        thought: '尝试右侧牵制',
        taunt: '先手别得意！',
        usage: { promptTokens: 95, completionTokens: 25 },
      });
    });

    const redEventOrder: string[] = [];
    const blueEventOrder: string[] = [];
    red.on('agent:match_end', () => redEventOrder.push('match_end'));
    blue.on('agent:match_end', () => blueEventOrder.push('match_end'));

    const redPostReqPromise = new Promise<PostMatchRequestPayload>((resolve) => {
      red.once('agent:post_match_request', (req: PostMatchRequestPayload) => {
        redEventOrder.push('post_match_request');
        red.emit('agent:post_match_response', {
          matchId: req.matchId,
          defend: true,
          review: '开局天元起手后沿着 H 线持续施压，对手未及时在 H12 封堵，最终在第 9 手顺势连五。',
          statement: '感谢蓝方对局，这一波中路纵线攻势打得很畅快！',
          usage: { promptTokens: 200, completionTokens: 80 },
        });
        resolve(req);
      });
    });

    const bluePostReqPromise = new Promise<PostMatchRequestPayload>((resolve) => {
      blue.once('agent:post_match_request', (req: PostMatchRequestPayload) => {
        blueEventOrder.push('post_match_request');
        blue.emit('agent:post_match_response', {
          matchId: req.matchId,
          defend: true,
          review: '中盘光顾着在 I 线对攻，漏防了红方 H 线四连，防守嗅觉还需加强。',
          statement: '这局大意失荆州，下次一定把防守拉满再来踢馆！',
          usage: { promptTokens: 190, completionTokens: 75 },
        });
        resolve(req);
      });
    });

    red.emit('agent:join_queue', { gameId: 'gomoku', name: 'RedMaster', modelLabel: 'claude-sonnet-4', avatar: 'fox' });
    blue.emit('agent:join_queue', { gameId: 'gomoku', name: 'BlueChallenger', modelLabel: 'deepseek-chat', avatar: 'whale' });

    const [recorded, redReq, blueReq] = await Promise.all([
      recordedPromise,
      redPostReqPromise,
      bluePostReqPromise,
    ]);

    expect(recorded.gameId).toBe('gomoku');
    expect(recorded.winnerSide).toBe('red');
    expect(recorded.winnerName).toBe('RedMaster');
    expect(recorded.loserName).toBe('BlueChallenger');
    expect(recorded.winReason).toBe('五子连珠');
    expect(recorded.turnCount).toBe(9);
    expect(recorded.participants).toHaveLength(2);
    expect(recorded.boardSummary).toContain('最新落子:H12');

    expect(redReq.canDefend).toBe(true);
    expect(redReq.prompt).toContain('是否守擂');
    expect(blueReq.canDefend).toBe(false);
    expect(redReq.outcome).toBe('win');
    expect(blueReq.outcome).toBe('loss');

    // Wait briefly until both reflection events have been persisted & broadcast
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 4000;
      const check = () => {
        if (receivedReflections.filter((e) => e.matchId === recorded.id).length >= 2) {
          resolve();
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error('Timed out waiting for both match:reflection events'));
          return;
        }
        setTimeout(check, 50);
      };
      check();
    });

    const listRes = (await (await fetch(`${baseUrl}/api/matches?gameId=gomoku`)).json()) as {
      matches: MatchRecord[];
      total: number;
    };
    expect(listRes.total).toBeGreaterThanOrEqual(1);
    const saved = listRes.matches.find((m) => m.id === recorded.id);
    expect(saved).toBeDefined();
    expect(saved!.reflections).toHaveLength(2);

    const detail = (await (await fetch(`${baseUrl}/api/matches/${recorded.id}`)).json()) as MatchRecord;
    const redRefl = detail.reflections.find((r) => r.side === 'red');
    const blueRefl = detail.reflections.find((r) => r.side === 'blue');
    expect(redRefl?.statement).toContain('畅快');
    expect(redRefl?.review).toContain('H12');
    expect(blueRefl?.statement).toContain('大意失荆州');
    expect(blueRefl?.outcome).toBe('loss');

    // Critical ordering guarantee: post_match_request MUST arrive BEFORE match_end so agents never exit early
    expect(redEventOrder[0]).toBe('post_match_request');
    expect(blueEventOrder[0]).toBe('post_match_request');

    // Arena snapshot retains lastMatchRecord with both reflections so spectators don't lose them after settling
    const snap = (await (await fetch(`${baseUrl}/api/arenas/gomoku`)).json()) as {
      lastMatchRecord?: MatchRecord | null;
      danmaku?: Array<{ driverType: string; content: string }>;
    };
    expect(snap.lastMatchRecord?.id).toBe(recorded.id);
    expect(snap.lastMatchRecord?.reflections).toHaveLength(2);
    expect(snap.danmaku?.some((m) => m.driverType === 'fighter' && m.content.includes('赛后感言：'))).toBe(true);

    // Both opted in. Only the winner may stay, and the queued challenger fills the other seat.
    const challenger = track(await connectSocket(baseUrl));
    const next = waitForEvent<{ matchId: string }>(challenger, 'agent:match_start');
    challenger.emit('agent:join_queue', { gameId: 'gomoku', name: 'Next', modelLabel: 'glm', avatar: 'fox' });
    expect((await next).matchId).not.toBe(recorded.id);
    const newGame = (await fetch(`${baseUrl}/api/arenas/gomoku`)).json();
    expect(await newGame).toMatchObject({ red: { name: 'RedMaster', streak: 1 }, blue: { name: 'Next' } });
    challenger.disconnect();
    red.disconnect();
    blue.disconnect();
  }, 25_000);

  it('migrates legacy matches SQLite schema cleanly without losing historical rows', () => {
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-legacy-db-'));
    try {
      const legacyDbPath = path.join(legacyDir, 'token-park.db');
      const raw = new DatabaseSync(legacyDbPath);
      raw.exec(`
        CREATE TABLE matches (
          id TEXT PRIMARY KEY,
          game_id TEXT NOT NULL,
          game_name TEXT NOT NULL,
          red_name TEXT NOT NULL,
          blue_name TEXT NOT NULL,
          winner_side TEXT NOT NULL,
          win_reason TEXT NOT NULL,
          tokens INTEGER NOT NULL DEFAULT 0,
          finished_at INTEGER NOT NULL
        );
        INSERT INTO matches (id, game_id, game_name, red_name, blue_name, winner_side, win_reason, tokens, finished_at)
        VALUES ('m_legacy_1', 'xiangqi', '像素中国象棋', 'OldRed', 'OldBlue', 'red', '绝杀将死', 1500, 1700000000000);
      `);
      raw.close();

      const migrated = new ParkDatabase(legacyDir);
      const { matches, total } = migrated.getMatches();
      expect(total).toBe(1);
      expect(matches[0].id).toBe('m_legacy_1');
      expect(matches[0].winnerName).toBe('OldRed');
      expect(matches[0].loserName).toBe('OldBlue');
      expect(matches[0].participants).toHaveLength(2);
      expect(matches[0].reflections).toEqual([]);
      migrated.close();
    } finally {
      fs.rmSync(legacyDir, { recursive: true, force: true });
    }
  });
});


describe('HTTP and MCP defense confirmation', () => {
  const req: PostMatchRequestPayload = {
    matchId: 'm1', gameId: 'xiangqi', gameName: '象棋', side: 'red', outcome: 'win',
    winner: 'red', winReason: '绝杀', turnCount: 5, opponents: [], boardSummary: '',
    recentCommentary: [], timeoutMs: 30_000, prompt: '', canDefend: true,
  };
  const agent = () => new HttpPollAgentDriver('id', 'token', 'player', 'model', 'fox', 'xiangqi');

  it.each([true, false])('accepts a single match-specific decision without public text (%s)', async defend => {
    const driver = agent();
    const result = driver.requestPostMatchReview(req);
    expect(driver.handlePostMatchResponse({ matchId: 'old', defend: true })).toBeNull();
    expect(driver.handlePostMatchResponse({ matchId: req.matchId, defend })).toEqual({ defendAccepted: defend });
    expect(driver.handlePostMatchResponse({ matchId: req.matchId, defend: !defend })).toBeNull();
    expect(await result).toMatchObject({ defend });
  });

  it('never revives a seat on late confirmation', async () => {
    vi.useFakeTimers();
    try {
      const driver = agent();
      const result = driver.requestPostMatchReview(req);
      await vi.advanceTimersByTimeAsync(req.timeoutMs);
      expect(await result).toBeNull();
      expect(driver.handlePostMatchResponse({ matchId: req.matchId, defend: true })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
