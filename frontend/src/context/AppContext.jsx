import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { withServerWake } from '../utils/serverWake';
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

  const wakeOptions = useCallback(() => ({
    check: checkServerHealth,
    onWaiting: ({ elapsedMs }) => setServerWaking(Math.round(elapsedMs / 1000)),
  }), []);

  // Restore session on mount
  useEffect(() => {
    // Opening the page only loads static files from Vercel; Render doesn't hear about
    // the visit until an /api call. Ping it now so it starts while the user types.
    checkServerHealth().catch(() => {});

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
        setServerWaking(null);
        setLoadingUser(false);
        setLoadingLeagues(false);
      });
  }, [wakeOptions]);

  const login = useCallback(async (username, password) => {
    setLoadingLeagues(true);
    let data;
    try {
      data = await withServerWake(() => apiLogin(username, password), wakeOptions());
    } catch (err) {
      setLoadingLeagues(false);
      throw err;
    } finally {
      setServerWaking(null);
    }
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
  }, [wakeOptions]);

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
    <AppContext.Provider value={{ user, leagues, loadingUser, loadingLeagues, error, login, logout, refreshLeagues, updateLeaguePreferences, updateSleeperChat, serverWaking }}>
      {children}
    </AppContext.Provider>
  );
}

export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
};
