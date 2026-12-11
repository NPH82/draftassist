import { useState, useEffect, useRef, useCallback } from 'react';
import { useApp } from '../../context/AppContext';
import { getDevyChatPicks, sleeperConnect, sleeperDisconnect } from '../../services/api';

const smallBtn = {
  padding: '0.2rem 0.55rem',
  fontSize: '0.7rem',
  borderRadius: 5,
  border: 'none',
  cursor: 'pointer',
  fontWeight: 600,
};

const CONFIDENCE_LABEL = {
  exact: 'full name',
  close: 'close spelling, check',
  surname: 'surname + position, check',
};

/**
 * "Connect Sleeper chat": once connected, the server reads this league's chat and
 * draft chat and lists posts that name an available player. Nothing is hidden
 * until the user taps Taken. Polls while the draft is live.
 */
export default function SleeperChatLive({
  leagueId,
  players,
  draftStatus,
  refreshMs,
  markedThisSession,
  markingKey,
  takenKey,
  onMarkTaken,
}) {
  const { user, updateSleeperChat } = useApp();
  const chat = user?.sleeperChat || { connected: false, status: 'not_connected' };
  const [password, setPassword] = useState('');
  const [showConnect, setShowConnect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [checking, setChecking] = useState(false);
  const playersRef = useRef(players);
  playersRef.current = players;

  const checkChat = useCallback(async () => {
    if (!leagueId) return;
    setChecking(true);
    try {
      const list = (playersRef.current || []).map((p) => ({ name: p.name, position: p.position, sleeperId: p.sleeperId || null }));
      const res = await getDevyChatPicks(leagueId, { players: list });
      setResult(res);
      setError(null);
      if (!res.connected) updateSleeperChat({ connected: false, status: res.status, expiresAt: null });
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not read Sleeper chat right now.');
    } finally {
      setChecking(false);
    }
  }, [leagueId, updateSleeperChat]);

  useEffect(() => {
    if (!chat.connected || !leagueId) return undefined;
    checkChat();
    if (draftStatus !== 'drafting') return undefined;
    const interval = setInterval(checkChat, refreshMs);
    return () => clearInterval(interval);
  }, [chat.connected, leagueId, draftStatus, refreshMs, checkChat]);

  async function handleConnect(e) {
    e.preventDefault();
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      const res = await sleeperConnect(password);
      setPassword('');
      setShowConnect(false);
      updateSleeperChat(res.sleeperChat);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not connect Sleeper chat.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    try {
      const res = await sleeperDisconnect();
      updateSleeperChat(res.sleeperChat);
      setResult(null);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not disconnect.');
    } finally {
      setBusy(false);
    }
  }

  const availableKeys = new Set((players || []).map((p) => takenKey(p)));
  const picks = (result?.picks || [])
    .map((pick) => ({ ...pick, matches: pick.matches.filter((m) => availableKeys.has(takenKey(m)) && !markedThisSession[takenKey(m)]) }))
    .filter((pick) => pick.matches.length > 0);

  if (!chat.connected) {
    const expired = chat.status === 'expired';
    return (
      <div style={{ marginTop: '0.35rem' }}>
        <div className="text-xs text-muted">
          {expired
            ? 'The saved Sleeper chat login stopped working. Reconnect to keep reading chat.'
            : 'Connect Sleeper chat to check league and draft chat for picks automatically.'}
        </div>
        {!showConnect ? (
          <button
            type="button"
            onClick={() => { setShowConnect(true); setError(null); }}
            style={{ ...smallBtn, marginTop: '0.3rem', background: 'var(--bg-primary)', color: 'var(--text-secondary)' }}
          >
            {expired ? 'Reconnect Sleeper chat' : 'Connect Sleeper chat'}
          </button>
        ) : (
          <form onSubmit={handleConnect} style={{ marginTop: '0.3rem' }}>
            <div className="text-xs text-muted" style={{ marginBottom: '0.3rem', lineHeight: 1.45 }}>
              The app signs in to Sleeper once with your password and keeps only Sleeper&apos;s login token,
              encrypted on the server. It only reads chat. After this, the app asks for your Sleeper password when you log in.
            </div>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="Sleeper password"
              aria-label="Sleeper password"
              disabled={busy}
              style={{ width: '100%', fontSize: '0.74rem', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'flex', gap: '0.35rem', marginTop: '0.3rem' }}>
              <button
                type="submit"
                disabled={busy || !password}
                style={{ ...smallBtn, background: 'var(--accent, #6366f1)', color: '#fff', opacity: busy || !password ? 0.6 : 1 }}
              >
                {busy ? 'Connecting…' : 'Connect'}
              </button>
              <button
                type="button"
                onClick={() => { setShowConnect(false); setPassword(''); }}
                style={{ ...smallBtn, background: 'var(--bg-primary)', color: 'var(--text-muted)' }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        {error && <div className="text-xs" style={{ color: 'var(--red, #ef4444)', marginTop: '0.3rem' }}>{error}</div>}
      </div>
    );
  }

  return (
    <div style={{ marginTop: '0.35rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', flexWrap: 'wrap' }}>
        <div className="text-xs text-muted">
          {draftStatus === 'drafting'
            ? `Reading Sleeper chat every ${Math.round(refreshMs / 1000)}s`
            : 'Sleeper chat connected'}
          {result?.checkedAt ? ` · checked ${new Date(result.checkedAt).toLocaleTimeString()}` : ''}
        </div>
        <div style={{ display: 'flex', gap: '0.3rem' }}>
          <button
            type="button"
            onClick={checkChat}
            disabled={checking}
            style={{ ...smallBtn, background: 'var(--bg-primary)', color: 'var(--text-secondary)' }}
          >
            {checking ? 'Checking…' : 'Check chat now'}
          </button>
          <button
            type="button"
            onClick={handleDisconnect}
            disabled={busy}
            style={{ ...smallBtn, background: 'var(--bg-primary)', color: 'var(--text-muted)' }}
          >
            Disconnect
          </button>
        </div>
      </div>
      {error && <div className="text-xs" style={{ color: 'var(--red, #ef4444)', marginTop: '0.3rem' }}>{error}</div>}
      {result?.partial && (
        <div className="text-xs" style={{ color: 'var(--yellow)', marginTop: '0.3rem' }}>
          Only part of the chat could be read this time.
        </div>
      )}
      {result && !error && picks.length === 0 && (
        <div className="text-xs text-muted" style={{ marginTop: '0.3rem' }}>
          No available players named in chat in the last 12 hours.
        </div>
      )}
      {picks.length > 0 && (
        <div style={{ marginTop: '0.35rem' }}>
          <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)', marginBottom: '0.2rem' }}>
            From league chat (tap Taken to confirm)
          </div>
          {picks.map((pick, idx) => (
            <div key={pick.messageId || `pick-${idx}`} style={{ marginBottom: '0.35rem' }}>
              <div className="text-muted" style={{ fontSize: '0.66rem', fontStyle: 'italic' }}>
                {pick.authorName ? `${pick.authorName}: ` : ''}“{pick.line}”
                {pick.createdMs ? ` · ${new Date(pick.createdMs).toLocaleTimeString()}` : ''}
              </div>
              {pick.matches.map((m) => {
                const key = takenKey(m);
                return (
                  <div key={key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', fontSize: '0.74rem', marginTop: '0.12rem' }}>
                    <div>
                      <span className={`pos-${m.position}`} style={{ fontWeight: 700, marginRight: '0.3rem' }}>{m.position}</span>
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{m.name}</span>
                      <span style={{ color: m.confidence === 'exact' ? 'var(--green)' : 'var(--yellow)', fontSize: '0.64rem', marginLeft: '0.35rem' }}>
                        {CONFIDENCE_LABEL[m.confidence]}{m.ambiguous ? ', more than one fits' : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onMarkTaken(m, 'chat')}
                      disabled={markingKey === key}
                      style={{ fontSize: '0.66rem', border: 'none', borderRadius: 4, padding: '0.2rem 0.5rem', cursor: 'pointer', background: 'var(--accent, #6366f1)', color: '#fff', fontWeight: 700 }}
                    >
                      {markingKey === key ? '…' : 'Taken'}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
