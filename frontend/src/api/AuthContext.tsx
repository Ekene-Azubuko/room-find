import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { ApiError, type User } from "./client";
import { useApi } from "./ApiContext";

type Auth = {
  user: User | null;
  photoUrl: string | null;
  setPhotoUrl: (url: string | null) => void;
  loading: boolean;
  error: string;
  setUser: (user: User | null) => void;
  reload: () => Promise<void>;
};
const AuthContext = createContext<Auth | null>(null);

/** Restore the HttpOnly session while keeping credentials out of browser storage. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const [user, setUser] = useState<User | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  /** Refresh identity and distinguish a signed-out browser from a failed connection. */
  async function reload() {
    setLoading(true);
    setError("");
    try {
      setUser((await api.me()).user);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setUser(null);
      else
        setError(
          error instanceof Error
            ? error.message
            : "Unable to restore your session.",
        );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void reload();
    /** Recheck cookies when the browser restores a page from its back/forward cache. */
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void reload();
    }
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [api]);
  useEffect(() => {
    let active = true;
    setPhotoUrl(null);
    if (user) {
      api.profile().then(({ profile }) => {
        if (active) setPhotoUrl(profile.photo_url);
      }).catch((error) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) setUser(null);
        else console.error("Unable to load your account photo.", error);
      });
    }
    return () => { active = false; };
  }, [api, user?.id]);
  return (
    <AuthContext.Provider value={{ user, setUser, photoUrl, setPhotoUrl, loading, error, reload }}>
      {children}
    </AuthContext.Provider>
  );
}

/** Read or update the authenticated identity. */
export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth must be used inside AuthProvider.");
  return auth;
}
