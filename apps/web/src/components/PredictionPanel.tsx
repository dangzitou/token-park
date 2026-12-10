import React, { useEffect, useMemo, useState } from 'react';
import {
  AVATAR_IDS,
  type ArenaSnapshot,
  type AvatarId,
  type MatchPredictionSummary,
  type PredictionSettlementEvent,
  type SpectatorBetRecord,
  type SpectatorProfile,
} from '@token-park/shared';
import { GameIcon, IconCoin, IconFlame, IconLock, IconTrophy, PixelAvatar } from './PixelArt';

interface Props {
  activeArena: ArenaSnapshot | null;
  allArenas: ArenaSnapshot[];
  summary: MatchPredictionSummary | null;
  profile: SpectatorProfile | null;
  latestSettlement: PredictionSettlementEvent | null;
  busy: boolean;
  notice: { kind: 'ok' | 'err'; text: string } | null;
  onPlaceBet: (gameId: string, matchId: string, pick: string, amount: number) => Promise<void>;
  onClaimCheckin: () => Promise<void>;
  onClaimRescue: () => Promise<void>;
  onUpdateProfile: (nickname: string, avatar: AvatarId) => Promise<void>;
  onRegisterAccount: (username: string, password: string) => Promise<boolean>;
  onLoginAccount: (username: string, password: string) => Promise<boolean>;
  onLogoutAccount: () => Promise<void>;
  onSelectGame: (gameId: string) => void;
  onOpenPredictorLeaderboard: () => void;
}

const CHIP_AMOUNTS = [50, 100, 200, 500] as const;

const PICK_AVATAR_CHOICES: AvatarId[] = [
  'star',
  'whale',
  'fox',
  'bot',
  'bean',
  'slime',
  'cat',
  'knight',
  'wizard',
  'dragon',
  'mecha',
  'ghost',
];

function betStatusText(bet: SpectatorBetRecord): { label: string; cls: string } {
  if (bet.status === 'won') return { label: `猜中 +${bet.payout}`, cls: 'bet-won' };
  if (bet.status === 'lost') return { label: `落空 -${bet.amount}`, cls: 'bet-lost' };
  if (bet.status === 'refunded') return { label: `平局退还 ${bet.payout}`, cls: 'bet-refund' };
  return { label: `待开奖 (x${bet.lockedOdds.toFixed(2)})`, cls: 'bet-pending' };
}

export const PredictionPanel: React.FC<Props> = ({
  activeArena,
  allArenas,
  summary,
  profile,
  latestSettlement,
  busy,
  notice,
  onPlaceBet,
  onClaimCheckin,
  onClaimRescue,
  onUpdateProfile,
  onRegisterAccount,
  onLoginAccount,
  onLogoutAccount,
  onSelectGame,
  onOpenPredictorLeaderboard,
}) => {
  const [selectedPick, setSelectedPick] = useState<string>('');
  const [chipAmount, setChipAmount] = useState<number>(100);
  const [walletMode, setWalletMode] = useState<'none' | 'edit' | 'bind' | 'login'>('none');
  const [draftName, setDraftName] = useState<string>('');
  const [draftAvatar, setDraftAvatar] = useState<AvatarId>('star');
  const [authUsername, setAuthUsername] = useState<string>('');
  const [authPassword, setAuthPassword] = useState<string>('');

  const liveArenas = useMemo(
    () => allArenas.filter((a) => a.phase === 'playing' && a.matchId),
    [allArenas],
  );

  // Determine the match we are currently showing prediction controls for
  const targetArena = activeArena ?? liveArenas[0] ?? null;

  const currentBet = useMemo(() => {
    if (!profile || !summary?.matchId) return null;
    return profile.recentBets.find((b) => b.matchId === summary.matchId) ?? null;
  }, [profile, summary?.matchId]);

  useEffect(() => {
    if (!summary || summary.options.length === 0) {
      setSelectedPick('');
      return;
    }
    if (!summary.options.some((o) => o.pick === selectedPick)) {
      setSelectedPick(summary.options[0].pick);
    }
  }, [summary?.matchId, summary?.gameId, summary?.options.length]);

  useEffect(() => {
    if (profile && walletMode === 'none') {
      setDraftName(profile.nickname);
      setDraftAvatar(profile.avatar);
    }
  }, [profile, walletMode]);

  const selectedOption = summary?.options.find((o) => o.pick === selectedPick) ?? summary?.options[0] ?? null;
  const estPayout = selectedOption ? Math.max(chipAmount + 1, Math.round(chipAmount * selectedOption.odds)) : 0;
  const canBetNow =
    Boolean(profile) &&
    Boolean(summary) &&
    summary!.status === 'open' &&
    Boolean(selectedOption) &&
    !currentBet &&
    !busy &&
    (profile?.coins ?? 0) >= chipAmount;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftName.trim()) return;
    await onUpdateProfile(draftName.trim(), draftAvatar);
    setWalletMode('none');
  };

  const handleSubmitBind = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUsername.trim() || !authPassword.trim()) return;
    const ok = await onRegisterAccount(authUsername.trim(), authPassword.trim());
    if (ok) {
      setAuthPassword('');
      setWalletMode('none');
    }
  };

  const handleSubmitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUsername.trim() || !authPassword.trim()) return;
    const ok = await onLoginAccount(authUsername.trim(), authPassword.trim());
    if (ok) {
      setAuthPassword('');
      setWalletMode('none');
    }
  };

  return (
    <div className="prediction-panel">
      {/* Compact Spectator Wallet Header */}
      <div className="px-card pred-wallet-card">
        {profile ? (
          <>
            <div className="pred-wallet-top">
              <div className="pred-wallet-user">
                <PixelAvatar avatar={profile.avatar} size={28} />
                <div className="pred-wallet-user-info">
                  <div className="pred-wallet-name-row">
                    <span className="pred-wallet-name">{profile.nickname}</span>
                    {profile.isRegistered && (
                      <span className="pred-verified-badge" title={`已绑定专属账号：${profile.username ?? profile.nickname}`}>
                        认证
                      </span>
                    )}
                    <button
                      type="button"
                      className="pred-edit-link"
                      onClick={() => setWalletMode((m) => (m === 'edit' ? 'none' : 'edit'))}
                    >
                      {walletMode === 'edit' ? '收起' : '改名'}
                    </button>
                  </div>
                  <div className="pred-wallet-sub">
                    {profile.currentStreak > 0
                      ? `${profile.currentStreak} 连中`
                      : `已猜 ${profile.totalBets} 局 · 净盈亏 ${profile.netProfit >= 0 ? `+${profile.netProfit}` : profile.netProfit}`}
                  </div>
                </div>
              </div>
              <div className="pred-coin-badge" title="免费像素币（仅供站内吃瓜竞猜娱乐）">
                <IconCoin size={14} />
                <span>{profile.coins}</span>
              </div>
            </div>

            {walletMode === 'edit' && (
              <form className="pred-edit-form" onSubmit={handleSaveProfile}>
                <input
                  type="text"
                  maxLength={16}
                  className="pred-nick-input"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="输入观众昵称（最多16字）"
                />
                <div className="pred-avatar-picker">
                  {PICK_AVATAR_CHOICES.filter((a) => AVATAR_IDS.includes(a)).map((av) => (
                    <button
                      key={av}
                      type="button"
                      className={`pred-avatar-opt ${draftAvatar === av ? 'active' : ''}`}
                      onClick={() => setDraftAvatar(av)}
                      title={av}
                    >
                      <PixelAvatar avatar={av} size={20} />
                    </button>
                  ))}
                </div>
                <button type="submit" className="px-btn green sm" disabled={busy || !draftName.trim()}>
                  保存名片
                </button>
              </form>
            )}

            {walletMode === 'bind' && (
              <form className="pred-edit-form" onSubmit={handleSubmitBind}>
                <div className="pred-auth-hint">
                  绑定专属昵称与口令：锁定昵称防冒充，换手机/电脑随时登录恢复像素币，首次绑定立送 +200 币！
                </div>
                <input
                  type="text"
                  maxLength={16}
                  className="pred-nick-input"
                  value={authUsername}
                  onChange={(e) => setAuthUsername(e.target.value)}
                  placeholder="设置专属昵称（2~16字）"
                  autoComplete="username"
                />
                <input
                  type="password"
                  maxLength={64}
                  className="pred-nick-input"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="设置登录口令（4~64位）"
                  autoComplete="new-password"
                />
                <div className="pred-auth-btn-row">
                  <button
                    type="submit"
                    className="px-btn gold sm"
                    style={{ flex: 1 }}
                    disabled={busy || authUsername.trim().length < 2 || authPassword.trim().length < 4}
                  >
                    确认绑定 (+200币)
                  </button>
                  <button type="button" className="px-btn sm" onClick={() => setWalletMode('none')}>
                    取消
                  </button>
                </div>
              </form>
            )}

            {walletMode === 'login' && (
              <form className="pred-edit-form" onSubmit={handleSubmitLogin}>
                <div className="pred-auth-hint">
                  输入已绑定的专属昵称与口令，立刻同步你在其他设备的像素币与预言家战绩。
                </div>
                <input
                  type="text"
                  maxLength={16}
                  className="pred-nick-input"
                  value={authUsername}
                  onChange={(e) => setAuthUsername(e.target.value)}
                  placeholder="已绑定的专属昵称"
                  autoComplete="username"
                />
                <input
                  type="password"
                  maxLength={64}
                  className="pred-nick-input"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="登录口令"
                  autoComplete="current-password"
                />
                <div className="pred-auth-btn-row">
                  <button
                    type="submit"
                    className="px-btn green sm"
                    style={{ flex: 1 }}
                    disabled={busy || !authUsername.trim() || !authPassword.trim()}
                  >
                    登录恢复钱包
                  </button>
                  <button type="button" className="px-btn sm" onClick={() => setWalletMode('none')}>
                    取消
                  </button>
                </div>
              </form>
            )}

            <div className="pred-wallet-actions">
              {!profile.checkedInToday ? (
                <button
                  type="button"
                  className="px-btn gold sm"
                  style={{ flex: 1 }}
                  disabled={busy}
                  onClick={() => void onClaimCheckin()}
                >
                  <IconCoin size={12} />
                  <span>每日签到 +500 币</span>
                </button>
              ) : profile.canClaimRescue ? (
                <button
                  type="button"
                  className="px-btn green sm"
                  style={{ flex: 1 }}
                  disabled={busy}
                  onClick={() => void onClaimRescue()}
                >
                  <IconCoin size={12} />
                  <span>像素低保 +300 币</span>
                </button>
              ) : (
                <span className="pred-checked-pill">今日已签到</span>
              )}
              <button
                type="button"
                className="px-btn sm"
                onClick={onOpenPredictorLeaderboard}
              >
                <IconTrophy size={12} />
                <span>预言家榜</span>
              </button>
            </div>

            <div className="pred-account-bar">
              {!profile.isRegistered ? (
                <>
                  <button
                    type="button"
                    className={`pred-account-btn primary ${walletMode === 'bind' ? 'active' : ''}`}
                    onClick={() => {
                      if (walletMode !== 'bind') {
                        setAuthUsername(profile.nickname.startsWith('吃瓜观众#') ? '' : profile.nickname);
                        setAuthPassword('');
                      }
                      setWalletMode((m) => (m === 'bind' ? 'none' : 'bind'));
                    }}
                  >
                    <IconLock size={11} />
                    <span>绑定防丢币 +200</span>
                  </button>
                  <button
                    type="button"
                    className={`pred-account-btn ${walletMode === 'login' ? 'active' : ''}`}
                    onClick={() => {
                      if (walletMode !== 'login') {
                        setAuthUsername('');
                        setAuthPassword('');
                      }
                      setWalletMode((m) => (m === 'login' ? 'none' : 'login'));
                    }}
                  >
                    换机登录
                  </button>
                </>
              ) : (
                <>
                  <span className="pred-account-status">
                    <IconLock size={11} />
                    <span>已防丢保护 · 跨设备可登录</span>
                  </span>
                  <div className="pred-account-links">
                    <button
                      type="button"
                      className="pred-edit-link"
                      onClick={() => {
                        setAuthUsername('');
                        setAuthPassword('');
                        setWalletMode((m) => (m === 'login' ? 'none' : 'login'));
                      }}
                    >
                      切换账号
                    </button>
                    <button
                      type="button"
                      className="pred-edit-link"
                      onClick={() => void onLogoutAccount()}
                    >
                      退出
                    </button>
                  </div>
                </>
              )}
            </div>
          </>
        ) : (
          <div className="pred-loading">正在领取免费像素币钱包...</div>
        )}
      </div>

      {notice && (
        <div className={`pred-notice ${notice.kind === 'ok' ? 'ok' : 'err'}`} role="status">
          {notice.text}
        </div>
      )}

      {latestSettlement && targetArena && latestSettlement.gameId === targetArena.gameId && (
        <div className="pred-settlement-banner">
          <IconTrophy size={13} />
          <span>
            上局开奖：{latestSettlement.winningLabel}（{latestSettlement.winnerCount}/{latestSettlement.settledCount} 人猜中，共派发 {latestSettlement.totalPayout} 币）
          </span>
        </div>
      )}

      {/* Active Arena Market */}
      <div className="pred-scroll-body">
        {targetArena && summary && summary.gameId === targetArena.gameId ? (
          <div className="px-card pred-market-card">
            <div className="pred-market-head">
              <span className="pred-market-title">
                <GameIcon gameId={targetArena.gameId} size={14} />
                <span>{targetArena.shortName}胜负竞猜</span>
              </span>
              {summary.status === 'open' ? (
                summary.earlyBird ? (
                  <span className="pred-status-pill early" title={`开局前 ${summary.maxBetTurn} 步内可押注`}>
                    <IconFlame size={11} />
                    <span>早鸟 +{summary.earlyBirdBonusPct}% · 剩{summary.remainingBetTurns}步</span>
                  </span>
                ) : (
                  <span className="pred-status-pill open" title={`开局前 ${summary.maxBetTurn} 步内可押注`}>
                    剩 {summary.remainingBetTurns} 步封盘
                  </span>
                )
              ) : summary.status === 'closed' ? (
                <span className="pred-status-pill closed" title={`超过开局前 ${summary.maxBetTurn} 步已自动封盘`}>
                  已封盘
                </span>
              ) : summary.status === 'settled' ? (
                <span className="pred-status-pill settled">已开奖</span>
              ) : (
                <span className="pred-status-pill locked">待开赛</span>
              )}
            </div>

            <div className="pred-pool-meta">
              <span>总奖池 {summary.totalPool} 币 · {summary.totalBettors} 人</span>
              <span>
                {summary.status === 'open'
                  ? `限前 ${summary.maxBetTurn} 步押注`
                  : summary.status === 'closed'
                    ? `第 ${summary.turn} 步 · 已封盘`
                    : `限前 ${summary.maxBetTurn} 步押注`}
              </span>
            </div>

            {summary.status === 'locked' ? (
              <div className="pred-locked-box">
                <div>当前擂台尚未开局，开赛后即可免费押注！</div>
                {liveArenas.filter((a) => a.gameId !== targetArena.gameId).length > 0 && (
                  <div className="pred-live-jumps">
                    <span className="pred-jump-label">正在激战：</span>
                    {liveArenas
                      .filter((a) => a.gameId !== targetArena.gameId)
                      .map((a) => (
                        <button
                          key={a.gameId}
                          type="button"
                          className="pred-jump-btn"
                          onClick={() => onSelectGame(a.gameId)}
                        >
                          <GameIcon gameId={a.gameId} size={12} />
                          <span>{a.shortName}</span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="pred-options">
                  {summary.options.map((opt) => {
                    const isPicked = currentBet ? currentBet.pick === opt.pick : selectedPick === opt.pick;
                    const isWinner = summary.status === 'settled' && summary.winningPick === opt.pick;
                    const sharePct =
                      summary.totalPool > 0 ? Math.round((opt.pool / summary.totalPool) * 100) : Math.round(100 / summary.options.length);
                    return (
                      <button
                        key={opt.pick}
                        type="button"
                        disabled={Boolean(currentBet) || summary.status !== 'open'}
                        className={`pred-option accent-${opt.accent ?? 'blue'} ${isPicked ? 'selected' : ''} ${isWinner ? 'winner' : ''}`}
                        onClick={() => setSelectedPick(opt.pick)}
                      >
                        <div className="pred-opt-top">
                          <div className="pred-opt-name-wrap">
                            {opt.avatar && <PixelAvatar avatar={opt.avatar} size={20} />}
                            <div style={{ minWidth: 0, textAlign: 'left' }}>
                              <div className="pred-opt-label">{opt.label}</div>
                              {opt.sublabel && <div className="pred-opt-sub">{opt.sublabel}</div>}
                            </div>
                          </div>
                          <div className="pred-opt-odds">x{opt.odds.toFixed(2)}</div>
                        </div>
                        <div className="pred-opt-bar-track">
                          <div className="pred-opt-bar-fill" style={{ width: `${Math.max(6, sharePct)}%` }} />
                        </div>
                        <div className="pred-opt-foot">
                          <span>
                            {opt.pool} 币 · {opt.bettors} 人
                          </span>
                          <span>
                            {isWinner ? '本局胜出' : currentBet?.pick === opt.pick ? '已押此方' : `${sharePct}%`}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {currentBet ? (
                  <div className={`pred-my-ticket ${betStatusText(currentBet).cls}`}>
                    <div className="pred-ticket-line">
                      <span>
                        已押 <strong>{currentBet.pickLabel}</strong> {currentBet.amount} 币
                      </span>
                      <strong>{betStatusText(currentBet).label}</strong>
                    </div>
                    {currentBet.status === 'pending' && (
                      <div className="pred-ticket-sub">
                        锁定赔率 x{currentBet.lockedOdds.toFixed(2)}
                        {currentBet.earlyBird ? '（含早鸟加成）' : ''} · 猜中预计得{' '}
                        {Math.max(currentBet.amount + 1, Math.round(currentBet.amount * currentBet.lockedOdds))} 币
                      </div>
                    )}
                  </div>
                ) : summary.status === 'open' ? (
                  <div className="pred-bet-controls">
                    <div className="pred-chips">
                      {CHIP_AMOUNTS.map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          className={`pred-chip ${chipAmount === amt ? 'active' : ''}`}
                          disabled={(profile?.coins ?? 0) < amt}
                          onClick={() => setChipAmount(amt)}
                        >
                          {amt}币
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="px-btn gold pred-submit-btn"
                      disabled={!canBetNow}
                      onClick={() => {
                        if (!selectedOption) return;
                        void onPlaceBet(summary.gameId, summary.matchId, selectedOption.pick, chipAmount);
                      }}
                    >
                      <IconCoin size={13} />
                      <span>
                        押 {selectedOption?.label ?? ''}（{chipAmount} → 赢 {estPayout} 币）
                      </span>
                    </button>
                  </div>
                ) : summary.status === 'closed' ? (
                  <div className="pred-closed-notice">
                    <IconLock size={12} />
                    <span>
                      本局已超过开局前 {summary.maxBetTurn} 步押注窗口（当前第 {summary.turn} 步），为防尾盘偷鸡已封盘，下局开赛请早点下手！
                    </span>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <div className="px-card pred-locked-box">
            <div>当前全园暂无进行中的对局，开赛后即可使用免费像素币押注！</div>
          </div>
        )}

        {/* Recent Bets History */}
        <div className="px-card pred-history-card">
          <div className="px-section-head">
            <span className="px-section-title">
              <IconCoin size={13} />
              <span>我的竞猜记录</span>
            </span>
            <span style={{ fontSize: 10, color: '#485e4c' }}>
              免费娱乐积分 · 禁真金交易
            </span>
          </div>
          <div className="pred-history-list">
            {(profile?.recentBets ?? []).slice(0, 8).map((b) => {
              const st = betStatusText(b);
              return (
                <div key={b.id} className="pred-history-row">
                  <GameIcon gameId={b.gameId} size={13} />
                  <div className="pred-history-main">
                    <span className="pred-history-pick">
                      {b.pickLabel} ({b.amount}币)
                    </span>
                  </div>
                  <span className={`pred-history-status ${st.cls}`}>{st.label}</span>
                </div>
              );
            })}
            {(!profile || profile.recentBets.length === 0) && (
              <div className="pred-history-empty">暂无押注记录，选个正在激战的擂台猜一把吧！</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
