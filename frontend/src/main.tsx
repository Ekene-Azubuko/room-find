import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate, Outlet } from "react-router-dom";
import type { ReactNode } from "react";
import { ApiProvider } from "./api/ApiContext";
import { AuthProvider, useAuth } from "./api/AuthContext";
import { Landing } from "./pages/Landing";
import { AuthPage } from "./pages/AuthPage";
import { Setup } from "./pages/Setup";
import { Messages } from "./pages/Messages";
import { Connections } from "./pages/Connections";
import { LikedProfiles } from "./pages/LikedProfiles";
import { Home } from "./pages/Home";
import { RoommateProfile } from "./pages/RoommateProfile";
import { DiscoverHeader } from "./components/DiscoverHeader";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "./styles.css";
import "./discovery.css";
import "./roommate-profile.css";
import "./connections.css";
import "./messages.css";

/** Resolve the cookie session before showing public forms or private content. */
function SessionRoute({ children, guest = false }: { children: ReactNode; guest?: boolean }) {
  const auth = useAuth();
  if (auth.loading)
    return <main className="status-page" role="status">Checking your session…</main>;
  if (auth.error)
    return (
      <main className="status-page">
        <p role="alert">{auth.error}</p>
        <button className="button primary" onClick={auth.reload}>Try again</button>
      </main>
    );
  if (guest) return auth.user ? <Navigate to="/app" replace /> : children;
  return auth.user ? children : <Navigate to="/login" replace />;
}

/** Keep the authenticated shell mounted while only route content changes. */
function ApplicationLayout() {
  return (
    <div className="application-shell">
      <SessionRoute>
        <DiscoverHeader />
        <Outlet />
      </SessionRoute>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <ApiProvider>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<SessionRoute guest><Landing /></SessionRoute>} />
          <Route
            path="/register"
            element={<SessionRoute guest><AuthPage key="register" register /></SessionRoute>}
          />
          <Route path="/login" element={<SessionRoute guest><AuthPage key="login" /></SessionRoute>} />
          <Route element={<ApplicationLayout />}>
            <Route path="/setup" element={<Setup />} />
            <Route path="/app" element={<Home />} />
            <Route path="/app/liked" element={<LikedProfiles />} />
            <Route path="/app/filters" element={<Setup key="filters" filters />} />
            <Route path="/app/messages" element={<Messages />} />
            <Route path="/app/messages/:conversationId" element={<Messages />} />
            <Route path="/app/connections" element={<Connections />} />
            <Route path="/app/roommates/:roommateId" element={<RoommateProfile />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </ApiProvider>
  </BrowserRouter>,
);
