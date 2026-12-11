import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import DraftMode from './pages/DraftMode';
import TradeHub from './pages/TradeHub';

// While a saved session is being restored, show nothing, or a note if the server is
// still starting up (Render cold start) so the screen isn't blank for a minute.
function SessionLoading() {
  const { serverWaking } = useApp();
  if (serverWaking === null) return null;
  return (
    <div role="status" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', textAlign: 'center', background: 'var(--bg-primary)' }}>
      <div>
        <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--accent)' }}>DraftAssist</div>
        <div className="text-secondary text-sm" style={{ marginTop: '0.5rem' }}>
          Waking up the server. This can take up to a minute after the app has been idle ({serverWaking}s).
        </div>
      </div>
    </div>
  );
}

function RequireAuth({ children }) {
  const { user, loadingUser } = useApp();
  if (loadingUser) return <SessionLoading />;
  if (!user) return <Navigate to="/" replace />;
  return children;
}

function PublicOnly({ children }) {
  const { user, loadingUser } = useApp();
  if (loadingUser) return <SessionLoading />;
  if (user) return <Navigate to="/dashboard" replace />;
  return children;
}

export default function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <Routes>
          <Route
            path="/"
            element={
              <PublicOnly>
                <Login />
              </PublicOnly>
            }
          />
          <Route
            path="/dashboard"
            element={
              <RequireAuth>
                <Dashboard />
              </RequireAuth>
            }
          />
          <Route
            path="/draft/:draftId"
            element={
              <RequireAuth>
                <DraftMode />
              </RequireAuth>
            }
          />
          <Route
            path="/tradehub"
            element={
              <RequireAuth>
                <TradeHub />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppProvider>
    </BrowserRouter>
  );
}
