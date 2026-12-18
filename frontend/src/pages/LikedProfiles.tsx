import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../api/AuthContext";
import { ApiError, type RoommateDetails } from "../api/client";
import {
  likedPrefix,
  RecommendationCard,
} from "../components/RecommendationCard";
import { Icon } from "../components/Icon";

/** Load current, authorized profiles even when Discover filters have changed. */
export function LikedProfiles() {
  const api = useApi();
  const auth = useAuth();
  const viewerId = auth.user!.id;
  const [profiles, setProfiles] = useState<RoommateDetails[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const prefix = likedPrefix(viewerId);

    /** Skip profiles that are no longer visible without deleting their likes. */
    async function loadProfile(id: string) {
      try {
        return await api.roommate(id);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    }

    /** Only profile IDs are stored locally. All personal data comes from the API. */
    async function loadLikes() {
      setLoading(true);
      setError("");
      try {
        const ids = Object.keys(localStorage)
          .filter(
            (key) =>
              key.startsWith(prefix) && localStorage.getItem(key) === "1",
          )
          .map((key) => key.slice(prefix.length))
          .filter((id) => /^\d+$/.test(id));
        const rows = await Promise.all(ids.map(loadProfile));
        if (active) setProfiles(rows.filter((row) => row !== null));
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401)
          auth.setUser(null);
        else setError("We couldn’t load your liked profiles.");
      } finally {
        if (active) setLoading(false);
      }
    }
    loadLikes();
    return () => {
      active = false;
    };
  }, [api, viewerId, attempt]);

  return (
    <main className="discovery-main">
      <h1 className="liked-heading">Liked profiles</h1>
      {loading ? (
        <div className="discovery-empty" role="status">
          Loading liked profiles…
        </div>
      ) : error ? (
        <div className="discovery-empty">
          <p role="alert">{error}</p>
          <button
            className="button primary"
            onClick={() => setAttempt(attempt + 1)}
          >
            Try again
          </button>
        </div>
      ) : profiles.length ? (
        <div className="roommate-grid">
          {profiles.map(({ roommate, compatibility }) => (
            <RecommendationCard
              key={roommate.id}
              viewerId={viewerId}
              roommate={roommate}
              compatibility={compatibility}
              onUnlike={() =>
                setProfiles((rows) =>
                  rows.filter((row) => row.roommate.id !== roommate.id),
                )
              }
            />
          ))}
        </div>
      ) : (
        <div className="discovery-empty" role="status">
          <Icon name="heart" />
          <h2>No liked profiles to show</h2>
          <p>
            Tap the heart on a profile in Discover to save it here on this
            device.
          </p>
          <Link className="button primary" to="/app">
            Discover roommates
          </Link>
        </div>
      )}
    </main>
  );
}
