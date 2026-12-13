import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  MAHJONG_REGION_PRESETS,
  type MahjongRegion,
  type MahjongRulesConfig,
} from '@token-park/games';

export interface MahjongSettingsPopoverProps {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  rules: MahjongRulesConfig;
  pendingNotice?: string | null;
  saving?: boolean;
  onSelectRegion: (region: MahjongRegion) => void;
  onToggleRule: (patch: Partial<MahjongRulesConfig>) => void;
  onClose: () => void;
}

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 6;
const FALLBACK_POPOVER_WIDTH = 300;
const FALLBACK_POPOVER_HEIGHT = 360;

const REGION_ORDER: MahjongRegion[] = ['guobiao', 'sichuan', 'guangdong', 'hangzhou'];

export const MahjongSettingsPopover: React.FC<MahjongSettingsPopoverProps> = ({
  open,
  anchorRef,
  rules,
  pendingNotice,
  saving = false,
  onSelectRegion,
  onToggleRule,
  onClose,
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
      setPos({ top: Math.min(56, maxTop), left: maxLeft });
      return;
    }

    const rect = anchorEl.getBoundingClientRect();
    const clampedLeft = Math.max(VIEWPORT_MARGIN, Math.min(rect.right - popWidth, maxLeft));
    const clampedTop = Math.max(VIEWPORT_MARGIN, Math.min(rect.bottom + ANCHOR_GAP, maxTop));
    setPos({ top: clampedTop, left: clampedLeft });
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, anchorRef, onClose, updatePosition]);

  if (!open) return null;

  const activePreset = MAHJONG_REGION_PRESETS[rules.region];

  return (
    <div
      ref={popoverRef}
      className="dm-settings-popover mj-settings-popover"
      role="dialog"
      aria-label="麻将地区规则设置"
      style={{
        position: 'fixed',
        top: `${pos.top}px`,
        left: `${pos.left}px`,
        width: 'min(316px, calc(100vw - 16px))',
      }}
    >
      <div className="dm-settings-head">
        <span>麻将规则设置</span>
        <span style={{ fontSize: 10, color: '#94a3b8' }}>
          {saving ? '同步中…' : activePreset.shortName}
        </span>
      </div>

      <div className="dm-settings-row">
        <div className="dm-settings-label">地区规则预设</div>
        <div className="dm-settings-pills" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          {REGION_ORDER.map((rid) => {
            const preset = MAHJONG_REGION_PRESETS[rid];
            const active = rules.region === rid;
            return (
              <button
                key={rid}
                type="button"
                className={`dm-pill-btn ${active ? 'active' : ''}`}
                aria-pressed={active}
                onClick={() => onSelectRegion(rid)}
              >
                {preset.shortName}
              </button>
            );
          })}
        </div>
        <div style={{ fontSize: 11, color: '#64748b', lineHeight: 1.45, marginTop: 4 }}>
          {activePreset.description}
        </div>
      </div>

      <div className="dm-settings-row">
        <div className="dm-settings-label">细项规则开关</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label className="mj-rule-toggle">
            <input
              type="checkbox"
              checked={rules.allowChi}
              onChange={(e) => onToggleRule({ allowChi: e.target.checked })}
            />
            <span>允许吃牌（仅限上家）</span>
          </label>
          <label className="mj-rule-toggle">
            <input
              type="checkbox"
              checked={rules.withHonors}
              onChange={(e) =>
                onToggleRule({
                  withHonors: e.target.checked,
                  baibanWildcard: e.target.checked ? rules.baibanWildcard : false,
                })
              }
            />
            <span>包含风箭字牌（136 张全牌）</span>
          </label>
          <label className="mj-rule-toggle">
            <input
              type="checkbox"
              checked={rules.dingQue}
              onChange={(e) => onToggleRule({ dingQue: e.target.checked })}
            />
            <span>开局定缺一门（川麻规则）</span>
          </label>
          <label className="mj-rule-toggle">
            <input
              type="checkbox"
              checked={rules.bloodBattle}
              onChange={(e) => onToggleRule({ bloodBattle: e.target.checked })}
            />
            <span>血战到底（一家胡后继续）</span>
          </label>
          <label className={`mj-rule-toggle ${!rules.withHonors ? 'disabled' : ''}`}>
            <input
              type="checkbox"
              disabled={!rules.withHonors}
              checked={rules.withHonors && rules.baibanWildcard}
              onChange={(e) => onToggleRule({ baibanWildcard: e.target.checked })}
            />
            <span>白板做财神（杭州百搭）</span>
          </label>
        </div>
      </div>

      {pendingNotice && (
        <div
          style={{
            marginTop: 6,
            padding: '5px 8px',
            background: '#fef3c7',
            border: '1px solid #d97706',
            color: '#92400e',
            fontSize: 11,
          }}
        >
          {pendingNotice}
        </div>
      )}
    </div>
  );
};
