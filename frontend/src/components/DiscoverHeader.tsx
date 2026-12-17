import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../api/AuthContext";
import { useApi } from "../api/ApiContext";
import { ApiError } from "../api/client";
import { ThemeToggle } from "./ThemeToggle";
import { Icon } from "./Icon";

/** Show the shared application navigation and accessible account menu. */
export function DiscoverHeader() {
  const auth = useAuth();
  const api = useApi();
  const navigate = useNavigate();
  const location = useLocation();
  const accountMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    // A persistent header must close its menu after navigating to another page.
    if (accountMenu.current) accountMenu.current.open = false;
  }, [location.pathname]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Clear the cookie session before returning to sign in. */
  async function logout() {
    setBusy(true);
    setError("");
    try {
      await api.logout();
      auth.setUser(null);
      navigate("/login", { replace: true });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        auth.setUser(null);
        navigate("/login", { replace: true });
      } else
        setError(
          error instanceof Error ? error.message : "Unable to sign out.",
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <header className="discover-header">
      <Link className="brand" to="/app" aria-label="Room Find discovery">
        <span className="brand-icon">
          <Icon name="roomFind" />
        </span>
        Room Find
      </Link>
      <nav aria-label="Main navigation">
        <NavLink to="/app" end>
          <Icon name="search" />
          Discover
        </NavLink>
        <NavLink to="/app/connections">
          <Icon name="heart" />
          Connections
        </NavLink>
        <NavLink to="/app/messages">Messages</NavLink>
      </nav>
      <div className="header-tools">
        <ThemeToggle />
        <details className="account-menu" ref={accountMenu}>
          <summary aria-label="Your account">
            <span className="account-avatar">
              {auth.photoUrl ? (
                <img src={auth.photoUrl} alt="Your profile" onError={() => auth.setPhotoUrl(null)} />
              ) : <img src="/images/silhouette.svg" alt="" />}
            </span>
            <span>Your account</span>
            <Icon name="chevronDown" className="account-chevron" />
          </summary>
          <div className="account-popover">
            <p>{auth.user?.email}</p>
            <NavLink to="/setup">Edit your profile</NavLink>
            <NavLink to="/app/filters">Roommate Filters</NavLink>
            <NavLink to="/app/liked">Liked profiles</NavLink>
            <button onClick={logout} disabled={busy}>
              {busy ? "Signing out…" : "Sign out"}
            </button>
            {error && (
              <p className="error-message" role="alert">
                {error}
              </p>
            )}
          </div>
        </details>
      </div>
    </header>
  );
}
