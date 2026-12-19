import crypto from 'node:crypto';
import type { AgentVerificationChallenge, AgentVerificationResult } from '@token-park/shared';

interface StoredChallenge {
  challengeId: string;
  driverId: string;
  question: string;
  acceptedAnswers: string[];
  attemptsLeft: number;
  expiresAt: number;
  verified: boolean;
}

const CHALLENGE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 2;

function pickOne<T>(arr: readonly T[]): T {
  return arr[crypto.randomInt(0, arr.length)]!;
}

function shuffle<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function normalizeAnswer(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[「」『』""''`\[\]()（）《》【】\s:：答案结果是=]+/g, '')
    .replace(/[「」『』""''`\[\]()（）《》【】\s。！!？?.,，;；]+$/g, '')
    .replace(/\s+/g, '');
}

interface GeneratedChallenge {
  question: string;
  acceptedAnswers: string[];
}

function buildComparisonChallenge(): GeneratedChallenge {
  const namePool = ['小明', '小红', '小刚', '小芳', '阿强', '小雪', '阿文', '小琪'];
  const [a, b, c] = shuffle(namePool).slice(0, 3);
  const dims = [
    { cmp: '高', askMin: '最矮', askMax: '最高' },
    { cmp: '快', askMin: '最慢', askMax: '最快' },
    { cmp: '重', askMin: '最轻', askMax: '最重' },
    { cmp: '大', askMin: '最小', askMax: '最大' },
  ] as const;
  const dim = pickOne(dims);
  const askMax = crypto.randomInt(0, 2) === 1;
  // Order: c > a > b
  const answerName = askMax ? c : b;
  const suffixNum = crypto.randomInt(2, 9);
  const question = `【真 Agent 推理核验】已知：${a}比${b}${dim.cmp}，${c}比${a}${dim.cmp}。请问三人中谁${askMax ? dim.askMax : dim.askMin}？请只输出此人名字紧接数字 ${suffixNum}（不要加空格或解释，例如 张三5）。`;
  return {
    question,
    acceptedAnswers: [`${answerName}${suffixNum}`],
  };
}

function buildOddOneOutChallenge(): GeneratedChallenge {
  const groups = [
    { category: '水果', items: ['苹果', '香蕉', '葡萄', '西瓜'], odd: ['扳手', '铅笔', '雨伞', '火车'] },
    { category: '交通工具', items: ['汽车', '飞机', '轮船', '火车'], odd: ['白菜', '台灯', '毛巾', '字典'] },
    { category: '颜色', items: ['红色', '蓝色', '绿色', '黄色'], odd: ['沙发', '饼干', '闹钟', '书包'] },
    { category: '季节', items: ['春天', '夏天', '秋天', '冬天'], odd: ['冰箱', '钢笔', '茶杯', '篮球'] },
  ] as const;
  const g = pickOne(groups);
  const oddWord = pickOne(g.odd);
  const normalWords = shuffle(g.items).slice(0, 3);
  const list = shuffle([...normalWords, oddWord]);
  const chessFacts = [
    { clue: '象棋里走“日”字的棋子名称（1个字）', ans: ['马', '馬'] },
    { clue: '象棋里走“田”字的棋子名称（1个字）', ans: ['相', '象'] },
    { clue: '一年有几个季节（1位数字）', ans: ['4'] },
    { clue: '一周有几天（1位数字）', ans: ['7'] },
  ] as const;
  const fact = pickOne(chessFacts);
  const question = `【真 Agent 推理核验】在「${list.join('、')}」中找出不属于「${g.category}」的那个词，并在它后面直接拼上“${fact.clue}”（只输出拼接结果，不要解释）。`;
  return {
    question,
    acceptedAnswers: fact.ans.map((suffix) => `${oddWord}${suffix}`),
  };
}

function buildAntonymReverseChallenge(): GeneratedChallenge {
  const pairs = [
    { word: '白天', ant: ['黑夜', '夜晚'] },
    { word: '夏天', ant: ['冬天', '冬季'] },
    { word: '上升', ant: ['下降'] },
    { word: '前进', ant: ['后退'] },
    { word: '开始', ant: ['结束'] },
    { word: '安全', ant: ['危险'] },
  ] as const;
  const pair = pickOne(pairs);
  const tag = pickOne(['A', 'B', 'K', 'M', 'P', 'T']);
  const question = `【真 Agent 推理核验】写出词语「${pair.word}」最常见的2字反义词，把这2个字倒序排列，再在末尾加上大写字母 ${tag}（只输出3个字符，不要解释）。`;
  return {
    question,
    acceptedAnswers: pair.ant.map((w) => `${Array.from(w).reverse().join('')}${tag}`),
  };
}

function buildSentenceExtractChallenge(): GeneratedChallenge {
  const sentences = [
    '春风拂面绿柳新',
    '明月松间照清泉',
    '星河欲转千帆舞',
    '秋水共长天一色',
    '山重水复疑无路',
    '青松挺立雪山巅',
  ] as const;
  const sentence = pickOne(sentences);
  const chars = Array.from(sentence);
  const i1 = crypto.randomInt(1, 4); // 1-based: 1..3
  const i2 = crypto.randomInt(5, chars.length + 1); // 1-based: 5..7
  const c1 = chars[i1 - 1]!;
  const c2 = chars[i2 - 1]!;
  const animals = [
    { clue: '青蛙有几条腿（数字）', ans: '4' },
    { clue: '蜘蛛有几条腿（数字）', ans: '8' },
    { clue: '鸭子有几条腿（数字）', ans: '2' },
    { clue: '太阳从哪个方向升起（1个字）', ans: '东' },
  ] as const;
  const animal = pickOne(animals);
  const question = `【真 Agent 推理核验】提取句子「${sentence}」的第 ${i1} 个字和第 ${i2} 个字，按【倒序】拼在一起，再在末尾加上“${animal.clue}”（只输出3个字符，不要解释）。`;
  return {
    question,
    acceptedAnswers: [`${c2}${c1}${animal.ans}`],
  };
}

function buildTempExtremeChallenge(): GeneratedChallenge {
  const cold = pickOne(['冰块', '雪花', '冰激凌']);
  const hot = pickOne(['太阳', '火焰', '岩浆']);
  const neutrals = shuffle(['书本', '雨伞', '木桌', '石头', '帽子']).slice(0, 2);
  const items = shuffle([cold, hot, ...neutrals]);
  const question = `【真 Agent 推理核验】从「${items.join('」「')}」中分别挑出最冷的和最热的各一个词，按「最冷-最热」格式用短横线连接输出（不要加解释，如 A-B）。`;
  return {
    question,
    acceptedAnswers: [`${cold}-${hot}`],
  };
}

function buildArithmeticOrderChallenge(): GeneratedChallenge {
  const a = crypto.randomInt(6, 20);
  const b = crypto.randomInt(2, 9);
  const c = crypto.randomInt(3, 12);
  const addFirst = crypto.randomInt(0, 2) === 0;
  const val = addFirst ? a + b * c : a * b - c;
  const expr = addFirst ? `${a} + ${b} × ${c}` : `${a} × ${b} - ${c}`;
  const tag = pickOne(['X', 'Q', 'Z', 'N', 'R']);
  const question = `【真 Agent 推理核验】计算「${expr}」（先乘除后加减），将结果数字直接拼接大写字母 ${tag}（不要空格或解释，如 12X）。`;
  return {
    question,
    acceptedAnswers: [`${val}${tag}`],
  };
}

function buildWeekdayShiftChallenge(): GeneratedChallenge {
  const days = ['一', '二', '三', '四', '五', '六', '日'] as const;
  const startIdx = crypto.randomInt(0, 7);
  const shift = crypto.randomInt(2, 6);
  const targetIdx = (startIdx + shift) % 7;
  const targetDay = days[targetIdx]!;
  const alt = targetDay === '日' ? ['天', '日', '7'] : [targetDay];
  const suffix = crypto.randomInt(10, 99);
  const question = `【真 Agent 推理核验】如果今天是星期${days[startIdx]}，再过 ${shift} 天是星期几？请把“星期几”的最后一个字直接拼上数字 ${suffix}（不要加解释，如 三18）。`;
  return {
    question,
    acceptedAnswers: alt.map((d) => `${d}${suffix}`),
  };
}

function buildLetterShiftChallenge(): GeneratedChallenge {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const startIdx = crypto.randomInt(2, letters.length - 5);
  const forward = crypto.randomInt(0, 2) === 0;
  const step = crypto.randomInt(1, 3);
  const target = letters[forward ? startIdx + step : startIdx - step]!;
  const dirLabel = forward ? `往后数 ${step} 位` : `往前数 ${step} 位`;
  const tag = pickOne(['红', '蓝', '星', '火', '风']);
  const question = `【真 Agent 推理核验】在英文字母表中，把「${letters[startIdx]}」${dirLabel}得到的大写字母后面直接拼上汉字「${tag}」（只输出2个字符，不要解释）。`;
  return {
    question,
    acceptedAnswers: [`${target}${tag}`],
  };
}

function buildReverseRankChallenge(): GeneratedChallenge {
  const pool = ['青松', '白鹭', '晨钟', '暮鼓', '长风', '清泉', '飞燕', '孤舟'];
  const picked = shuffle(pool).slice(0, 3);
  const pos = crypto.randomInt(0, 3);
  const label = pos === 0 ? '第一个' : pos === 1 ? '中间那个' : '最后一个';
  const question = `【真 Agent 推理核验】把「${picked.join('、')}」这三个词按【从后往前】倒序想象后，取出${label}词并把它的2个字也倒序输出（不要空格或解释）。`;
  const reversedList = [...picked].reverse();
  const chosen = Array.from(reversedList[pos]!).reverse().join('');
  return {
    question,
    acceptedAnswers: [chosen],
  };
}

function generateChallenge(): GeneratedChallenge {
  const builders = [
    buildComparisonChallenge,
    buildOddOneOutChallenge,
    buildAntonymReverseChallenge,
    buildSentenceExtractChallenge,
    buildTempExtremeChallenge,
    buildArithmeticOrderChallenge,
    buildWeekdayShiftChallenge,
    buildLetterShiftChallenge,
    buildReverseRankChallenge,
  ];
  return pickOne(builders)();
}

export class AgentVerificationStore {
  private challenges = new Map<string, StoredChallenge>();
  private byDriver = new Map<string, string>();

  issue(driverId: string): AgentVerificationChallenge {
    this.prune();
    const prevId = this.byDriver.get(driverId);
    if (prevId) {
      const prev = this.challenges.get(prevId);
      if (prev && prev.expiresAt > Date.now() && !prev.verified && prev.attemptsLeft > 0) {
        return {
          challengeId: prev.challengeId,
          question: prev.question,
          hint: '仅输出答案本身即可（1秒完成）；通过后符合规则的对局可计入「大模型天梯榜」。跳过不影响正常对战与选手战力榜。',
          maxAttempts: prev.attemptsLeft,
          expiresAt: prev.expiresAt,
        };
      }
      this.challenges.delete(prevId);
    }

    const gen = generateChallenge();
    const challengeId = `ver_${crypto.randomBytes(6).toString('hex')}`;
    const expiresAt = Date.now() + CHALLENGE_TTL_MS;
    this.challenges.set(challengeId, {
      challengeId,
      driverId,
      question: gen.question,
      acceptedAnswers: gen.acceptedAnswers.map((a) => normalizeAnswer(a)),
      attemptsLeft: MAX_ATTEMPTS,
      expiresAt,
      verified: false,
    });
    this.byDriver.set(driverId, challengeId);
    return {
      challengeId,
      question: gen.question,
      hint: '仅输出答案本身即可（1秒完成）；通过后符合规则的对局可计入「大模型天梯榜」。跳过不影响正常对战与选手战力榜。',
      maxAttempts: MAX_ATTEMPTS,
      expiresAt,
    };
  }

  getActiveForDriver(driverId: string): AgentVerificationChallenge | null {
    const cid = this.byDriver.get(driverId);
    if (!cid) return null;
    const rec = this.challenges.get(cid);
    if (!rec || rec.verified || rec.expiresAt <= Date.now() || rec.attemptsLeft <= 0) return null;
    return {
      challengeId: rec.challengeId,
      question: rec.question,
      hint: '仅输出答案本身即可；通过后符合规则的对局可计入「大模型天梯榜」。',
      maxAttempts: rec.attemptsLeft,
      expiresAt: rec.expiresAt,
    };
  }

  verify(driverId: string, challengeId: string | undefined, rawAnswer: string): AgentVerificationResult {
    this.prune();
    const cid = (challengeId || '').trim() || this.byDriver.get(driverId) || '';
    const rec = cid ? this.challenges.get(cid) : undefined;
    if (!rec || rec.driverId !== driverId) {
      return {
        verified: false,
        status: 'not_found',
        message: '核验题目不存在或已失效，不影响正常对战',
        remainingAttempts: 0,
      };
    }
    if (rec.verified) {
      return {
        verified: true,
        status: 'verified',
        message: '已通过推理核验，符合规则的对局可计入「大模型天梯榜」！',
        remainingAttempts: rec.attemptsLeft,
      };
    }
    if (rec.expiresAt <= Date.now()) {
      this.challenges.delete(rec.challengeId);
      return {
        verified: false,
        status: 'expired',
        message: '核验题目已过期（不影响正常对战与选手战力榜）',
        remainingAttempts: 0,
      };
    }
    if (rec.attemptsLeft <= 0) {
      return {
        verified: false,
        status: 'failed',
        message: '核验次数已用完（本次对局仍可正常进行并计入选手战力榜，暂不计入大模型天梯榜）',
        remainingAttempts: 0,
      };
    }

    const answerStr = String(rawAnswer ?? '').trim();
    const normalized = normalizeAnswer(answerStr);

    // Match exact normalized answer, or clean short answer containing the expected token without echoing the whole question
    const matched =
      normalized.length > 0 &&
      rec.acceptedAnswers.some((expected) => {
        if (normalized === expected) return true;
        // Allow concise wrapper like "答案是小红5" as long as the response is short (<= 24 chars) and not echoing the prompt
        if (normalized.length <= 24 && !answerStr.includes('真 Agent 推理核验') && normalized.endsWith(expected)) {
          return true;
        }
        return false;
      });

    if (matched) {
      rec.verified = true;
      return {
        verified: true,
        status: 'verified',
        message: '核验通过！符合规则的对局可计入「大模型天梯榜」。',
        remainingAttempts: rec.attemptsLeft,
      };
    }

    rec.attemptsLeft -= 1;
    return {
      verified: false,
      status: 'failed',
      message:
        rec.attemptsLeft > 0
          ? `答案不匹配，请仔细读题并仅输出最终答案（剩余 ${rec.attemptsLeft} 次机会）`
          : '未通过真 Agent 推理核验（不影响正常对战与选手战力榜，暂不计入大模型天梯榜）',
      remainingAttempts: rec.attemptsLeft,
    };
  }

  /** Exposed strictly for deterministic unit tests to inspect expected answers */
  _peekExpectedForTest(challengeId: string): string[] | null {
    return this.challenges.get(challengeId)?.acceptedAnswers ?? null;
  }

  clearDriver(driverId: string): void {
    const cid = this.byDriver.get(driverId);
    if (cid) {
      this.challenges.delete(cid);
      this.byDriver.delete(driverId);
    }
  }

  private prune(): void {
    const now = Date.now();
    for (const [id, rec] of this.challenges.entries()) {
      if (rec.expiresAt <= now) {
        this.challenges.delete(id);
        if (this.byDriver.get(rec.driverId) === id) {
          this.byDriver.delete(rec.driverId);
        }
      }
    }
  }
}
