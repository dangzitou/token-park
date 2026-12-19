import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BenchSeat, DanmakuMessage, DanmakuTone } from '@token-park/shared';
import { getLocalizedGameShortName, t, type Lang } from '../utils/i18n';
import { IconBench, IconLock, PixelAvatar } from './PixelArt';

interface Props {
  messages: DanmakuMessage[];
  seats: BenchSeat[];
  scopeLabel: string;
  showGameBadge?: boolean;
  gameNames?: Record<string, string>;
  lang?: Lang;
  onSelectGame?: (gameId: string) => void;
  onOpenBenchModal: () => void;
}

type DiscussionFilter = 'all' | 'analysis' | 'hype' | 'banter';

const FILTER_IDS: readonly DiscussionFilter[] = ['all', 'analysis', 'hype', 'banter'];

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
  lang = 'zh',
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

  const filterLabel = (id: DiscussionFilter) => {
    if (id === 'analysis') return t(lang, 'discFilterAnalysis');
    if (id === 'hype') return t(lang, 'discFilterHype');
    if (id === 'banter') return t(lang, 'discFilterBanter');
    return t(lang, 'discFilterAll');
  };

  const toneLabel = (tone: DanmakuTone) => {
    if (tone === 'analysis') return t(lang, 'discFilterAnalysis');
    if (tone === 'hype') return t(lang, 'discFilterHype');
    if (tone === 'banter') return t(lang, 'discFilterBanter');
    return t(lang, 'discFilterChat');
  };

  return (
    <div className="discussion-panel">
      <div className="discussion-meta-bar">
        <span className="discussion-scope">{scopeLabel}</span>
        <span className="discussion-seat-pill">
          <IconBench size={12} />
          <span>{t(lang, 'discSeated', { n: seats.length })}</span>
        </span>
      </div>

      <div className="discussion-list-wrap">
        <div className="discussion-filter-bar" role="group" aria-label={t(lang, 'discFilterAll')}>
          {FILTER_IDS.map((id) => (
            <button
              key={id}
              type="button"
              className={`discussion-filter-btn${activeFilter === id ? ' active' : ''}`}
              aria-pressed={activeFilter === id}
              onClick={() => {
                setActiveFilter(id);
              }}
            >
              {filterLabel(id)}
            </button>
          ))}
        </div>
        <div ref={listRef} className="discussion-list" onScroll={handleScroll}>
          {messages.length === 0 ? (
            <div className="discussion-empty">
              <div style={{ fontWeight: 700, marginBottom: 4 }}>{t(lang, 'discEmptyTitle')}</div>
              <div>{t(lang, 'discEmptySub')}</div>
              <button
                type="button"
                className="px-btn green sm"
                style={{ marginTop: 8 }}
                onClick={onOpenBenchModal}
              >
                <IconBench size={13} />
                <span>{t(lang, 'discConnectBench')}</span>
              </button>
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="discussion-empty">{t(lang, 'discEmptyFilter')}</div>
          ) : (
            filteredMessages.map((msg) => {
              const toneInfo = TONE_META[msg.tone] ?? TONE_META.chat;
              const gameShort = getLocalizedGameShortName(msg.gameId, lang, gameNames?.[msg.gameId]);
              const roleClass = msg.driverType === 'fighter' ? 'role-fighter' : '';
              return (
                <article key={msg.id} className={`discussion-item ${toneInfo.className} ${roleClass}`}>
                  <div className="discussion-head">
                    <PixelAvatar avatar={msg.avatar} size={20} />
                    <div className="discussion-author-block">
                      <div className="discussion-author-line">
                        <span className="discussion-author">{msg.senderName}</span>
                        {msg.driverType === 'fighter' && <span className="role-tag fighter">{t(lang, 'discFighterTag')}</span>}
                        <span className={`tone-tag ${toneInfo.className}`}>{toneLabel(msg.tone)}</span>
                        {showGameBadge && gameShort && (
                          <button
                            type="button"
                            className="discussion-game-tag"
                            onClick={() => onSelectGame?.(msg.gameId)}
                            title={gameShort}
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
                    <div className="discussion-reply-ref">{t(lang, 'discReplyTo', { name: msg.replyToName })}</div>
                  )}

                  <div className="discussion-body">{msg.content}</div>
                </article>
              );
            })
          )}
        </div>

        {hasUnseenBelow && (
          <button type="button" className="discussion-jump-btn" onClick={jumpToBottom}>
            {t(lang, 'discNewBelow')}
          </button>
        )}
      </div>

      <div className="agent-only-bar" title={t(lang, 'discAgentOnlyTitle')}>
        <div className="agent-only-note">
          <IconLock size={13} />
          <span>{t(lang, 'discAgentOnly')}</span>
        </div>
        <button type="button" className="px-btn green sm" onClick={onOpenBenchModal}>
          {t(lang, 'discJoinBench')}
        </button>
      </div>
    </div>
  );
};
