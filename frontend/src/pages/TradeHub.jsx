import { useEffect, useState } from 'react';
import Layout from '../components/Layout/Layout';
import WinWindowBadge from '../components/WinWindow/WinWindowBadge';
import { getTradeHubSuggestions, getTeamReport } from '../services/api';
import { useApp } from '../context/AppContext';
import { valueSourceHeadline, valueSourceWarnings, assetValueDetail, tradeDifferenceNotes } from '../utils/tradeValueDisplay';
import {
  weakSpotLine, strengthLine, ideaHeadline, balanceBadge, lineupChangeLine, aiStatusMessage, scoringNote,
} from '../utils/teamReportDisplay';

export default function TradeHub() {
  const { leagues } = useApp();
  const [suggestions, setSuggestions] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedLeague, setSelectedLeague] = useState('all');

  useEffect(() => {
    getTradeHubSuggestions()
      .then(d => setSuggestions(d))
      .catch(() => setSuggestions({ byLeague: [] }))
      .finally(() => setLoading(false));
  }, []);

  const groups = suggestions?.byLeague || [];
  const visible = selectedLeague === 'all' ? groups : groups.filter(g => g.leagueId === selectedLeague);

  return (
    <Layout>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.3rem', fontWeight: 700 }}>Trade Hub</h1>
          <p className="text-secondary text-sm">Off-season trade opportunities across your leagues</p>
        </div>

        {/* League filter */}
        <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
          <button className={`toggle-btn ${selectedLeague === 'all' ? 'active' : ''}`} onClick={() => setSelectedLeague('all')}>
            All Leagues
          </button>
          {leagues.map(lg => (
            <button
              key={lg.leagueId}
              className={`toggle-btn ${selectedLeague === lg.leagueId ? 'active' : ''}`}
              onClick={() => setSelectedLeague(lg.leagueId)}
            >
              {lg.name}
            </button>
          ))}
        </div>

        {!loading && <ValueSourcesBanner meta={suggestions?.valueSources} />}

        <TeamCheckup leagueId={selectedLeague === 'all' ? null : selectedLeague} />

        {loading && <div className="text-secondary text-sm">Loading trade suggestions...</div>}

        {!loading && visible.length === 0 && (
          <div className="card text-secondary text-sm" style={{ textAlign: 'center', padding: '2rem' }}>
            No trade suggestions available. Add more leagues from your Sleeper account.
          </div>
        )}

        {visible.map(group => (
          <section key={group.leagueId}>
            <h2 className="font-semibold" style={{ marginBottom: group.valueSettings ? '0.2rem' : '0.75rem' }}>{group.leagueName}</h2>
            {group.valueSettings && (
              <div className="text-xs text-muted" style={{ marginBottom: '0.75rem' }}>Values for {group.valueSettings}</div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {(group.trades || []).map((t, i) => (
                <TradeSuggestionCard key={i} trade={t} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </Layout>
  );
}

function ValueSourcesBanner({ meta }) {
  if (!meta) return null;
  const warnings = valueSourceWarnings(meta);
  return (
    <div className="card text-xs text-secondary" style={{ padding: '0.6rem 0.8rem' }}>
      <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{valueSourceHeadline(meta)}</div>
      <div style={{ marginTop: '0.2rem' }}>
        {meta.dynastyprocess?.label && <>DynastyProcess: {meta.dynastyprocess.label} · </>}
        Check a deal on{' '}
        {meta.ktc?.calculatorUrl && <a href={meta.ktc.calculatorUrl} target="_blank" rel="noopener noreferrer">KTC</a>}
        {meta.ktc?.calculatorUrl && meta.dynastyProcessCalculatorUrl && ' or '}
        {meta.dynastyProcessCalculatorUrl && <a href={meta.dynastyProcessCalculatorUrl} target="_blank" rel="noopener noreferrer">DynastyProcess</a>}
      </div>
      {warnings.map((w, i) => (
        <div key={i} className="text-yellow" style={{ marginTop: '0.2rem' }}>{w}</div>
      ))}
    </div>
  );
}

function AssetLine({ asset }) {
  const detail = assetValueDetail(asset);
  return (
    <div>
      {asset.label}
      {detail.line && <span className="text-muted"> · {detail.line}</span>}
    </div>
  );
}

function TradeSuggestionCard({ trade }) {
  const [expanded, setExpanded] = useState(false);
  const differences = tradeDifferenceNotes(trade);

  return (
    <div className="card">
      <div className="flex justify-between items-start">
        <div>
          <div className="font-semibold">{trade.summary || `Deal with ${trade.targetManager?.username}`}</div>
          <div className="text-xs text-secondary" style={{ marginTop: '0.2rem' }}>{trade.reason}</div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexShrink: 0 }}>
          {trade.fairness && (
            <span className={`badge ${trade.fairness.isFair ? 'text-green' : 'text-yellow'}`} style={{ background: 'transparent', border: '1px solid currentColor' }}>
              {trade.fairness.isFair ? 'Fair' : `~${trade.fairness.deltaPercent}%`}
            </span>
          )}
          <button className="btn btn-ghost text-xs" onClick={() => setExpanded(e => !e)}>
            {expanded ? 'Less' : 'Details'}
          </button>
        </div>
      </div>

      {differences.map((note, i) => (
        <div key={i} className="text-xs text-yellow" style={{ marginTop: '0.35rem' }}>Sites disagree: {note}</div>
      ))}

      {expanded && (
        <div style={{ marginTop: '0.75rem', display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
          {/* Target manager */}
          <div style={{ flex: 1, minWidth: 200 }}>
            <div className="text-xs font-semibold text-muted" style={{ marginBottom: '0.3rem' }}>
              {trade.targetManager?.username}
            </div>
            {trade.targetManager?.winWindow && (
              <WinWindowBadge label={trade.targetManager.winWindow} reason={null} />
            )}
            <div className="text-xs" style={{ marginTop: '0.35rem' }}>
              {(trade.targetAssets || []).map((a, i) => (
                <AssetLine key={i} asset={a} />
              ))}
            </div>
          </div>

          {/* You give */}
          <div style={{ flex: 1, minWidth: 200 }}>
            <div className="text-xs font-semibold text-muted" style={{ marginBottom: '0.3rem' }}>You Give</div>
            <div className="text-xs">
              {(trade.yourAssets || []).map((a, i) => (
                <AssetLine key={i} asset={a} />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const TONE_CLASS = { fair: 'text-green', over: 'text-yellow', under: 'text-accent' };

// Weak spots on your team in one league, with trade ideas to fix them.
function TeamCheckup({ leagueId }) {
  const [mode, setMode] = useState('now');
  const [report, setReport] = useState(null);
  const [aiAvailable, setAiAvailable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!leagueId) {
      setReport(null);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    setReport(null);
    getTeamReport(leagueId, { mode })
      .then((d) => {
        if (cancelled) return;
        setReport(d.reports?.[0] || null);
        setAiAvailable(Boolean(d.aiAvailable));
      })
      .catch(() => { if (!cancelled) setError('Could not check this team right now. Try again in a minute.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [leagueId, mode]);

  const writeUp = () => {
    setAiLoading(true);
    getTeamReport(leagueId, { mode, ai: true })
      .then((d) => {
        const next = d.reports?.[0];
        if (next) setReport(next);
        setAiAvailable(Boolean(d.aiAvailable));
      })
      .catch(() => setReport(r => (r ? { ...r, ai: { status: 'error', message: 'The AI write-up failed. The suggestions below still stand.' } } : r)))
      .finally(() => setAiLoading(false));
  };

  if (!leagueId) {
    return (
      <div className="card text-sm text-secondary">
        <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>Team check-up</div>
        Pick a league above to see the weakest spots in your starting lineup and trades that would fix them.
      </div>
    );
  }

  const ai = report?.ai;
  const aiIdeas = ai?.status === 'ok' ? ai.ideas || {} : {};
  const aiNote = aiStatusMessage(ai, aiAvailable);

  return (
    <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="flex justify-between items-start" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
        <div>
          <h2 className="font-semibold">Team check-up{report?.leagueName ? `: ${report.leagueName}` : ''}</h2>
          {report && <div className="text-xs text-muted">{scoringNote(report)}</div>}
        </div>
        <div className="flex gap-2">
          <button className={`toggle-btn ${mode === 'now' ? 'active' : ''}`} onClick={() => setMode('now')}>This season</button>
          <button className={`toggle-btn ${mode === 'dynasty' ? 'active' : ''}`} onClick={() => setMode('dynasty')}>Dynasty</button>
        </div>
      </div>

      {loading && <div className="text-secondary text-sm">Checking your lineup against the league...</div>}
      {error && <div className="text-red text-sm">{error}</div>}
      {report?.note && <div className="text-yellow text-xs">{report.note}</div>}
      {report?.error && <div className="text-yellow text-sm">{report.error}</div>}

      {report && !report.error && (
        <>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div className="text-xs font-semibold text-muted" style={{ marginBottom: '0.3rem' }}>Weak spots</div>
              {report.weakSpots.length === 0 && <div className="text-sm text-secondary">No starting spot is clearly below the league median.</div>}
              {report.weakSpots.map(w => (
                <div key={w.key} className="text-sm text-red">{weakSpotLine(w, report.unit)}</div>
              ))}
            </div>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div className="text-xs font-semibold text-muted" style={{ marginBottom: '0.3rem' }}>Strengths</div>
              {report.strengths.length === 0 && <div className="text-sm text-secondary">None in the league's top quarter.</div>}
              {report.strengths.map(s => (
                <div key={s.key} className="text-sm text-green">{strengthLine(s)}</div>
              ))}
            </div>
          </div>

          {report.weakSpots.length > 0 && (
            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
              <button className="btn btn-secondary text-xs" onClick={writeUp} disabled={aiLoading || !aiAvailable}>
                {aiLoading ? 'Writing...' : 'Write it up with AI'}
              </button>
              {aiNote && <span className="text-xs text-muted">{aiNote}</span>}
            </div>
          )}
          {ai?.status === 'ok' && ai.teamSummary && <div className="text-sm">{ai.teamSummary}</div>}

          {report.weakSpots.length > 0 && report.ideas.length === 0 && (
            <div className="text-sm text-secondary">No trade in this league fixes these spots at a fair price right now.</div>
          )}
          {report.ideas.map(idea => (
            <TeamIdeaCard key={idea.id} idea={idea} ai={aiIdeas[idea.id]} />
          ))}
        </>
      )}
    </section>
  );
}

function TeamIdeaCard({ idea, ai }) {
  const [expanded, setExpanded] = useState(false);
  const badge = balanceBadge(idea.fairness);
  return (
    <div className="card" style={{ background: 'var(--bg-primary)' }}>
      <div className="flex justify-between items-start" style={{ gap: '0.5rem' }}>
        <div>
          <div className="font-semibold">{ideaHeadline(idea)}</div>
          <div className="text-xs text-secondary" style={{ marginTop: '0.2rem' }}>
            Fixes {idea.weakSpot} · {lineupChangeLine(idea)}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexShrink: 0 }}>
          {badge && (
            <span className={`badge ${TONE_CLASS[badge.tone]}`} style={{ background: 'transparent', border: '1px solid currentColor' }}>
              {badge.text}
            </span>
          )}
          <button className="btn btn-ghost text-xs" onClick={() => setExpanded(e => !e)}>
            {expanded ? 'Less' : 'Details'}
          </button>
        </div>
      </div>

      <div style={{ marginTop: '0.6rem', display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div className="text-xs font-semibold text-muted" style={{ marginBottom: '0.3rem' }}>You get</div>
          <div className="text-xs">{idea.getAssets.map((a, i) => <AssetLine key={i} asset={a} />)}</div>
        </div>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div className="text-xs font-semibold text-muted" style={{ marginBottom: '0.3rem' }}>You give</div>
          <div className="text-xs">{idea.giveAssets.map((a, i) => <AssetLine key={i} asset={a} />)}</div>
        </div>
      </div>

      {(idea.valueNotes || []).map((note, i) => (
        <div key={i} className="text-xs text-yellow" style={{ marginTop: '0.35rem' }}>Sites disagree: {note}</div>
      ))}
      {idea.rosterNote && <div className="text-xs text-muted" style={{ marginTop: '0.35rem' }}>{idea.rosterNote}</div>}

      {ai && (
        <div className="text-sm" style={{ marginTop: '0.5rem' }}>
          <div>{ai.writeup}</div>
          {ai.pitch && <div className="text-xs text-secondary" style={{ marginTop: '0.25rem' }}>Message idea: “{ai.pitch}”</div>}
        </div>
      )}

      {expanded && (
        <div style={{ marginTop: '0.6rem' }}>
          {idea.partner?.winWindow && <WinWindowBadge label={idea.partner.winWindow} reason={null} />}
          <ul className="text-xs text-secondary" style={{ marginTop: '0.4rem', paddingLeft: '1rem' }}>
            {idea.reasons.map((r, i) => <li key={i}>{r}</li>)}
          </ul>
          {idea.partnerWeakSpots?.length > 0 && (
            <div className="text-xs text-muted">Their weak spots: {idea.partnerWeakSpots.join(', ')}</div>
          )}
        </div>
      )}
    </div>
  );
}
