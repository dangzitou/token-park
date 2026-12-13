import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  DanmakuArea,
  DanmakuDensity,
  DanmakuOpacity,
  DanmakuPrefs,
  DanmakuSpeed,
} from '../utils/danmakuPrefs';
import { t, type Lang } from '../utils/i18n';

export interface DanmakuSettingsPopoverProps {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  lang?: Lang;
  prefs: DanmakuPrefs;
  onUpdatePrefs: (patch: Partial<DanmakuPrefs>) => void;
  onResetPrefs: () => void;
  onClose: () => void;
  onTableSettings?: () => void;
}

const OPACITY_OPTIONS: readonly { label: string; value: DanmakuOpacity }[] = [
  { label: '淡 45%', value: 0.45 },
  { label: '适中 75%', value: 0.75 },
  { label: '醒目 95%', value: 0.95 },
];

const AREA_OPTIONS: readonly { label: string; value: DanmakuArea }[] = [
  { label: '安全区', value: 'safe' },
  { label: '半屏', value: 'half' },
  { label: '全屏', value: 'full' },
];

const DENSITY_OPTIONS: readonly { label: string; value: DanmakuDensity }[] = [
  { label: '精简', value: 'low' },
  { label: '标准', value: 'normal' },
  { label: '热闹', value: 'high' },
];

const SPEED_OPTIONS: readonly { label: string; value: DanmakuSpeed }[] = [
  { label: '舒缓', value: 'slow' },
  { label: '标准', value: 'normal' },
  { label: '疾风', value: 'fast' },
];

const FIGHTER_SPEECH_OPTIONS: readonly { label: string; value: boolean }[] = [
  { label: '显示', value: true },
  { label: '隐藏', value: false },
];

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 6;
const FALLBACK_POPOVER_WIDTH = 256;
const FALLBACK_POPOVER_HEIGHT = 310;

const DanmakuSettingsPopoverInner: React.FC<DanmakuSettingsPopoverProps> = ({
  open,
  anchorRef,
  lang = 'zh',
  prefs,
  onUpdatePrefs,
  onResetPrefs,
  onClose,
  onTableSettings,
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({
    top: 48,
    left: VIEWPORT_MARGIN,
  });

  const updatePosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const popEl = popoverRef.current;
    const popWidth = popEl && popEl.offsetWidth > 0 ? popEl.offsetWidth : FALLBACK_POPOVER_WIDTH;
    const popHeight = popEl && popEl.offsetHeight > 0 ? popEl.offsetHeight : FALLBACK_POPOVER_HEIGHT;

    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - popWidth - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - popHeight - VIEWPORT_MARGIN);

    const anchorEl = anchorRef.current;
    if (!anchorEl) {
      const fallbackTop = Math.min(56, maxTop);
      setPos((prev) =>
        prev.top === fallbackTop && prev.left === maxLeft
          ? prev
          : { top: fallbackTop, left: maxLeft },
      );
      return;
    }

    const rect = anchorEl.getBoundingClientRect();
    const rawLeft = rect.right - popWidth;
    const clampedLeft = Math.max(VIEWPORT_MARGIN, Math.min(rawLeft, maxLeft));

    const rawTop = rect.bottom + ANCHOR_GAP;
    const clampedTop = Math.max(VIEWPORT_MARGIN, Math.min(rawTop, maxTop));

    setPos((prev) =>
      prev.top === clampedTop && prev.left === clampedLeft
        ? prev
        : { top: clampedTop, left: clampedLeft },
    );
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handleReposition = () => updatePosition();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };

    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, { capture: true, passive: true });
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);

    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, { capture: true });
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [open, anchorRef, onClose, updatePosition]);

  if (!open) return null;

  return (
    <div
      ref={popoverRef}
      className="dm-settings-popover"
      role="dialog"
      aria-label="弹幕显示设置"
      style={{ top: pos.top, left: pos.left }}
    >
      <div className="dm-settings-head">
        <span>弹幕显示设置</span>
        <span className="dm-settings-hint">ESC 关闭</span>
      </div>

      {onTableSettings && (
        <button type="button" className="px-btn sm" onClick={onTableSettings}>狼人杀人数与局时设置</button>
      )}
      <div className="dm-settings-section">
        <div className="dm-settings-label">{t(lang, 'dmOpacity')}</div>
        <div className="dm-seg-group" role="group" aria-label="透明度">
          {OPACITY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`dm-seg-btn${prefs.opacity === opt.value ? ' active' : ''}`}
              aria-pressed={prefs.opacity === opt.value}
              onClick={() => onUpdatePrefs({ opacity: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="dm-settings-section">
        <div className="dm-settings-label">{t(lang, 'dmArea')}</div>
        <div className="dm-seg-group" role="group" aria-label="显示区域">
          {AREA_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`dm-seg-btn${prefs.area === opt.value ? ' active' : ''}`}
              aria-pressed={prefs.area === opt.value}
              onClick={() => onUpdatePrefs({ area: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="dm-settings-section">
        <div className="dm-settings-label">{t(lang, 'dmDensity')}</div>
        <div className="dm-seg-group" role="group" aria-label="弹幕密度">
          {DENSITY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`dm-seg-btn${prefs.density === opt.value ? ' active' : ''}`}
              aria-pressed={prefs.density === opt.value}
              onClick={() => onUpdatePrefs({ density: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="dm-settings-section">
        <div className="dm-settings-label">{t(lang, 'dmSpeed')}</div>
        <div className="dm-seg-group" role="group" aria-label="飘动速度">
          {SPEED_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`dm-seg-btn${prefs.speed === opt.value ? ' active' : ''}`}
              aria-pressed={prefs.speed === opt.value}
              onClick={() => onUpdatePrefs({ speed: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="dm-settings-section">
        <div className="dm-settings-label">{t(lang, 'dmFighterSpeech')}</div>
        <div className="dm-seg-group" role="group" aria-label="选手喊话弹幕">
          {FIGHTER_SPEECH_OPTIONS.map((opt) => (
            <button
              key={String(opt.value)}
              type="button"
              className={`dm-seg-btn${prefs.showFighterSpeech === opt.value ? ' active' : ''}`}
              aria-pressed={prefs.showFighterSpeech === opt.value}
              onClick={() => onUpdatePrefs({ showFighterSpeech: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="dm-settings-footer">
        <span className="dm-settings-hint">仅影响本机观战显示</span>
        <button type="button" className="px-btn subtle sm dm-reset-btn" onClick={onResetPrefs}>
          {t(lang, 'dmReset')}
        </button>
      </div>
    </div>
  );
};

export const DanmakuSettingsPopover = React.memo(DanmakuSettingsPopoverInner);
DanmakuSettingsPopover.displayName = 'DanmakuSettingsPopover';
