import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { withServerWake, monitorServerWake } from '../utils/serverWake';
import { checkServerHealth, getMe, login as apiLogin, logout as apiLogout, getLeagues, updateLeaguePreferences as apiUpdateLeaguePreferences } from '../services/api';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [user, setUser] = useState(null);
  const [leagues, setLeagues] = useState([]);
  const [loadingUser, setLoadingUser] = useState(true);
  const [loadingLeagues, setLoadingLeagues] = useState(false);
  const [error, setError] = useState(null);
  // Seconds spent waiting for the backend to start (Render cold start), or null.
  const [serverWaking, setServerWaking] = useState(null);
  // True when the backend didn't come up within the wait limit.
  const [serverStartFailed, setServerStartFailed] = useState(false);
  const wakeStartRef = useRef(null);

  // One counter for every waiter (page-load health watch, login, session restore).
  const markWaking = useCallback((elapsedMs = 0) => {
    if (wakeStartRef.current === null) wakeStartRef.current = Date.now() - elapsedMs;
    setServerWaking(Math.round((Date.now() - wakeStartRef.current) / 1000));
  }, []);
  const clearWaking = useCallback(() => {
    wakeStartRef.current = null;
    setServerWaking(null);
  }, []);

  const wakeOptions = useCallback(() => ({
    check: checkServerHealth,
    onWaiting: ({ elapsedMs }) => markWaking(elapsedMs),
  }), [markWaking]);

  // Watch the backend from the moment the page opens. Opening the page only loads
  // static files from Vercel, so this health check is what starts a sleeping Render
  // instance. If it hasn't answered within 2s, show the waking note (with a counter)
  // straight away, before the user even presses Connect.
  useEffect(() => {
    let active = true;
    monitorServerWake(checkServerHealth, {
      onSlow: ({ elapsedMs }) => { if (active) markWaking(elapsedMs); },
    }).then((ready) => {
      if (!active) return;
      clearWaking();
      setServerStartFailed(!ready);
    });
    return () => { active = false; };
  }, [markWaking, clearWaking]);

  // Restore session on mount
  useEffect(() => {
    const token = localStorage.getItem('authToken');
    if (!token) { setLoadingUser(false); return; }

    setLoadingLeagues(true);

    withServerWake(() => getMe(), wakeOptions())
      .then(async (u) => {
        setUser(u);
        try {
          const data = await getLeagues();
          setLeagues(data.leagues || []);
          setError(null);
        } catch {
          // Keep authenticated session even if league sync fails temporarily.
          setLeagues([]);
          setError('Could not load leagues right now. Pull to refresh in a moment.');
        }
      })
      .catch((err) => {
        // Only a rejected session logs the user out; a server that is still
        // starting (or gave up starting) keeps the saved login for next time.
        if (err?.response?.status === 401) localStorage.removeItem('authToken');
      })
      .finally(() => {
        clearWaking();
        setLoadingUser(false);
        setLoadingLeagues(false);
      });
  }, [wakeOptions, clearWaking]);

  const login = useCallback(async (username, password) => {
    setLoadingLeagues(true);
    let data;
    try {
      data = await withServerWake(() => apiLogin(username, password), wakeOptions());
    } catch (err) {
      setLoadingLeagues(false);
      throw err;
    } finally {
      clearWaking();
    }
    setServerStartFailed(false);
    localStorage.setItem('authToken', data.token);
    setUser(data.user);
    try {
      const lg = await getLeagues();
      setLeagues(lg.leagues || []);
      setError(null);
    } catch {
      setLeagues([]);
      setError('Could not load leagues right now. Pull to refresh in a moment.');
    } finally {
      setLoadingLeagues(false);
    }
    return data;
  }, [wakeOptions, clearWaking]);

  const updateSleeperChat = useCallback((sleeperChat) => {
    setUser((current) => (current ? { ...current, sleeperChat } : current));
  }, []);

  const logout = useCallback(async () => {
    await apiLogout().catch(() => {});
    localStorage.removeItem('authToken');
    setUser(null);
    setLeagues([]);
    setLoadingLeagues(false);
  }, []);

  const refreshLeagues = useCallback(async () => {
    setLoadingLeagues(true);
    try {
      const data = await getLeagues();
      setLeagues(data.leagues || []);
      setError(null);
    } catch {
      setLeagues([]);
      setError('Could not load leagues right now. Pull to refresh in a moment.');
    } finally {
      setLoadingLeagues(false);
    }
  }, []);

  const updateLeaguePreferences = useCallback(async (leagueId, updates) => {
    const response = await apiUpdateLeaguePreferences(leagueId, updates);
    setLeagues((current) => current.map((league) => (
      league.leagueId === leagueId
        ? {
            ...league,
            ...(typeof response.devyEnabled === 'boolean' ? { devyEnabled: response.devyEnabled } : {}),
            ...(typeof response.idpEnabled === 'boolean' ? { idpEnabled: response.idpEnabled } : {}),
          }
        : league
    )));
    return response;
  }, []);

  return (
    <AppContext.Provider value={{ user, leagues, loadingUser, loadingLeagues, error, login, logout, refreshLeagues, updateLeaguePreferences, updateSleeperChat, serverWaking, serverStartFailed }}>
      {children}
    </AppContext.Provider>
  );
}

export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
};
