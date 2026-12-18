import { useState } from "react";
import { Link } from "react-router-dom";
import type { Roommate, RoommateDetails } from "../api/client";
import { budgetLabel, hasConflict, moveInLabel } from "../pages/discovery";
import { Icon } from "./Icon";

/** Keep existing likes scoped to the signed-in account on this device. */
export function likedPrefix(viewerId: number) {
  return `room-find:saved:${viewerId}:`;
}

/** Show a profile preview with a heart independent of connection requests. */
export function RecommendationCard({
  roommate,
  compatibility,
  viewerId,
  search = "",
  onUnlike,
}: {
  roommate: Roommate;
  compatibility: RoommateDetails["compatibility"];
  viewerId: number;
  search?: string;
  onUnlike?: () => void;
}) {
  const conflict = compatibility && hasConflict(compatibility);
  const { id, full_name, housing, age } = roommate;
  const key = likedPrefix(viewerId) + id;
  const [saved, setSaved] = useState(() => {
    try {
      return typeof window !== "undefined" && localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const [error, setError] = useState(false);
  /** Only confirm the change after browser storage accepts it. */
  function toggleSaved() {
    try {
      if (saved) localStorage.removeItem(key);
      else localStorage.setItem(key, "1");
      setSaved(!saved);
      if (saved) onUnlike?.();
      setError(false);
    } catch {
      setError(true);
    }
  }
  return (
    <article className="discovery-card">
      <Link
        state={onUnlike ? { fromLiked: true } : undefined}
        to={`/app/roommates/${id}${search ? `?${search}` : ""}`}
      >
        <div className="roommate-photo">
          <img
            src={roommate.photo_url || "/images/silhouette.svg"}
            alt=""
            onError={(event) => {
              if (!event.currentTarget.src.endsWith("/images/silhouette.svg"))
                event.currentTarget.src = "/images/silhouette.svg";
            }}
          />
          {roommate.is_demo && <span className="demo-badge">Demo</span>}
        </div>
        <div className="roommate-body">
          <div className="roommate-title">
            <h2 title={full_name}>
              <span>{full_name.trim().split(/\s+/)[0]}</span>
              {age != null && `, ${age}`}
            </h2>
            {compatibility && (
              <span className={conflict ? "compatibility-score conflict" : "compatibility-score"}>
                {conflict ? "Must-have conflict" : Math.round(compatibility.mutual_score) + "% match"}
              </span>
            )}
          </div>
          <p className="roommate-facts">
            {housing?.neighborhood && housing.neighborhood + " · "}Move-in{" "}
            {moveInLabel(housing?.move_in_date)}
          </p>
          <p>
            <strong>{budgetLabel(roommate)}</strong>
            {housing?.budget_min != null &&
              housing.budget_max != null &&
              " / mo"}
          </p>
        </div>
      </Link>
      <button
        className="save-roommate"
        aria-label={
          saved ? `Unlike ${full_name}` : `Save ${full_name} on this device`
        }
        aria-pressed={saved}
        onClick={toggleSaved}
      >
        <Icon name="heart" />
      </button>
      {error && (
        <p role="alert">Unable to update saved profiles on this device.</p>
      )}
    </article>
  );
}
