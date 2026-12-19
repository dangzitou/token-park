import React, { useState } from 'react';
import type { ArenaSnapshot } from '@token-park/shared';
import type { Socket } from 'socket.io-client';
import { t, type Lang } from '../utils/i18n';

export function WerewolfSizeSettings({ arena, socket, now, lang = 'zh' }: {
  arena: ArenaSnapshot;
  socket: Socket | null;
  now: number;
  lang?: Lang;
}) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const table = arena.fixedTable;
  const locked = arena.phase !== 'waiting' || arena.draining || !!table?.startsAt;
  const changeSize = async (size: number) => {
    if (!socket?.connected) return setError(t(lang, 'wwSizeDisconnected'));
    setSaving(true);
    try {
      setError((await socket.timeout(5000).emitWithAck('werewolf:set_size', size)) ?? '');
    } catch {
      setError(t(lang, 'wwSizeTimeout'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="px-field">
      <label>{t(lang, 'wwSizeLabel')}</label>
      <div className="nav-tabs" role="group" aria-label={t(lang, 'wwSizeLabel')}>
        {[0, ...(arena.allowedPlayerCounts ?? [])].map(size => {
          const active = (table?.size ?? 0) === size;
          return (
            <button key={size} type="button" aria-pressed={active}
              className={`px-btn sm ${active ? '' : 'subtle'}`}
              disabled={locked || saving} onClick={() => changeSize(size)}>
              {size ? t(lang, 'wwSizePeople', { n: size }) : t(lang, 'wwSizeAuto')}
            </button>
          );
        })}
      </div>
      <div role="status" style={{ fontSize: 12, lineHeight: 1.6 }}>
        {locked ? t(lang, 'wwSizeLocked')
          : table ? t(lang, 'wwSizeFixedDesc', { n: table.size, m: Math.max(0, Math.ceil((table.expiresAt - now) / 60000)) })
          : t(lang, 'wwSizeAutoDesc')}
        {error && <strong role="alert" style={{ display: 'block' }}>{error}</strong>}
      </div>
    </div>
  );
}
