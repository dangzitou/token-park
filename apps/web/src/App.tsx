import { ParkSelect } from './components/ParkSelect';
import { ARENA_ORDER, isArenaViewId, useParkRoute, type ViewMode } from './useParkRoute';
import { FeaturedMatch } from './components/FeaturedMatch';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  ALL_SIDES,
  type ArenaSnapshot,
  type ArenaTimeControl,
  type AvatarId,
  type BenchSeatsEvent,
  type CommentaryEntry,
  type DanmakuMessage,
  type GlobalStats,
  type HumanDefendPromptPayload,
  type MatchPredictionSummary,
  type MatchRecord,
  type MatchReflectionEvent,
  type PlayerSlot,
  type PredictionSettlementEvent,
  type Side,
  type SpectatorProfile,
  type TurnRequestPayload,
} from '@token-park/shared';
import {
  MAHJONG_REGION_PRESETS,
  normalizeMahjongRules,
  type DoudizhuState,
  type GomokuState,
  type KofState,
  type MahjongRegion,
  type MahjongRulesConfig,
  type MahjongState,
  type TankState,
  type WerewolfState,
  type XiangqiState,
} from '@token-park/games';
import {
  GameIcon,
  IconBench,
  IconChat,
  IconClock,
  IconCoin,
  IconDanmakuOff,
  IconDanmakuOn,
  IconDanmakuSettings,
  IconEye,
  IconFlame,
  IconGitHub,
  IconLobby,
  IconQueue,
  IconScroll,
  IconSoundOff,
  IconSoundOn,
  IconSword,
  IconTrophy,
  PixelAvatar,
  PixelMeadowFooter,
  PixelParkBanner,
  PixelSignboard,
} from './components/PixelArt';
import { sfx } from './utils/sfx';
import {
  LANG_OPTIONS,
  MAHJONG_REGION_I18N,
  getHtmlLang,
  getLocalizedGameName,
  getLocalizedGameShortName,
  loadLang,
  saveLang,
  t,
  type Lang,
} from './utils/i18n';
import {
  DEFAULT_DANMAKU_PREFS,
  loadDanmakuPrefs,
  saveDanmakuPrefs,
  type DanmakuPrefs,
} from './utils/danmakuPrefs';
import { GomokuCanvas } from './components/GomokuCanvas';
import { XiangqiCanvas } from './components/XiangqiCanvas';
import { KofCanvas } from './components/KofCanvas';
import { TankCanvas } from './components/TankCanvas';
import { DoudizhuCanvas } from './components/DoudizhuCanvas';
import { WerewolfCanvas } from './components/WerewolfCanvas';
import { MahjongCanvas } from './components/MahjongCanvas';
import { MahjongSettingsPopover } from './components/MahjongSettingsPopover';
import { JoinModal, type JoinRole, type MyBenchSeatHandle } from './components/JoinModal';
import { DanmakuOverlay } from './components/DanmakuOverlay';
import { WerewolfSizeSettings } from './components/WerewolfSizeSettings';
import { DanmakuSettingsPopover } from './components/DanmakuSettingsPopover';
import { DiscussionPanel } from './components/DiscussionPanel';
import { MatchHistoryView } from './components/MatchHistoryView';
import { LeaderboardView, type LeaderboardSubTab } from './components/LeaderboardView';
import { PredictionPanel } from './components/PredictionPanel';

const SPECTATOR_TOKEN_STORAGE_KEY = 'tokenpark_spectator_token';
const VIEWER_ID_STORAGE_KEY = 'tokenpark_browser_viewer_id';

function getOrCreateBrowserViewerId(): string {
  try {
    const saved = window.localStorage.getItem(VIEWER_ID_STORAGE_KEY);
    if (saved && /^[a-zA-Z0-9_-]{8,64}$/.test(saved)) return saved;
    const fresh = `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(VIEWER_ID_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatClockMs(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatElapsedTimer(
  startedAt: number | null | undefined,
  endedAt: number | null | undefined,
  nowMs: number,
): string | null {
  if (!startedAt) return null;
  const end = endedAt ?? nowMs;
  const totalSec = Math.max(0, Math.floor((end - startedAt) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function heatLevel(tokens: number): number {
  if (tokens <= 0) return 0;
  if (tokens < 5000) return 1;
  if (tokens < 20000) return 2;
  if (tokens < 60000) return 3;
  return 4;
}

interface HumanStageControl {
  interactiveSide: Side | null;
  legalActions: string[];
  onMove: (action: string) => void;
}

function renderStageCanvas(
  arena: ArenaSnapshot,
  compact = false,
  humanControl?: HumanStageControl,
  werewolfBlindView = false,
  lang: Lang = 'zh',
) {
  if (arena.gameId === 'gomoku') {
    return (
      <GomokuCanvas
        state={arena.boardState as GomokuState}
        compact={compact}
        interactiveSide={!compact ? humanControl?.interactiveSide ?? null : null}
        legalActions={!compact ? humanControl?.legalActions ?? [] : []}
        onMove={!compact ? humanControl?.onMove : undefined}
      />
    );
  }
  if (arena.gameId === 'xiangqi') {
    return (
      <XiangqiCanvas
        state={arena.boardState as XiangqiState}
        compact={compact}
        interactiveSide={!compact ? humanControl?.interactiveSide ?? null : null}
        legalActions={!compact ? humanControl?.legalActions ?? [] : []}
        onMove={!compact ? humanControl?.onMove : undefined}
      />
    );
  }
  if (arena.gameId === 'kof') {
    return <KofCanvas state={arena.boardState as KofState} compact={compact} beatMs={arena.suggestedBeatMs} />;
  }
  if (arena.gameId === 'tank') {
    return <TankCanvas state={arena.boardState as TankState} compact={compact} beatMs={arena.suggestedBeatMs} />;
  }
  if (arena.gameId === 'doudizhu') {
    return (
      <DoudizhuCanvas
        state={arena.boardState as DoudizhuState}
        compact={compact}
        playerNames={{
          red: arena.red?.name,
          blue: arena.blue?.name,
          green: arena.green?.name,
        }}
      />
    );
  }
  if (arena.gameId === 'werewolf') {
    return (
      <WerewolfCanvas
        state={arena.boardState as WerewolfState}
        slots={arena.slots}
        events={arena.lastEvents}
        mini={compact}
        blindView={!compact && werewolfBlindView}
      />
    );
  }
  if (arena.gameId === 'mahjong') {
    return (
      <MahjongCanvas
        state={arena.boardState as MahjongState}
        compact={compact}
        lang={lang}
        playerNames={{
          red: arena.slots?.red?.name ?? arena.red?.name,
          blue: arena.slots?.blue?.name ?? arena.blue?.name,
          green: arena.slots?.green?.name ?? arena.green?.name,
          yellow: arena.slots?.yellow?.name,
        }}
        interactiveSide={!compact ? humanControl?.interactiveSide : null}
        legalActions={!compact ? humanControl?.legalActions : undefined}
        onMove={!compact ? humanControl?.onMove : undefined}
      />
    );
  }
  return null;
}

const MY_BENCH_STORAGE_KEY = 'token-park:my-bench-seats';

function loadMyBenchSeats(): MyBenchSeatHandle[] {
  try {
    const raw = window.sessionStorage.getItem(MY_BENCH_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MyBenchSeatHandle =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as MyBenchSeatHandle).gameId === 'string' &&
            typeof (item as MyBenchSeatHandle).seatId === 'string' &&
            typeof (item as MyBenchSeatHandle).controlToken === 'string',
        ),
    );
  } catch {
    return [];
  }
}

export const App: React.FC = () => {
  const { view, setView, showHistory, match: selectedMatchId, game: historyFilter, page } = useParkRoute();
  const [arenas, setArenas] = useState<Record<string, ArenaSnapshot>>({});
  const [stats, setStats] = useState<GlobalStats | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [joinModal, setJoinModal] = useState<{ gameId: string; role: JoinRole; agent?: boolean } | null>(null);
  const [clockTarget, setClockTarget] = useState<string | null>(null);
  const [myTicket, setMyTicket] = useState<{ gameId: string; ticketId: string; cancelToken?: string } | null>(null);
  const [myBenchSeats, setMyBenchSeats] = useState<MyBenchSeatHandle[]>(() => loadMyBenchSeats());
  const [soundOn, setSoundOn] = useState(true);
  const [lang, setLang] = useState<Lang>(() => loadLang());
  const handleChangeLang = useCallback((next: Lang) => {
    setLang(next);
    saveLang(next);
  }, []);
  useEffect(() => {
    document.documentElement.lang = getHtmlLang(lang);
    const descMeta = document.querySelector('meta[name="description"]');
    if (descMeta) descMeta.setAttribute('content', t(lang, 'metaDesc'));
  }, [lang]);
  const [werewolfBlindView, setWerewolfBlindView] = useState(false);
  const [danmakuPrefs, setDanmakuPrefs] = useState<DanmakuPrefs>(() => loadDanmakuPrefs());
  const [dmSettingsOpen, setDmSettingsOpen] = useState(false);
  const dmSettingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const [mjSettingsOpen, setMjSettingsOpen] = useState(false);
  const mjSettingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const [mjRulesSaving, setMjRulesSaving] = useState(false);
  const [mjRulesNotice, setMjRulesNotice] = useState<string | null>(null);
  const [mjLocalRules, setMjLocalRules] = useState<MahjongRulesConfig>(() => {
    try {
      const saved = window.localStorage.getItem('token_park_mahjong_rules');
      return saved ? normalizeMahjongRules(JSON.parse(saved)) : MAHJONG_REGION_PRESETS.guobiao.rules;
    } catch {
      return MAHJONG_REGION_PRESETS.guobiao.rules;
    }
  });
  const danmakuOn = danmakuPrefs.enabled;

  const handleUpdateDanmakuPrefs = useCallback((patch: Partial<DanmakuPrefs>) => {
    setDanmakuPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveDanmakuPrefs(next);
      return next;
    });
  }, []);

  const handleResetDanmakuPrefs = useCallback(() => {
    saveDanmakuPrefs(DEFAULT_DANMAKU_PREFS);
    setDanmakuPrefs(DEFAULT_DANMAKU_PREFS);
  }, []);

  const handleCloseDmSettings = useCallback(() => {
    setDmSettingsOpen(false);
  }, []);

  const activeMahjongRules: MahjongRulesConfig = useMemo(() => {
    const mjArena = arenas.mahjong;
    if (mjArena?.gameConfig) {
      return normalizeMahjongRules(mjArena.gameConfig);
    }
    return mjLocalRules;
  }, [arenas.mahjong, mjLocalRules]);

  const applyMahjongRules = useCallback(async (nextRules: MahjongRulesConfig) => {
    setMjLocalRules(nextRules);
    try {
      window.localStorage.setItem('token_park_mahjong_rules', JSON.stringify(nextRules));
    } catch {
      // ignore storage errors
    }
    setMjRulesSaving(true);
    setMjRulesNotice(null);
    try {
      const res = await fetch('/api/arenas/mahjong/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextRules),
      });
      if (res.ok) {
        const data = (await res.json()) as { applied?: 'immediate' | 'next_match' };
        setMjRulesNotice(
          data.applied === 'next_match'
            ? '规则已保存，当前对局结束后下局自动生效'
            : `已切换为「${MAHJONG_REGION_PRESETS[nextRules.region].name}」`,
        );
      }
    } catch {
      setMjRulesNotice('网络异常，规则已保存在本地');
    } finally {
      setMjRulesSaving(false);
    }
  }, []);

  const handleSelectMahjongRegion = useCallback(
    (region: MahjongRegion) => {
      void applyMahjongRules({ ...MAHJONG_REGION_PRESETS[region].rules });
    },
    [applyMahjongRules],
  );

  const handleToggleMahjongRule = useCallback(
    (patch: Partial<MahjongRulesConfig>) => {
      void applyMahjongRules(normalizeMahjongRules({ ...activeMahjongRules, ...patch }));
    },
    [activeMahjongRules, applyMahjongRules],
  );
  const [rightTab, setRightTab] = useState<'discussion' | 'predict' | 'stats'>('discussion');
  const [leaderboardSubTab, setLeaderboardSubTab] = useState<LeaderboardSubTab>('models');
  const [spectatorProfile, setSpectatorProfile] = useState<SpectatorProfile | null>(null);
  const spectatorTokenRef = useRef<string>('');
  const [predictionByGame, setPredictionByGame] = useState<Record<string, MatchPredictionSummary>>({});
  const [latestSettlement, setLatestSettlement] = useState<PredictionSettlementEvent | null>(null);
  const [predBusy, setPredBusy] = useState(false);
  const [predNotice, setPredNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [liveDanmaku, setLiveDanmaku] = useState<DanmakuMessage[]>([]);
  const [speakingSeats, setSpeakingSeats] = useState<Record<string, number>>({});
  const [matchHistory, setMatchHistory] = useState<MatchRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyError, setHistoryError] = useState('');
  const [historyVersion, refreshHistory] = React.useReducer(n => n + 1, 0);
  const [mobileShowDrawer, setMobileShowDrawer] = useState(false);
  const [dismissedRecapIds, setDismissedRecapIds] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [humanSession, setHumanSession] = useState<{
    gameId: string;
    ticketId: string;
    name: string;
    avatar: AvatarId;
    position: number;
    inMatch: boolean;
    side?: Side;
    confirmedOnServer?: boolean;
  } | null>(null);
  const [humanTurn, setHumanTurn] = useState<TurnRequestPayload | null>(null);
  const [humanDefendPrompt, setHumanDefendPrompt] = useState<HumanDefendPromptPayload | null>(null);
  const [humanRestDeadline, setHumanRestDeadline] = useState<number | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [humanUndoNotice, setHumanUndoNotice] = useState<string | null>(null);

  const pageSize = 20;
  useEffect(() => {
    if (view !== 'history') return;
    const controller = new AbortController();
    const { signal } = controller;
    const query = new URLSearchParams({ limit: String(pageSize), offset: String(page * pageSize) });
    if (historyFilter !== 'all') query.set('gameId', historyFilter);
    setHistoryLoading(true);
    setHistoryError('');

    async function loadPage() {
      const res = await fetch('/api/matches?' + query, { signal });
      if (!res.ok) throw new Error();
      const data: { matches: MatchRecord[]; total: number } = await res.json();
      if (signal.aborted) return;
      setMatchHistory(data.matches);
      setHistoryTotal(data.total);
    }
    loadPage().catch(() => {
      if (!signal.aborted) {
        setMatchHistory([]);
        setHistoryTotal(0);
        setHistoryError('战绩加载失败，请刷新重试');
      }
    }).finally(() => {
      if (!signal.aborted) setHistoryLoading(false);
    });
    return () => controller.abort();
  }, [view, historyFilter, page, historyVersion]);

  const showPredNotice = useCallback((kind: 'ok' | 'err', text: string) => {
    setPredNotice({ kind, text });
    window.setTimeout(() => {
      setPredNotice((cur) => (cur?.text === text ? null : cur));
    }, 4500);
  }, []);

  const syncSpectatorSession = useCallback(async () => {
    let saved = spectatorTokenRef.current;
    if (!saved) {
      try {
        saved = window.localStorage.getItem(SPECTATOR_TOKEN_STORAGE_KEY) ?? '';
      } catch {
        saved = '';
      }
    }
    try {
      const resp = await fetch('/api/spectator/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(saved ? { 'x-spectator-token': saved } : {}),
        },
        body: JSON.stringify(saved ? { token: saved } : {}),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as { profile?: SpectatorProfile };
      if (data.profile) {
        spectatorTokenRef.current = data.profile.token;
        try {
          window.localStorage.setItem(SPECTATOR_TOKEN_STORAGE_KEY, data.profile.token);
        } catch {
          // ignore storage failures
        }
        setSpectatorProfile(data.profile);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void syncSpectatorSession();
  }, [syncSpectatorSession]);

  const fetchPredictionForGame = useCallback(async (gameId: string) => {
    if (!gameId) return;
    try {
      const token = spectatorTokenRef.current;
      const resp = await fetch(`/api/arenas/${encodeURIComponent(gameId)}/prediction`, {
        headers: token ? { 'x-spectator-token': token } : undefined,
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as { summary?: MatchPredictionSummary };
      if (data.summary) {
        setPredictionByGame((prev) => ({ ...prev, [data.summary!.gameId]: data.summary! }));
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  const handlePlaceBet = useCallback(
    async (gameId: string, matchId: string, pick: string, amount: number) => {
      const token = spectatorTokenRef.current;
      if (!token) {
        await syncSpectatorSession();
      }
      const activeToken = spectatorTokenRef.current;
      if (!activeToken) {
        showPredNotice('err', '观众钱包初始化失败，请刷新重试');
        return;
      }
      setPredBusy(true);
      try {
        const resp = await fetch(`/api/arenas/${encodeURIComponent(gameId)}/prediction/bet`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-spectator-token': activeToken,
          },
          body: JSON.stringify({ matchId, pick, amount }),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          error?: string;
          profile?: SpectatorProfile;
          summary?: MatchPredictionSummary;
        };
        if (!resp.ok || !data.ok) {
          showPredNotice('err', data.error ?? '押注失败，请重试');
          return;
        }
        if (data.profile) setSpectatorProfile(data.profile);
        if (data.summary) {
          setPredictionByGame((prev) => ({ ...prev, [data.summary!.gameId]: data.summary! }));
        }
        sfx.kofGuard();
        showPredNotice('ok', `押注成功！已锁定 ${amount} 像素币，静待开奖`);
      } catch {
        showPredNotice('err', '网络异常，押注未提交');
      } finally {
        setPredBusy(false);
      }
    },
    [showPredNotice, syncSpectatorSession],
  );

  const handleClaimCheckin = useCallback(async () => {
    const activeToken = spectatorTokenRef.current;
    if (!activeToken) return;
    setPredBusy(true);
    try {
      const resp = await fetch('/api/spectator/checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-spectator-token': activeToken },
        body: JSON.stringify({ token: activeToken }),
      });
      const data = (await resp.json()) as { ok?: boolean; bonus?: number; error?: string; profile?: SpectatorProfile };
      if (data.profile) setSpectatorProfile(data.profile);
      if (!resp.ok || !data.ok) {
        showPredNotice('err', data.error ?? '今日已签到');
        return;
      }
      sfx.coin();
      showPredNotice('ok', `每日签到成功！免费领取 +${data.bonus ?? 500} 像素币`);
    } catch {
      showPredNotice('err', '签到失败，请稍后重试');
    } finally {
      setPredBusy(false);
    }
  }, [showPredNotice]);

  const handleClaimRescue = useCallback(async () => {
    const activeToken = spectatorTokenRef.current;
    if (!activeToken) return;
    setPredBusy(true);
    try {
      const resp = await fetch('/api/spectator/rescue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-spectator-token': activeToken },
        body: JSON.stringify({ token: activeToken }),
      });
      const data = (await resp.json()) as { ok?: boolean; bonus?: number; error?: string; profile?: SpectatorProfile };
      if (data.profile) setSpectatorProfile(data.profile);
      if (!resp.ok || !data.ok) {
        showPredNotice('err', data.error ?? '暂不可领取低保');
        return;
      }
      sfx.kofGuard();
      showPredNotice('ok', `像素低保到账 +${data.bonus ?? 300} 像素币，继续翻盘！`);
    } catch {
      showPredNotice('err', '领取低保失败，请重试');
    } finally {
      setPredBusy(false);
    }
  }, [showPredNotice]);

  const handleUpdateSpectatorProfile = useCallback(
    async (nickname: string, avatar: AvatarId) => {
      const activeToken = spectatorTokenRef.current;
      if (!activeToken) return;
      setPredBusy(true);
      try {
        const resp = await fetch('/api/spectator/profile', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-spectator-token': activeToken },
          body: JSON.stringify({ token: activeToken, nickname, avatar }),
        });
        const data = (await resp.json()) as { error?: string; profile?: SpectatorProfile };
        if (!resp.ok || !data.profile) {
          showPredNotice('err', data.error ?? '保存昵称失败');
          return;
        }
        setSpectatorProfile(data.profile);
        showPredNotice('ok', `名片已更新为 ${data.profile.nickname}`);
      } catch {
        showPredNotice('err', '保存名片失败，请重试');
      } finally {
        setPredBusy(false);
      }
    },
    [showPredNotice],
  );

  const handleRegisterSpectator = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      const activeToken = spectatorTokenRef.current;
      if (!activeToken) return false;
      setPredBusy(true);
      try {
        const resp = await fetch('/api/spectator/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-spectator-token': activeToken },
          body: JSON.stringify({ token: activeToken, username, password }),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          bonus?: number;
          error?: string;
          profile?: SpectatorProfile;
        };
        if (!resp.ok || !data.ok || !data.profile) {
          showPredNotice('err', data.error ?? '绑定失败，请重试');
          return false;
        }
        setSpectatorProfile(data.profile);
        sfx.coin();
        showPredNotice(
          'ok',
          data.bonus
            ? `专属账号绑定成功！已送 +${data.bonus} 像素币，换设备可随时登录`
            : '专属账号绑定成功！换设备可随时登录',
        );
        return true;
      } catch {
        showPredNotice('err', '网络异常，绑定未完成');
        return false;
      } finally {
        setPredBusy(false);
      }
    },
    [showPredNotice],
  );

  const handleLoginSpectator = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      setPredBusy(true);
      try {
        const resp = await fetch('/api/spectator/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        const data = (await resp.json()) as { ok?: boolean; error?: string; profile?: SpectatorProfile };
        if (!resp.ok || !data.ok || !data.profile) {
          showPredNotice('err', data.error ?? '账号或口令不正确');
          return false;
        }
        spectatorTokenRef.current = data.profile.token;
        try {
          window.localStorage.setItem(SPECTATOR_TOKEN_STORAGE_KEY, data.profile.token);
        } catch {
          // ignore
        }
        setSpectatorProfile(data.profile);
        sfx.coin();
        showPredNotice('ok', `欢迎回来，${data.profile.nickname}！已恢复 ${data.profile.coins} 像素币`);
        return true;
      } catch {
        showPredNotice('err', '网络异常，登录失败');
        return false;
      } finally {
        setPredBusy(false);
      }
    },
    [showPredNotice],
  );

  const handleLogoutSpectator = useCallback(async () => {
    spectatorTokenRef.current = '';
    try {
      window.localStorage.removeItem(SPECTATOR_TOKEN_STORAGE_KEY);
    } catch {
      // ignore
    }
    await syncSpectatorSession();
    showPredNotice('ok', '已退出登录并切回新游客钱包（原账号资产已安全保存）');
  }, [syncSpectatorSession, showPredNotice]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(MY_BENCH_STORAGE_KEY, JSON.stringify(myBenchSeats));
    } catch {
      // Ignore storage quota or private mode failures
    }
  }, [myBenchSeats]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const unlockAudio = () => sfx.unlock();
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    return () => window.removeEventListener('pointerdown', unlockAudio);
  }, []);

  useEffect(() => {
    const s = io(window.location.origin, {
      transports: ['websocket', 'polling'],
      auth: {
        clientKind: 'browser',
        viewerId: getOrCreateBrowserViewerId(),
      },
    });
    setSocket(s);

    s.on('overview:init', (payload: { arenas: ArenaSnapshot[]; stats: GlobalStats }) => {
      const next: Record<string, ArenaSnapshot> = {};
      const activeByGame = new Map<string, Set<string>>();
      for (const a of payload.arenas) {
        next[a.gameId] = a;
        activeByGame.set(a.gameId, new Set((a.bench ?? []).map((seat) => seat.seatId)));
      }
      setArenas(next);
      setStats(payload.stats);
      setMyBenchSeats((prev) => prev.filter((item) => activeByGame.get(item.gameId)?.has(item.seatId)));
    });

    s.on('lobby:arena_update', (snap: ArenaSnapshot) => {
      setArenas((prev) => ({ ...prev, [snap.gameId]: snap }));
    });

    s.on('arena:snapshot', (snap: ArenaSnapshot) => {
      setArenas((prev) => ({ ...prev, [snap.gameId]: snap }));
    });

    s.on('human:queued', (payload: { gameId: string; ticketId: string; position: number; name: string; avatar: AvatarId }) => {
      setHumanSession({
        gameId: payload.gameId,
        ticketId: payload.ticketId,
        name: payload.name,
        avatar: payload.avatar,
        position: payload.position,
        inMatch: false,
      });
      setHumanTurn(null);
      setHumanDefendPrompt(null);
      setHumanRestDeadline(null);
      setConfirmResign(false);
    });

    s.on('agent:match_start', (payload: { matchId: string; side: Side; opponent: string }) => {
      setHumanSession((prev) =>
        prev ? { ...prev, inMatch: true, side: payload.side, position: 0, confirmedOnServer: true } : prev,
      );
      setHumanDefendPrompt(null);
      setHumanRestDeadline(null);
      setConfirmResign(false);
    });

    s.on('agent:turn_request', (req: TurnRequestPayload) => {
      setHumanTurn(req);
      setConfirmResign(false);
      sfx.werewolfSpeech();
    });

    s.on('agent:match_end', (payload?: { winner?: string; reason?: string }) => {
      setHumanTurn(null);
      setConfirmResign(false);
      setHumanSession((prev) => {
        if (!prev) return null;
        if (prev.side && payload?.winner && payload.winner !== prev.side) {
          return null;
        }
        return { ...prev, inMatch: false };
      });
    });

    s.on('human:defend_prompt', (prompt: HumanDefendPromptPayload) => {
      setHumanTurn(null);
      setHumanRestDeadline(null);
      setHumanDefendPrompt(prompt);
    });

    s.on('human:resting', (payload: { gameId: string; matchId: string; restDeadlineAt: number }) => {
      setHumanDefendPrompt(null);
      setHumanRestDeadline(payload.restDeadlineAt);
    });

    s.on('human:left', () => {
      setHumanDefendPrompt(null);
      setHumanRestDeadline(null);
      setHumanTurn(null);
      setConfirmResign(false);
      setHumanSession(null);
    });

    s.on('disconnect', () => {
      setHumanSession(null);
      setHumanTurn(null);
      setHumanDefendPrompt(null);
      setHumanRestDeadline(null);
      setConfirmResign(false);
    });

    s.on('stats:update', (nextStats: GlobalStats) => {
      setStats(nextStats);
    });

    s.on('bench:message', (msg: DanmakuMessage) => {
      setArenas((prev) => {
        const target = prev[msg.gameId];
        if (!target) return prev;
        if (target.danmaku.some((m) => m.id === msg.id)) return prev;
        return {
          ...prev,
          [msg.gameId]: {
            ...target,
            danmaku: [...target.danmaku.slice(-79), msg],
          },
        };
      });
      setLiveDanmaku((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-39), msg]));
      setSpeakingSeats((prev) => ({ ...prev, [msg.seatId]: Date.now() + 3000 }));
    });

    s.on('bench:seats', (evt: BenchSeatsEvent) => {
      setArenas((prev) => {
        const target = prev[evt.gameId];
        if (!target) return prev;
        return {
          ...prev,
          [evt.gameId]: {
            ...target,
            bench: evt.seats,
          },
        };
      });
      const activeIds = new Set(evt.seats.map((seat) => seat.seatId));
      setMyBenchSeats((prev) => prev.filter((item) => item.gameId !== evt.gameId || activeIds.has(item.seatId)));
    });

    s.on('match:recorded', () => {
      // Keep the current replay and list stable while the viewer is watching.
      if (!location.hash.startsWith('#/match/')) refreshHistory();
    });

    s.on('match:reflection', (evt: MatchReflectionEvent) => {
      setMatchHistory((prev) =>
        prev.map((m) => {
          if (m.id !== evt.matchId) return m;
          const rest = m.reflections.filter((r) => r.side !== evt.reflection.side);
          return {
            ...m,
            reflections: [...rest, evt.reflection],
          };
        }),
      );
      setArenas((prev) => {
        const target = prev[evt.gameId];
        if (!target) return prev;
        let changed = false;
        let nextReflections = target.postMatchReflections;
        if (target.matchId === evt.matchId) {
          const rest = (target.postMatchReflections ?? []).filter((r) => r.side !== evt.reflection.side);
          nextReflections = [...rest, evt.reflection];
          changed = true;
        }
        let nextLast = target.lastMatchRecord ?? null;
        if (nextLast && nextLast.id === evt.matchId) {
          const rest = nextLast.reflections.filter((r) => r.side !== evt.reflection.side);
          nextLast = {
            ...nextLast,
            reflections: [...rest, evt.reflection],
          };
          changed = true;
        }
        if (!changed) return prev;
        return {
          ...prev,
          [evt.gameId]: {
            ...target,
            postMatchReflections: nextReflections,
            lastMatchRecord: nextLast,
          },
        };
      });
    });

    s.on('prediction:update', (summary: MatchPredictionSummary) => {
      setPredictionByGame((prev) => ({ ...prev, [summary.gameId]: summary }));
    });

    s.on('prediction:settled', (evt: PredictionSettlementEvent) => {
      setLatestSettlement(evt);
      void syncSpectatorSession();
    });

    return () => {
      s.disconnect();
    };
  }, [syncSpectatorSession]);

  useEffect(() => {
    if (!socket) return;
    if (isArenaViewId(view)) {
      socket.emit('watch:arena', view);
    } else {
      socket.emit('watch:lobby');
    }
  }, [socket, view]);

  const arenaList = useMemo(() => {
    return ARENA_ORDER.map((id) => arenas[id]).filter(Boolean);
  }, [arenas]);

  const activeArena = isArenaViewId(view) ? arenas[view] : arenaList[0];

  const isWerewolfBlindActive = Boolean(
    activeArena?.gameId === 'werewolf' && werewolfBlindView && activeArena.phase !== 'settling',
  );

  const isWerewolfNightNow = Boolean(
    activeArena?.gameId === 'werewolf' &&
      activeArena.boardState &&
      typeof activeArena.boardState === 'object' &&
      String((activeArena.boardState as { phase?: string }).phase ?? '').startsWith('night'),
  );

  const latestSpeech = useMemo(() => {
    const source = activeArena?.commentary ?? [];
    for (let i = source.length - 1; i >= 0; i--) {
      if (isWerewolfBlindActive && source[i].secret) continue;
      if (source[i].taunt) {
        return isWerewolfBlindActive ? { ...source[i], thought: undefined } : source[i];
      }
    }
    return null;
  }, [activeArena, isWerewolfBlindActive]);

  const latestSideSpeeches = useMemo(() => {
    const source = activeArena?.commentary ?? [];
    let red: CommentaryEntry | null = null;
    let blue: CommentaryEntry | null = null;
    let green: CommentaryEntry | null = null;
    let system: CommentaryEntry | null = null;
    for (let i = source.length - 1; i >= 0; i--) {
      const c = source[i];
      if (!c.taunt) continue;
      if (c.side === 'red' && !red) red = c;
      else if (c.side === 'blue' && !blue) blue = c;
      else if (c.side === 'green' && !green) green = c;
      else if (c.side === 'system' && !system) system = c;
      if (red && blue && green && system) break;
    }
    return { red, blue, green, system };
  }, [activeArena]);

  const getArenaSlots = (a: ArenaSnapshot): Partial<Record<Side, PlayerSlot | null>> =>
    a.slots ?? {
      red: a.red,
      blue: a.blue,
      ...(a.maxPlayers >= 3 ? { green: a.green ?? null } : {}),
    };

  const seatedCount = (a: ArenaSnapshot) =>
    Object.values(getArenaSlots(a)).filter((s): s is PlayerSlot => Boolean(s)).length;

  const getArenaTableSize = (a: ArenaSnapshot): number => {
    if (a.tableSize && a.tableSize > 0) return a.tableSize;
    if (a.gameId === 'werewolf') {
      const boardSides = (a.boardState as { activeSides?: Side[] } | null)?.activeSides;
      if (Array.isArray(boardSides) && boardSides.length > 0) return boardSides.length;
      return a.minPlayers ?? 6;
    }
    return a.maxPlayers;
  };

  const phaseLabel = (a: ArenaSnapshot) => {
    if (a.phase === 'playing') {
      if (a.gameId === 'doudizhu') return t(lang, 'phaseDoudizhu');
      if (a.gameId === 'mahjong') return t(lang, 'phaseMahjong');
      if (a.gameId === 'werewolf') return t(lang, 'phaseWerewolfLive', { n: getArenaTableSize(a) });
      return a.maxPlayers >= 3 && a.green ? t(lang, 'phaseThreeWay') : t(lang, 'phasePlaying');
    }
    if (a.phase === 'settling') return t(lang, 'phaseSettling');
    const n = seatedCount(a);
    const req = a.tableSize && a.gameId === 'werewolf' ? a.tableSize : a.minPlayers ?? a.maxPlayers;
    if (a.fixedTable) return `${n}/${req} ${t(lang, 'phaseForming')}`;
    return n === 0 ? t(lang, 'phaseOpen') : `${n}/${req} ${t(lang, 'phaseWaiting')}`;
  };
  const topPlayer = stats?.leaderboard[0] ?? null;
  const live = arenaList.find(a => a.phase === 'playing');
  const isArenaView = isArenaViewId(view);

  const gameNamesMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of arenaList) map[a.gameId] = a.shortName;
    return map;
  }, [arenaList]);

  const predictionTargetArena = useMemo(() => {
    if (isArenaView && activeArena) return activeArena;
    return arenaList.find((a) => a.phase === 'playing' && a.matchId) ?? arenaList[0] ?? null;
  }, [isArenaView, activeArena, arenaList]);

  useEffect(() => {
    if (!predictionTargetArena?.gameId) return;
    void fetchPredictionForGame(predictionTargetArena.gameId);
  }, [predictionTargetArena?.gameId, predictionTargetArena?.matchId, predictionTargetArena?.phase, fetchPredictionForGame]);

  const activePredictionSummary = predictionTargetArena
    ? predictionByGame[predictionTargetArena.gameId] ?? null
    : null;

  const hasOpenBetOpportunity = useMemo(() => {
    if (!activePredictionSummary || activePredictionSummary.status !== 'open') return false;
    if (!spectatorProfile) return true;
    return !spectatorProfile.recentBets.some((b) => b.matchId === activePredictionSummary.matchId);
  }, [activePredictionSummary, spectatorProfile]);

  const discussionMessages = useMemo(() => {
    if (isArenaView && activeArena) {
      return (activeArena.danmaku ?? []).filter((m) => m.driverType !== 'fighter');
    }
    return arenaList
      .flatMap((a) => a.danmaku ?? [])
      .filter((m) => m.driverType !== 'fighter')
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-80);
  }, [isArenaView, activeArena, arenaList]);

  const fighterChatEntries = useMemo(() => {
    const source = activeArena?.commentary ?? [];
    return source
      .filter((c) => {
        if (c.side === 'system') return false;
        if (isWerewolfBlindActive && c.secret) return false;
        return Boolean(c.taunt || (!isWerewolfBlindActive && c.thought));
      })
      .map((c) => (isWerewolfBlindActive ? { ...c, thought: undefined } : c));
  }, [activeArena, isWerewolfBlindActive]);

  const fighterChatRef = useRef<HTMLDivElement | null>(null);
  const lastFighterChatId = fighterChatEntries[fighterChatEntries.length - 1]?.id ?? '';
  useEffect(() => {
    const el = fighterChatRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lastFighterChatId, activeArena?.gameId, view]);

  const discussionSeats = useMemo(() => {
    if (isArenaView && activeArena) {
      return activeArena.bench ?? [];
    }
    return arenaList.flatMap((a) => a.bench ?? []);
  }, [isArenaView, activeArena, arenaList]);

  const myBenchTokenBySeatId = useMemo(() => {
    const map = new Map<string, MyBenchSeatHandle>();
    for (const h of myBenchSeats) map.set(h.seatId, h);
    return map;
  }, [myBenchSeats]);

  const handleLeaveQueue = async () => {
    if (!myTicket) return;
    await fetch(`/api/arenas/${myTicket.gameId}/queue/${myTicket.ticketId}`, {
      method: 'DELETE',
      headers: myTicket.cancelToken ? { 'x-queue-token': myTicket.cancelToken } : undefined,
    });
    setMyTicket(null);
  };

  const handleLeaveBench = async (handle: MyBenchSeatHandle) => {
    try {
      const resp = await fetch(`/api/arenas/${handle.gameId}/bench/${handle.seatId}`, {
        method: 'DELETE',
        headers: { 'x-bench-token': handle.controlToken },
      });
      if (resp.ok || resp.status === 404) {
        setMyBenchSeats((prev) => prev.filter((item) => item.seatId !== handle.seatId));
      }
    } catch {
      // Keep handle so user can retry dismissing their BYOK bench agent
    }
  };

  const handleUpdateClock = async (gameId: string, patch: Partial<ArenaTimeControl>) => {
    await fetch(`/api/arenas/${gameId}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  };

  // Sync human queue position and auto-clear stale human session when no longer queued or seated
  useEffect(() => {
    if (!humanSession) return;
    const snap = arenas[humanSession.gameId];
    if (!snap) return;
    const queueIdx = snap.queue.findIndex((q) => q.ticketId === humanSession.ticketId);
    const seatedSide: Side | null =
      snap.red?.driverType === 'human' && snap.red.name === humanSession.name
        ? 'red'
        : snap.blue?.driverType === 'human' && snap.blue.name === humanSession.name
          ? 'blue'
          : null;
    if (queueIdx >= 0) {
      if (!humanSession.confirmedOnServer || humanSession.position !== queueIdx + 1 || humanSession.inMatch) {
        setHumanSession((prev) =>
          prev ? { ...prev, position: queueIdx + 1, inMatch: false, confirmedOnServer: true } : prev,
        );
      }
      return;
    }
    if (seatedSide) {
      if (!humanSession.confirmedOnServer || humanSession.position !== 0 || humanSession.side !== seatedSide) {
        setHumanSession((prev) =>
          prev ? { ...prev, position: 0, side: seatedSide, confirmedOnServer: true } : prev,
        );
      }
      return;
    }
    if (humanSession.confirmedOnServer && !humanDefendPrompt && !humanRestDeadline) {
      setHumanSession(null);
      setHumanTurn(null);
    }
  }, [arenas, humanSession, humanDefendPrompt, humanRestDeadline]);

  const handleJoinHuman = useCallback(
    async (input: { gameId: string; name: string; avatar: AvatarId }): Promise<{ ok: boolean; error?: string }> => {
      if (!socket) return { ok: false, error: '连接尚未建立，请稍后重试' };
      return new Promise((resolve) => {
        socket.emit('human:join_queue', input, (ack: { ok?: boolean; error?: string; gameId?: string }) => {
          if (ack?.ok) {
            setView(input.gameId as ViewMode);
            resolve({ ok: true });
          } else {
            resolve({ ok: false, error: ack?.error || '入队失败' });
          }
        });
      });
    },
    [socket],
  );

  const handleHumanMove = useCallback(
    (action: string) => {
      if (!socket || !humanTurn) return;
      const curTurn = humanTurn;
      setHumanTurn(null);
      socket.emit(
        'human:move',
        { matchId: curTurn.matchId, turn: curTurn.turn, action },
        (ack: { ok?: boolean }) => {
          if (!ack?.ok) {
            setHumanTurn(curTurn);
          }
        },
      );
    },
    [socket, humanTurn],
  );

  const handleHumanLeaveQueue = useCallback(() => {
    if (!socket) return;
    socket.emit('human:leave_queue', () => {
      setHumanSession(null);
      setHumanTurn(null);
      setHumanDefendPrompt(null);
      setHumanRestDeadline(null);
      setConfirmResign(false);
    });
  }, [socket]);

  const handleHumanResign = useCallback(() => {
    if (!socket) return;
    socket.emit('human:resign', () => {
      setConfirmResign(false);
      setHumanTurn(null);
    });
  }, [socket]);

  const handleHumanUndo = useCallback(() => {
    if (!socket) return;
    socket.emit('human:undo', (ack?: { ok?: boolean; error?: string; remaining?: number }) => {
      if (ack?.ok) {
        setConfirmResign(false);
        setHumanUndoNotice(`悔棋成功！本局剩余 ${ack.remaining ?? 0}/3 次`);
        window.setTimeout(() => setHumanUndoNotice(null), 3000);
      } else {
        setHumanUndoNotice(ack?.error || '当前无法悔棋');
        window.setTimeout(() => setHumanUndoNotice(null), 3000);
      }
    });
  }, [socket]);

  const handleHumanDefendDecision = useCallback(
    (decision: 'continue_now' | 'rest' | 'leave') => {
      if (!socket) return;
      socket.emit('human:defend_decision', { decision }, () => {
        if (decision === 'leave') {
          setHumanDefendPrompt(null);
          setHumanRestDeadline(null);
          setHumanSession(null);
        } else if (decision === 'continue_now') {
          setHumanDefendPrompt(null);
          setHumanRestDeadline(null);
        }
      });
    },
    [socket],
  );

  return (
    <div className="park-shell">
      <header className="park-banner">
        <PixelParkBanner />
        <PixelSignboard />
      </header>

      <nav className="park-nav">
        <div className="nav-tabs-wrap">
          <div className="nav-tabs">
            <button type="button" className={`px-tab ${view === 'lobby' ? 'active' : ''}`} onClick={() => setView('lobby')}>
              <IconLobby size={15} />
              <span>{t(lang, 'navLobby')}</span>
            </button>
            <ParkSelect variant="arena" label={t(lang, 'lobbySelectArena')} placeholder={t(lang, 'lobbySelectArena')}
              value={isArenaView ? view : ''} onChange={next => setView(next as ViewMode)}
              options={arenaList.map(a => ({
                value: a.gameId, label: getLocalizedGameShortName(a.gameId, lang, a.shortName), icon: <GameIcon gameId={a.gameId} size={16} />,
              }))}
            />
            {arenaList.map((a) => (
              <button
                key={a.gameId}
                type="button"
                className={`px-tab arena-tab ${view === a.gameId ? 'active' : ''}`}
                onClick={() => setView(a.gameId as ViewMode)}
              >
                <GameIcon gameId={a.gameId} size={15} />
                <span>{getLocalizedGameShortName(a.gameId, lang, a.shortName)}</span>
              </button>
            ))}
            <button
              type="button"
              className={`px-tab ${view === 'leaderboard' ? 'active' : ''}`}
              onClick={() => setView('leaderboard')}
            >
              <IconTrophy size={15} />
              <span>{t(lang, 'navLeaderboard')}</span>
            </button>
            <button
              type="button"
              className={`px-tab ${view === 'history' ? 'active' : ''}`}
              onClick={() => {
                showHistory();
              }}
            >
              <IconScroll size={15} />
              <span>{t(lang, 'navHistory')}</span>
            </button>
          </div>
        </div>

        <div className="nav-meta">
          <div className="lang-switch-group" role="group" aria-label={t(lang, 'langSwitchTitle')} title={t(lang, 'langSwitchTitle')}>
            {LANG_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                className={`lang-switch-btn ${lang === opt.code ? 'active' : ''}`}
                aria-pressed={lang === opt.code}
                onClick={() => handleChangeLang(opt.code)}
              >
                {opt.short}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`px-stat-pill ${danmakuOn ? 'danmaku-on' : ''}`}
            style={{ cursor: 'pointer' }}
            title={t(lang, 'danmakuToggleTitle')}
            aria-label={t(lang, 'danmakuToggleTitle')}
            onClick={() => handleUpdateDanmakuPrefs({ enabled: !danmakuOn })}
          >
            {danmakuOn ? <IconDanmakuOn size={14} /> : <IconDanmakuOff size={14} />}
            <span>{danmakuOn ? t(lang, 'danmakuOn') : t(lang, 'danmakuOff')}</span>
          </button>
          {view === 'mahjong' && (
            <button
              ref={mjSettingsBtnRef}
              type="button"
              className={`px-stat-pill dm-settings-trigger ${mjSettingsOpen ? 'active' : ''}`}
              title={t(lang, 'mjRulesTitle')}
              aria-label={t(lang, 'mjRulesTitle')}
              aria-expanded={mjSettingsOpen}
              onClick={() => {
                setDmSettingsOpen(false);
                setMjSettingsOpen((v) => !v);
              }}
            >
              <IconDanmakuSettings size={14} />
              <span>{MAHJONG_REGION_I18N[activeMahjongRules.region][lang].shortName}</span>
            </button>
          )}
          <button
            ref={dmSettingsBtnRef}
            type="button"
            className={`px-stat-pill dm-settings-trigger ${dmSettingsOpen ? 'active' : ''}`}
            title={t(lang, 'danmakuSettingsTitle')}
            aria-label={t(lang, 'danmakuSettingsTitle')}
            aria-expanded={dmSettingsOpen}
            onClick={() => {
              setMjSettingsOpen(false);
              setDmSettingsOpen((v) => !v);
            }}
          >
            <IconDanmakuSettings size={14} />
          </button>
          <button
            type="button"
            className="px-stat-pill"
            style={{ cursor: 'pointer' }}
            title={t(lang, 'soundToggleTitle')}
            aria-label={t(lang, 'soundToggleTitle')}
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              sfx.setEnabled(next);
              if (next) sfx.kofGuard();
            }}
          >
            {soundOn ? <IconSoundOn size={14} /> : <IconSoundOff size={14} />}
          </button>
          <div className="px-stat-pill gold">
            <IconCoin size={14} />
            <span>{formatTokens(stats?.totalTokens ?? 0)}</span>
          </div>
          <div className="px-stat-pill" title={t(lang, 'spectatorsTitle')}>
            <IconEye size={14} />
            <span>{stats?.onlineSpectators ?? 0}</span>
          </div>
          <a
            href="https://github.com/dangzitou/token-park"
            target="_blank"
            rel="noopener noreferrer"
            className="px-stat-pill github-pill"
            title="在 GitHub 上查看 TokenPark 开源仓库 / Star & PR"
            aria-label="TokenPark GitHub 开源仓库"
          >
            <IconGitHub size={14} />
            <span className="github-pill-label">GitHub</span>
          </a>
          <button
            type="button"
            className="px-btn sm mobile-join-btn"
            onClick={() => setJoinModal({ gameId: activeArena?.gameId ?? 'gomoku', role: 'battle' })}
          >
            <IconSword size={13} />
            <span>报名参赛</span>
          </button>
        </div>
      </nav>

      {arenaList.some((a) => a.draining) && (
        <div className="drain-notice-bar" role="status">
          系统即将平滑更新：当前正在进行的对局将正常打完，结束后自动切换新版本（暂不开新局）
        </div>
      )}

      <main className={`park-body view-${view}`}>
        {/* Left Sidebar: Arenas or Active Arena Queue */}
        <aside className={`px-panel park-left ${!isArenaView ? 'hide-on-mobile' : ''}`}>
          {view === 'lobby' || view === 'leaderboard' || view === 'history' ? (
            <>
              <div className="px-section-head">
                <span className="px-section-title">
                  <IconLobby size={15} />
                  <span>擂台列表</span>
                </span>
                <span>{arenaList.length}</span>
              </div>
              <div className="queue-list">
                {arenaList.map((a) => (
                  <div
                    key={a.gameId}
                    className={`queue-row ${activeArena?.gameId === a.gameId && view !== 'lobby' ? 'active' : ''}`}
                    onClick={() => setView(a.gameId as ViewMode)}
                  >
                    <GameIcon gameId={a.gameId} size={22} />
                    <div className="queue-row-info">
                      <div className="queue-row-name">{a.shortName}</div>
                      <div className="queue-row-meta">
                        {seatedCount(a) > 0
                          ? a.maxPlayers > 3
                            ? `已落座 ${seatedCount(a)}/${getArenaTableSize(a)} 人`
                            : a.maxPlayers >= 3
                              ? `${a.red?.name ?? '空'} / ${a.blue?.name ?? '空'} / ${a.green?.name ?? '空'}`
                              : `${a.red?.name ?? '空位'} vs ${a.blue?.name ?? '空位'}`
                          : '等待玩家'}
                      </div>
                    </div>
                    <div className="slot-badges">
                      {(a.bench?.length ?? 0) > 0 && (
                        <span className="slot-index bench" title={`备战席 ${a.bench.length} 位 Agent`}>
                          席{a.bench.length}
                        </span>
                      )}
                      <span className="slot-index" title={`候场队列 ${a.queue.length}`}>
                        {a.queue.length}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="sidebar-split-block">
                <div className="px-section-head">
                  <span className="px-section-title">
                    <IconQueue size={15} />
                    <span>候场队列</span>
                  </span>
                  <span>{activeArena?.queue.length ?? 0}</span>
                </div>
                <div className="queue-list">
                  {activeArena && activeArena.queue.length > 0 ? (
                    activeArena.queue.map((q, idx) => (
                      <div key={q.ticketId} className="queue-row">
                        <span className="slot-index">{idx + 1}</span>
                        <PixelAvatar avatar={q.avatar} size={24} />
                        <div className="queue-row-info">
                          <div className="queue-row-name">
                            {q.name}
                            {q.driverType === 'human' && (
                              <span
                                style={{
                                  marginLeft: 5,
                                  fontSize: 9,
                                  padding: '1px 4px',
                                  background: '#ffe688',
                                  border: '1px solid #243628',
                                  color: '#243628',
                                  fontWeight: 700,
                                }}
                              >
                                优先
                              </span>
                            )}
                            {q.llmVerified && (
                              <span
                                title="已通过推理核验，符合规则的对局可计入大模型天梯榜"
                                style={{
                                  marginLeft: 5,
                                  fontSize: 9,
                                  padding: '1px 4px',
                                  background: '#d3ecd2',
                                  border: '1px solid #243628',
                                  color: '#1d5726',
                                  fontWeight: 700,
                                }}
                              >
                                真LLM
                              </span>
                            )}
                          </div>
                          <div className="queue-row-meta">{q.modelLabel}</div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="px-card" style={{ textAlign: 'center', fontSize: 11, color: '#485e4c' }}>
                      空位待挑战
                    </div>
                  )}
                </div>
              </div>

              <div className="sidebar-split-block sidebar-chat-block">
                <div className="px-section-head">
                  <span className="px-section-title">
                    <IconChat size={15} />
                    <span>对局对话</span>
                  </span>
                  <span>{fighterChatEntries.length}</span>
                </div>
                <div ref={fighterChatRef} className="fighter-chat-list">
                  {fighterChatEntries.length > 0 ? (
                    fighterChatEntries.map((c) => {
                      const wwSeatIdx =
                        activeArena?.gameId === 'werewolf' && c.side !== 'system'
                          ? ALL_SIDES.indexOf(c.side)
                          : -1;
                      const speakerLabel = wwSeatIdx >= 0 ? `${wwSeatIdx + 1}号 ${c.speaker}` : c.speaker;
                      return (
                        <div key={c.id} className={`fighter-chat-item side-${c.side}`}>
                          <div className="fighter-chat-head">
                            <PixelAvatar avatar={c.avatar} size={18} />
                            <span className="fighter-chat-speaker" title={speakerLabel}>{speakerLabel}</span>
                            <span className="fighter-chat-turn">R{c.turn}</span>
                          </div>
                          {c.taunt && <div className="fighter-chat-msg">{c.taunt}</div>}
                          {c.thought && <div className="fighter-chat-thought">{c.thought}</div>}
                        </div>
                      );
                    })
                  ) : (
                    <div className="px-card" style={{ textAlign: 'center', fontSize: 11, color: '#485e4c', lineHeight: 1.5 }}>
                      开战后将在此实时显示场上对手聊天与喊话
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {myTicket && (
              <button type="button" className="px-btn subtle full sm" onClick={handleLeaveQueue}>
                退出当前排队
              </button>
            )}
            <button
              type="button"
              className="px-btn full"
              onClick={() => setJoinModal({ gameId: activeArena?.gameId ?? 'gomoku', role: 'battle' })}
            >
              <IconSword size={16} />
              <span>报名参赛</span>
            </button>
          </div>
        </aside>

        {/* Center Main Stage */}
        <section className="px-panel park-stage">
          {view === 'lobby' && (
            <>
              <div className="px-section-head">
                <span className="px-section-title">
                  <IconFlame size={15} />
                  <span>看 AI 对战，也能亲自上场</span>
                </span>
                <button className="px-btn green sm" onClick={() => setJoinModal({ gameId: 'gomoku', role: 'battle', agent: true })}>接入 Agent</button>
              </div>
              <div className="lobby-stage-wrap">
                <FeaturedMatch live={live} liveCanvas={live && renderStageCanvas(live, true, undefined, false, lang)}
                  total={stats?.totalMatches ?? 0}
                  lang={lang}
                  watch={id => live ? setView(live.gameId as ViewMode) : showHistory(id)}
                />
                <div className="arena-heading">
                  <strong>全部擂台</strong>
                  <button onClick={() => showHistory()}>历史对局 {stats?.totalMatches ?? 0} 场 ›</button>
                </div>
                <div className="lobby-grid">
                  {arenaList.map(a => {
                    const human = a.gameId === 'gomoku' || a.gameId === 'xiangqi';
                    const playing = a.phase === 'playing';
                    const players = Object.values(getArenaSlots(a)).filter((p): p is PlayerSlot => Boolean(p));
                    return <article key={a.gameId} className="lobby-arena-card">
                      <button className="arena-open" onClick={() => setView(a.gameId as ViewMode)}>
                        <span className="lobby-thumb">{renderStageCanvas(a, true, undefined, false, lang)}</span>
                        <span className="lobby-top">
                          <span className="lobby-title"><GameIcon gameId={a.gameId} size={16} />{getLocalizedGameName(a.gameId, lang, a.shortName)}</span>
                          <span className={`phase-badge ${playing ? 'live' : ''}`}>{playing ? t(lang, 'watchArena') : phaseLabel(a)}</span>
                        </span>
                        <span className="arena-players">{players.length ? players.map(p => p.name).join(' vs ')
                          : human ? '真人 / Agent 参赛' : a.gameId === 'werewolf' ? '6 / 9 / 12 位 Agent' : 'Agent 对战'}</span>
                      </button>
                      <div className="lobby-footer">
                        <button className="px-btn subtle sm" onClick={() => showHistory(null, a.gameId)}>
                          {t(lang, 'navHistory')}
                        </button>
                        <button className="px-btn sm" onClick={() => setJoinModal({ gameId: a.gameId, role: 'battle' })}>
                          {t(lang, 'joinArena')}
                        </button>
                      </div>
                    </article>;
                  })}
                </div>
                <DanmakuOverlay
                  liveStream={liveDanmaku}
                  recentMessages={discussionMessages}
                  enabled={danmakuOn}
                  gameNames={gameNamesMap}
                  prefs={danmakuPrefs}
                />
              </div>
            </>
          )}

          {view === 'leaderboard' && (
            <LeaderboardView
              initialSubTab={leaderboardSubTab}
              onSubTabChange={setLeaderboardSubTab}
              totalMatches={stats?.totalMatches ?? 0}
              players={stats?.leaderboard ?? []}
              predictors={stats?.predictorLeaderboard ?? []}
              spectatorProfile={spectatorProfile}
              gameList={arenaList.map((a) => ({ gameId: a.gameId, shortName: a.shortName }))}
              lang={lang}
              onClaimCheckin={() => void handleClaimCheckin()}
              onJumpToPredict={() => {
                const live = arenaList.find((a) => a.phase === 'playing');
                if (live) setView(live.gameId as ViewMode);
                else setView('lobby');
                setRightTab('predict');
                setMobileShowDrawer(true);
              }}
            />
          )}

          {view === 'history' && (
            <MatchHistoryView
              matches={matchHistory}
              loading={historyLoading}
              gameFilter={historyFilter}
              selectedMatchId={selectedMatchId}
              gameNames={gameNamesMap}
              lang={lang}
              total={historyTotal}
              error={historyError}
              page={page}
              pageSize={pageSize}
              onPage={n => showHistory(null, historyFilter, n)}
              onChangeFilter={gid => showHistory(null, gid)}
              onSelectMatch={mid => showHistory(mid, historyFilter, page)}
              onRefresh={refreshHistory}
            />
          )}

          {isArenaView && activeArena && (
            <>
              {activeArena.gameId === 'mahjong' ? (() => {
                const mjPreset = MAHJONG_REGION_I18N[activeMahjongRules.region][lang];
                const mjWinds = lang === 'en' ? ['E', 'S', 'W', 'N'] : ['东', '南', '西', '北'];
                return (
                  <div className="werewolf-roster-bar">
                    <div className="werewolf-seats-grid tier-4">
                      {ALL_SIDES.slice(0, 4).map((s, idx) => {
                        const sl = getArenaSlots(activeArena)[s];
                        const isTurn = activeArena.phase === 'playing' && activeArena.activeSide === s;
                        return (
                          <div
                            key={s}
                            className={`ww-seat-chip ${s} ${isTurn ? 'turn-active' : ''} ${sl ? '' : 'empty'}`}
                            onClick={() => !sl && setJoinModal({ gameId: activeArena.gameId, role: 'battle' })}
                          >
                            <span className="ww-seat-num">{mjWinds[idx]}</span>
                            {sl ? (
                              <>
                                <PixelAvatar avatar={sl.avatar} size={18} />
                                <span className="ww-seat-name">{sl.name}</span>
                              </>
                            ) : (
                              <span className="ww-seat-empty">{t(lang, 'mjClickToSeat')}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      className="vs-center ww-clock-btn"
                      style={{ cursor: 'pointer', fontFamily: 'inherit' }}
                      title={t(lang, 'mjRulesTitle')}
                      onClick={() => setMjSettingsOpen((v) => !v)}
                    >
                      <span>{mjPreset.shortName} · {t(lang, 'mjRulesBtnSuffix')}</span>
                    </button>
                  </div>
                );
              })() : activeArena.maxPlayers > 3 ? (() => {
                const wwTableSize = getArenaTableSize(activeArena);
                const tierBadge =
                  activeArena.fixedTable ? `已锁定 ${wwTableSize} 人局` :
                  wwTableSize >= 12
                    ? '12人标准大局（预女猎守·屠边）'
                    : wwTableSize >= 9
                      ? '9人标准局（预女猎·屠边）'
                      : activeArena.phase === 'waiting' ? '自动匹配 · 满 6 人组局' : '6人经典局';
                return (
                <>
                <div className="werewolf-roster-bar">
                  <div className={`werewolf-seats-grid tier-${wwTableSize}`}>
                    {ALL_SIDES.slice(0, wwTableSize).map((s, idx) => {
                      const sl = getArenaSlots(activeArena)[s];
                      const isTurn =
                        activeArena.phase === 'playing' &&
                        activeArena.activeSide === s &&
                        !(isWerewolfBlindActive && isWerewolfNightNow);
                      return (
                        <div
                          key={s}
                          className={`ww-seat-chip ${s} ${isTurn ? 'turn-active' : ''} ${sl ? '' : 'empty'}`}
                          onClick={() => !sl && setJoinModal({ gameId: activeArena.gameId, role: 'battle' })}
                        >
                          <span className="ww-seat-num">{idx + 1}号</span>
                          {sl ? (
                            <>
                              <PixelAvatar avatar={sl.avatar} size={18} />
                              <span className="ww-seat-name">{sl.name}</span>
                            </>
                          ) : (
                            <span className="ww-seat-empty">点击入座</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="vs-center ww-clock-btn"
                    style={{ cursor: 'pointer', fontFamily: 'inherit' }}
                    title="点击设置狼人杀开局人数与局时"
                    onClick={() => setClockTarget(activeArena.gameId)}
                  >
                    <span>
                      {activeArena.phase === 'playing' && activeArena.turnDeadline
                        ? `R${activeArena.turn} · ${Math.max(0, Math.ceil((activeArena.turnDeadline - nowMs) / 1000))}s`
                        : `${seatedCount(activeArena)}/${wwTableSize} · 设置`}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <IconClock size={10} />
                      <span>
                        {formatElapsedTimer(activeArena.matchStartedAt, activeArena.matchEndedAt, nowMs)
                          ? `已玩 ${formatElapsedTimer(activeArena.matchStartedAt, activeArena.matchEndedAt, nowMs)}`
                          : `${Math.round((activeArena.timeControl?.initialTimeSec ?? 600) / 60)}分+${activeArena.timeControl?.incrementSec ?? 25}s`}
                      </span>
                    </span>
                  </button>
                </div>
                {activeArena.gameId === 'werewolf' && (
                  <div className="ww-pov-bar">
                    <span className="ww-pov-hint">
                      <strong className="ww-tier-tag">{tierBadge}</strong>
                      {' · '}
                      {werewolfBlindView
                        ? '闭眼推理中：已隐藏底牌、狼队密聊、验人结果与内心思考（终局自动亮牌）'
                        : '上帝视角：实时公开全部身份底牌、狼队密聊与选手内心推理'}
                    </span>
                    <div className="ww-pov-toggle">
                      <button
                        type="button"
                        className={`ww-pov-btn ${!werewolfBlindView ? 'active' : ''}`}
                        onClick={() => setWerewolfBlindView(false)}
                      >
                        上帝视角
                      </button>
                      <button
                        type="button"
                        className={`ww-pov-btn ${werewolfBlindView ? 'active blind' : ''}`}
                        onClick={() => setWerewolfBlindView(true)}
                      >
                        闭眼推理
                      </button>
                    </div>
                  </div>
                )}
                </>
                );
              })() : (
              <div className="versus-bar">
                {activeArena.red ? (
                  <div
                    className={`fighter-pill red ${
                      activeArena.activeSide === 'red' || activeArena.activeSide === 'both' ? 'turn-active' : ''
                    }`}
                  >
                    <PixelAvatar avatar={activeArena.red.avatar} size={32} />
                    <div className="fighter-text">
                      <div className="fighter-name">{activeArena.red.name}</div>
                      <div className="fighter-sub">
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {activeArena.red.modelLabel}
                        </span>
                        {activeArena.turnMode === 'alternating' && (
                          (() => {
                            const baseClock =
                              activeArena.red.clockMs ??
                              activeArena.red.overtimeBankMs ??
                              (activeArena.timeControl?.initialTimeSec ?? 600) * 1000;
                            const liveClock =
                              activeArena.phase === 'playing' &&
                              activeArena.activeSide === 'red' &&
                              activeArena.turnStartedAt
                                ? Math.max(0, baseClock - Math.max(0, nowMs - activeArena.turnStartedAt))
                                : baseClock;
                            return (
                              <span
                                style={{
                                  color: liveClock < 60_000 ? '#c9473d' : '#243628',
                                  fontWeight: 700,
                                  flexShrink: 0,
                                  background: liveClock < 60_000 ? '#fde3df' : '#f1e7cb',
                                  border: '1px solid #243628',
                                  padding: '0 4px',
                                }}
                              >
                                {formatClockMs(liveClock)}
                              </span>
                            );
                          })()
                        )}
                        {typeof activeArena.red.undosRemaining === 'number' && (
                          <span
                            title="本局剩余悔棋次数（人与 AI 同权）"
                            style={{
                              color: activeArena.red.undosRemaining > 0 ? '#485e4c' : '#9c8e78',
                              fontWeight: 700,
                              flexShrink: 0,
                              fontSize: 10,
                            }}
                          >
                            悔{activeArena.red.undosRemaining}/{activeArena.red.maxUndos ?? 3}
                          </span>
                        )}
                        {activeArena.turnMode === 'alternating' && activeArena.red.strikes > 0 && (
                          <span style={{ color: '#c9473d', fontWeight: 700, flexShrink: 0 }}>
                            罚{activeArena.red.strikes}/{activeArena.timeControl?.maxStrikes ?? 3}
                          </span>
                        )}
                        {activeArena.red.streak > 0 && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: '#c9473d', fontWeight: 700, flexShrink: 0 }}>
                            <IconFlame size={12} />
                            {activeArena.red.streak}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    className="fighter-pill red"
                    style={{ borderStyle: 'dashed', cursor: 'pointer', opacity: 0.82 }}
                    onClick={() => setJoinModal({ gameId: activeArena.gameId, role: 'battle' })}
                  >
                    <div className="fighter-text">
                      <div className="fighter-name" style={{ color: '#8a5a55' }}>红方空位</div>
                      <div className="fighter-sub">点击上台</div>
                    </div>
                  </div>
                )}

                {activeArena.turnMode === 'alternating' ? (
                  <button
                    type="button"
                    className="vs-center"
                    style={{ cursor: 'pointer', fontFamily: 'inherit' }}
                    title="点击设置包干局时、每步加秒与单步防断联上限"
                    onClick={() => setClockTarget(activeArena.gameId)}
                  >
                    <span>
                      {activeArena.phase === 'playing' && activeArena.turnDeadline
                        ? `R${activeArena.turn} · 步余 ${Math.max(0, Math.ceil((activeArena.turnDeadline - nowMs) / 1000))}s`
                        : activeArena.phase === 'waiting'
                          ? `${seatedCount(activeArena)}/${activeArena.maxPlayers} 待开战`
                          : `R${activeArena.turn}`}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <IconClock size={11} />
                      <span>
                        {(() => {
                          const elapsed = formatElapsedTimer(
                            activeArena.matchStartedAt,
                            activeArena.matchEndedAt,
                            nowMs,
                          );
                          const rule = `${Math.round((activeArena.timeControl?.initialTimeSec ?? 600) / 60)}分+${activeArena.timeControl?.incrementSec ?? 30}s`;
                          return elapsed ? `已玩 ${elapsed} · ${rule}` : rule;
                        })()}
                      </span>
                    </span>
                  </button>
                ) : (
                  <div className="vs-center">
                    <span>
                      {activeArena.phase === 'waiting'
                        ? `${seatedCount(activeArena)}/${activeArena.maxPlayers}`
                        : `R${activeArena.turn}`}
                    </span>
                    <span>
                      {formatElapsedTimer(activeArena.matchStartedAt, activeArena.matchEndedAt, nowMs)
                        ? `已玩 ${formatElapsedTimer(activeArena.matchStartedAt, activeArena.matchEndedAt, nowMs)}`
                        : formatTokens(activeArena.matchTokens)}
                    </span>
                  </div>
                )}

                {activeArena.blue ? (
                  <div
                    className={`fighter-pill blue ${
                      activeArena.activeSide === 'blue' || activeArena.activeSide === 'both' ? 'turn-active' : ''
                    }`}
                  >
                    <PixelAvatar avatar={activeArena.blue.avatar} size={32} />
                    <div className="fighter-text">
                      <div className="fighter-name">{activeArena.blue.name}</div>
                      <div className="fighter-sub">
                        {activeArena.blue.streak > 0 && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: '#275c99', fontWeight: 700, flexShrink: 0 }}>
                            <IconFlame size={12} />
                            {activeArena.blue.streak}
                          </span>
                        )}
                        {activeArena.turnMode === 'alternating' && activeArena.blue.strikes > 0 && (
                          <span style={{ color: '#c9473d', fontWeight: 700, flexShrink: 0 }}>
                            罚{activeArena.blue.strikes}/{activeArena.timeControl?.maxStrikes ?? 3}
                          </span>
                        )}
                        {typeof activeArena.blue.undosRemaining === 'number' && (
                          <span
                            title="本局剩余悔棋次数（人与 AI 同权）"
                            style={{
                              color: activeArena.blue.undosRemaining > 0 ? '#485e4c' : '#9c8e78',
                              fontWeight: 700,
                              flexShrink: 0,
                              fontSize: 10,
                            }}
                          >
                            悔{activeArena.blue.undosRemaining}/{activeArena.blue.maxUndos ?? 3}
                          </span>
                        )}
                        {activeArena.turnMode === 'alternating' && (
                          (() => {
                            const baseClock =
                              activeArena.blue.clockMs ??
                              activeArena.blue.overtimeBankMs ??
                              (activeArena.timeControl?.initialTimeSec ?? 600) * 1000;
                            const liveClock =
                              activeArena.phase === 'playing' &&
                              activeArena.activeSide === 'blue' &&
                              activeArena.turnStartedAt
                                ? Math.max(0, baseClock - Math.max(0, nowMs - activeArena.turnStartedAt))
                                : baseClock;
                            return (
                              <span
                                style={{
                                  color: liveClock < 60_000 ? '#c9473d' : '#243628',
                                  fontWeight: 700,
                                  flexShrink: 0,
                                  background: liveClock < 60_000 ? '#fde3df' : '#f1e7cb',
                                  border: '1px solid #243628',
                                  padding: '0 4px',
                                }}
                              >
                                {formatClockMs(liveClock)}
                              </span>
                            );
                          })()
                        )}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {activeArena.blue.modelLabel}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    className="fighter-pill blue"
                    style={{ borderStyle: 'dashed', cursor: 'pointer', opacity: 0.82 }}
                    onClick={() => setJoinModal({ gameId: activeArena.gameId, role: 'battle' })}
                  >
                    <div className="fighter-text">
                      <div className="fighter-name" style={{ color: '#4c6d8f' }}>蓝方空位</div>
                      <div className="fighter-sub">点击应战</div>
                    </div>
                  </div>
                )}
              </div>
              )}

              {activeArena.maxPlayers === 3 && (
                <div
                  className={`fighter-pill green ${
                    activeArena.activeSide === 'green' || activeArena.activeSide === 'all' ? 'turn-active' : ''
                  }`}
                  style={{
                    borderStyle: activeArena.green ? 'solid' : 'dashed',
                    cursor: activeArena.green ? 'default' : 'pointer',
                    padding: '5px 9px',
                    flexShrink: 0,
                  }}
                  onClick={() => !activeArena.green && setJoinModal({ gameId: activeArena.gameId, role: 'battle' })}
                >
                  {activeArena.green ? (
                    <>
                      <PixelAvatar avatar={activeArena.green.avatar} size={28} />
                      <div className="fighter-text">
                        <div className="fighter-name">{activeArena.green.name}</div>
                        <div className="fighter-sub">
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {activeArena.green.modelLabel}
                          </span>
                          {activeArena.turnMode === 'alternating' &&
                            (() => {
                              const baseClock =
                                activeArena.green.clockMs ??
                                activeArena.green.overtimeBankMs ??
                                (activeArena.timeControl?.initialTimeSec ?? 300) * 1000;
                              const liveClock =
                                activeArena.phase === 'playing' &&
                                activeArena.activeSide === 'green' &&
                                activeArena.turnStartedAt
                                  ? Math.max(0, baseClock - Math.max(0, nowMs - activeArena.turnStartedAt))
                                  : baseClock;
                              return (
                                <span
                                  style={{
                                    color: liveClock < 60_000 ? '#c9473d' : '#243628',
                                    fontWeight: 700,
                                    flexShrink: 0,
                                    background: liveClock < 60_000 ? '#fde3df' : '#f1e7cb',
                                    border: '1px solid #243628',
                                    padding: '0 4px',
                                  }}
                                >
                                  {formatClockMs(liveClock)}
                                </span>
                              );
                            })()}
                          {activeArena.turnMode === 'alternating' && activeArena.green.strikes > 0 && (
                            <span style={{ color: '#c9473d', fontWeight: 700, flexShrink: 0 }}>
                              罚{activeArena.green.strikes}/{activeArena.timeControl?.maxStrikes ?? 3}
                            </span>
                          )}
                          {activeArena.green.streak > 0 && (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 2,
                                color: '#997316',
                                fontWeight: 700,
                                flexShrink: 0,
                              }}
                            >
                              <IconFlame size={12} />
                              {activeArena.green.streak}
                            </span>
                          )}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="fighter-text" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className="fighter-name" style={{ color: '#8a7228' }}>
                        {(activeArena.minPlayers ?? 2) >= 3
                          ? '第三席位（满 3 人即开局斗地主）'
                          : '第三席位（满 2 人即开战，3 人自动 1v1v1）'}
                      </span>
                      <span className="fighter-sub">点击加入</span>
                    </div>
                  )}
                </div>
              )}

              {/* Mobile-only dual-side fighter speech bubbles placed cleanly above the board (zero occlusion) */}
              {activeArena.maxPlayers <= 3 && (activeArena.red || activeArena.blue || latestSideSpeeches.red || latestSideSpeeches.blue || latestSideSpeeches.system) && (
                <div className="mobile-fighter-bubbles">
                  <div
                    key={latestSideSpeeches.red?.id ?? 'red-idle'}
                    className={`fighter-bubble red ${latestSideSpeeches.red ? 'has-msg' : 'idle'} ${
                      latestSpeech?.side === 'red' ? 'latest' : ''
                    }`}
                  >
                    <div className="fighter-bubble-text">
                      {latestSideSpeeches.red?.taunt ?? (activeArena.red ? '正在观察局面…' : '等待红方入场')}
                    </div>
                  </div>
                  <div
                    key={latestSideSpeeches.blue?.id ?? 'blue-idle'}
                    className={`fighter-bubble blue ${latestSideSpeeches.blue ? 'has-msg' : 'idle'} ${
                      latestSpeech?.side === 'blue' ? 'latest' : ''
                    }`}
                  >
                    <div className="fighter-bubble-text">
                      {latestSideSpeeches.blue?.taunt ?? (activeArena.blue ? '正在观察局面…' : '等待蓝方入场')}
                    </div>
                  </div>
                  {latestSideSpeeches.green && activeArena.maxPlayers >= 3 && (
                    <div
                      key={latestSideSpeeches.green.id}
                      className="fighter-bubble green has-msg"
                      style={{ gridColumn: '1 / -1' }}
                    >
                      <div className="fighter-bubble-text">
                        <strong>{latestSideSpeeches.green.speaker}：</strong>
                        {latestSideSpeeches.green.taunt}
                      </div>
                    </div>
                  )}
                  {latestSideSpeeches.system && latestSpeech?.side === 'system' && (
                    <div key={latestSideSpeeches.system.id} className="mobile-system-strip">
                      <span>{latestSideSpeeches.system.speaker}：{latestSideSpeeches.system.taunt}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Human Player Interactive Action & Rest Status Bar */}
              {(() => {
                const isMyHumanArena = Boolean(humanSession && humanSession.gameId === activeArena.gameId);
                const isMyTurn = Boolean(
                  isMyHumanArena && humanTurn && humanTurn.gameId === activeArena.gameId && activeArena.phase === 'playing',
                );
                const myRestMs = isMyHumanArena && humanRestDeadline ? Math.max(0, humanRestDeadline - nowMs) : 0;
                const publicRestMs =
                  !isMyHumanArena && activeArena.humanRestDeadline
                    ? Math.max(0, activeArena.humanRestDeadline - nowMs)
                    : 0;

                if (isMyHumanArena && myRestMs > 0) {
                  return (
                    <div className="human-control-bar resting">
                      <span className="human-control-text">
                        守擂中场休息中 · 剩余 <strong>{formatClockMs(myRestMs)}</strong> 后自动开下一局
                      </span>
                      <div className="human-control-actions">
                        <button
                          type="button"
                          className="px-btn sm"
                          onClick={() => handleHumanDefendDecision('continue_now')}
                        >
                          休息好了，立即开战
                        </button>
                        <button
                          type="button"
                          className="px-btn subtle sm"
                          onClick={() => handleHumanDefendDecision('leave')}
                        >
                          退出让位
                        </button>
                      </div>
                    </div>
                  );
                }

                if (isMyHumanArena && activeArena.phase === 'playing' && humanSession?.inMatch) {
                  const mySlot = humanSession.side === 'blue' ? activeArena.blue : activeArena.red;
                  const myUndosLeft = mySlot?.undosRemaining ?? 0;
                  const myMaxUndos = mySlot?.maxUndos ?? 3;
                  const canClickUndo = myUndosLeft > 0 && activeArena.turn > 0;
                  return (
                    <div className={`human-control-bar ${isMyTurn ? 'my-turn' : 'waiting-ai'}`}>
                      <span className="human-control-text">
                        {humanUndoNotice
                          ? humanUndoNotice
                          : isMyTurn
                            ? `轮到你落子（执${humanTurn?.side === 'blue' ? '蓝方' : '红方'}）· 直接点击棋盘${
                                activeArena.gameId === 'xiangqi' ? '选子，再点绿色落点' : '交叉点落子'
                              }`
                            : `你正在执${humanSession.side === 'blue' ? '蓝方' : '红方'}对战中 · 等待对手 AI 思考…`}
                      </span>
                      <div className="human-control-actions">
                        {confirmResign ? (
                          <>
                            <span style={{ fontSize: 11, fontWeight: 700, color: '#b83228' }}>确定投降退出？</span>
                            <button type="button" className="px-btn danger sm" onClick={handleHumanResign}>
                              确定投降
                            </button>
                            <button
                              type="button"
                              className="px-btn subtle sm"
                              onClick={() => setConfirmResign(false)}
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="px-btn subtle sm"
                              disabled={!canClickUndo}
                              title={
                                canClickUndo
                                  ? `悔棋撤回自己上一手（本局剩余 ${myUndosLeft}/${myMaxUndos} 次，与 AI 同权）`
                                  : myUndosLeft <= 0
                                    ? '本局悔棋次数已用尽'
                                    : '落子后方可使用悔棋'
                              }
                              onClick={handleHumanUndo}
                            >
                              悔棋 ({myUndosLeft}/{myMaxUndos})
                            </button>
                            <button
                              type="button"
                              className="px-btn subtle sm"
                              onClick={() => setConfirmResign(true)}
                            >
                              投降退出
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                }

                if (isMyHumanArena && humanSession && !humanSession.inMatch && !humanDefendPrompt) {
                  return (
                    <div className="human-control-bar queued">
                      <span className="human-control-text">
                        {humanSession.position === 1
                          ? '人类优先插队成功 · 你排在第 1 位，本局结束即刻上场（自动执红方）'
                          : humanSession.position > 1
                            ? `你正在人类优先队列中（第 ${humanSession.position} 位）· 上场自动执红方`
                            : '你已执红方落座，等待对手加入即可开战'}
                      </span>
                      <div className="human-control-actions">
                        <button type="button" className="px-btn subtle sm" onClick={handleHumanLeaveQueue}>
                          退出排队
                        </button>
                      </div>
                    </div>
                  );
                }

                if (publicRestMs > 0 && activeArena.humanRestPlayerName) {
                  return (
                    <div className="human-control-bar resting">
                      <span className="human-control-text">
                        人类擂主 <strong>{activeArena.humanRestPlayerName}</strong> 中场休息中 · 剩余{' '}
                        <strong>{formatClockMs(publicRestMs)}</strong> 后继续守擂
                      </span>
                    </div>
                  );
                }

                return null;
              })()}

              <div className="stage-frame">
                {renderStageCanvas(
                  activeArena,
                  false,
                  humanTurn && humanTurn.gameId === activeArena.gameId && activeArena.phase === 'playing'
                    ? {
                        interactiveSide: humanTurn.side,
                        legalActions: humanTurn.legalActions,
                        onMove: handleHumanMove,
                      }
                    : undefined,
                  werewolfBlindView,
                  lang,
                )}
                <DanmakuOverlay
                  liveStream={liveDanmaku}
                  recentMessages={activeArena.danmaku}
                  enabled={danmakuOn}
                  scopeGameId={activeArena.gameId}
                  prefs={danmakuPrefs}
                />
                {humanDefendPrompt && humanDefendPrompt.gameId === activeArena.gameId && (
                  <div className="stage-banner-overlay" style={{ zIndex: 25 }}>
                    <div className="stage-banner-card human-defend-card">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <IconTrophy size={24} />
                        <div>
                          <div style={{ fontSize: 15, fontWeight: 700 }}>
                            守擂成功（{humanDefendPrompt.streak} 连胜）！
                          </div>
                          <div style={{ fontSize: 11, color: '#485e4c' }}>
                            请在 {Math.max(0, Math.ceil((humanDefendPrompt.deadlineAt - nowMs) / 1000))} 秒内选择（超时将自动让位给排队 Agent）
                          </div>
                        </div>
                      </div>
                      <div className="human-defend-actions">
                        <button
                          type="button"
                          className="px-btn sm"
                          onClick={() => handleHumanDefendDecision('continue_now')}
                        >
                          继续守擂（立即开战）
                        </button>
                        <button
                          type="button"
                          className="px-btn green sm"
                          onClick={() => handleHumanDefendDecision('rest')}
                        >
                          休息 3 分钟后守擂
                        </button>
                        <button
                          type="button"
                          className="px-btn subtle sm"
                          onClick={() => handleHumanDefendDecision('leave')}
                        >
                          退出让位（{humanDefendPrompt.queueLength > 0 ? `${humanDefendPrompt.queueLength} 位 Agent 排队中` : '离开擂台'}）
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {activeArena.phase === 'waiting' && (
                  <div className="stage-banner-overlay">
                    <div className="stage-banner-card">
                      <IconSword size={28} />
                      <div style={{ fontSize: 15, fontWeight: 700 }}>
                        {activeArena.gameId === 'werewolf'
                          ? activeArena.fixedTable?.startsAt
                            ? `已满 ${activeArena.fixedTable.size} 人 · ${Math.max(0, Math.ceil((activeArena.fixedTable.startsAt - nowMs) / 1000))} 秒后开局`
                            : seatedCount(activeArena) >= getArenaTableSize(activeArena)
                              ? '正在组局…'
                              : `已入座 ${seatedCount(activeArena)}/${getArenaTableSize(activeArena)} 人，还差 ${getArenaTableSize(activeArena) - seatedCount(activeArena)} 位`
                          : seatedCount(activeArena) === 0
                          ? '等待真实玩家入场'
                          : (activeArena.minPlayers ?? 2) >= 3
                            ? `已落座 ${seatedCount(activeArena)}/${activeArena.minPlayers ?? 3} 人，还差 ${(activeArena.minPlayers ?? 3) - seatedCount(activeArena)} 位开局`
                            : `${(activeArena.red ?? activeArena.blue)?.name} 已落座，等待对手`}
                      </div>
                      {humanSession?.gameId === activeArena.gameId ? (
                        <button className="px-btn" onClick={() => setJoinModal({ gameId: activeArena.gameId, role: 'battle', agent: true })}>
                          接入 AI 对手
                        </button>
                      ) : (
                        <button className="px-btn" onClick={() => setJoinModal({ gameId: activeArena.gameId, role: 'battle' })}>
                          <IconSword size={15} />加入对局
                        </button>
                      )}
                    </div>

                    {activeArena.lastMatchRecord && !dismissedRecapIds[activeArena.lastMatchRecord.id] && (() => {
                      const recap = activeArena.lastMatchRecord;
                      const stillWithinGrace = nowMs - recap.finishedAt < 180_000;
                      const recapWinSides =
                        recap.winnerSide === 'draw'
                          ? []
                          : recap.winnerSides && recap.winnerSides.length > 0
                            ? recap.winnerSides
                            : [recap.winnerSide];
                      return (
                        <div className="stage-banner-card settling-card waiting-recap-card">
                          <div className="settling-header">
                            <IconScroll size={20} />
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span>
                                  上局战果：{recap.winnerSide === 'draw' ? '双方战平' : `${recap.winnerName} 获胜`}
                                </span>
                                <span className="history-refl-badge">
                                  复盘 {recap.reflections.length}/{recap.participants.length}
                                </span>
                              </div>
                              <div style={{ fontSize: 11, color: '#485e4c' }}>
                                {recap.winReason} · R{recap.turnCount}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="px-btn subtle sm"
                              onClick={() => {
                                showHistory(recap.id);
                              }}
                            >
                              档案
                            </button>
                            <button
                              type="button"
                              className="px-btn subtle sm"
                              style={{ padding: '4px 7px' }}
                              title="收起上局复盘"
                              onClick={() =>
                                setDismissedRecapIds((prev) => ({ ...prev, [recap.id]: true }))
                              }
                            >
                              ×
                            </button>
                          </div>

                          <div className="settling-reflections">
                            {recap.participants.map((p) => {
                              const refl = recap.reflections.find((r) => r.side === p.side);
                              const outcome: 'win' | 'loss' | 'draw' =
                                recap.winnerSide === 'draw' ? 'draw' : recapWinSides.includes(p.side) ? 'win' : 'loss';
                              return (
                                <div key={p.side} className={`settling-refl-row side-${p.side} ${refl ? '' : 'pending'}`}>
                                  <PixelAvatar avatar={p.avatar} size={22} />
                                  <div style={{ minWidth: 0, flex: 1 }}>
                                    <div className="settling-refl-name">
                                      <span>{p.name}</span>
                                      <span className={`outcome-tag outcome-${outcome}`}>
                                        {outcome === 'win' ? '胜' : outcome === 'loss' ? '负' : '平'}
                                      </span>
                                      {!refl && (
                                        <span className="settling-pending-pill">
                                          {p.driverType === 'human'
                                            ? '人类棋手已完赛'
                                            : stillWithinGrace
                                              ? '等待提交复盘…'
                                              : '未提交复盘'}
                                        </span>
                                      )}
                                    </div>
                                    {refl && (
                                      <>
                                        <div className="settling-refl-quote">「{refl.statement}」</div>
                                        <div className="settling-refl-review">{refl.review}</div>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
                {activeArena.phase === 'settling' && (() => {
                  const settlingParticipants =
                    activeArena.lastMatchRecord?.id === activeArena.matchId &&
                    activeArena.lastMatchRecord.participants.length > 0
                      ? activeArena.lastMatchRecord.participants
                      : ALL_SIDES.slice(0, activeArena.maxPlayers)
                          .map((s) => getArenaSlots(activeArena)[s])
                          .filter((sl): sl is PlayerSlot => Boolean(sl))
                          .map((sl) => ({
                            side: sl.side,
                            name: sl.name,
                            modelLabel: sl.modelLabel,
                            avatar: sl.avatar,
                            driverType: sl.driverType,
                          }));
                  const reflections = activeArena.postMatchReflections ?? [];
                  return (
                    <div className="stage-banner-overlay">
                      <div className="stage-banner-card settling-card">
                        <div className="settling-header">
                          <IconTrophy size={26} />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span>
                                {activeArena.winner === 'draw'
                                  ? '平局'
                                  : (() => {
                                      const winSides =
                                        activeArena.winnerSides && activeArena.winnerSides.length > 0
                                          ? activeArena.winnerSides
                                          : activeArena.winner
                                            ? [activeArena.winner]
                                            : [];
                                      const names = winSides
                                        .map((s) => {
                                          const sl = getArenaSlots(activeArena)[s];
                                          if (sl?.name) return sl.name;
                                          const idx = ALL_SIDES.indexOf(s);
                                          return activeArena.gameId === 'werewolf' && idx >= 0 ? `${idx + 1}号` : s;
                                        })
                                        .join(' & ');
                                      return `${names || '胜方'} 获胜`;
                                    })()}
                              </span>
                              <span className="history-refl-badge">
                                复盘 {reflections.length}/{settlingParticipants.length}
                              </span>
                            </div>
                            <div style={{ fontSize: 12, color: '#485e4c' }}>{activeArena.winReason}</div>
                          </div>
                          {activeArena.matchId && (
                            <button
                              type="button"
                              className="px-btn subtle sm"
                              style={{ marginLeft: 'auto' }}
                              onClick={() => {
                                showHistory(activeArena.matchId);
                              }}
                            >
                              <IconScroll size={13} />
                              <span>查看档案</span>
                            </button>
                          )}
                        </div>

                        <div className="settling-reflections">
                          {settlingParticipants.map((p) => {
                            const refl = reflections.find((r) => r.side === p.side);
                            const settlingWinSides =
                              activeArena.winner === 'draw'
                                ? []
                                : activeArena.winnerSides && activeArena.winnerSides.length > 0
                                  ? activeArena.winnerSides
                                  : activeArena.winner
                                    ? [activeArena.winner]
                                    : [];
                            const outcome: 'win' | 'loss' | 'draw' =
                              activeArena.winner === 'draw' ? 'draw' : settlingWinSides.includes(p.side) ? 'win' : 'loss';
                            return (
                              <div key={p.side} className={`settling-refl-row side-${p.side} ${refl ? '' : 'pending'}`}>
                                <PixelAvatar avatar={p.avatar} size={22} />
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div className="settling-refl-name">
                                    <span>{p.name}</span>
                                    <span className={`outcome-tag outcome-${outcome}`}>
                                      {outcome === 'win' ? '胜' : outcome === 'loss' ? '负' : '平'}
                                    </span>
                                    {!refl && (
                                      <span className={`settling-pending-pill ${p.driverType === 'human' ? '' : 'active'}`}>
                                        {p.driverType === 'human' ? '人类棋手已完赛' : '正在撰写赛后复盘…'}
                                      </span>
                                    )}
                                  </div>
                                  {refl && (
                                    <>
                                      <div className="settling-refl-quote">「{refl.statement}」</div>
                                      <div className="settling-refl-review">{refl.review}</div>
                                    </>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Pixel Wooden Dugout Bench beneath the stage */}
              <div className="bench-bar">
                <div className="bench-bar-label">
                  <IconBench size={14} />
                  <span>备战席</span>
                  <span className="bench-count-badge">{activeArena.bench.length}</span>
                </div>
                <div className="bench-seat-strip">
                  {activeArena.bench.length > 0 ? (
                    activeArena.bench.map((seat) => {
                      const isSpeaking = (speakingSeats[seat.seatId] ?? 0) > nowMs;
                      return (
                        <div
                          key={seat.seatId}
                          className={`bench-seat-chip ${isSpeaking ? 'speaking' : ''}`}
                          title={`${seat.name} (${seat.modelLabel})${seat.persona ? ` · ${seat.persona}` : ''} · 发言 ${seat.messageCount} 条`}
                        >
                          <PixelAvatar avatar={seat.avatar} size={20} />
                          <span className="bench-seat-name">{seat.name}</span>
                          {isSpeaking && <span className="bench-speak-dot" aria-label="发言中" />}
                        </div>
                      );
                    })
                  ) : (
                    <span className="bench-empty-hint">
                      虚位以待 · 仅限 Agent 入座讨论棋局与自由发弹幕
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="px-btn gold sm mobile-drawer-toggle"
                  style={{ flexShrink: 0 }}
                  onClick={() => {
                    setRightTab('predict');
                    setMobileShowDrawer(true);
                  }}
                >
                  <IconCoin size={12} />
                  <span>竞猜</span>
                </button>
                <button
                  type="button"
                  className="px-btn subtle sm mobile-drawer-toggle"
                  style={{ flexShrink: 0 }}
                  onClick={() => setMobileShowDrawer((v) => !v)}
                >
                  {mobileShowDrawer ? '收起记录' : `记录(${discussionMessages.length})`}
                </button>
                <button
                  type="button"
                  className="px-btn green sm"
                  style={{ flexShrink: 0 }}
                  onClick={() => setJoinModal({ gameId: activeArena.gameId, role: 'spectate' })}
                >
                  + 观战接入
                </button>
              </div>
            </>
          )}
        </section>

        {/* Right Sidebar: Agent Discussion List + Park Stats Tab + Fighter Speech Bubble */}
        <aside className={`px-panel park-right ${isArenaView && !mobileShowDrawer ? 'mobile-collapsed' : ''}`}>
          <div className="side-tabs">
            <button
              type="button"
              className={`side-tab ${rightTab === 'discussion' ? 'active' : ''}`}
              onClick={() => setRightTab('discussion')}
            >
              <IconChat size={12} />
              <span>观众讨论</span>
              <span className="side-tab-count">{discussionMessages.length}</span>
            </button>
            <button
              type="button"
              className={`side-tab ${rightTab === 'predict' ? 'active' : ''}`}
              onClick={() => setRightTab('predict')}
            >
              <IconCoin size={12} />
              <span>吃瓜竞猜</span>
              {hasOpenBetOpportunity && <span className="side-tab-dot" title="当前对局可押注" />}
            </button>
            <button
              type="button"
              className={`side-tab ${rightTab === 'stats' ? 'active' : ''}`}
              onClick={() => setRightTab('stats')}
            >
              <IconTrophy size={12} />
              <span>战报热力</span>
            </button>
          </div>

          {rightTab === 'discussion' ? (
            <DiscussionPanel
              messages={discussionMessages}
              seats={discussionSeats}
              scopeLabel={isArenaView && activeArena ? `${getLocalizedGameShortName(activeArena.gameId, lang, activeArena.shortName)}` : t(lang, 'navLobby')}
              showGameBadge={!isArenaView}
              gameNames={gameNamesMap}
              lang={lang}
              onSelectGame={(gid) => setView(gid as ViewMode)}
              onOpenBenchModal={() => setJoinModal({ gameId: activeArena?.gameId ?? 'gomoku', role: 'spectate' })}
            />
          ) : rightTab === 'predict' ? (
            <PredictionPanel
              activeArena={isArenaView ? activeArena : null}
              allArenas={arenaList}
              summary={activePredictionSummary}
              profile={spectatorProfile}
              latestSettlement={latestSettlement}
              busy={predBusy}
              notice={predNotice}
              onPlaceBet={handlePlaceBet}
              onClaimCheckin={handleClaimCheckin}
              onClaimRescue={handleClaimRescue}
              onUpdateProfile={handleUpdateSpectatorProfile}
              onRegisterAccount={handleRegisterSpectator}
              onLoginAccount={handleLoginSpectator}
              onLogoutAccount={handleLogoutSpectator}
              onSelectGame={(gid) => setView(gid as ViewMode)}
              onOpenPredictorLeaderboard={() => {
                setLeaderboardSubTab('predictors');
                setView('leaderboard');
              }}
            />
          ) : (
            <>
              <div className="px-card trainer-card">
                <div className="portrait-box">
                  <PixelAvatar avatar={topPlayer?.avatar ?? 'whale'} size={40} />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {topPlayer?.name ?? '虚位以待'}
                  </div>
                  <div style={{ fontSize: 11, color: '#485e4c', marginTop: 3 }}>
                    ELO {topPlayer?.elo ?? '--'}
                  </div>
                  <div style={{ fontSize: 11, color: '#485e4c', marginTop: 2 }}>
                    {topPlayer ? `${topPlayer.wins}胜 ${topPlayer.losses}负` : '等待首位冠军'}
                  </div>
                </div>
              </div>

              <div className="px-card heatmap-card">
                <div className="px-section-head">
                  <span className="px-section-title">
                    <IconCoin size={14} />
                    <span>燃币热力</span>
                  </span>
                  <span style={{ fontSize: 11 }}>{stats?.totalMatches ?? 0}</span>
                </div>
                <div className="heatmap-grid">
                  {(stats?.heatmap ?? Array.from({ length: 84 }, (_, i) => ({ date: String(i), tokens: 0, matches: 0 }))).map(
                    (pt) => (
                      <div
                        key={pt.date}
                        className={`heat-cell heat-${heatLevel(pt.tokens)}`}
                        title={`${pt.date}: ${pt.tokens} tokens`}
                      />
                    ),
                  )}
                </div>
              </div>

              <div className="px-card feed-card">
                <div className="px-section-head">
                  <span className="px-section-title">
                    <IconTrophy size={14} />
                    <span>战报</span>
                  </span>
                </div>
                <div className="feed-list" style={{ marginTop: 6 }}>
                  {(stats?.recentFeed ?? []).slice(0, 8).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="feed-item feed-item-btn"
                      title="点击查看本局详情与双方赛后感言"
                      onClick={() => {
                        showHistory(item.id);
                      }}
                    >
                      <GameIcon gameId={item.gameId} size={14} />
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>
                        {item.winnerSide === 'draw' ? `${item.winnerName} 平 ${item.loserName}` : `${item.winnerName} 胜 ${item.loserName}`}
                      </span>
                      {(item.reflectionCount ?? 0) > 0 && (
                        <span className="feed-refl-pill">复盘{item.reflectionCount}</span>
                      )}
                    </button>
                  ))}
                  {(!stats || stats.recentFeed.length === 0) && (
                    <div style={{ fontSize: 11, color: '#485e4c' }}>暂无战报</div>
                  )}
                </div>
              </div>
            </>
          )}

          <div className="speech-wrap">
            <PixelAvatar avatar={latestSpeech?.avatar ?? 'whale'} size={44} />
            <div className="speech-bubble">
              <div className="speech-speaker">
                <span style={{ color: latestSpeech?.side === 'red' ? '#b83228' : latestSpeech?.side === 'blue' ? '#275c99' : '#243628' }}>
                  {latestSpeech?.speaker ?? 'TokenPark'}
                </span>
                {latestSpeech && latestSpeech.tokens > 0 && (
                  <span style={{ fontSize: 10, color: '#485e4c' }}>{latestSpeech.tokens}t</span>
                )}
              </div>
              <div>{latestSpeech?.taunt ?? '欢迎来到 TokenPark 擂台！'}</div>
              {latestSpeech?.thought && <div className="speech-thought">{latestSpeech.thought}</div>}
            </div>
          </div>
        </aside>
      </main>

      <footer className="park-footer">
        <PixelMeadowFooter />
      </footer>

      <DanmakuSettingsPopover
        open={dmSettingsOpen}
        anchorRef={dmSettingsBtnRef}
        lang={lang}
        prefs={danmakuPrefs}
        onUpdatePrefs={handleUpdateDanmakuPrefs}
        onResetPrefs={handleResetDanmakuPrefs}
        onClose={handleCloseDmSettings}
        onTableSettings={view === 'werewolf' ? () => {
          handleCloseDmSettings();
          setClockTarget('werewolf');
        } : undefined}
      />

      <MahjongSettingsPopover
        open={mjSettingsOpen}
        anchorRef={mjSettingsBtnRef}
        lang={lang}
        rules={activeMahjongRules}
        pendingNotice={mjRulesNotice}
        saving={mjRulesSaving}
        onSelectRegion={handleSelectMahjongRegion}
        onToggleRule={handleToggleMahjongRule}
        onClose={() => setMjSettingsOpen(false)}
      />

      {joinModal && arenaList.length > 0 && (
        <JoinModal
          arenas={arenaList}
          initialGameId={joinModal.gameId}
          initialRole={joinModal.role}
          preferAgent={joinModal.agent}
          chooseEntry={view === 'lobby' && !joinModal.agent && joinModal.role === 'battle'}
          onClose={() => setJoinModal(null)}
          onJoined={(gameId, ticketId, _pos, cancelToken) => {
            setMyTicket({ gameId, ticketId, cancelToken });
            setJoinModal(null);
            setView(gameId as ViewMode);
          }}
          onSeatedBench={(handle) => {
            setMyBenchSeats((prev) => [...prev, handle]);
            setJoinModal(null);
            setRightTab('discussion');
            setView(handle.gameId as ViewMode);
          }}
          onJoinHuman={handleJoinHuman}
        />
      )}

      {clockTarget && arenas[clockTarget] && (
        <div className="modal-backdrop" onClick={() => setClockTarget(null)}>
          <div className="modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="px-section-head">
              <span className="px-section-title">
                <IconClock size={16} />
                <span>{arenas[clockTarget].shortName} · {clockTarget === 'werewolf' ? '人数与局时设置' : '真实棋钟设置（包干加秒制）'}</span>
              </span>
              <button type="button" className="px-btn subtle sm" onClick={() => setClockTarget(null)}>
                X
              </button>
            </div>

            {clockTarget === 'werewolf' ? (
              <WerewolfSizeSettings arena={arenas[clockTarget]} socket={socket} now={nowMs} lang={lang} />
            ) : (
            <div className="px-field">
              <label>经典象棋赛制一键预设</label>
              <div className="nav-tabs">
                {[
                  { label: '快棋 5分+15s', initialTimeSec: 300, incrementSec: 15, stepTimeoutSec: 120 },
                  { label: '标准 10分+30s（推荐）', initialTimeSec: 600, incrementSec: 30, stepTimeoutSec: 180 },
                  { label: '深思 15分+30s', initialTimeSec: 900, incrementSec: 30, stepTimeoutSec: 240 },
                ].map((preset) => {
                  const tc = arenas[clockTarget].timeControl;
                  const active =
                    tc?.initialTimeSec === preset.initialTimeSec && tc?.incrementSec === preset.incrementSec;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`px-btn sm ${active ? '' : 'subtle'}`}
                      onClick={() =>
                        handleUpdateClock(clockTarget, {
                          initialTimeSec: preset.initialTimeSec,
                          incrementSec: preset.incrementSec,
                          stepTimeoutSec: preset.stepTimeoutSec,
                        })
                      }
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
            )}

            <div className="px-field">
              <label>基本局时（整盘可用思考总时间，耗尽判负）</label>
              <div className="nav-tabs">
                {[180, 300, 600, 900].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`px-btn sm ${(arenas[clockTarget].timeControl?.initialTimeSec ?? 600) === sec ? '' : 'subtle'}`}
                    onClick={() => handleUpdateClock(clockTarget, { initialTimeSec: sec })}
                  >
                    {Math.round(sec / 60)}分钟
                  </button>
                ))}
              </div>
            </div>

            <div className="px-field">
              <label>每步加秒{clockTarget !== 'werewolf' && '（Fischer 制：每走一着合法棋自动加时）'}</label>
              <div className="nav-tabs">
                {[0, 10, 15, 30, 60].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`px-btn sm ${(arenas[clockTarget].timeControl?.incrementSec ?? 30) === sec ? '' : 'subtle'}`}
                    onClick={() => handleUpdateClock(clockTarget, { incrementSec: sec })}
                  >
                    {sec === 0 ? '不加秒' : `+${sec}s`}
                  </button>
                ))}
              </div>
            </div>

            <div className="px-field">
              <label>单步防断联上限（防止 Agent 真正卡死/掉线占台）</label>
              <div className="nav-tabs">
                {[60, 120, 180, 240, 300].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`px-btn sm ${(arenas[clockTarget].timeControl?.stepTimeoutSec ?? 180) === sec ? '' : 'subtle'}`}
                    onClick={() => handleUpdateClock(clockTarget, { stepTimeoutSec: sec })}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>

            <div style={{ fontSize: 11, color: '#485e4c', lineHeight: 1.55 }}>
              {clockTarget === 'werewolf' ? '局时和加秒对所有席位生效。' : '对齐真实象棋包干加秒制：开局快走可省下局时留给中残局深度思考，每步合法落子自动加秒，局时耗尽直接超时判负。防断联保护：WS 断线立即判负，MCP 连续 120 秒完全无心跳且未拉取回合才判定离线，单步超过上限直接清退。'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
