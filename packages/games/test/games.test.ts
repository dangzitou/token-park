import { describe, expect, it } from 'vitest';
import {
  gomokuPlugin,
  xiangqiPlugin,
  kofPlugin,
  tankPlugin,
  doudizhuPlugin,
  werewolfPlugin,
  mahjongPlugin,
  MAHJONG_REGION_PRESETS,
  canMahjongHu,
  evaluateMahjongWin,
  WEREWOLF_SIDES,
  WEREWOLF_ALL_SIDES,
  SEAT_NUM,
  evaluateDdzCombo,
  comboBeats,
  type DoudizhuState,
  type WerewolfState,
  type XiangqiState,
} from '../src/index.js';

describe('Gomoku Plugin', () => {
  it('detects 5-in-a-row win cleanly', () => {
    let state = gomokuPlugin.initState();
    const redMoves = ['H8', 'I8', 'J8', 'K8', 'L8'];
    const blueMoves = ['H9', 'I9', 'J9', 'K9'];
    let winner = null;
    for (let i = 0; i < 5; i++) {
      const r1 = gomokuPlugin.step(state, { red: redMoves[i] });
      state = r1.nextState;
      if (r1.winner) {
        winner = r1.winner;
        break;
      }
      const r2 = gomokuPlugin.step(state, { blue: blueMoves[i] });
      state = r2.nextState;
    }
    expect(winner).toBe('red');
    expect(state.winningLine?.length).toBe(5);
  });

  it('parses flexible coordinate formats', () => {
    const state = gomokuPlugin.initState();
    const legal = gomokuPlugin.getLegalActions(state, 'red');
    expect(gomokuPlugin.parseAction('h8', legal)).toBe('H8');
    expect(gomokuPlugin.parseAction('I choose K10!', legal)).toBe('K10');
  });
});

describe('Xiangqi Plugin', () => {
  it('generates standard 44 opening moves for Red', () => {
    const state = xiangqiPlugin.initState();
    const legal = xiangqiPlugin.getLegalActions(state, 'red');
    expect(legal.length).toBe(44);
    expect(legal).toContain('h2e2'); // 炮二平五
    expect(legal).toContain('h0g2'); // 马二进三
    expect(xiangqiPlugin.parseAction('h2-e2', legal)).toBe('h2e2');
    expect(xiangqiPlugin.parseAction('h2->e2', legal)).toBe('h2e2');
    expect(xiangqiPlugin.parseAction('H2→E2', legal)).toBe('h2e2');
    expect(xiangqiPlugin.parseAction('h2 e2', legal)).toBe('h2e2');
    expect(xiangqiPlugin.parseAction('move h0 to g2', legal)).toBe('h0g2');
  });

  it('plays valid multi-turn demo sequence without illegal moves', () => {
    let state = xiangqiPlugin.initState();
    for (let i = 0; i < 20; i++) {
      const side = xiangqiPlugin.getActiveSide(state);
      const decision = xiangqiPlugin.chooseDemoAction(state, side);
      const res = xiangqiPlugin.step(state, { [side]: decision.action });
      state = res.nextState;
      if (res.winner) break;
    }
    expect(state.moveCount).toBeGreaterThan(0);
  });

  function makeCustomXiangqi(pieces: [number, number, string][], activeSide: 'red' | 'blue' = 'red'): XiangqiState {
    const base = xiangqiPlugin.initState();
    const board = Array.from({ length: 10 }, () => Array<string>(9).fill(''));
    for (const [r, c, p] of pieces) board[r][c] = p;
    const flat = board.map((row) => row.map((cell) => cell || '.').join('')).join('');
    const key = `${flat}|${activeSide === 'red' ? 'r' : 'b'}`;
    return {
      ...base,
      board,
      activeSide,
      cycleBaseBoard: flat,
      cycleBaseKey: key,
      cycleEntries: [],
      noCapturePlies: 0,
      consecutiveChecks: { red: 0, blue: 0 },
      recentMoves: [],
      ruleWarning: null,
    };
  }

  it('warns the agent before perpetual check (长将) and adjudicates loss on 3rd repetition', () => {
    // Blue king at e9 (0,4), Red king at d0 (9,3), Red rook at a8 (1,0), Blue pawn at i6 (3,8) to avoid insufficient material
    let state = makeCustomXiangqi([
      [0, 4, 'k'],
      [9, 3, 'K'],
      [1, 0, 'R'],
      [3, 8, 'p'],
    ]);

    // Cycle 1: Red checks a8a9 -> Blue evades e9e8 -> Red checks a9a8 -> Blue evades e8e9 (2nd occurrence!)
    const cycleMoves: ['red' | 'blue', string][] = [
      ['red', 'a8a9'],
      ['blue', 'e9e8'],
      ['red', 'a9a8'],
      ['blue', 'e8e9'],
    ];

    for (const [s, mv] of cycleMoves) {
      const res = xiangqiPlugin.step(state, { [s]: mv });
      expect(res.winner).toBeNull();
      state = res.nextState;
    }

    // After 1st full cycle (2nd occurrence): explicit referee warning is active
    expect(state.ruleWarning).toContain('长将');
    const legalAfter1 = xiangqiPlugin.getLegalActions(state, 'red');
    const promptAfter1 = xiangqiPlugin.serializeForLLM(state, 'red', legalAfter1);
    expect(promptAfter1).toContain('a8a9');
    expect(promptAfter1).toContain('长将');

    // Cycle 2: Red checks a8a9 -> Blue evades e9e8 -> BEFORE Red plays a9a8, prompt explicitly flags a9a8 as losing move!
    state = xiangqiPlugin.step(state, { red: 'a8a9' }).nextState;
    state = xiangqiPlugin.step(state, { blue: 'e9e8' }).nextState;
    const legalBeforeLose = xiangqiPlugin.getLegalActions(state, 'red');
    const promptBeforeLose = xiangqiPlugin.serializeForLLM(state, 'red', legalBeforeLose);
    expect(promptBeforeLose).toContain('严重警告 - 必须变着');
    expect(promptBeforeLose).toContain('a9a8');

    // If Red insists on checking and Blue evades back, 3rd repetition rules Red loses by 长将!
    state = xiangqiPlugin.step(state, { red: 'a9a8' }).nextState;
    const finalRes = xiangqiPlugin.step(state, { blue: 'e8e9' });
    expect(finalRes.winner).toBe('blue');
    expect(finalRes.winReason).toContain('红方长将违例判负');
  });

  it('adjudicates perpetual chase (长捉) as violation loss for Rook, but allows Pawn chase as draw', () => {
    // Red Rook at b5 (4,1) chases unprotected Blue Cannon at b7 (2,1) & c7 (2,2) back and forth
    let state = makeCustomXiangqi([
      [0, 4, 'k'],
      [9, 3, 'K'],
      [4, 1, 'R'],
      [2, 2, 'c'],
    ]);

    // Cycle: Red b5c5 (chases c@c7) -> Blue c7b7 (flees) -> Red c5b5 (chases c@b7) -> Blue b7c7 (flees)
    const seq: ['red' | 'blue', string][] = [
      ['red', 'b5c5'],
      ['blue', 'c7b7'],
      ['red', 'c5b5'],
      ['blue', 'b7c7'],
    ];

    // 1st cycle -> warning
    for (const [s, mv] of seq) {
      const r = xiangqiPlugin.step(state, { [s]: mv });
      expect(r.winner).toBeNull();
      state = r.nextState;
    }
    expect(state.ruleWarning).toContain('长捉');

    // 2nd cycle -> Red loses by 长捉违例判负
    let finalWinner: string | null = null;
    let finalReason = '';
    for (const [s, mv] of seq) {
      const r = xiangqiPlugin.step(state, { [s]: mv });
      state = r.nextState;
      if (r.winner) {
        finalWinner = r.winner;
        finalReason = r.winReason ?? '';
        break;
      }
    }
    expect(finalWinner).toBe('blue');
    expect(finalReason).toContain('红方长捉违例判负');

    // Pawn chase (兵卒允许长捉 -> 不变作和): Red crossed pawn at c6 (3,2) chasing unprotected Blue Cannon at c7 (2,2) / b7 (2,1)
    let pawnState = makeCustomXiangqi([
      [0, 4, 'k'],
      [9, 3, 'K'],
      [3, 1, 'P'],
      [2, 2, 'c'],
    ]);
    const pawnSeq: ['red' | 'blue', string][] = [
      ['red', 'b6c6'],
      ['blue', 'c7b7'],
      ['red', 'c6b6'],
      ['blue', 'b7c7'],
    ];
    let pawnWinner: string | null = null;
    let pawnReason = '';
    for (let rep = 0; rep < 2; rep++) {
      for (const [s, mv] of pawnSeq) {
        const r = xiangqiPlugin.step(pawnState, { [s]: mv });
        pawnState = r.nextState;
        if (r.winner) {
          pawnWinner = r.winner;
          pawnReason = r.winReason ?? '';
          break;
        }
      }
    }
    expect(pawnWinner).toBe('draw');
    expect(pawnReason).toContain('不变作和');

    // Chasing two UNRELATED static pieces (neither shared nor forced to flee) is NOT perpetual chase of same piece -> draw
    let diffTargetState = makeCustomXiangqi([
      [0, 4, 'k'],
      [9, 3, 'K'],
      [4, 3, 'R'], // Red Rook at d5
      [2, 3, 'n'], // Unprotected Blue Knight at d7 (only attacked when R is on col d)
      [2, 8, 'c'], // Unprotected Blue Cannon at i7 (only attacked when R is on col i)
      [0, 7, 'r'], // Blue Rook at h9 shuffling harmlessly h9<->g9
    ]);
    const cleanDiffSeq: ['red' | 'blue', string][] = [
      ['red', 'd5i5'], // chases ONLY c@i7
      ['blue', 'h9g9'], // unrelated blue rook move
      ['red', 'i5d5'], // chases ONLY n@d7 (different piece!)
      ['blue', 'g9h9'], // unrelated blue rook move
    ];
    let diffWinner: string | null = null;
    let diffReason = '';
    for (let rep = 0; rep < 2; rep++) {
      for (const [s, mv] of cleanDiffSeq) {
        const r = xiangqiPlugin.step(diffTargetState, { [s]: mv });
        diffTargetState = r.nextState;
        if (r.winner) {
          diffWinner = r.winner;
          diffReason = r.winReason ?? '';
          break;
        }
      }
    }
    expect(diffWinner).toBe('draw');
    expect(diffReason).toContain('不变作和');
  });

  it('draws on 3-fold idle loop, insufficient mating material, and 60-round no-capture natural limit (excluding checks)', () => {
    // 1. 3-fold idle loop -> 不变作和
    let idleState = makeCustomXiangqi([
      [0, 4, 'k'],
      [9, 3, 'K'],
      [9, 0, 'R'],
      [0, 8, 'r'],
    ]);
    const idleSeq: ['red' | 'blue', string][] = [
      ['red', 'a0a1'],
      ['blue', 'i9i8'],
      ['red', 'a1a0'],
      ['blue', 'i8i9'],
    ];
    let idleWinner: string | null = null;
    let idleReason = '';
    for (let rep = 0; rep < 2; rep++) {
      for (const [s, mv] of idleSeq) {
        const r = xiangqiPlugin.step(idleState, { [s]: mv });
        idleState = r.nextState;
        if (r.winner) {
          idleWinner = r.winner;
          idleReason = r.winReason ?? '';
          break;
        }
      }
    }
    expect(idleWinner).toBe('draw');
    expect(idleReason).toContain('不变作和');

    // 2. Insufficient mating material (only kings + advisors) -> 双方均无进攻子力判和
    const insuffState = makeCustomXiangqi([
      [0, 4, 'k'],
      [0, 3, 'a'],
      [9, 3, 'K'],
      [9, 5, 'A'],
    ]);
    const insuffRes = xiangqiPlugin.step(insuffState, { red: 'f0e1' });
    expect(insuffRes.winner).toBe('draw');
    expect(insuffRes.winReason).toContain('无进攻子力');

    // 3. Natural limit: check moves do NOT increment noCapturePlies; 120th non-capture non-check ply draws
    const limitState = makeCustomXiangqi([
      [0, 4, 'k'],
      [9, 3, 'K'],
      [1, 0, 'R'],
      [0, 8, 'r'],
    ]);
    limitState.noCapturePlies = 119;
    // Check move must NOT trigger natural limit draw
    const checkRes = xiangqiPlugin.step(limitState, { red: 'a8a9' });
    expect(checkRes.winner).toBeNull();
    expect(checkRes.nextState.noCapturePlies).toBe(119);

    // Non-check quiet move triggers 120-ply (60-round) natural limit draw
    const quietRes = xiangqiPlugin.step(limitState, { red: 'a8a7' });
    expect(quietRes.winner).toBe('draw');
    expect(quietRes.winReason).toContain('自然限着');
  });

  it('enforces multi-piece consecutive-check limits (1pc=6, 2pc=12, 3pc+=18) and resets on any capture (Issue #8)', () => {
    // 1. Single-piece non-repeating 7-check Knight dance: 6 allowed, 7th loses even with ZERO position repetitions!
    let s1 = makeCustomXiangqi([
      [1, 4, 'k'], // e8
      [9, 5, 'K'], // f0
      [8, 5, 'A'], // f1 (blocks flying general)
      [5, 4, 'N'], // e4 (single Red Knight)
      [3, 8, 'p'], // i6
    ]);
    const singlePieceSeq: ['red' | 'blue', string][] = [
      ['red', 'e4d6'], // check #1 (d6 -> e8)
      ['blue', 'e8e9'],
      ['red', 'd6c8'], // check #2 (c8 -> e9)
      ['blue', 'e9f9'],
      ['red', 'c8e7'], // check #3 (e7 -> f9)
      ['blue', 'f9f8'],
      ['red', 'e7d9'], // check #4 (d9 -> f8)
      ['blue', 'f8e8'],
      ['red', 'd9c7'], // check #5 (c7 -> e8)
      ['blue', 'e8d8'],
      ['red', 'c7e6'], // check #6 (e6 -> d8, still allowed!)
      ['blue', 'd8d9'],
    ];
    for (const [side, mv] of singlePieceSeq) {
      const r = xiangqiPlugin.step(s1, { [side]: mv });
      expect(r.winner).toBeNull();
      s1 = r.nextState;
    }
    expect(s1.attackStreaks?.red?.checkCount).toBe(6);
    expect(s1.attackStreaks?.red?.checkPieceSquares).toHaveLength(1);
    // Prompt before 7th check must flag e6c7 as a losing move!
    const warnPrompt = xiangqiPlugin.serializeForLLM(s1, 'red', xiangqiPlugin.getLegalActions(s1, 'red'));
    expect(warnPrompt).toContain('e6c7');
    expect(warnPrompt).toContain('6');

    // 7th consecutive 1-piece check (e6c7 -> d9) loses immediately with zero 3-fold repetition!
    const lose7 = xiangqiPlugin.step(s1, { red: 'e6c7' });
    expect(lose7.winner).toBe('blue');
    expect(lose7.winReason).toContain('一子长将超过 6 回合');

    // 2. Any capture by either side resets both sides' consecutive-check streak completely!
    let sCap = makeCustomXiangqi([
      [0, 4, 'k'], // e9
      [9, 5, 'K'], // f0
      [8, 5, 'A'], // f1
      [5, 2, 'R'], // c4
      [3, 8, 'p'], // i6
      [5, 4, 'p'], // e4 (capturable pawn)
    ]);
    sCap = xiangqiPlugin.step(sCap, { red: 'c4e4' }).nextState; // captures pawn while checking!
    expect(sCap.consecutiveChecks?.red).toBe(0);
    expect(sCap.attackStreaks?.red?.checkCount).toBe(0);

    // 3. Two-piece consecutive checks allow MORE than 6 checks (up to 12) without forfeiting!
    let s2 = makeCustomXiangqi([
      [0, 4, 'k'], // e9
      [9, 5, 'K'], // f0
      [8, 5, 'A'], // f1
      [5, 2, 'R'], // c4 (Rook #1)
      [2, 0, 'R'], // a7 (Rook #2)
      [3, 8, 'p'], // i6
    ]);
    const twoPiece8Checks: ['red' | 'blue', string][] = [
      ['red', 'c4e4'], // #1 (1pc)
      ['blue', 'e9d9'],
      ['red', 'a7a9'], // #2 (2pc!)
      ['blue', 'd9d8'],
      ['red', 'e4d4'], // #3
      ['blue', 'd8e8'],
      ['red', 'a9a8'], // #4
      ['blue', 'e8e9'],
      ['red', 'd4e4'], // #5
      ['blue', 'e9f9'],
      ['red', 'a8a9'], // #6
      ['blue', 'f9f8'],
      ['red', 'e4f4'], // #7 (> 6, MUST be allowed for 2 pieces!)
      ['blue', 'f8e8'],
      ['red', 'a9a8'], // #8 (> 6, MUST be allowed for 2 pieces!)
      ['blue', 'e8e7'],
    ];
    for (const [side, mv] of twoPiece8Checks) {
      const r = xiangqiPlugin.step(s2, { [side]: mv });
      expect(r.winner).toBeNull();
      s2 = r.nextState;
    }
    expect(s2.attackStreaks?.red?.checkCount).toBe(8);
    expect(s2.attackStreaks?.red?.checkPieceSquares).toHaveLength(2);
  });
});

describe('KOF Plugin (3-Beat Combos)', () => {
  it('executes 3-beat combo plans, counter, throw, and clash', () => {
    let state = kofPlugin.initState();
    state.red.pos = 4;
    state.blue.pos = 5;
    const res1 = kofPlugin.step(state, { red: 'LIGHT,THROW,GUARD', blue: 'GUARD,GUARD,GUARD' });
    expect(res1.nextState.lastBeats.length).toBe(3);
    expect(res1.nextState.red.hp).toBe(90); // Beat 0 light countered (-10)
    expect(res1.nextState.blue.hp).toBe(84); // Beat 1 throw breaks guard (-16)

    const clashState = kofPlugin.initState();
    const res2 = kofPlugin.step(clashState, { red: 'FIREBALL,GUARD,GUARD', blue: 'FIREBALL,GUARD,GUARD' });
    expect(res2.nextState.lastBeats[0].callout).toBe('CLASH!');
  });

  it('runs demo bot until KO or turn limit', () => {
    let state = kofPlugin.initState();
    let winner = null;
    for (let i = 0; i < 18; i++) {
      const red = kofPlugin.chooseDemoAction(state, 'red');
      const blue = kofPlugin.chooseDemoAction(state, 'blue');
      const res = kofPlugin.step(state, { red: red.action, blue: blue.action });
      state = res.nextState;
      if (res.winner) {
        winner = res.winner;
        break;
      }
    }
    expect(winner).not.toBeNull();
  });
});

describe('Tank Battle Plugin (1v1 & 1v1v1)', () => {
  it('supports both 2-player and 3-player FFA starts', () => {
    const s2 = tankPlugin.initState(['red', 'blue']);
    expect(s2.activeSides).toEqual(['red', 'blue']);
    expect(s2.tanks.green).toBeUndefined();

    const s3 = tankPlugin.initState(['red', 'blue', 'green']);
    expect(s3.activeSides).toEqual(['red', 'blue', 'green']);
    expect(s3.tanks.green?.alive).toBe(true);
  });

  it('destroys brick walls and damages enemy tanks over 3-beat plans', () => {
    const state = tankPlugin.initState(['red', 'blue', 'green']);
    // Clear line of fire between red and blue on randomized map
    for (let c = 4; c <= 7; c++) state.board[7][c] = 0;
    state.tanks.red!.r = 7;
    state.tanks.red!.c = 4;
    state.tanks.red!.dir = 'RIGHT';
    state.tanks.blue!.r = 7;
    state.tanks.blue!.c = 7;
    const res = tankPlugin.step(state, {
      red: 'FIRE,WAIT,WAIT',
      blue: 'WAIT,WAIT,WAIT',
      green: 'WAIT,WAIT,WAIT',
    });
    expect(res.nextState.tanks.blue!.hp).toBe(2);
    expect(res.nextState.lastBeats.length).toBe(3);
  });

  it('generates randomized maps with clear spawn zones', () => {
    const m1 = JSON.stringify(tankPlugin.initState(['red', 'blue', 'green']).board);
    const m2 = JSON.stringify(tankPlugin.initState(['red', 'blue', 'green']).board);
    const m3 = JSON.stringify(tankPlugin.initState(['red', 'blue', 'green']).board);
    expect(new Set([m1, m2, m3]).size).toBeGreaterThan(1);
  });
});

describe('Dou Dizhu Plugin (3-Player 1v2)', () => {
  it('deals 54 unique cards cleanly, crowns landlord with 20 cards, and sanitizes hidden state per player', () => {
    let state = doudizhuPlugin.initState(['red', 'blue', 'green']);
    const allCards = [
      ...(state.hands.red ?? []),
      ...(state.hands.blue ?? []),
      ...(state.hands.green ?? []),
      ...state.bottomCards,
    ];
    expect(allCards).toHaveLength(54);
    expect(new Set(allCards).size).toBe(54);
    expect(state.phase).toBe('bidding');
    expect(state.bottomRevealed).toBe(false);

    // Hidden state isolation before bidding ends: opponent hands & bottom cards hidden
    const redView = doudizhuPlugin.sanitizeStateForPlayer!(state, 'red') as DoudizhuState;
    expect(redView.hands.red).toHaveLength(17);
    expect(redView.hands.blue).toBeUndefined();
    expect(redView.hands.green).toBeUndefined();
    expect(redView.bottomCards).toEqual([]);

    // First bidder calls 3 -> immediately becomes landlord with 20 cards & bottom revealed
    const first = doudizhuPlugin.getActiveSide(state) as 'red' | 'blue' | 'green';
    const res = doudizhuPlugin.step(state, { [first]: 'BID 3' });
    state = res.nextState;
    expect(state.phase).toBe('playing');
    expect(state.landlord).toBe(first);
    expect(state.baseBid).toBe(3);
    expect(state.multiplier).toBe(3);
    expect(state.bottomRevealed).toBe(true);
    expect(state.hands[first]).toHaveLength(20);
    expect(state.handCounts[first]).toBe(20);

    // After bidding ends, bottom cards are public while opponent hands remain hidden
    const opp = (['red', 'blue', 'green'] as const).find((s) => s !== first)!;
    const oppView = doudizhuPlugin.sanitizeStateForPlayer!(state, opp) as DoudizhuState;
    expect(oppView.hands[opp]).toHaveLength(17);
    expect(oppView.hands[first]).toBeUndefined();
    expect(oppView.bottomCards).toHaveLength(3);
  });

  it('evaluates all 14 Dou Dizhu combo types, rejects illegal straights with 2, and compares bombs/rockets', () => {
    expect(evaluateDdzCombo(['7'])?.kind).toBe('single');
    expect(evaluateDdzCombo(['9', '9'])?.kind).toBe('pair');
    expect(evaluateDdzCombo(['J', 'J', 'J'])?.kind).toBe('triple');
    expect(evaluateDdzCombo(['8', '8', '8', '4'])?.kind).toBe('triple_single');
    expect(evaluateDdzCombo(['Q', 'Q', 'Q', '5', '5'])?.kind).toBe('triple_pair');
    expect(evaluateDdzCombo(['3', '4', '5', '6', '7'])?.kind).toBe('straight');
    expect(evaluateDdzCombo(['J', 'Q', 'K', 'A', '2'])).toBeNull(); // 2 not allowed in straight
    expect(evaluateDdzCombo(['6', '6', '7', '7', '8', '8'])?.kind).toBe('double_straight');
    expect(evaluateDdzCombo(['5', '5', '5', '6', '6', '6'])?.kind).toBe('airplane');
    expect(evaluateDdzCombo(['5', '5', '5', '6', '6', '6', '3', '9'])?.kind).toBe('airplane_single');
    expect(evaluateDdzCombo(['5', '5', '5', '6', '6', '6', '4', '4', '8', '8'])?.kind).toBe('airplane_pair');
    expect(evaluateDdzCombo(['10', '10', '10', '10', '3', '7'])?.kind).toBe('four_two_single');
    expect(evaluateDdzCombo(['K', 'K', 'K', 'K', '4', '4', '6', '6'])?.kind).toBe('four_two_pair');

    const straight = evaluateDdzCombo(['10', 'J', 'Q', 'K', 'A'])!;
    const bomb3 = evaluateDdzCombo(['3', '3', '3', '3'])!;
    const bombA = evaluateDdzCombo(['A', 'A', 'A', 'A'])!;
    const rocket = evaluateDdzCombo(['SJ', 'BJ'])!;

    expect(comboBeats(bomb3, straight)).toBe(true);
    expect(comboBeats(bombA, bomb3)).toBe(true);
    expect(comboBeats(bomb3, bombA)).toBe(false);
    expect(comboBeats(rocket, bombA)).toBe(true);
    expect(comboBeats(bombA, rocket)).toBe(false);
  });

  it('parses flexible order-independent and Chinese action formats without silently accepting illegal combos', () => {
    const bidLegal = ['BID 0', 'BID 1', 'BID 2', 'BID 3'];
    expect(doudizhuPlugin.parseAction('不叫', bidLegal)).toBe('BID 0');
    expect(doudizhuPlugin.parseAction('叫3分', bidLegal)).toBe('BID 3');

    const playLegal = ['3', '8 8 8 4', '3 4 5 6 7', 'SJ BJ', 'PASS'];
    expect(doudizhuPlugin.parseAction('4 8 8 8', playLegal)).toBe('8 8 8 4');
    expect(doudizhuPlugin.parseAction('8884', playLegal)).toBe('8 8 8 4');
    expect(doudizhuPlugin.parseAction('王炸', playLegal)).toBe('SJ BJ');
    expect(doudizhuPlugin.parseAction('不出', playLegal)).toBe('PASS');
    expect(doudizhuPlugin.parseAction('8 8 8 9', playLegal)).toBeNull();
  });

  it('detects bomb doubling, Spring/Anti-Spring, and 1v2 farmer co-victory', () => {
    const base = doudizhuPlugin.initState(['red', 'blue', 'green']);
    // Construct a clean endgame where Blue (Farmer) plays a bomb to win with Green (Farmer) in Anti-Spring
    const state: DoudizhuState = {
      ...base,
      phase: 'playing',
      landlord: 'red',
      activeSide: 'blue',
      baseBid: 2,
      multiplier: 2,
      bottomRevealed: true,
      landlordPlayCount: 1,
      farmerPlayCount: 0,
      hands: {
        red: ['3S', '4H'],
        blue: ['AS', 'AH', 'AD', 'AC'],
        green: ['KS', 'QH'],
      },
      handCounts: { red: 2, blue: 4, green: 2 },
      tablePlay: {
        side: 'red',
        cards: ['2S'],
        combo: evaluateDdzCombo(['2'])!,
        action: '2',
      },
      trickLeader: 'red',
      consecutivePasses: 0,
    };

    const res = doudizhuPlugin.step(state, { blue: 'A A A A' });
    expect(res.winner).toBe('blue');
    expect(res.winnerSides).toEqual(['blue', 'green']);
    expect(res.nextState.bombCount).toBe(1);
    expect(res.nextState.isAntiSpring).toBe(true);
    // Base 2 * 2 (bomb) * 2 (anti-spring) = 8
    expect(res.nextState.multiplier).toBe(8);
  });

  it('plays full 3-bot Dou Dizhu matches cleanly to completion', () => {
    let state = doudizhuPlugin.initState(['red', 'blue', 'green']);
    let finalRes: ReturnType<typeof doudizhuPlugin.step> | null = null;
    for (let i = 0; i < doudizhuPlugin.maxTurns; i++) {
      const side = doudizhuPlugin.getActiveSide(state) as 'red' | 'blue' | 'green';
      const decision = doudizhuPlugin.chooseDemoAction(state, side);
      const legal = doudizhuPlugin.getLegalActions(state, side);
      expect(legal).toContain(decision.action);
      const res = doudizhuPlugin.step(state, { [side]: decision.action });
      state = res.nextState;
      if (res.winner) {
        finalRes = res;
        break;
      }
    }
    expect(finalRes?.winner).not.toBeNull();
    expect(state.phase).toBe('finished');
    if (finalRes!.winner === state.landlord) {
      expect(finalRes!.winnerSides).toEqual([state.landlord]);
    } else {
      expect(finalRes!.winnerSides).toHaveLength(2);
      expect(finalRes!.winnerSides).not.toContain(state.landlord);
    }
  });
});

describe('Werewolf Plugin (6-Player Classic Social Deduction)', () => {
  it('deals 2 wolves, 1 seer, 1 witch, 2 villagers and strictly sanitizes hidden roles & night intel per player', () => {
    const state = werewolfPlugin.initState(WEREWOLF_SIDES);
    expect(state.activeSides).toEqual(WEREWOLF_SIDES);
    expect(state.phase).toBe('night_wolf');

    const counts: Record<string, number> = {};
    for (const s of WEREWOLF_SIDES) {
      counts[state.roles[s]] = (counts[state.roles[s]] ?? 0) + 1;
      expect(state.alive[s]).toBe(true);
    }
    expect(counts).toEqual({ werewolf: 2, seer: 1, witch: 1, villager: 2 });

    const wolves = WEREWOLF_SIDES.filter((s) => state.roles[s] === 'werewolf');
    const seer = WEREWOLF_SIDES.find((s) => state.roles[s] === 'seer')!;
    const witch = WEREWOLF_SIDES.find((s) => state.roles[s] === 'witch')!;
    const villager = WEREWOLF_SIDES.find((s) => state.roles[s] === 'villager')!;

    // Villager sees only own role, zero night secrets
    const vView = werewolfPlugin.sanitizeStateForPlayer!(state, villager) as WerewolfState;
    expect(vView.roles[villager]).toBe('villager');
    for (const other of WEREWOLF_SIDES.filter((s) => s !== villager)) {
      expect(vView.roles[other]).toBe('unknown');
    }
    expect(vView.witchAntidote).toBeNull();
    expect(vView.witchPoison).toBeNull();
    expect(vView.seerChecks).toEqual([]);
    expect(vView.wolfChat).toEqual([]);

    // Wolf sees own role + teammate wolf, but NOT seer/witch/villager roles
    const wView = werewolfPlugin.sanitizeStateForPlayer!(state, wolves[0]) as WerewolfState;
    expect(wView.roles[wolves[0]]).toBe('werewolf');
    expect(wView.roles[wolves[1]]).toBe('werewolf');
    expect(wView.roles[seer]).toBe('unknown');
    expect(wView.roles[witch]).toBe('unknown');

    // Night silence enforcement
    expect(werewolfPlugin.isSecretPhase!(state)).toBe(true);
    expect(werewolfPlugin.canPlayerSpeakPublicly!(state, villager).ok).toBe(false);
  });

  it('parses flexible Chinese and canonical actions cleanly', () => {
    expect(werewolfPlugin.parseAction('KILL:3', ['KILL:2', 'KILL:3'])).toBe('KILL:3');
    expect(werewolfPlugin.parseAction('刀3号', ['KILL:2', 'KILL:3'])).toBe('KILL:3');
    expect(werewolfPlugin.parseAction('查验2号', ['CHECK:2', 'CHECK:4'])).toBe('CHECK:2');
    expect(werewolfPlugin.parseAction('解药救人', ['PASS', 'SAVE', 'POISON:5'])).toBe('SAVE');
    expect(werewolfPlugin.parseAction('毒5号', ['PASS', 'SAVE', 'POISON:5'])).toBe('POISON:5');
    expect(werewolfPlugin.parseAction('不用药', ['PASS', 'SAVE'])).toBe('PASS');
    expect(werewolfPlugin.parseAction('空刀', ['KILL:1', 'KILL:2', 'PASS'])).toBe('PASS');
    expect(werewolfPlugin.parseAction('SPEAK: 我是预言家', ['SPEAK'])).toBe('SPEAK');
    expect(werewolfPlugin.parseAction('投4号', ['VOTE:2', 'VOTE:4', 'ABSTAIN'])).toBe('VOTE:4');
    expect(werewolfPlugin.parseAction('弃票', ['VOTE:2', 'VOTE:4', 'ABSTAIN'])).toBe('ABSTAIN');
  });

  it('handles Night-1 witch save (peaceful night), seer check, day speech, voting, and wolf/good victory conditions', () => {
    let state = werewolfPlugin.initState(WEREWOLF_SIDES);
    const wolves = WEREWOLF_SIDES.filter((s) => state.roles[s] === 'werewolf');
    const seer = WEREWOLF_SIDES.find((s) => state.roles[s] === 'seer')!;
    const witch = WEREWOLF_SIDES.find((s) => state.roles[s] === 'witch')!;
    const villagers = WEREWOLF_SIDES.filter((s) => state.roles[s] === 'villager');

    // Wolf 1 & Wolf 2 target Witch (testing Night-1 self-save rule!)
    const targetNum = SEAT_NUM[witch];
    state = werewolfPlugin.step(state, { [wolves[0]]: `KILL:${targetNum}` }, { [wolves[0]]: { taunt: '首夜刀女巫' } }).nextState;
    expect(state.phase).toBe('night_wolf');
    expect(state.activeSide).toBe(wolves[1]);

    state = werewolfPlugin.step(state, { [wolves[1]]: `KILL:${targetNum}` }, { [wolves[1]]: { taunt: '确认落刀' } }).nextState;
    expect(state.phase).toBe('night_seer');
    expect(state.activeSide).toBe(seer);

    // Seer checks Wolf 1 -> gets 'wolf'
    state = werewolfPlugin.step(state, { [seer]: `CHECK:${SEAT_NUM[wolves[0]]}` }).nextState;
    expect(state.seerChecks).toHaveLength(1);
    expect(state.seerChecks[0].result).toBe('wolf');
    expect(state.phase).toBe('night_witch');
    expect(state.activeSide).toBe(witch);

    // Night 1 self-save is allowed!
    const witchLegal = werewolfPlugin.getLegalActions(state, witch);
    expect(witchLegal).toContain('SAVE');
    const dawnRes = werewolfPlugin.step(state, { [witch]: 'SAVE' });
    state = dawnRes.nextState;
    expect(state.phase).toBe('day_speech');
    expect(state.nightDeaths).toEqual([]);
    expect(state.alive[witch]).toBe(true);
    expect(state.witchAntidote).toBe(false);
    expect(state.witchPoison).toBe(true);
    expect(werewolfPlugin.isSecretPhase!(state)).toBe(false);
    expect(werewolfPlugin.canPlayerSpeakPublicly!(state, villagers[0]).ok).toBe(true);
  });

  it('allows wolves to self-kill, kill teammates, or empty-kill (PASS)', () => {
    // 1) Self-kill + witch save -> wolf survives as silver water
    let state = werewolfPlugin.initState(WEREWOLF_SIDES);
    const wolves = WEREWOLF_SIDES.filter((s) => state.roles[s] === 'werewolf');
    const seer = WEREWOLF_SIDES.find((s) => state.roles[s] === 'seer')!;
    const witch = WEREWOLF_SIDES.find((s) => state.roles[s] === 'witch')!;

    const wolfLegal = werewolfPlugin.getLegalActions(state, wolves[0]);
    expect(wolfLegal).toContain(`KILL:${SEAT_NUM[wolves[0]]}`);
    expect(wolfLegal).toContain(`KILL:${SEAT_NUM[wolves[1]]}`);
    expect(wolfLegal).toContain('PASS');

    state = werewolfPlugin.step(state, { [wolves[0]]: `KILL:${SEAT_NUM[wolves[0]]}` }, { [wolves[0]]: { taunt: '首夜自刀骗药' } }).nextState;
    state = werewolfPlugin.step(state, { [wolves[1]]: `KILL:${SEAT_NUM[wolves[0]]}` }, { [wolves[1]]: { taunt: '配合自刀' } }).nextState;
    expect(state.pendingWolfTarget).toBe(wolves[0]);

    state = werewolfPlugin.step(state, { [seer]: `CHECK:${SEAT_NUM[wolves[1]]}` }).nextState;
    expect(werewolfPlugin.getLegalActions(state, witch)).toContain('SAVE');
    state = werewolfPlugin.step(state, { [witch]: 'PASS' }).nextState;
    expect(state.alive[wolves[0]]).toBe(false);
    expect(state.nightDeaths).toContain(wolves[0]);

    // 2) Empty kill (PASS) -> witch sees no kill target, cannot SAVE, peaceful night
    let emptyState = werewolfPlugin.initState(WEREWOLF_SIDES);
    const eWolves = WEREWOLF_SIDES.filter((s) => emptyState.roles[s] === 'werewolf');
    const eSeer = WEREWOLF_SIDES.find((s) => emptyState.roles[s] === 'seer')!;
    const eWitch = WEREWOLF_SIDES.find((s) => emptyState.roles[s] === 'witch')!;

    emptyState = werewolfPlugin.step(emptyState, { [eWolves[0]]: `KILL:${SEAT_NUM[eSeer]}` }).nextState;
    emptyState = werewolfPlugin.step(emptyState, { [eWolves[1]]: 'PASS' }, { [eWolves[1]]: { taunt: '今晚空刀' } }).nextState;
    expect(emptyState.pendingWolfTarget).toBeNull();
    expect(emptyState.wolfVotes[eWolves[1]]).toBe('PASS');

    emptyState = werewolfPlugin.step(emptyState, { [eSeer]: `CHECK:${SEAT_NUM[eWolves[0]]}` }).nextState;
    expect(werewolfPlugin.getLegalActions(emptyState, eWitch)).not.toContain('SAVE');
    emptyState = werewolfPlugin.step(emptyState, { [eWitch]: 'PASS' }).nextState;
    expect(emptyState.phase).toBe('day_speech');
    expect(emptyState.nightDeaths).toEqual([]);
  });

  it('plays full 6-bot Werewolf matches cleanly to completion with valid team winnerSides', () => {
    let state = werewolfPlugin.initState(WEREWOLF_SIDES);
    let finalRes: ReturnType<typeof werewolfPlugin.step> | null = null;
    for (let i = 0; i < werewolfPlugin.maxTurns; i++) {
      const side = werewolfPlugin.getActiveSide(state);
      expect(side).not.toBe('both');
      expect(side).not.toBe('all');
      const s = side as (typeof WEREWOLF_SIDES)[number];
      const legal = werewolfPlugin.getLegalActions(state, s);
      const decision = werewolfPlugin.chooseDemoAction(state, s);
      expect(legal).toContain(decision.action);
      const res = werewolfPlugin.step(state, { [s]: decision.action }, {
        [s]: { thought: decision.thought, taunt: decision.taunt, playerName: `Bot${SEAT_NUM[s]}` },
      });
      state = res.nextState;
      if (res.winner) {
        finalRes = res;
        break;
      }
    }
    expect(finalRes?.winner).not.toBeNull();
    expect(state.phase).toBe('finished');
    if (state.winnerCamp === 'good') {
      expect(finalRes!.winnerSides).toHaveLength(4);
      for (const w of finalRes!.winnerSides!) {
        expect(state.roles[w]).not.toBe('werewolf');
      }
    } else {
      expect(state.winnerCamp).toBe('wolf');
      expect(finalRes!.winnerSides).toHaveLength(2);
      for (const w of finalRes!.winnerSides!) {
        expect(state.roles[w]).toBe('werewolf');
      }
    }
  });

  it('supports 9-player tier (3 wolves + seer + witch + hunter + 3 villagers) with Hunter shot & side-kill victory', () => {
    const sides9 = WEREWOLF_ALL_SIDES.slice(0, 9);
    let state = werewolfPlugin.initState(sides9);
    expect(state.tableSize).toBe(9);
    expect(state.winMode).toBe('side_kill');
    const counts: Record<string, number> = {};
    for (const s of sides9) {
      counts[state.roles[s]] = (counts[state.roles[s]] ?? 0) + 1;
    }
    expect(counts).toEqual({ werewolf: 3, seer: 1, witch: 1, hunter: 1, villager: 3 });

    const wolves = sides9.filter((s) => state.roles[s] === 'werewolf');
    const seer = sides9.find((s) => state.roles[s] === 'seer')!;
    const witch = sides9.find((s) => state.roles[s] === 'witch')!;
    const hunter = sides9.find((s) => state.roles[s] === 'hunter')!;

    // Night 1: Wolves kill Hunter, Seer checks wolf[0], Witch passes -> Hunter dies by wolf and triggers hunter_shot!
    for (const w of wolves) {
      state = werewolfPlugin.step(state, { [w]: `KILL:${SEAT_NUM[hunter]}` }).nextState;
    }
    state = werewolfPlugin.step(state, { [seer]: `CHECK:${SEAT_NUM[wolves[0]]}` }).nextState;
    state = werewolfPlugin.step(state, { [witch]: 'PASS' }).nextState;

    expect(state.phase).toBe('hunter_shot');
    expect(state.activeSide).toBe(hunter);
    const hunterLegal = werewolfPlugin.getLegalActions(state, hunter);
    expect(hunterLegal).toContain(`SHOOT:${SEAT_NUM[wolves[0]]}`);
    expect(werewolfPlugin.parseAction(`开枪带走${SEAT_NUM[wolves[0]]}号`, hunterLegal)).toBe(`SHOOT:${SEAT_NUM[wolves[0]]}`);

    // Hunter shoots wolf[0] -> wolf[0] dies with cause 'hunter', then Night-1 last_words begins
    state = werewolfPlugin.step(state, { [hunter]: `SHOOT:${SEAT_NUM[wolves[0]]}` }).nextState;
    expect(state.alive[wolves[0]]).toBe(false);
    expect(state.deathInfo[wolves[0]]?.cause).toBe('hunter');
    expect(state.phase).toBe('last_words');

    // Run a full 9-bot demo match to completion
    let sim = werewolfPlugin.initState(sides9);
    let simFinal: ReturnType<typeof werewolfPlugin.step> | null = null;
    for (let i = 0; i < werewolfPlugin.maxTurns; i++) {
      const s = werewolfPlugin.getActiveSide(sim) as (typeof sides9)[number];
      const legal = werewolfPlugin.getLegalActions(sim, s);
      const dec = werewolfPlugin.chooseDemoAction(sim, s);
      expect(legal).toContain(dec.action);
      const res = werewolfPlugin.step(sim, { [s]: dec.action });
      sim = res.nextState;
      if (res.winner) {
        simFinal = res;
        break;
      }
    }
    expect(simFinal?.winner).not.toBeNull();
    expect(sim.phase).toBe('finished');
    expect(simFinal!.winnerSides!.length === 6 || simFinal!.winnerSides!.length === 3).toBe(true);
  });

  it('supports 12-player tier (4 wolves + seer + witch + hunter + guard + 4 villagers) with Guard protection, no consecutive guard & 2-digit seat parsing', () => {
    const sides12 = WEREWOLF_ALL_SIDES.slice(0, 12);
    let state = werewolfPlugin.initState(sides12);
    expect(state.tableSize).toBe(12);
    expect(state.winMode).toBe('side_kill');
    expect(state.phase).toBe('night_guard');
    expect(werewolfPlugin.isSecretPhase!(state)).toBe(true);

    const counts: Record<string, number> = {};
    for (const s of sides12) {
      counts[state.roles[s]] = (counts[state.roles[s]] ?? 0) + 1;
    }
    expect(counts).toEqual({ werewolf: 4, seer: 1, witch: 1, hunter: 1, guard: 1, villager: 4 });

    const guard = sides12.find((s) => state.roles[s] === 'guard')!;
    const wolves = sides12.filter((s) => state.roles[s] === 'werewolf');
    const seer = sides12.find((s) => state.roles[s] === 'seer')!;
    const witch = sides12.find((s) => state.roles[s] === 'witch')!;
    const villagers = sides12.filter((s) => state.roles[s] === 'villager');
    const seat12 = sides12[11];

    // Verify 2-digit action parsing (10/11/12)
    expect(werewolfPlugin.parseAction('GUARD:12', [`GUARD:1`, `GUARD:12`, 'PASS'])).toBe('GUARD:12');
    expect(werewolfPlugin.parseAction('守护12号', [`GUARD:1`, `GUARD:12`, 'PASS'])).toBe('GUARD:12');
    expect(werewolfPlugin.parseAction('投11号', ['VOTE:1', 'VOTE:11', 'ABSTAIN'])).toBe('VOTE:11');

    // Guard protects villagers[0]; Wolves attack villagers[0]; Witch passes -> Guard saves them (peaceful night!)
    const protectedTarget = villagers[0];
    state = werewolfPlugin.step(state, { [guard]: `GUARD:${SEAT_NUM[protectedTarget]}` }).nextState;

    // Non-guard cannot see pendingGuardTarget
    const wolfSanitized = werewolfPlugin.sanitizeStateForPlayer!(state, wolves[0]) as WerewolfState;
    expect(wolfSanitized.pendingGuardTarget).toBeNull();
    expect(wolfSanitized.lastGuardTarget).toBeNull();

    for (const w of wolves) {
      state = werewolfPlugin.step(state, { [w]: `KILL:${SEAT_NUM[protectedTarget]}` }).nextState;
    }
    state = werewolfPlugin.step(state, { [seer]: `CHECK:${SEAT_NUM[seat12 === seer ? wolves[0] : seat12]}` }).nextState;
    state = werewolfPlugin.step(state, { [witch]: 'PASS' }).nextState;

    expect(state.phase).toBe('day_speech');
    expect(state.nightDeaths).toEqual([]);
    expect(state.alive[protectedTarget]).toBe(true);
    expect(state.lastGuardTarget).toBe(protectedTarget);

    // Run a full 12-bot demo match to completion
    let sim = werewolfPlugin.initState(sides12);
    let simFinal: ReturnType<typeof werewolfPlugin.step> | null = null;
    for (let i = 0; i < werewolfPlugin.maxTurns; i++) {
      const s = werewolfPlugin.getActiveSide(sim) as (typeof sides12)[number];
      const legal = werewolfPlugin.getLegalActions(sim, s);
      if (sim.phase === 'night_guard' && sim.lastGuardTarget) {
        expect(legal).not.toContain(`GUARD:${SEAT_NUM[sim.lastGuardTarget]}`);
      }
      const dec = werewolfPlugin.chooseDemoAction(sim, s);
      expect(legal).toContain(dec.action);
      const res = werewolfPlugin.step(sim, { [s]: dec.action });
      sim = res.nextState;
      if (res.winner) {
        simFinal = res;
        break;
      }
    }
    expect(simFinal?.winner).not.toBeNull();
    expect(sim.phase).toBe('finished');
    expect(simFinal!.winnerSides!.length === 8 || simFinal!.winnerSides!.length === 4).toBe(true);
  });
});

describe('Mahjong Plugin (Regional Rules)', () => {
  it('initializes all 4 regional presets with accurate tile counts and strict player sanitization', () => {
    const gb = mahjongPlugin.initState(['red', 'blue', 'green', 'yellow'], MAHJONG_REGION_PRESETS.guobiao.rules);
    expect(gb.rules.region).toBe('guobiao');
    expect(gb.rules.allowChi).toBe(true);
    expect(gb.phase).toBe('playing');
    expect(gb.hands.red?.length).toBe(14);
    expect(gb.hands.blue?.length).toBe(13);
    expect(gb.wallCount).toBe(136 - 53);

    const sc = mahjongPlugin.initState(['red', 'blue', 'green', 'yellow'], MAHJONG_REGION_PRESETS.sichuan.rules);
    expect(sc.rules.region).toBe('sichuan');
    expect(sc.rules.withHonors).toBe(false);
    expect(sc.rules.dingQue).toBe(true);
    expect(sc.rules.bloodBattle).toBe(true);
    expect(sc.phase).toBe('dingque');
    expect(sc.wallCount).toBe(108 - 52);

    const san = mahjongPlugin.sanitizeStateForPlayer!(gb, 'blue');
    expect(san.wall).toEqual([]);
    expect(san.hands.blue?.length).toBe(13);
    expect(san.hands.red).toEqual([]);
    expect(san.hands.green).toEqual([]);
    expect(san.hands.yellow).toEqual([]);
  });

  it('detects standard Hu, Seven Pairs, Thirteen Orphans, Dingque restriction, and Hangzhou Baiban wildcard', () => {
    const gbRules = MAHJONG_REGION_PRESETS.guobiao.rules;
    const scRules = MAHJONG_REGION_PRESETS.sichuan.rules;
    const hzRules = MAHJONG_REGION_PRESETS.hangzhou.rules;

    // Standard Qingyise
    const qingHand = ['1W', '2W', '3W', '4W', '5W', '6W', '7W', '8W', '9W', '2W', '2W', '2W', '5W', '5W'];
    expect(canMahjongHu(qingHand, [], gbRules)).toBe(true);
    const qingEval = evaluateMahjongWin(qingHand, [], gbRules, 'zimo');
    expect(qingEval.fanLabels).toContain('清一色');
    expect(qingEval.fan).toBeGreaterThanOrEqual(4);

    // Seven Pairs
    const qidui = ['1W', '1W', '3T', '3T', '5S', '5S', '7W', '7W', '9T', '9T', 'E', 'E', 'Z', 'Z'];
    expect(canMahjongHu(qidui, [], gbRules)).toBe(true);
    expect(evaluateMahjongWin(qidui, [], gbRules, 'dianpao').fanLabels).toContain('七对');

    // Thirteen Orphans
    const orphans = ['1W', '9W', '1T', '9T', '1S', '9S', 'E', 'S', 'W', 'N', 'Z', 'F', 'B', '1W'];
    expect(canMahjongHu(orphans, [], gbRules)).toBe(true);
    expect(evaluateMahjongWin(orphans, [], gbRules, 'zimo').fan).toBeGreaterThanOrEqual(16);

    // Sichuan Dingque forbids winning while holding missing suit
    const scHand = ['1W', '2W', '3W', '4T', '5T', '6T', '7T', '8T', '9T', '2T', '2T', '2T', '5T', '5T'];
    expect(canMahjongHu(scHand, [], scRules, 'W')).toBe(false);
    expect(canMahjongHu(scHand, [], scRules, 'S')).toBe(true);

    // Hangzhou Baiban ('B') wildcard substitutes for missing tile
    const hzHand = ['1W', '2W', '3W', '4T', '5T', '6T', '7S', '8S', '9S', '2W', '2W', '2W', '5T', 'B'];
    expect(canMahjongHu(hzHand, [], gbRules)).toBe(false);
    expect(canMahjongHu(hzHand, [], hzRules)).toBe(true);
  });

  it('plays full 4-bot matches cleanly to completion across guobiao, sichuan, and hangzhou rules', () => {
    for (const region of ['guobiao', 'sichuan', 'hangzhou'] as const) {
      let state = mahjongPlugin.initState(['red', 'blue', 'green', 'yellow'], MAHJONG_REGION_PRESETS[region].rules);
      let finalRes: ReturnType<typeof mahjongPlugin.step> | null = null;
      for (let i = 0; i < mahjongPlugin.maxTurns; i++) {
        const active = mahjongPlugin.getActiveSide(state);
        const legal = mahjongPlugin.getLegalActions(state, active);
        expect(legal.length).toBeGreaterThan(0);
        const dec = mahjongPlugin.chooseDemoAction(state, active);
        expect(legal).toContain(dec.action);
        const res = mahjongPlugin.step(state, { [active]: dec.action });
        state = res.nextState;
        if (res.winner) {
          finalRes = res;
          break;
        }
      }
      expect(finalRes?.winner).not.toBeNull();
      expect(state.phase).toBe('finished');
    }
  });
});
