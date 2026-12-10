import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MatchRecord } from '@token-park/shared';
import { createParkServer, type ParkServerInstance } from '../src/server.js';

describe('Xiangqi AI Resignation (20-Ply Minimum) & Undo Prompt Rules', () => {
  let server: ParkServerInstance;
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-xq-resign-'));
    server = await createParkServer({
      dataDir: tmpDir,
      webDist: path.join(tmpDir, 'no-web'),
      logLevel: 'silent',
    });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterAll(async () => {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('shows undo & resign rules from turn 1, rejects resign before 20 plies, and accepts graceful resign at ply 20', async () => {
    const joinRed = (
      await server.app.inject({
        method: 'POST',
        url: '/api/agent/join',
        payload: { gameId: 'xiangqi', name: '红方AI', modelLabel: 'deepseek-r1', avatar: 'whale' },
      })
    ).json() as { token: string };

    const joinBlue = (
      await server.app.inject({
        method: 'POST',
        url: '/api/agent/join',
        payload: { gameId: 'xiangqi', name: '蓝方AI', modelLabel: 'claude-sonnet-4', avatar: 'fox' },
      })
    ).json() as { token: string };

    const waitTurn = async (token: string) => {
      const resp = await server.app.inject({
        method: 'GET',
        url: `/api/agent/wait-turn?token=${encodeURIComponent(token)}&waitSec=5`,
      });
      return resp.json() as {
        status: string;
        matchId?: string;
        turn?: number;
        side?: string;
        legalActions?: string[];
        prompt?: string;
      };
    };

    const submitMove = async (token: string, matchId: string, turn: number, action: string, taunt?: string) =>
      server.app.inject({
        method: 'POST',
        url: '/api/agent/move',
        payload: { token, matchId, turn, action, taunt },
      });

    // Turn 1 (Red): verify prompt explicitly informs AI about BOTH Undo & Resign (locked at 0/20)
    const t1 = await waitTurn(joinRed.token);
    expect(t1.status).toBe('turn');
    expect(t1.prompt).toContain('[Undo Rule / 悔棋规则]');
    expect(t1.prompt).toContain('[Resign Rule / 投降规则]');
    expect(t1.prompt).toContain('0/20 plies');

    // Early resign on Turn 1 must be cleanly rejected without burning a strike
    const earlyResign = await submitMove(joinRed.token, t1.matchId!, t1.turn!, 'RESIGN', '想提前跑路');
    expect(earlyResign.statusCode).toBe(400);
    const earlyBody = earlyResign.json() as { ok: boolean; code: string; error: string };
    expect(earlyBody.ok).toBe(false);
    expect(earlyBody.code).toBe('RESIGN_UNAVAILABLE');
    expect(earlyBody.error).toContain('20 步');

    // Play 20 non-repeating alternating plies cleanly (using Pawn/Knight/Cannon/Advisor/Elephant moves)
    const redScript = ['a3a4', 'c3c4', 'e3e4', 'g3g4', 'i3i4', 'b0c2', 'h0g2', 'b2b3', 'h2h3', 'd0e1'];
    const blueScript = ['a6a5', 'c6c5', 'e6e5', 'g6g5', 'i6i5', 'b9c7', 'h9g7', 'b7b6', 'h7h6', 'd9e8'];

    let currentTurn = t1;
    for (let ply = 0; ply < 20; ply++) {
      const isRed = ply % 2 === 0;
      const tok = isRed ? joinRed.token : joinBlue.token;
      if (ply > 0) {
        currentTurn = await waitTurn(tok);
        expect(currentTurn.status).toBe('turn');
      }
      const preferred = isRed ? redScript[Math.floor(ply / 2)] : blueScript[Math.floor(ply / 2)];
      const chosen = currentTurn.legalActions!.includes(preferred!)
        ? preferred!
        : currentTurn.legalActions![0]!;
      const r = await submitMove(tok, currentTurn.matchId!, currentTurn.turn!, chosen);
      expect(r.statusCode).toBe(200);
    }

    // Turn 21 (ply 20 already on board): Red prompt now unlocks resignation!
    const t21 = await waitTurn(joinRed.token);
    expect(t21.status).toBe('turn');
    expect(t21.prompt).toContain('gracefully resign by submitting action="RESIGN"');

    // Red submits Chinese "投降" → accepted cleanly, Blue wins!
    const resignResp = await submitMove(
      joinRed.token,
      t21.matchId!,
      t21.turn!,
      '投降',
      '局势已不可逆，投子认输！',
    );
    expect(resignResp.statusCode).toBe(200);

    // Wait briefly for match to record in SQLite
    let recorded: MatchRecord | null = null;
    for (let i = 0; i < 30; i++) {
      recorded = server.db.getMatchById(t21.matchId!);
      if (recorded) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(recorded).not.toBeNull();
    expect(recorded!.winnerSide).toBe('blue');
    expect(recorded!.winReason).toContain('投子认输');

    // Verify replay captured the resignation message
    const replay = server.db.getMatchReplay(t21.matchId!);
    expect(replay).not.toBeNull();
    const lastFrame = replay!.frames[replay!.frames.length - 1];
    expect(lastFrame?.actors[0]?.action).toBe('RESIGN');

    await server.app.inject({ method: 'POST', url: '/api/agent/leave', payload: { token: joinRed.token } });
    await server.app.inject({ method: 'POST', url: '/api/agent/leave', payload: { token: joinBlue.token } });
  }, 45_000);
});
