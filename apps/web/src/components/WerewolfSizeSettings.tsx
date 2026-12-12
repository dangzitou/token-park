import React, { useState } from 'react';
import type { ArenaSnapshot } from '@token-park/shared';
import type { Socket } from 'socket.io-client';

export function WerewolfSizeSettings({ arena, socket, now }: {
  arena: ArenaSnapshot;
  socket: Socket | null;
  now: number;
}) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const table = arena.fixedTable;
  const locked = arena.phase !== 'waiting' || arena.draining || !!table?.startsAt;
  const changeSize = async (size: number) => {
    if (!socket?.connected) return setError('连接已断开，请重新连接后再试');
    setSaving(true);
    try {
      setError((await socket.timeout(5000).emitWithAck('werewolf:set_size', size)) ?? '');
    } catch {
      setError('未收到设置结果，请检查连接和当前人数');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="px-field">
      <label>开局人数 · 当前公共擂台</label>
      <div className="nav-tabs" role="group" aria-label="开局人数">
        {[0, ...(arena.allowedPlayerCounts ?? [])].map(size => {
          const active = (table?.size ?? 0) === size;
          return (
            <button key={size} type="button" aria-pressed={active}
              className={`px-btn sm ${active ? '' : 'subtle'}`}
              disabled={locked || saving} onClick={() => changeSize(size)}>
              {size ? size + ' 人' : '自动匹配'}
            </button>
          );
        })}
      </div>
      <div role="status" style={{ fontSize: 12, lineHeight: 1.6 }}>
        {locked ? '人数已锁定，请在等待入座时调整。'
          : table ? `满 ${table.size} 人后倒计时 5 秒开局，仅限本局。连续 10 分钟无人加入将恢复自动匹配（剩余 ${Math.max(0, Math.ceil((table.expiresAt - now) / 60000))} 分钟）。`
          : '自动匹配满 6 人开始组局。想等齐 9 人或 12 人，请先选好人数再报名。'}
        {error && <strong role="alert" style={{ display: 'block' }}>{error}</strong>}
      </div>
    </div>
  );
}
