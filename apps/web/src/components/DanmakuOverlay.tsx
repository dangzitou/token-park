import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DanmakuMessage } from '@token-park/shared';
import { PixelAvatar } from './PixelArt';
import {
  DEFAULT_DANMAKU_PREFS,
  type DanmakuDensity,
  type DanmakuPrefs,
  type DanmakuSpeed,
} from '../utils/danmakuPrefs';

export interface DanmakuOverlayProps {
  liveStream: DanmakuMessage[];
  recentMessages?: DanmakuMessage[];
  enabled: boolean;
  scopeGameId?: string;
  gameNames?: Record<string, string>;
  laneCount?: number;
  prefs?: DanmakuPrefs;
}

interface FlyingDanmaku {
  key: string;
  msg: DanmakuMessage;
  lane: number;
  lanePitch: number;
  travelX: number;
  durationSec: number;
  delaySec: number;
  expiresAt: number;
}

interface LaneReservation {
  startedAt: number;
  durationMs: number;
  endAt: number;
  pillWidth: number;
  travelDist: number;
}

interface LayerMetrics {
  width: number;
  height: number;
  isCompact: boolean;
}

const DEFAULT_LAYER_WIDTH = 560;
const DEFAULT_LAYER_HEIGHT = 180;
const SEED_MAX_AGE_MS = 120_000;
const SEED_MAX_COUNT = 3;
const SEED_STAGGER_MS = 850;
const REDUCED_MOTION_GC_MS = 4200;

const KNOWN_ZONE_GAMES = new Set(['doudizhu', 'kof', 'tank', 'gomoku', 'xiangqi', 'werewolf', 'mahjong']);

const DENSITY_CONFIG: Record<
  DanmakuDensity,
  { maxLanes: number; maxActive: number; gapPx: number }
> = {
  low: { maxLanes: 3, maxActive: 10, gapPx: 44 },
  normal: { maxLanes: 6, maxActive: 20, gapPx: 28 },
  high: { maxLanes: 9, maxActive: 32, gapPx: 16 },
};

const SPEED_FACTOR: Record<DanmakuSpeed, number> = {
  slow: 0.78,
  normal: 1.0,
  fast: 1.28,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function estimateTextWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x1f300 || (cp >= 0x2600 && cp <= 0x27bf)) {
      width += 16;
    } else if (
      (cp >= 0x2e80 && cp <= 0x9fff) ||
      (cp >= 0xac00 && cp <= 0xd7af) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6)
    ) {
      width += 14;
    } else {
      width += 10.5;
    }
  }
  return width;
}

function estimatePillWidth(
  msg: DanmakuMessage,
  gameTag: string | undefined,
  layerWidth: number,
  isCompact: boolean,
): number {
  let textW = estimateTextWidth(msg.senderName) + estimateTextWidth(msg.content);
  if (gameTag) {
    textW += estimateTextWidth(`[${gameTag}]`) + 6;
  }
  if (msg.driverType === 'fighter') {
    textW += estimateTextWidth('选手') + 14;
  }
  if (msg.replyToName) {
    textW += estimateTextWidth(`@${msg.replyToName}`) + 6;
  }
  const scale = isCompact ? 0.85 : 1;
  const raw = Math.ceil(18 + textW * scale + 36);
  const cap = Math.max(120, Math.min(540, Math.round(layerWidth * 0.85)));
  return Math.min(raw, cap);
}

function isReducedMotionPreferred(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden);
}

function findDirectCanvas(parent: HTMLElement): HTMLCanvasElement | null {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.tagName === 'CANVAS') {
      return child as HTMLCanvasElement;
    }
  }
  return null;
}

function clearStageBoxStyles(el: HTMLDivElement): void {
  el.style.left = '';
  el.style.top = '';
  el.style.width = '';
  el.style.height = '';
  el.style.right = '';
  el.style.bottom = '';
}

const DanmakuOverlayInner: React.FC<DanmakuOverlayProps> = ({
  liveStream,
  recentMessages,
  enabled,
  scopeGameId,
  gameNames,
  laneCount,
  prefs,
}) => {
  const effectivePrefs = useMemo<DanmakuPrefs>(
    () => ({
      ...(prefs ?? DEFAULT_DANMAKU_PREFS),
      enabled: enabled && (prefs ? prefs.enabled : true),
    }),
    [prefs, enabled],
  );
  const isActive = effectivePrefs.enabled;
  const scopeKey = scopeGameId ?? '__lobby__';

  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);

  const [flying, setFlying] = useState<FlyingDanmaku[]>([]);
  const flyingCountRef = useRef<number>(0);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const seededScopeKeyRef = useRef<string | null>(null);
  const prevScopeKeyRef = useRef<string>(scopeKey);
  const laneStateRef = useRef<Array<LaneReservation | undefined>>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const seqRef = useRef<number>(0);

  const metricsRef = useRef<LayerMetrics>({
    width: DEFAULT_LAYER_WIDTH,
    height: DEFAULT_LAYER_HEIGHT,
    isCompact: typeof window !== 'undefined' ? window.innerWidth <= 1024 : false,
  });

  const gameNamesRef = useRef<Record<string, string> | undefined>(gameNames);
  gameNamesRef.current = gameNames;

  const prefsRef = useRef<DanmakuPrefs>(effectivePrefs);
  prefsRef.current = effectivePrefs;

  const laneCountRef = useRef<number | undefined>(laneCount);
  laneCountRef.current = laneCount;

  const recentMessagesRef = useRef<DanmakuMessage[] | undefined>(recentMessages);
  recentMessagesRef.current = recentMessages;

  const liveStreamRef = useRef<DanmakuMessage[]>(liveStream);
  liveStreamRef.current = liveStream;

  const clearAllTimers = useCallback(() => {
    const timers = timersRef.current;
    for (const tid of timers.values()) {
      window.clearTimeout(tid);
    }
    timers.clear();
  }, []);

  const removePill = useCallback((key: string) => {
    const tid = timersRef.current.get(key);
    if (tid !== undefined) {
      window.clearTimeout(tid);
      timersRef.current.delete(key);
    }
    setFlying((prev) => {
      const next = prev.filter((item) => item.key !== key);
      return next.length === prev.length ? prev : next;
    });
  }, []);

  const readLayerMetrics = useCallback((): LayerMetrics => {
    const el = layerRef.current;
    const width = el && el.clientWidth > 0 ? el.clientWidth : metricsRef.current.width || DEFAULT_LAYER_WIDTH;
    const height = el && el.clientHeight > 0 ? el.clientHeight : metricsRef.current.height || DEFAULT_LAYER_HEIGHT;
    const isCompact = (typeof window !== 'undefined' && window.innerWidth <= 1024) || width <= 380;
    const next = { width, height, isCompact };
    metricsRef.current = next;
    return next;
  }, []);

  const scheduleMessage = useCallback(
    (
      msg: DanmakuMessage,
      now: number,
      activeCount: number,
      minStartDelayMs = 0,
      isSeed = false,
    ): FlyingDanmaku | null => {
      const curPrefs = prefsRef.current;
      if (!curPrefs.showFighterSpeech && msg.driverType === 'fighter') {
        return null;
      }

      const { width: layerWidth, height: layerHeight, isCompact } = readLayerMetrics();
      const densityCfg = DENSITY_CONFIG[curPrefs.density] ?? DENSITY_CONFIG.normal;
      const speedFactor = SPEED_FACTOR[curPrefs.speed] ?? 1.0;

      const isFighter = msg.driverType === 'fighter';
      if (!isSeed && !isFighter && activeCount >= densityCfg.maxActive) {
        return null;
      }

      const lanePitch = isCompact ? 24 : 30;
      const heightMaxLanes = Math.max(1, Math.floor((layerHeight - 4) / lanePitch));
      const propCap =
        typeof laneCountRef.current === 'number' && laneCountRef.current > 0
          ? Math.floor(laneCountRef.current)
          : Number.POSITIVE_INFINITY;
      let effectiveLaneCount = Math.max(1, Math.min(heightMaxLanes, propCap, densityCfg.maxLanes));
      if (isCompact) {
        effectiveLaneCount = Math.min(effectiveLaneCount, 3);
      }

      const gameTag = !scopeGameId ? gameNamesRef.current?.[msg.gameId] : undefined;
      const pillWidth = estimatePillWidth(msg, gameTag, layerWidth, isCompact);
      const travelDist = layerWidth + pillWidth + 32;

      const reducedMotion = isReducedMotionPreferred();
      const basePxPerSec = clamp(layerWidth * 0.145, 76, 118) * speedFactor;
      const durationMs = reducedMotion ? 3800 : Math.round(clamp(travelDist / basePxPerSec, 5.6, 15.5) * 1000);
      const durationSec = durationMs / 1000;
      const newSpeedPxPerSec = travelDist / durationSec;
      const desiredStartFloor = now + Math.max(0, minStartDelayMs);

      let bestLane = 0;
      let earliestReadyAt = Number.POSITIVE_INFINITY;

      for (let i = 0; i < effectiveLaneCount; i++) {
        const prev = laneStateRef.current[i];
        let laneReadyAt = desiredStartFloor;
        if (prev) {
          if (reducedMotion) {
            laneReadyAt = Math.max(desiredStartFloor, prev.endAt);
          } else {
            const entryClearAt =
              prev.startedAt + ((prev.pillWidth + densityCfg.gapPx) / prev.travelDist) * prev.durationMs;
            const catchupClearAt = prev.endAt - (layerWidth / newSpeedPxPerSec) * 1000;
            laneReadyAt = Math.max(desiredStartFloor, entryClearAt, catchupClearAt);
          }
        }
        if (laneReadyAt < earliestReadyAt) {
          earliestReadyAt = laneReadyAt;
          bestLane = i;
        }
      }

      let delayMs = Math.max(0, earliestReadyAt - now);
      if (reducedMotion) {
        if (!isSeed && delayMs > 2400 && !isFighter) {
          return null;
        }
      } else if (!isSeed && delayMs > 2400) {
        const crowdedThreshold = Math.max(effectiveLaneCount, Math.floor(densityCfg.maxActive * 0.7));
        if (!isFighter && (activeCount >= crowdedThreshold || delayMs > 3600)) {
          return null;
        }
        delayMs = 2200;
      }

      const prevInBest = laneStateRef.current[bestLane];
      const startedAt = now + delayMs;
      const endAt = Math.max(prevInBest?.endAt ?? 0, startedAt + durationMs);
      laneStateRef.current[bestLane] = {
        startedAt,
        durationMs,
        endAt,
        pillWidth,
        travelDist,
      };

      const gcMs = reducedMotion ? delayMs + REDUCED_MOTION_GC_MS : delayMs + durationMs + 600;
      seqRef.current += 1;

      return {
        key: `${isSeed ? 'seed' : 'live'}_${msg.id}_${now}_${seqRef.current}`,
        msg,
        lane: bestLane,
        lanePitch,
        travelX: layerWidth,
        durationSec,
        delaySec: delayMs / 1000,
        expiresAt: now + gcMs,
      };
    },
    [readLayerMetrics, scopeGameId],
  );

  // 1. Align .danmaku-stage-box directly to Arena <canvas> bounds; clear in Lobby view
  useEffect(() => {
    const stageBox = stageBoxRef.current;
    if (!stageBox) return;

    if (!scopeGameId) {
      clearStageBoxStyles(stageBox);
      return;
    }

    const parent = stageBox.parentElement;
    if (!parent) {
      clearStageBoxStyles(stageBox);
      return;
    }

    let observedCanvas: HTMLCanvasElement | null = null;
    let rafId: number | null = null;

    const syncBounds = () => {
      const canvas = findDirectCanvas(parent);
      if (canvas && canvas.offsetWidth > 0 && canvas.offsetHeight > 0) {
        stageBox.style.left = `${canvas.offsetLeft}px`;
        stageBox.style.top = `${canvas.offsetTop}px`;
        stageBox.style.width = `${canvas.offsetWidth}px`;
        stageBox.style.height = `${canvas.offsetHeight}px`;
        stageBox.style.right = 'auto';
        stageBox.style.bottom = 'auto';
      } else {
        clearStageBoxStyles(stageBox);
      }
      readLayerMetrics();
    };

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncBounds();
          })
        : null;

    const bindCanvasObserver = () => {
      const nextCanvas = findDirectCanvas(parent);
      if (ro && nextCanvas !== observedCanvas) {
        if (observedCanvas) ro.unobserve(observedCanvas);
        observedCanvas = nextCanvas;
        if (observedCanvas) ro.observe(observedCanvas);
      }
      syncBounds();
    };

    ro?.observe(parent);
    bindCanvasObserver();
    rafId = window.requestAnimationFrame(bindCanvasObserver);

    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
            bindCanvasObserver();
          })
        : null;
    mo?.observe(parent, { childList: true });

    window.addEventListener('resize', syncBounds);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncBounds);
      mo?.disconnect();
      ro?.disconnect();
    };
  }, [scopeGameId, isActive, readLayerMetrics]);

  // 2. Track .danmaku-layer dimensions and compact viewport state
  useEffect(() => {
    if (!isActive) return;
    const el = layerRef.current;
    if (!el) return;

    const measure = () => {
      readLayerMetrics();
    };
    measure();

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);

    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [isActive, scopeGameId, effectivePrefs.area, readLayerMetrics]);

  // 3. Background tab visibility hygiene: purge expired pills upon returning
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      if (document.hidden) return;
      const now = Date.now();
      setFlying((prev) => {
        if (prev.length === 0) return prev;
        const kept = prev.filter((item) => item.expiresAt > now);
        return kept.length === prev.length ? prev : kept;
      });
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // 4. Immediately hide currently flying fighter pills if user toggles showFighterSpeech OFF
  useEffect(() => {
    if (effectivePrefs.showFighterSpeech) return;
    setFlying((prev) => {
      const next = prev.filter((item) => item.msg.driverType !== 'fighter');
      return next.length === prev.length ? prev : next;
    });
  }, [effectivePrefs.showFighterSpeech]);

  // 5. Scope switches, enabled toggles, and smart one-time seeding per scope
  useEffect(() => {
    const currentLive = liveStreamRef.current;
    const scopeChanged = prevScopeKeyRef.current !== scopeKey;
    if (scopeChanged) {
      prevScopeKeyRef.current = scopeKey;
      clearAllTimers();
      laneStateRef.current = [];
      seededScopeKeyRef.current = null;
      flyingCountRef.current = 0;
      setFlying([]);
      for (const m of currentLive) {
        seenIdsRef.current.add(m.id);
      }
    }

    if (!isActive) {
      clearAllTimers();
      laneStateRef.current = [];
      seededScopeKeyRef.current = scopeKey;
      flyingCountRef.current = 0;
      setFlying([]);
      for (const m of currentLive) {
        seenIdsRef.current.add(m.id);
      }
      return;
    }

    if (seededScopeKeyRef.current === scopeKey) {
      return;
    }

    const scopedRecent = (recentMessages ?? []).filter(
      (m) => !scopeGameId || m.gameId === scopeGameId,
    );
    if (scopedRecent.length === 0) {
      return;
    }

    seededScopeKeyRef.current = scopeKey;

    if (isDocumentHidden()) {
      for (const m of scopedRecent) seenIdsRef.current.add(m.id);
      return;
    }

    const liveIds = new Set(currentLive.map((m) => m.id));
    const now = Date.now();
    const candidates: DanmakuMessage[] = [];
    for (const m of scopedRecent) {
      if (liveIds.has(m.id)) continue;
      const alreadySeenInSameScope = !scopeChanged && seenIdsRef.current.has(m.id);
      seenIdsRef.current.add(m.id);
      if (alreadySeenInSameScope) continue;
      if (typeof m.timestamp !== 'number' || now - m.timestamp > SEED_MAX_AGE_MS) continue;
      if (!prefsRef.current.showFighterSpeech && m.driverType === 'fighter') continue;
      candidates.push(m);
    }

    const seedBatch = candidates.slice(-SEED_MAX_COUNT);
    if (seedBatch.length === 0) return;

    const seeded: FlyingDanmaku[] = [];
    seedBatch.forEach((m, idx) => {
      const item = scheduleMessage(m, now, flyingCountRef.current + seeded.length, idx * SEED_STAGGER_MS, true);
      if (item) seeded.push(item);
    });

    if (seeded.length > 0) {
      flyingCountRef.current = scopeChanged ? seeded.length : flyingCountRef.current + seeded.length;
      setFlying((prev) => (scopeChanged ? seeded : [...prev, ...seeded]));
    }
  }, [scopeKey, scopeGameId, isActive, recentMessages, clearAllTimers, scheduleMessage]);

  // 6. Live danmaku stream ingestion with kinematic collision-free scheduling
  useEffect(() => {
    if (!isActive || isDocumentHidden()) {
      for (const m of liveStream) {
        seenIdsRef.current.add(m.id);
      }
      return;
    }

    const now = Date.now();
    const toLaunch: FlyingDanmaku[] = [];

    for (const m of liveStream) {
      if (seenIdsRef.current.has(m.id)) continue;
      seenIdsRef.current.add(m.id);

      if (scopeGameId && m.gameId !== scopeGameId) continue;

      seededScopeKeyRef.current = scopeKey;
      const item = scheduleMessage(m, now, flyingCountRef.current + toLaunch.length, 0, false);
      if (item) {
        toLaunch.push(item);
      }
    }

    if (seenIdsRef.current.size > 500) {
      const keep = new Set<string>();
      for (const m of liveStream) keep.add(m.id);
      const recent = recentMessagesRef.current;
      if (recent) {
        for (const m of recent) keep.add(m.id);
      }
      seenIdsRef.current = keep;
    }

    if (toLaunch.length > 0) {
      const densityCfg = DENSITY_CONFIG[prefsRef.current.density] ?? DENSITY_CONFIG.normal;
      const cap = densityCfg.maxActive + 2;
      flyingCountRef.current = Math.min(cap, flyingCountRef.current + toLaunch.length);
      setFlying((prev) => {
        const combined = [...prev, ...toLaunch];
        return combined.length > cap ? combined.slice(-cap) : combined;
      });
    }
  }, [liveStream, isActive, scopeGameId, scopeKey, scheduleMessage]);

  // 7. Reconcile per-pill fallback GC timers (StrictMode remount safe) & cleanup on unmount
  useEffect(() => {
    flyingCountRef.current = flying.length;
    const timers = timersRef.current;
    const activeKeys = new Set(flying.map((item) => item.key));

    for (const [key, tid] of timers.entries()) {
      if (!activeKeys.has(key)) {
        window.clearTimeout(tid);
        timers.delete(key);
      }
    }

    const now = Date.now();
    for (const item of flying) {
      if (timers.has(item.key)) continue;
      const remaining = Math.max(0, item.expiresAt - now);
      const tid = window.setTimeout(() => {
        timersRef.current.delete(item.key);
        setFlying((prev) => {
          const next = prev.filter((p) => p.key !== item.key);
          return next.length === prev.length ? prev : next;
        });
      }, remaining);
      timers.set(item.key, tid);
    }
  }, [flying]);

  useEffect(() => {
    return () => {
      clearAllTimers();
    };
  }, [clearAllTimers]);

  if (!isActive) return null;

  const zoneClass = !scopeGameId
    ? 'danmaku-zone-lobby'
    : KNOWN_ZONE_GAMES.has(scopeGameId)
      ? `danmaku-zone-${scopeGameId}`
      : 'danmaku-zone-default';
  const areaClass = `danmaku-area-${effectivePrefs.area}`;
  const layerClassName = `danmaku-layer ${zoneClass} ${areaClass}`;

  return (
    <div ref={stageBoxRef} className="danmaku-stage-box" aria-hidden="true">
      <div
        ref={layerRef}
        className={layerClassName}
        aria-live="off"
        style={
          {
            ['--dm-opacity' as string]: String(effectivePrefs.opacity),
          } as React.CSSProperties
        }
      >
        {flying.map((item) => {
          const gameTag = !scopeGameId ? gameNames?.[item.msg.gameId] : undefined;
          return (
            <div
              key={item.key}
              className={`danmaku-pill tone-${item.msg.tone}${item.msg.driverType === 'fighter' ? ' role-fighter' : ''}`}
              style={
                {
                  top: `${item.lane * item.lanePitch + 2}px`,
                  ['--dm-travel-x' as string]: `${item.travelX}px`,
                  animationDuration: `${item.durationSec.toFixed(2)}s`,
                  animationDelay: item.delaySec > 0 ? `${item.delaySec.toFixed(2)}s` : undefined,
                } as React.CSSProperties
              }
              onAnimationEnd={() => removePill(item.key)}
            >
              <PixelAvatar avatar={item.msg.avatar} size={16} />
              {gameTag && <span className="dm-game">[{gameTag}]</span>}
              {item.msg.driverType === 'fighter' && <span className="dm-badge-fighter">选手</span>}
              <span className="dm-name">{item.msg.senderName}</span>
              {item.msg.replyToName && <span className="dm-reply">@{item.msg.replyToName}</span>}
              <span className="dm-text">{item.msg.content}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const DanmakuOverlay = React.memo(DanmakuOverlayInner);
DanmakuOverlay.displayName = 'DanmakuOverlay';
