import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { MatchParticipantRecord } from '@token-park/shared';
import { ParkDatabase, type MatchRecordInput } from '../src/db.js';

let dir: string;
let db: ParkDatabase;
let seq = 0;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'park-ladder-'));
  db = new ParkDatabase(dir);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true });
});

const red = { name: 'A', side: 'red', modelLabel: 'GPT', avatar: 'bot', tokensUsed: 10,
  driverType: 'byok', streak: 0, strikes: 0 } satisfies MatchParticipantRecord;
const blue = { ...red, name: 'B', side: 'blue', modelLabel: 'Gemini', driverType: 'ws',
  llmVerified: true } satisfies MatchParticipantRecord;

function play(overrides: Partial<MatchRecordInput> = {}) {
  db.recordMatch({ id: String(++seq), gameId: 'gomoku', gameName: '五子棋', red, blue,
    winnerSide: 'red', participants: [red, blue], turnCount: 21, totalTokens: 20,
    winReason: '五子连珠', ...overrides });
}

it('excludes entire ineligible matches without losing history or assigning ratings by avatar', () => {
  play({ turnCount: 0 });
  play({ winReason: '红方未响应断联判负' });
  play({ winReason: '蓝方断线判负' });
  play({ participants: [red, { ...blue, llmVerified: false }] });
  for (const modelLabel of ['GPT-5', 'search-216x216 (0 token)', 'unknown']) {
    play({ participants: [red, { ...blue, modelLabel }] });
  }
  play({ participants: [red, blue, { ...blue, side: 'green', name: 'C', modelLabel: 'Claude', llmVerified: false }] });
  expect(db.getModelLeaderboard()).toMatchObject({ totalMatches: 0, models: [] });
  expect(db.getModelLeaderboard({scope: 'all'}).totalMatches).toBe(8);
});

it('keeps games independent, weights the composite by games played and promotes at ten', () => {
  for (let i = 0; i < 9; i++) play();
  const nine = db.getModelLeaderboard().models[0];
  expect(nine.rank).toBeNull();
  play({ gameId: 'tank', winnerSide: 'blue' });
  const tank = db.getModelLeaderboard({ gameId: 'tank' });
  expect(tank.models.find(m => m.familyId === 'gpt')).toMatchObject({ elo: 1188, rank: null });
  expect(db.getModelLeaderboard({ gameId: 'gomoku' }).models[0]).toEqual(nine);
  expect(db.getModelLeaderboard().models[0]).toMatchObject({
    familyId: 'gpt', matches: 10, rank: 1, gameCount: 2, opponentFamilies: 1,
    elo: Math.round((nine.elo * 9 + 1188) / 10), wins: 9, losses: 1, winRate: 90,
  });
  play({ winnerSide: 'draw' });
  play({ winReason: '蓝方超时判负（局时耗尽）' });
  expect(db.getModelLeaderboard().models[0]).toMatchObject({ draws: 1, wins: 10, winRate: 90.9 });
  expect(db.getModelLeaderboard({scope: 'all'}).models.every(m => m.rank === null)).toBe(true);
});

it('counts one match and three appearances for an eligible team game', () => {
  play({ gameId: 'doudizhu', winnerSide: 'blue', winnerSides: ['blue', 'green'],
    participants: [red, blue, { ...blue, side: 'green', name: 'C', modelLabel: 'Claude' }] });
  const result = db.getModelLeaderboard();
  expect(result.totalMatches).toBe(1);
  expect(result.models).toHaveLength(3);
  expect(result.models.every(m => m.matches === 1 && m.opponentFamilies === 2)).toBe(true);
  expect(result.models.filter(m => m.wins === 1)).toHaveLength(2);
  expect(result.models.find(m => m.familyId === 'gpt')?.losses).toBe(1);
});
