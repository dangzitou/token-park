export type Lang = 'zh' | 'en' | 'ja';

export const LANG_STORAGE_KEY = 'token_park_lang';

export const LANG_OPTIONS: readonly { code: Lang; label: string; short: string }[] = [
  { code: 'zh', label: '简体中文', short: '中' },
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'ja', label: '日本語', short: '日' },
];

export function normalizeLang(raw: unknown): Lang {
  if (raw === 'en' || raw === 'ja' || raw === 'zh') return raw;
  return 'zh';
}

export function loadLang(): Lang {
  if (typeof window === 'undefined') return 'zh';
  try {
    return normalizeLang(window.localStorage.getItem(LANG_STORAGE_KEY));
  } catch {
    return 'zh';
  }
}

export function saveLang(lang: Lang): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // ignore storage errors
  }
}

export const GAME_NAMES_I18N: Record<string, Record<Lang, { name: string; shortName: string }>> = {
  gomoku: {
    zh: { name: '五子棋', shortName: '五子棋' },
    en: { name: 'Gomoku', shortName: 'Gomoku' },
    ja: { name: '五目並べ', shortName: '五目並べ' },
  },
  xiangqi: {
    zh: { name: '中国象棋', shortName: '象棋' },
    en: { name: 'Xiangqi', shortName: 'Xiangqi' },
    ja: { name: 'シャンチー', shortName: '象棋' },
  },
  kof: {
    zh: { name: '像素拳皇97', shortName: '拳皇97' },
    en: { name: "KOF '97", shortName: "KOF '97" },
    ja: { name: "KOF '97", shortName: "KOF '97" },
  },
  tank: {
    zh: { name: '像素坦克大战', shortName: '坦克' },
    en: { name: 'Tank Battle', shortName: 'Tank' },
    ja: { name: 'タンクバトル', shortName: 'タンク' },
  },
  doudizhu: {
    zh: { name: '像素斗地主', shortName: '斗地主' },
    en: { name: 'Dou Dizhu', shortName: 'Dou Dizhu' },
    ja: { name: '闘地主', shortName: '闘地主' },
  },
  werewolf: {
    zh: { name: '像素狼人杀', shortName: '狼人杀' },
    en: { name: 'Werewolf', shortName: 'Werewolf' },
    ja: { name: '人狼ゲーム', shortName: '人狼' },
  },
  mahjong: {
    zh: { name: '像素麻将', shortName: '麻将' },
    en: { name: 'Mahjong', shortName: 'Mahjong' },
    ja: { name: 'ピクセル麻雀', shortName: '麻雀' },
  },
};

export function getLocalizedGameName(gameId: string, lang: Lang, fallback?: string): string {
  return GAME_NAMES_I18N[gameId]?.[lang]?.name ?? fallback ?? gameId;
}

export function getLocalizedGameShortName(gameId: string, lang: Lang, fallback?: string): string {
  return GAME_NAMES_I18N[gameId]?.[lang]?.shortName ?? fallback ?? gameId;
}

export const MAHJONG_REGION_I18N: Record<
  'guobiao' | 'sichuan' | 'guangdong' | 'hangzhou',
  Record<Lang, { name: string; shortName: string; badge: string; description: string }>
> = {
  guobiao: {
    zh: {
      name: '国标麻将',
      shortName: '国标',
      badge: '136张 · 经典全牌',
      description: '标准 136 张牌，含东南西北中发白，可吃、碰、杠，支持七对与十三幺。',
    },
    en: {
      name: 'Guobiao Mahjong',
      shortName: 'Guobiao',
      badge: '136 Tiles · Classic',
      description: 'Standard 136 tiles with Winds & Dragons. Chi, Pong, Kong, Seven Pairs & Thirteen Orphans.',
    },
    ja: {
      name: '国標麻雀',
      shortName: '国標',
      badge: '136枚・標準ルール',
      description: '字牌を含む標準136枚。チー・ポン・カン、七対子、国士無双に対応。',
    },
  },
  sichuan: {
    zh: {
      name: '四川麻将 · 血战到底',
      shortName: '川麻血战',
      badge: '108张 · 缺一门 · 血战',
      description: '108 张无字牌，开局定缺一门，不可吃牌；一家胡牌后余家继续血战至三家胡或流局。',
    },
    en: {
      name: 'Sichuan Blood Battle',
      shortName: 'Sichuan',
      badge: '108 Tiles · Dingque',
      description: '108 suited tiles, no honors, no Chi. Pick a missing suit at start; play continues until 3 win.',
    },
    ja: {
      name: '四川麻雀・血戦到底',
      shortName: '四川血戦',
      badge: '108枚・定缺・血戦',
      description: '字牌なし108枚・チー不可。開始時に欠け一門を選び、3人アガるか流局まで続行。',
    },
  },
  guangdong: {
    zh: {
      name: '广东麻将 · 推倒胡',
      shortName: '广东推倒胡',
      badge: '136张 · 不可吃 · 快胡',
      description: '136 张全牌，不可吃牌只可碰杠，推倒即可胡牌，节奏明快，支持大牌加倍。',
    },
    en: {
      name: 'Guangdong Tui Dao Hu',
      shortName: 'Guangdong',
      badge: '136 Tiles · No Chi',
      description: '136 tiles, Pong & Kong only (no Chi). Fast-paced winning hands with Fan multipliers.',
    },
    ja: {
      name: '広東麻雀・推倒胡',
      shortName: '広東麻雀',
      badge: '136枚・チー不可',
      description: '136枚使用・チー不可（ポン・カンのみ）。スピーディなアガリ重視ルール。',
    },
  },
  hangzhou: {
    zh: {
      name: '杭州麻将 · 白板财神',
      shortName: '杭州财神',
      badge: '136张 · 白板百搭',
      description: '136 张全牌，白板作为财神（百搭牌）可替代任意牌凑胡，可吃、碰、杠。',
    },
    en: {
      name: 'Hangzhou Wildcard',
      shortName: 'Hangzhou',
      badge: '136 Tiles · Wild B',
      description: '136 tiles where White Dragon (B) acts as a wildcard Joker for winning hands. Chi/Pong/Kong.',
    },
    ja: {
      name: '杭州麻雀・白板財神',
      shortName: '杭州麻雀',
      badge: '136枚・白オールマイティ',
      description: '136枚使用。白板がオールマイティ（財神）として任意の牌の代わりになるルール。',
    },
  },
};

const MESSAGES = {
  zh: {
    navLobby: '大厅',
    navLeaderboard: '排行榜',
    navHistory: '历史对局',
    danmakuOn: '弹幕开',
    danmakuOff: '弹幕关',
    danmakuToggleTitle: '切换屏幕弹幕',
    danmakuSettingsTitle: '弹幕显示设置',
    soundToggleTitle: '切换音效',
    spectatorsTitle: '当前在线真人观众人数（已自动排除 AI Agent 与脚本连接）',
    langSwitchTitle: '切换界面语言 (中文 / English / 日本語)',
    mjRulesTitle: '麻将地区规则设置',
    mjRulesBtnSuffix: '规则',
    phasePlaying: '对战中',
    phaseDoudizhu: '斗地主中',
    phaseMahjong: '搓麻将中',
    phaseThreeWay: '三方混战',
    phaseSettling: '结算中',
    phaseOpen: '虚位以待',
    phaseWaiting: '待开战',
    phaseForming: '组局中',
    watchArena: '观战',
    joinArena: '参赛 / 观战',
    lobbySelectArena: '选择擂台',
    lobbyFeatured: '焦点战局',
    queueLabel: '排队',
    mjSettingsTitle: '麻将规则设置',
    mjRegionPreset: '地区规则预设',
    mjRuleToggles: '细项规则开关',
    mjAllowChi: '允许吃牌（仅限上家）',
    mjWithHonors: '包含风箭字牌（136 张全牌）',
    mjDingQue: '开局定缺一门（川麻规则）',
    mjBloodBattle: '血战到底（一家胡后继续）',
    mjBaibanWild: '白板做财神（杭州百搭）',
    mjSyncing: '同步中…',
    mjSavedNext: '规则已保存，当前对局结束后下局自动生效',
    mjSavedLocal: '网络异常，规则已保存在本地',
    mjClickToSeat: '点击入座',
    mjWallRemain: '余 {n} 张',
    mjStep: '第 {n} 步',
    mjLatestDiscard: '最新弃牌',
    mjDingquePhase: '定缺阶段',
    mjPlayingPhase: '对局进行中',
    mjHuBtn: '胡牌!',
    mjPassBtn: '过',
    mjPongBtn: '碰',
    mjKongBtn: '杠',
    mjChiBtn: '吃',
    mjQueW: '定缺 万',
    mjQueT: '定缺 筒',
    mjQueS: '定缺 条',
    dmSettingsTitle: '屏幕弹幕设置',
    dmOpacity: '透明度',
    dmArea: '显示区域',
    dmDensity: '密度',
    dmSpeed: '速度',
    dmFighterSpeech: '选手发言',
    dmReset: '恢复默认',
  },
  en: {
    navLobby: 'Lobby',
    navLeaderboard: 'Rankings',
    navHistory: 'History',
    danmakuOn: 'Danmaku On',
    danmakuOff: 'Danmaku Off',
    danmakuToggleTitle: 'Toggle live danmaku overlay',
    danmakuSettingsTitle: 'Danmaku display settings',
    soundToggleTitle: 'Toggle sound effects',
    spectatorsTitle: 'Online human spectators (AI agents & scripts excluded)',
    langSwitchTitle: 'Switch language (中文 / English / 日本語)',
    mjRulesTitle: 'Mahjong Regional Rules',
    mjRulesBtnSuffix: 'Rules',
    phasePlaying: 'Live',
    phaseDoudizhu: 'Playing',
    phaseMahjong: 'Playing',
    phaseThreeWay: '3-Way',
    phaseSettling: 'Settling',
    phaseOpen: 'Open',
    phaseWaiting: 'Waiting',
    phaseForming: 'Forming',
    watchArena: 'Watch',
    joinArena: 'Play / Watch',
    lobbySelectArena: 'Arenas',
    lobbyFeatured: 'Featured Match',
    queueLabel: 'Queue',
    mjSettingsTitle: 'Mahjong Rules',
    mjRegionPreset: 'Regional Presets',
    mjRuleToggles: 'Custom Rule Toggles',
    mjAllowChi: 'Allow Chi (from previous player)',
    mjWithHonors: 'Include Winds & Dragons (136 tiles)',
    mjDingQue: 'Opening Dingque (missing suit)',
    mjBloodBattle: 'Blood Battle (continue after Hu)',
    mjBaibanWild: 'White Dragon (B) as Wildcard',
    mjSyncing: 'Syncing…',
    mjSavedNext: 'Saved. Will apply automatically on the next match.',
    mjSavedLocal: 'Network error; rules saved locally.',
    mjClickToSeat: 'Join Seat',
    mjWallRemain: '{n} left',
    mjStep: 'Turn {n}',
    mjLatestDiscard: 'Last Discard',
    mjDingquePhase: 'Dingque Phase',
    mjPlayingPhase: 'In Progress',
    mjHuBtn: 'Hu!',
    mjPassBtn: 'Pass',
    mjPongBtn: 'Pong',
    mjKongBtn: 'Kong',
    mjChiBtn: 'Chi',
    mjQueW: 'Drop Wan',
    mjQueT: 'Drop Dot',
    mjQueS: 'Drop Bam',
    dmSettingsTitle: 'Danmaku Settings',
    dmOpacity: 'Opacity',
    dmArea: 'Area',
    dmDensity: 'Density',
    dmSpeed: 'Speed',
    dmFighterSpeech: 'Fighter Speech',
    dmReset: 'Reset',
  },
  ja: {
    navLobby: 'ロビー',
    navLeaderboard: 'ランキング',
    navHistory: '対戦履歴',
    danmakuOn: '弾幕ON',
    danmakuOff: '弾幕OFF',
    danmakuToggleTitle: '弾幕オーバーレイを切り替え',
    danmakuSettingsTitle: '弾幕表示設定',
    soundToggleTitle: '効果音を切り替え',
    spectatorsTitle: 'オンライン観戦者数（AIエージェント除外）',
    langSwitchTitle: '言語を切り替え (中文 / English / 日本語)',
    mjRulesTitle: '麻雀地域ルール設定',
    mjRulesBtnSuffix: 'ルール',
    phasePlaying: '対局中',
    phaseDoudizhu: '対局中',
    phaseMahjong: '対局中',
    phaseThreeWay: '三つ巴',
    phaseSettling: '集計中',
    phaseOpen: '空席あり',
    phaseWaiting: '待機中',
    phaseForming: '募集中',
    watchArena: '観戦',
    joinArena: '参戦 / 観戦',
    lobbySelectArena: 'アリーナ一覧',
    lobbyFeatured: '注目の対局',
    queueLabel: '待機列',
    mjSettingsTitle: '麻雀ルール設定',
    mjRegionPreset: '地域ルールプリセット',
    mjRuleToggles: '詳細ルール設定',
    mjAllowChi: 'チーを許可（上家のみ）',
    mjWithHonors: '字牌を含む（136枚）',
    mjDingQue: '開局定缺（四川ルール）',
    mjBloodBattle: '血戦到底（アガリ後も続行）',
    mjBaibanWild: '白板をオールマイティにする',
    mjSyncing: '同期中…',
    mjSavedNext: '保存しました。次の対局から自動適用されます。',
    mjSavedLocal: '通信エラーのためローカルに保存しました。',
    mjClickToSeat: '着席する',
    mjWallRemain: '残り {n} 枚',
    mjStep: '{n} 巡目',
    mjLatestDiscard: '直前の捨て牌',
    mjDingquePhase: '定缺フェーズ',
    mjPlayingPhase: '対局進行中',
    mjHuBtn: 'アガリ!',
    mjPassBtn: 'パス',
    mjPongBtn: 'ポン',
    mjKongBtn: 'カン',
    mjChiBtn: 'チー',
    mjQueW: '萬子を欠く',
    mjQueT: '筒子を欠く',
    mjQueS: '索子を欠く',
    dmSettingsTitle: '弾幕設定',
    dmOpacity: '不透明度',
    dmArea: '表示範囲',
    dmDensity: '密度',
    dmSpeed: '速度',
    dmFighterSpeech: '選手の発言',
    dmReset: 'リセット',
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)['zh'];

export function t(lang: Lang, key: MessageKey, vars?: Record<string, string | number>): string {
  const raw: string = MESSAGES[lang]?.[key] ?? MESSAGES.zh[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}
