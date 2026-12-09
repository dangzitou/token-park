export type DanmakuOpacity = 0.45 | 0.75 | 0.95;
export type DanmakuArea = 'safe' | 'half' | 'full';
export type DanmakuDensity = 'low' | 'normal' | 'high';
export type DanmakuSpeed = 'slow' | 'normal' | 'fast';

export interface DanmakuPrefs {
  enabled: boolean;
  opacity: DanmakuOpacity;
  area: DanmakuArea;
  density: DanmakuDensity;
  speed: DanmakuSpeed;
  showFighterSpeech: boolean;
}

export const DEFAULT_DANMAKU_PREFS: DanmakuPrefs = {
  enabled: true,
  opacity: 0.95,
  area: 'safe',
  density: 'normal',
  speed: 'normal',
  showFighterSpeech: true,
};

const STORAGE_KEY = 'token-park:danmaku-prefs:v1';

const VALID_OPACITIES: readonly DanmakuOpacity[] = [0.45, 0.75, 0.95];
const VALID_AREAS: readonly DanmakuArea[] = ['safe', 'half', 'full'];
const VALID_DENSITIES: readonly DanmakuDensity[] = ['low', 'normal', 'high'];
const VALID_SPEEDS: readonly DanmakuSpeed[] = ['slow', 'normal', 'fast'];

function isDanmakuOpacity(v: unknown): v is DanmakuOpacity {
  return typeof v === 'number' && (VALID_OPACITIES as readonly number[]).includes(v);
}

function isDanmakuArea(v: unknown): v is DanmakuArea {
  return typeof v === 'string' && (VALID_AREAS as readonly string[]).includes(v);
}

function isDanmakuDensity(v: unknown): v is DanmakuDensity {
  return typeof v === 'string' && (VALID_DENSITIES as readonly string[]).includes(v);
}

function isDanmakuSpeed(v: unknown): v is DanmakuSpeed {
  return typeof v === 'string' && (VALID_SPEEDS as readonly string[]).includes(v);
}

export function loadDanmakuPrefs(): DanmakuPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_DANMAKU_PREFS };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_DANMAKU_PREFS };
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_DANMAKU_PREFS };
    }
    const obj = parsed as Record<string, unknown>;
    return {
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_DANMAKU_PREFS.enabled,
      opacity: isDanmakuOpacity(obj.opacity) ? obj.opacity : DEFAULT_DANMAKU_PREFS.opacity,
      area: isDanmakuArea(obj.area) ? obj.area : DEFAULT_DANMAKU_PREFS.area,
      density: isDanmakuDensity(obj.density) ? obj.density : DEFAULT_DANMAKU_PREFS.density,
      speed: isDanmakuSpeed(obj.speed) ? obj.speed : DEFAULT_DANMAKU_PREFS.speed,
      showFighterSpeech:
        typeof obj.showFighterSpeech === 'boolean'
          ? obj.showFighterSpeech
          : DEFAULT_DANMAKU_PREFS.showFighterSpeech,
    };
  } catch {
    return { ...DEFAULT_DANMAKU_PREFS };
  }
}

export function saveDanmakuPrefs(prefs: DanmakuPrefs): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private mode failures
  }
}
