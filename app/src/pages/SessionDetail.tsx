import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useSessions } from '../hooks/useStorage';
import type { BuyInMethod, CreditSplit, Player, Session } from '../types';
import type { NameRedirect, AllPaymentsResponse } from '../api';
import { fetchSessions, fetchAllPayments } from '../api';
import { aggregateDebts } from '../utils/debts';
import { PlayerRow } from '../components/PlayerRow';
import { CashOutModal } from '../components/CashOutModal';
import { BuyInsModal } from '../components/BuyInsModal';
import { BuyInDialog, type BuyInDetails } from '../components/BuyInDialog';
import {
  getTotalBuyIn,
  getSessionTotals,
  getLiveBalance,
  getOwedBuyIn,
  isNewPlayer,
  formatCurrency,
  formatDate,
} from '../utils/calculations';

export function SessionDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { getSession, updateSession, endSession, setSessionRake, addPlayerToSession, addPlayerBuyIn, updatePlayerBuyIn, deletePlayerBuyIn, cashOutPlayer: cashOutPlayerApi, error, isLoading } = useSessions(id);

  const session = getSession(id || '');

  // Names the server added as someone else because of a merge — from the
  // starting roster (handed over by New Session) or from Add Player. Shown so
  // a wrong merge is caught at the table rather than weeks later.
  const location = useLocation();
  const [redirects, setRedirects] = useState<NameRedirect[]>(
    () => (location.state as { renamed?: NameRedirect[] } | null)?.renamed ?? []
  );

  const [showAddPlayer, setShowAddPlayer] = useState(false);
  const [newPlayerName, setNewPlayerName] = useState('');
  const [cashOutPlayer, setCashOutPlayer] = useState<Player | null>(null);
  // The buy-in dialog: a custom amount, or any rebuy (which asks top-up or
  // stacked). Doubles as double-tap protection on the quick +$ buttons.
  const [buyInDialog, setBuyInDialog] = useState<{ player: Player; amount?: number; method: BuyInMethod } | null>(null);
  const [editBuyInsPlayer, setEditBuyInsPlayer] = useState<Player | null>(null);
  const [showEndSession, setShowEndSession] = useState(false);
  // The rake is counted with the stacks at the end of the night, so it is
  // entered here while the session is live and saved straight away — anyone's
  // phone then shows whether the night adds up. null means showing what is
  // saved; otherwise it holds what is being typed.
  const [rakeDraft, setRakeDraft] = useState<{ amount: string; holder: string } | null>(null);
  const rakeInputRef = useRef<HTMLInputElement>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  // Credit limit: what a player may owe the banker tonight. null means showing
  // what is saved; otherwise it holds what is being typed.
  const [creditDraft, setCreditDraft] = useState<{ limit: string; collector: string } | null>(null);
  // Said once, right after a bank buy-in went over someone's limit.
  const [creditNotice, setCreditNotice] = useState<{ name: string; split: CreditSplit } | null>(null);
  // Every session and payment, for who is new (no credit) and who still owes
  // from earlier nights. Loaded once; a failure just leaves both unshown.
  const [history, setHistory] = useState<{ sessions: Session[]; payments: AllPaymentsResponse['paymentsBySession'] } | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchSessions(), fetchAllPayments()])
      .then(([sessions, payments]) => {
        if (!cancelled) setHistory({ sessions, payments: payments.paymentsBySession });
      })
      .catch((err) => console.error('Error loading credit history:', err));
    return () => { cancelled = true; };
  }, [id]);
  const oldDebts = useMemo(() => {
    const byName = new Map<string, { total: number; sessionCount: number }>();
    if (!history) return byName;
    for (const row of aggregateDebts(history.sessions.filter((s) => s.id !== id), history.payments)) {
      byName.set(row.playerName.trim().toLowerCase(), { total: row.total, sessionCount: row.sessionCount });
    }
    return byName;
  }, [history, id]);

  if (!session) {
    if (isLoading) {
      return (
        <div className="min-h-full bg-bg-primary flex items-center justify-center">
          <div className="text-center">
            <div className="animate-spin text-4xl mb-4">🎲</div>
            <p className="text-text-secondary">Loading session...</p>
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-full bg-bg-primary flex items-center justify-center">
        <div className="text-center">
          <p className="text-text-secondary">Session not found</p>
          <button
            onClick={() => navigate('/')}
            className="mt-4 btn-primary"
          >
            Go Home
          </button>
        </div>
      </div>
    );
  }

  const totals = getSessionTotals(session);
  const balance = getLiveBalance(session);
  const allCashedOut = session.players.length > 0 && session.players.every((p) => p.cashOut !== null);
  const isLive = session.status === 'active';
  const savedRake = session.rakeAmount ?? 0;
  const rakeAmountShown = rakeDraft ? rakeDraft.amount : savedRake > 0 ? String(savedRake) : '';
  const rakeHolderShown = rakeDraft ? rakeDraft.holder : session.rakeHolder ?? '';
  // Online sessions are imported after the game: nothing to enforce.
  const creditApplies = isLive && session.gameType !== 'online';
  const savedLimit = session.creditLimit ?? 500;
  const creditLimitShown = creditDraft ? creditDraft.limit : String(savedLimit);
  const creditCollectorShown = creditDraft ? creditDraft.collector : session.creditCollector ?? '';
  const creditChanged = creditDraft !== null
    && (Number(creditDraft.limit) !== savedLimit || (creditDraft.collector.trim() || null) !== (session.creditCollector ?? null));
  const rakeChanged = rakeDraft !== null
    && ((Number(rakeDraft.amount) || 0) !== savedRake || (rakeDraft.holder.trim() || null) !== (session.rakeHolder ?? null));

  // Re-resolve the cash-out target from the live session on every render, so the
  // modal reflects the latest stored cash-out (the same pattern the buy-ins
  // modal already uses). `cashOutPlayer` is only a handle to which row is open.
  const cashOutTarget = cashOutPlayer
    ? session.players.find((p) => p.id === cashOutPlayer.id) ?? cashOutPlayer
    : null;

  const handleAddPlayer = async () => {
    if (!newPlayerName.trim() || actionLoading) return;

    setActionLoading(true);
    setActionError(null);

    try {
      const updated = await addPlayerToSession(session.id, {
        name: newPlayerName.trim(),
        buyIns: [],
        cashOut: null,
        paymentMethod: 'cash',
      });
      if (updated.renamed?.length) setRedirects(updated.renamed);

      setNewPlayerName('');
      setShowAddPlayer(false);
    } catch {
      setActionError('Failed to add player. Please try again.');
    } finally {
      setActionLoading(false);
    }
  };

  // Returns whether the buy-in was actually saved, so callers keep their modal
  // (and the user's typed input) open on failure instead of closing as if it
  // succeeded — a silently-unlogged rebuy is exactly the audit gap this
  // feature exists to close.
  const handleAddBuyIn = async (
    playerId: string,
    amount: number,
    method: BuyInMethod = 'cash',
    rebuy: { isRebuy?: boolean; rebuyType?: 'top-up' | 'stacked'; stackedHand?: string } = {}
  ): Promise<boolean> => {
    if (actionLoading) return false;

    setActionLoading(true);
    setActionError(null);

    try {
      const updated = await addPlayerBuyIn(session.id, playerId, amount, method, rebuy);
      const name = session.players.find((p) => p.id === playerId)?.name ?? 'This player';
      setCreditNotice(updated.creditSplit ? { name, split: updated.creditSplit } : null);
      return true;
    } catch {
      setActionError('Failed to add buy-in. Please try again.');
      return false;
    } finally {
      setActionLoading(false);
    }
  };

  // Quick +$ buttons: the first buy-in logs instantly; anything after that is a
  // rebuy, so open the dialog instead of logging immediately.
  const handleQuickBuyIn = (player: Player, amount: number, method: BuyInMethod) => {
    if (player.buyIns.length === 0) {
      handleAddBuyIn(player.id, amount, method);
      return;
    }
    setBuyInDialog({ player, amount, method });
  };

  // On failure the dialog stays open with what was typed, so a rebuy isn't
  // silently dropped — the error banner explains what happened.
  const submitBuyInDialog = async ({ amount, method, rebuy }: BuyInDetails): Promise<boolean> => {
    if (!buyInDialog) return false;
    const saved = await handleAddBuyIn(buyInDialog.player.id, amount, method, rebuy);
    if (saved) setBuyInDialog(null);
    return saved;
  };

  const handleCashOut = async (playerId: string, amount: number) => {
    if (actionLoading) return;

    setActionLoading(true);
    setActionError(null);

    try {
      await cashOutPlayerApi(session.id, playerId, amount);
      setCashOutPlayer(null);
    } catch {
      setActionError('Failed to cash out player. Please try again.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleUpdateBuyIn = async (playerId: string, buyInId: string, amount: number, method: BuyInMethod) => {
    if (actionLoading) return;
    setActionLoading(true);
    setActionError(null);
    try {
      await updatePlayerBuyIn(session.id, playerId, buyInId, amount, method);
    } catch {
      setActionError('Failed to update buy-in. Please try again.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteBuyIn = async (playerId: string, buyInId: string) => {
    if (actionLoading) return;
    setActionLoading(true);
    setActionError(null);
    try {
      await deletePlayerBuyIn(session.id, playerId, buyInId);
    } catch {
      setActionError('Failed to delete buy-in. Please try again.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleSaveCredit = async () => {
    if (!creditDraft || actionLoading) return;
    const limit = Number(creditDraft.limit);
    if (creditDraft.limit.trim() === '' || Number.isNaN(limit) || limit < 0) {
      setActionError('Credit limit must be $0 or more.');
      return;
    }
    setActionLoading(true);
    setActionError(null);
    try {
      await updateSession(session.id, { creditLimit: limit, creditCollector: creditDraft.collector.trim() || null });
      setCreditDraft(null);
    } catch {
      setActionError('Failed to save the credit limit. Please try again.');
    } finally {
      setActionLoading(false);
    }
  };

  // Returns whether the rake is now saved, so End Session can wait on it.
  const handleSaveRake = async (): Promise<boolean> => {
    if (!rakeDraft || actionLoading) return !rakeChanged;
    const amount = Number(rakeDraft.amount);
    if (rakeDraft.amount.trim() !== '' && (Number.isNaN(amount) || amount < 0)) {
      setActionError('Donations must be $0 or more.');
      return false;
    }
    setActionLoading(true);
    setActionError(null);
    try {
      await setSessionRake(session.id, amount || 0, rakeDraft.holder.trim() || null);
      setRakeDraft(null);
      return true;
    } catch {
      setActionError('Failed to save the donations. Please try again.');
      return false;
    } finally {
      setActionLoading(false);
    }
  };

  // A rake typed but not saved yet is saved first, so End Session never ends
  // the night on a different figure from the one on screen.
  const openEndSession = async () => {
    setActionError(null);
    if (rakeChanged && !(await handleSaveRake())) return;
    setRakeDraft(null);
    setShowEndSession(true);
  };

  const editRakeFromEndSession = () => {
    setShowEndSession(false);
    rakeInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    rakeInputRef.current?.focus();
  };

  const handleEndSession = async () => {
    if (actionLoading) return;

    setActionLoading(true);
    setActionError(null);

    try {
      // The server merges any duplicate entries — a player who cashed out and
      // rejoined is one person — picks the banker from the merged results, and
      // records the rake saved during the session in the ledger.
      const { merges, rake } = await endSession(session.id);
      setShowEndSession(false);
      navigate(`/session/${session.id}/results`, { state: { merges, rake } });
    } catch {
      setActionError('Failed to end session. Please try again.');
    } finally {
      // Was only cleared on the error path; on success the page relied on
      // navigate() unmounting it, so any nav hiccup left it stuck "Processing…".
      setActionLoading(false);
    }
  };

  return (
    <div className="min-h-full bg-bg-primary">
      {/* Header */}
      <header className="sticky top-0 bg-bg-primary/95 backdrop-blur-sm border-b border-bg-tertiary z-10">
        <div className="max-w-3xl mx-auto px-4 py-4">
          <div className="flex items-center gap-4 mb-2">
            <button
              onClick={() => navigate('/')}
              className="p-2 -ml-2 rounded-full hover:bg-bg-tertiary transition-colors"
            >
              ←
            </button>
            <div className="flex-1">
              <h1 className="text-xl font-bold text-text-primary">
                {session.notes || 'Poker Session'}
              </h1>
              <p className="text-sm text-text-secondary">{formatDate(session.date)}</p>
            </div>
            <button
              onClick={() => navigate(`/session/${session.id}/ev`)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full hover:bg-bg-tertiary transition-colors text-sm text-text-primary"
              title="All-in EV chart"
            >
              🎰 <span className="hidden sm:inline">Luck box</span>
            </button>
            <span
              className={`badge ${
                session.status === 'active' ? 'badge-active' : 'badge-completed'
              }`}
            >
              {session.status === 'active' ? 'Active' : 'Completed'}
            </span>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 pb-32">
        {/* Error Display */}
        {(error || actionError) && (
          <div className="card border-accent-negative mb-4">
            <p className="text-accent-negative font-medium">⚠️ {error || actionError}</p>
          </div>
        )}

        {/* A typed name added as someone else. Usually right — Dre is Jeremy —
            but a wrong merge would otherwise relabel a player silently. */}
        {redirects.length > 0 && (
          <div role="status" className="card border-accent-amber mb-4 flex items-start gap-3">
            <div className="flex-1 text-sm text-text-primary">
              {redirects.map((r) => (
                <p key={r.from}>
                  “{r.from}” was added as <span className="font-semibold">{r.to}</span>.
                </p>
              ))}
              <p className="text-text-secondary mt-1">
                {redirects.length === 1 ? 'The two names were' : 'Those names were'} merged on the aliases page.
                If that isn't the same person, the merge was a mistake and needs undoing.
              </p>
            </div>
            <button
              onClick={() => setRedirects([])}
              aria-label="Dismiss"
              className="p-1 -m-1 rounded-full text-text-tertiary hover:text-text-primary"
            >
              ✕
            </button>
          </div>
        )}

        {/* Loading Overlay for Actions */}
        {actionLoading && (
          <div className="card mb-4 bg-accent-primary/5">
            <p className="text-accent-primary font-medium flex items-center gap-2">
              <span className="animate-spin">🎲</span>
              Processing...
            </p>
          </div>
        )}

        {/* Session Summary */}
        <div className="card mb-6">
          <div className="grid grid-cols-3 gap-4">
            <div className="text-center">
              <p className="text-number-sm text-text-primary tabular-nums">
                {formatCurrency(totals.totalPot)}
              </p>
              <p className="text-xs text-text-tertiary mt-1">Total Pot</p>
            </div>
            <div className="text-center">
              <p className="text-number-sm text-text-primary tabular-nums">
                {formatCurrency(totals.totalCashOut + totals.rake)}
              </p>
              <p className="text-xs text-text-tertiary mt-1">
                Cashed Out{totals.rake > 0 ? ` + ${formatCurrency(totals.rake)} donations` : ''}
              </p>
            </div>
            {/* While anyone still holds chips the gap is just money in play;
                once every stack and the donations are in, it is the check. */}
            <div className="text-center" data-testid="live-balance">
              {balance.state === 'playing' && (
                <>
                  <p className="text-number-sm text-text-primary tabular-nums">{formatCurrency(balance.onTable)}</p>
                  <p className="text-xs text-text-tertiary mt-1">Still on the table</p>
                </>
              )}
              {balance.state === 'balanced' && (
                <>
                  <p className="text-number-sm text-accent-positive">✓</p>
                  <p className="text-xs text-accent-positive mt-1">Balanced</p>
                </>
              )}
              {(balance.state === 'short' || balance.state === 'over') && (
                <>
                  <p className="text-number-sm text-accent-negative tabular-nums">{formatCurrency(balance.by)}</p>
                  <p className="text-xs text-accent-negative mt-1">
                    {balance.state === 'short' ? 'Short — missing' : 'Over — too much counted'}
                  </p>
                </>
              )}
            </div>
          </div>
        </div>

        {/* A credit buy-in went over the limit: the table needs to hear who pays
            whom, now, while the player is still standing there. */}
        {creditNotice && (
          <div role="status" className="card border-accent-amber mb-4 flex items-start gap-3" data-testid="credit-notice">
            <div className="flex-1 text-sm text-text-primary">
              <p>
                <span className="font-semibold">{creditNotice.name}</span>{' '}
                {creditNotice.split.newPlayer ? 'is new, so gets no credit' : `is over the ${formatCurrency(creditNotice.split.limit)} credit limit`}
                {' '}— transfer <span className="font-semibold">{formatCurrency(creditNotice.split.bank)}</span> to{' '}
                <span className="font-semibold">{creditNotice.split.collector || 'the collector'}</span> now.
              </p>
              {creditNotice.split.credit > 0 && (
                <p className="text-text-secondary mt-1">
                  The other {formatCurrency(creditNotice.split.credit)} went on credit.
                </p>
              )}
              <p className="text-text-secondary mt-1">
                If they pay cash instead, change it to Cash under their buy-ins.
              </p>
              {!creditNotice.split.collector && (
                <p className="text-text-secondary mt-1">Nobody is set to collect. Set it under Credit limit.</p>
              )}
            </div>
            <button
              onClick={() => setCreditNotice(null)}
              aria-label="Dismiss"
              className="p-1 -m-1 rounded-full text-text-tertiary hover:text-text-primary"
            >
              ✕
            </button>
          </div>
        )}

        {/* Credit limit: credit up to it is owed to the banker after the game;
            anything over becomes a bank transfer to the collector straight away. */}
        {creditApplies && (
          <div className="card mb-6">
            <h2 className="text-lg font-semibold text-text-primary mb-3">Credit limit</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="credit-limit" className="block text-xs font-medium text-text-secondary mb-1">
                  Each player may owe
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary">$</span>
                  <input
                    id="credit-limit"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    value={creditLimitShown}
                    onChange={(e) => setCreditDraft({ limit: e.target.value, collector: creditCollectorShown })}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSaveCredit(); }}
                    className="input w-full pl-7 tabular-nums"
                    disabled={actionLoading}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="credit-collector" className="block text-xs font-medium text-text-secondary mb-1">
                  Bank transfers go to
                </label>
                <input
                  id="credit-collector"
                  type="text"
                  value={creditCollectorShown}
                  onChange={(e) => setCreditDraft({ limit: creditLimitShown, collector: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleSaveCredit(); }}
                  placeholder="Nick or Stephen"
                  className="input w-full"
                  list="credit-collector-options"
                  disabled={actionLoading}
                />
                <datalist id="credit-collector-options">
                  <option value="Nick" />
                  <option value="Stephen" />
                </datalist>
              </div>
            </div>
            <p className="text-xs text-text-tertiary mt-2">
              Credit over the limit becomes a bank transfer to them straight away. New players get no credit.
            </p>
            {!session.creditCollector && (
              <p className="text-sm text-accent-negative font-medium mt-2" data-testid="collector-missing">
                Who is collecting bank transfers tonight? Enter a name and save.
              </p>
            )}
            {creditChanged && (
              <div className="flex gap-3 mt-3">
                <button
                  onClick={() => { setCreditDraft(null); setActionError(null); }}
                  disabled={actionLoading}
                  className="flex-1 btn-secondary disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveCredit}
                  disabled={actionLoading}
                  className="flex-1 btn-primary disabled:opacity-50"
                >
                  {actionLoading ? 'Saving…' : 'Save credit limit'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Players */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-text-primary">Players</h2>
            <span className="text-sm text-text-secondary">
              {session.players.filter((p) => p.cashOut !== null).length} / {session.players.length} cashed out
            </span>
          </div>

          {session.players.map((player) => (
            <PlayerRow
              key={player.id}
              player={player}
              onAddBuyIn={(amount, method) => handleQuickBuyIn(player, amount, method)}
              onCashOut={() => setCashOutPlayer(player)}
              onEditBuyIns={() => setEditBuyInsPlayer(player)}
              showCustomBuyIn={(method) => setBuyInDialog({ player, method })}
              disabled={actionLoading}
              credit={creditApplies && history ? {
                owed: getOwedBuyIn(player),
                limit: savedLimit,
                newPlayer: isNewPlayer(player.name, session.id, history.sessions),
                collector: session.creditCollector,
              } : undefined}
              oldDebt={oldDebts.get(player.name.trim().toLowerCase())}
            />
          ))}

          {/* Add Player Button */}
          <button
            onClick={() => setShowAddPlayer(true)}
            disabled={actionLoading}
            className="w-full py-4 border-2 border-dashed border-accent-primary-light rounded-xl text-accent-primary font-medium hover:bg-accent-primary/5 transition-colors disabled:opacity-50"
          >
            + Add Player
          </button>

          {/* Rake: counted with the stacks, so it sits with them. Saving only
              records the number — ending the session is what credits whoever
              holds it and tells the donations channel. */}
          {isLive && (
            <div className="card">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-lg font-semibold text-text-primary">Donations</h2>
                {!rakeChanged && savedRake > 0 && (
                  <span className="text-sm text-text-secondary">Saved</span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="live-rake-amount" className="block text-xs font-medium text-text-secondary mb-1">
                    Amount
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary">$</span>
                    <input
                      id="live-rake-amount"
                      ref={rakeInputRef}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      value={rakeAmountShown}
                      onChange={(e) => setRakeDraft({ amount: e.target.value, holder: rakeHolderShown })}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleSaveRake(); }}
                      placeholder="0.00"
                      className="input w-full pl-7 tabular-nums"
                      disabled={actionLoading}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="live-rake-holder" className="block text-xs font-medium text-text-secondary mb-1">
                    Held by
                  </label>
                  <input
                    id="live-rake-holder"
                    type="text"
                    value={rakeHolderShown}
                    onChange={(e) => setRakeDraft({ amount: rakeAmountShown, holder: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSaveRake(); }}
                    placeholder="The banker"
                    className="input w-full"
                    list="live-rake-holder-options"
                    disabled={actionLoading}
                  />
                  <datalist id="live-rake-holder-options">
                    {session.players.map((p) => <option key={p.id} value={p.name} />)}
                  </datalist>
                </div>
              </div>
              <p className="text-xs text-text-tertiary mt-2">
                Leave "Held by" empty and it goes to whoever ends up banking.
              </p>
              {rakeChanged && (
                <div className="flex gap-3 mt-3">
                  <button
                    onClick={() => { setRakeDraft(null); setActionError(null); }}
                    disabled={actionLoading}
                    className="flex-1 btn-secondary disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveRake}
                    disabled={actionLoading}
                    className="flex-1 btn-primary disabled:opacity-50"
                  >
                    {actionLoading ? 'Saving…' : 'Save donations'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Footer */}
      <footer className="fixed bottom-0 left-0 right-0 bg-surface-primary border-t border-bg-tertiary p-4">
        <div className="max-w-3xl mx-auto flex gap-3">
          <button
            onClick={() => navigate(`/session/${session.id}/results`)}
            className="flex-1 btn-secondary"
          >
            View Results
          </button>
          <button
            onClick={openEndSession}
            disabled={!allCashedOut || session.status === 'completed' || actionLoading}
            className="flex-1 btn-primary disabled:opacity-50"
          >
            {actionLoading 
              ? 'Processing...' 
              : session.status === 'completed' 
                ? 'Session Ended' 
                : 'End Session'}
          </button>
        </div>
      </footer>

      {/* End Session: the rake was entered with the stacks, so this only
          confirms it. A night that doesn't add up is flagged, not blocked —
          sometimes a chip is simply gone and the night still has to close. */}
      {showEndSession && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50">
          <div className="bg-surface-primary w-full max-w-md sm:rounded-2xl rounded-t-2xl p-6">
            <h2 className="text-xl font-semibold text-text-primary mb-4">End the session</h2>

            <div className="flex items-center justify-between bg-bg-tertiary rounded-xl px-4 py-3 mb-4">
              <p className="text-text-primary">
                {savedRake > 0
                  ? <>Donations <span className="font-semibold tabular-nums">{formatCurrency(savedRake)}</span>, held by {session.rakeHolder || 'the banker'}</>
                  : 'No donations entered'}
              </p>
              <button onClick={editRakeFromEndSession} className="text-sm font-medium text-accent-primary">
                Edit
              </button>
            </div>

            {(balance.state === 'short' || balance.state === 'over') && (
              <p className="text-sm text-accent-negative mb-4">
                ⚠ The pot is {balance.state} by {formatCurrency(balance.by)}. You can still end the session,
                but it's worth recounting first.
              </p>
            )}
            {balance.state === 'balanced' && (
              <p className="text-sm text-accent-positive mb-4">✓ The pot balances.</p>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => setShowEndSession(false)}
                disabled={actionLoading}
                className="flex-1 btn-secondary disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleEndSession}
                disabled={actionLoading}
                className="flex-1 btn-primary disabled:opacity-50"
              >
                {actionLoading ? 'Ending…' : 'End session'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Player Modal */}
      {showAddPlayer && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50">
          <div className="bg-surface-primary w-full max-w-md sm:rounded-2xl rounded-t-2xl p-6">
            <h2 className="text-xl font-semibold text-text-primary mb-4">Add Player</h2>

            <div className="mb-6">
              <label className="block text-sm font-medium text-text-secondary mb-2">
                Name
              </label>
              <input
                type="text"
                value={newPlayerName}
                onChange={(e) => setNewPlayerName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddPlayer();
                }}
                placeholder="Player name"
                className="input w-full"
                autoFocus
              />
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowAddPlayer(false);
                  setNewPlayerName('');
                }}
                className="flex-1 btn-secondary"
              >
                Cancel
              </button>
              <button
                onClick={handleAddPlayer}
                disabled={!newPlayerName.trim() || actionLoading}
                className="flex-1 btn-primary disabled:opacity-50"
              >
                {actionLoading ? 'Adding...' : 'Add Player'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cash Out Modal — always driven off the LIVE player from session.players,
          never the object captured when the button was tapped, so re-opening
          after an edit shows the stored value rather than stale/blank data.
          Keyed by player id so the amount field re-seeds per player. */}
      {cashOutTarget && (
        <CashOutModal
          key={cashOutTarget.id}
          playerName={cashOutTarget.name}
          currentBuyIn={getTotalBuyIn(cashOutTarget)}
          initialAmount={cashOutTarget.cashOut?.amount ?? null}
          onConfirm={(amount) => handleCashOut(cashOutTarget.id, amount)}
          onCancel={() => { setCashOutPlayer(null); setActionError(null); }}
          isLoading={actionLoading}
          error={actionError}
        />
      )}

      {buyInDialog && (
        <BuyInDialog
          player={buyInDialog.player}
          initialAmount={buyInDialog.amount}
          initialMethod={buyInDialog.method}
          onSubmit={submitBuyInDialog}
          onCancel={() => setBuyInDialog(null)}
          isLoading={actionLoading}
        />
      )}

      {/* Buy-ins Modal */}
      {editBuyInsPlayer && (
        <BuyInsModal
          player={session.players.find(p => p.id === editBuyInsPlayer.id) || editBuyInsPlayer}
          onUpdateBuyIn={(buyInId, amount, method) =>
            handleUpdateBuyIn(editBuyInsPlayer.id, buyInId, amount, method)
          }
          onDeleteBuyIn={(buyInId) =>
            handleDeleteBuyIn(editBuyInsPlayer.id, buyInId)
          }
          onClose={() => setEditBuyInsPlayer(null)}
          isLoading={actionLoading}
        />
      )}
    </div>
  );
}
