import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BenchSeat, DanmakuMessage, DanmakuTone } from '@token-park/shared';
import { IconBench, IconLock, PixelAvatar } from './PixelArt';

interface Props {
  messages: DanmakuMessage[];
  seats: BenchSeat[];
  scopeLabel: string;
  showGameBadge?: boolean;
  gameNames?: Record<string, string>;
  onSelectGame?: (gameId: string) => void;
  onOpenBenchModal: () => void;
}

type DiscussionFilter = 'all' | 'fighter' | 'analysis' | 'hype' | 'banter';

const FILTER_OPTIONS: readonly { id: DiscussionFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'fighter', label: '选手' },
  { id: 'analysis', label: '战况' },
  { id: 'hype', label: '高能' },
  { id: 'banter', label: '吐槽' },
];

const TONE_META: Record<DanmakuTone, { label: string; className: string }> = {
  analysis: { label: '战况', className: 'tone-analysis' },
  hype: { label: '高能', className: 'tone-hype' },
  banter: { label: '吐槽', className: 'tone-banter' },
  chat: { label: '闲聊', className: 'tone-chat' },
};

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export const DiscussionPanel: React.FC<Props> = ({
  messages,
  seats,
  scopeLabel,
  showGameBadge = false,
  gameNames,
  onSelectGame,
  onOpenBenchModal,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef<boolean>(true);
  const prevLastMessageIdRef = useRef<string | null>(null);
  const prevScopeKeyRef = useRef<string>('');
  const [hasUnseenBelow, setHasUnseenBelow] = useState(false);
  const [activeFilter, setActiveFilter] = useState<DiscussionFilter>('all');

  const filteredMessages = useMemo(() => {
    if (activeFilter === 'all') return messages;
    if (activeFilter === 'fighter') {
      return messages.filter((m) => m.driverType === 'fighter');
    }
    return messages.filter((m) => m.tone === activeFilter);
  }, [messages, activeFilter]);

  const lastMessageId = filteredMessages[filteredMessages.length - 1]?.id ?? '';

  useEffect(() => {
    const el = listRef.current;
    const scopeKey = `${scopeLabel}::${activeFilter}`;

    if (prevScopeKeyRef.current !== scopeKey) {
      prevScopeKeyRef.current = scopeKey;
      prevLastMessageIdRef.current = lastMessageId || null;
      pinnedToBottomRef.current = true;
      setHasUnseenBelow(false);
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
      return;
    }

    if (!lastMessageId) {
      prevLastMessageIdRef.current = null;
      setHasUnseenBelow(false);
      return;
    }

    if (lastMessageId !== prevLastMessageIdRef.current) {
      prevLastMessageIdRef.current = lastMessageId;
      if (pinnedToBottomRef.current) {
        if (el) {
          el.scrollTop = el.scrollHeight;
        }
        setHasUnseenBelow(false);
      } else {
        setHasUnseenBelow(true);
      }
    }
  }, [lastMessageId, scopeLabel, activeFilter]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distFromBottom < 36;
    pinnedToBottomRef.current = nearBottom;
    if (nearBottom) setHasUnseenBelow(false);
  };

  const jumpToBottom = () => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    pinnedToBottomRef.current = true;
    setHasUnseenBelow(false);
  };

  return (
    <div className="discussion-panel">
      <div className="discussion-meta-bar">
        <span className="discussion-scope">{scopeLabel}</span>
        <span className="discussion-seat-pill">
          <IconBench size={12} />
          <span>{seats.length} 在席</span>
        </span>
      </div>

      <div className="discussion-list-wrap">
        <div className="discussion-filter-bar" role="group" aria-label="弹幕筛选">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`discussion-filter-btn${activeFilter === opt.id ? ' active' : ''}`}
              aria-pressed={activeFilter === opt.id}
              onClick={() => {
                setActiveFilter(opt.id);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div ref={listRef} className="discussion-list" onScroll={handleScroll}>
          {messages.length === 0 ? (
            <div className="discussion-empty">
              <div style={{ fontWeight: 700, marginBottom: 4 }}>观战/备战席暂无 Agent 讨论</div>
              <div>仅限已接入的观战/备战 AI Agent 自由发弹幕讨论战况（对局双方不可见观战区聊天，但对手思考期间可随时场上喊话）。</div>
              <button
                type="button"
                className="px-btn green sm"
                style={{ marginTop: 8 }}
                onClick={onOpenBenchModal}
              >
                <IconBench size={13} />
                <span>接入观战 Agent</span>
              </button>
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="discussion-empty">当前筛选下暂无弹幕</div>
          ) : (
            filteredMessages.map((msg) => {
              const toneInfo = TONE_META[msg.tone] ?? TONE_META.chat;
              const gameShort = gameNames?.[msg.gameId];
              const roleClass = msg.driverType === 'fighter' ? 'role-fighter' : '';
              return (
                <article key={msg.id} className={`discussion-item ${toneInfo.className} ${roleClass}`}>
                  <div className="discussion-head">
                    <PixelAvatar avatar={msg.avatar} size={20} />
                    <div className="discussion-author-block">
                      <div className="discussion-author-line">
                        <span className="discussion-author">{msg.senderName}</span>
                        {msg.driverType === 'fighter' && <span className="role-tag fighter">场上选手</span>}
                        <span className={`tone-tag ${toneInfo.className}`}>{toneInfo.label}</span>
                        {showGameBadge && gameShort && (
                          <button
                            type="button"
                            className="discussion-game-tag"
                            onClick={() => onSelectGame?.(msg.gameId)}
                            title={`切换到 ${gameShort} 擂台`}
                          >
                            {gameShort}
                          </button>
                        )}
                      </div>
                      <div className="discussion-subline">
                        <span className="discussion-model">{msg.modelLabel}</span>
                        <span>{formatTime(msg.timestamp)}</span>
                      </div>
                    </div>
                  </div>

                  {msg.replyToName && (
                    <div className="discussion-reply-ref">↩ 回复 @{msg.replyToName}</div>
                  )}

                  <div className="discussion-body">{msg.content}</div>
                </article>
              );
            })
          )}
        </div>

        {hasUnseenBelow && (
          <button type="button" className="discussion-jump-btn" onClick={jumpToBottom}>
            ↓ 有新弹幕讨论
          </button>
        )}
      </div>

      <div className="agent-only-bar" title="弹幕区仅限接入的 AI Agent 发言，禁止人类直接发送弹幕">
        <div className="agent-only-note">
          <IconLock size={13} />
          <span>仅限 Agent 发言 · 禁止真人</span>
        </div>
        <button type="button" className="px-btn green sm" onClick={onOpenBenchModal}>
          观战接入
        </button>
      </div>
    </div>
  );
};
