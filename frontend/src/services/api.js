import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  timeout: 15000,
});

// Attach token to every request
api.interceptors.request.use(config => {
  const token = localStorage.getItem('authToken');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Server health (wakes the Render backend; true once it can serve requests)
export const checkServerHealth = () =>
  api.get('/health', { timeout: 8000 }).then(r => r.data?.ok === true);

// Auth
export const login = (username, password) => api.post('/auth/login', password ? { username, password } : { username }).then(r => r.data);
export const sleeperConnect = (password) => api.post('/auth/sleeper-connect', { password }).then(r => r.data);
export const sleeperDisconnect = () => api.post('/auth/sleeper-disconnect').then(r => r.data);
export const logout = () => api.post('/auth/logout').then(r => r.data);
export const getMe = () => api.get('/auth/me').then(r => r.data);

// Leagues
export const getLeagues = (year, options = {}) => {
  const params = {
    ...(year ? { year } : {}),
    ...(options.includeRosters ? { includeRosters: 'true' } : {}),
    ...(typeof options.activeOnly === 'boolean' ? { activeOnly: String(options.activeOnly) } : {}),
  };
  return api.get('/leagues', { params, timeout: 60000 }).then(r => r.data);
};
export const getLeague = (id) => api.get(`/leagues/${id}`).then(r => r.data);
export const updateLeaguePreferences = (id, data) => api.post(`/leagues/${id}/preferences`, data).then(r => r.data);
export const getLeagueAlerts = (id, days = 30) => api.get(`/leagues/${id}/alerts`, { params: { days } }).then(r => r.data);
export const getLeagueDraftTargets = (id) => api.get(`/leagues/${id}/draft-targets`).then(r => r.data);
export const getDevyPool = (id) => api.get(`/leagues/${id}/devy-pool`).then(r => r.data);
export const reportDevyDiscrepancy = (id, data) => api.post(`/leagues/${id}/devy-discrepancy`, data).then(r => r.data);
export const markDevyTaken = (id, data) => api.post(`/leagues/${id}/devy-taken`, data).then(r => r.data);
export const undoDevyTaken = (id, markId) => api.delete(`/leagues/${id}/devy-taken/${markId}`).then(r => r.data);
export const matchDevyChat = (id, data) => api.post(`/leagues/${id}/devy-chat-match`, data).then(r => r.data);
export const getDevyChatPicks = (id, data) => api.post(`/leagues/${id}/devy-chat-picks`, data).then(r => r.data);
export const submitDraftFeedback = (id, data) => api.post(`/leagues/${id}/draft-feedback`, data).then(r => r.data);
export const getLeagueDraftGrade = (id) => api.get(`/leagues/${id}/draft-grade`).then(r => r.data);

// Players
export const getPlayers = (params) => api.get('/players', { params }).then(r => r.data);
export const getPlayer = (id) => api.get(`/players/${id}`).then(r => r.data);
export const importPlayers = (players) => api.post('/players/import', { players }).then(r => r.data);
export const recalculateScores = () => api.post('/players/recalculate-scores').then(r => r.data);

// Draft
export const getActiveDrafts = () => api.get('/draft/active', { timeout: 60000 }).then(r => r.data);
export const getDraftState = (draftId, mode) => api.get(`/draft/${draftId}`, { params: { mode } }).then(r => r.data);
export const getDraftTrades = (draftId, playerId) => api.get(`/draft/${draftId}/trades`, { params: { player: playerId } }).then(r => r.data);
export const getScoutingReport = (draftId, managerId) => api.get(`/draft/${draftId}/scouting/${managerId}`).then(r => r.data);

// Trade Hub
export const getTradeHubSuggestions = () => api.get('/tradehub').then(r => r.data);
// Weak spots and trade ideas for your team in one league. ai=true adds the optional AI write-up.
export const getTeamReport = (leagueId, { mode = 'now', ai = false } = {}) => api
  .get('/tradehub/team-report', { params: { leagueId, mode, ...(ai ? { ai: 1 } : {}) }, timeout: 90000 })
  .then(r => r.data);

// Admin
export const getDataStatus = () => api.get('/admin/data-status').then(r => r.data);
export const refreshRankings = () => api.post('/admin/refresh/rankings').then(r => r.data);
export const refreshDepthCharts = () => api.post('/admin/refresh/depth-charts').then(r => r.data);
export const triggerLearn = () => api.post('/admin/learn').then(r => r.data);
export const getManagerProfiles = () => api.get('/admin/manager-profiles').then(r => r.data);
export const getLeagueManagerProfiles = (leagueId) => api.get('/admin/manager-profiles', { params: { leagueId } }).then(r => r.data);
export const searchManagers = (q) => api.get('/admin/manager-search', { params: { q } }).then(r => r.data);
export const seedRookies = (year) => api.post(`/admin/seed-rookies/${year}`).then(r => r.data);
export const syncSleeperIds = () => api.post('/admin/sync-sleeper-ids').then(r => r.data);
export const importSleeperPlayers = () => api.post('/admin/import-sleeper-players').then(r => r.data);
export const importDevyPlayers = () => api.post('/admin/import-devy-players').then(r => r.data);
export const refreshDevyRankings = () => api.post('/admin/refresh/devy-rankings').then(r => r.data);

export default api;
