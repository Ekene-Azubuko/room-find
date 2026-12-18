import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../api/AuthContext";
import {
  ApiError,
  type DirectionalFit,
  type Housing,
  type RoommateDetails,
  type Roommate,
} from "../api/client";
import { ConnectionAction } from "../components/ConnectionAction";
import { Icon, type IconName } from "../components/Icon";
import { budgetLabel, hasConflict, lifestyleLabel, moveInLabel } from "./discovery";
import {
  assessmentLabel,
  comparisonAnswer,
  comparisonTopics,
  housingAnswer,
} from "./compatibility";

/** Present one saved profile fact without claiming a match to the viewer. */
function ProfileFact({
  icon,
  title,
  children,
}: {
  icon: IconName;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="profile-fact">
      <span className="profile-fact-icon">
        <Icon name={icon} />
      </span>
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
      </div>
    </div>
  );
}

/** Explain one backend directional score in the returned field order. */
export function AnswerComparison({
  direction,
  viewerHousing,
  roommate,
  reverse = false,
}: {
  direction: DirectionalFit;
  viewerHousing: Housing | null;
  roommate: Roommate;
  reverse?: boolean;
}) {
  const title = reverse
    ? "How well you meet their preferences"
    : "How well they meet your preferences";
  const preferredHousing = reverse ? roommate.housing : viewerHousing;
  const personalHousing = reverse ? viewerHousing : roommate.housing;
  return (
    <section className="profile-panel comparison-panel">
      <div className="profile-panel-heading">
        <span className="section-symbol lavender">
          <Icon name="sparkles" />
        </span>
        <div>
          <h2>{title}</h2>
          <p>
            {Math.round(direction.score * 100)}% fit ·{" "}
            {direction.assessed_flexible_count} scored flexible preferences
          </p>
        </div>
      </div>
      <table className="answer-comparison" aria-label={title}>
        <colgroup>
          <col className="comparison-label-column" />
          <col />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">At a glance</th>
            <th scope="col">
              {reverse ? "Their preference or plan" : "Your preference or plan"}
            </th>
            <th scope="col">
              {reverse ? "Your answer or plan" : "Their answer or plan"}
            </th>
          </tr>
        </thead>
        {direction.fields.map((field) => (
          <tbody key={`${field.section}.${field.field}`}>
            <tr className="comparison-topic">
              <th colSpan={3} scope="rowgroup">
                {comparisonTopics[field.field] || field.field}
              </th>
            </tr>
            <tr>
              <th scope="row">
                {field.section === "housing" ? "Housing plans" : "Lifestyle"}
              </th>
              <td>
                {field.section === "housing"
                  ? housingAnswer(field.field, preferredHousing)
                  : comparisonAnswer(field.field, field.preference, true)}
              </td>
              <td>
                {field.section === "housing"
                  ? housingAnswer(field.field, personalHousing)
                  : comparisonAnswer(field.field, field.personal_answer)}
              </td>
            </tr>
            <tr>
              <th scope="row">Assessment</th>
              <td colSpan={2}>
                <span className={`preference-badge assessment-${field.status}`}>
                  {assessmentLabel(field)}
                </span>
              </td>
            </tr>
          </tbody>
        ))}
      </table>
    </section>
  );
}

/** Name the fields that kept this pair out of the first group. */
function conflictFields(direction: DirectionalFit) {
  return direction.fields.filter((field) => field.status === "conflict")
    .map((field) => comparisonTopics[field.field] || field.field).join(", ");
}

/** Show an authorized roommate profile, including connections outside current recommendations. */
export function RoommateProfile() {
  const { roommateId = "" } = useParams();
  const location = useLocation();
  const fromLiked = location.state?.fromLiked;
  const api = useApi();
  const auth = useAuth();
  const navigate = useNavigate();
  const [viewerHousing, setViewerHousing] = useState<Housing | null>(null);
  const [details, setDetails] = useState<RoommateDetails | null>(
    null,
  );
  const roommate = details?.roommate;
  const recommendation = details?.compatibility;
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    window.scrollTo(0, 0);
    setLoading(true);
    setError("");
    setNotFound(false);
    setActionError("");
    Promise.all([api.roommate(roommateId), api.housing()])
      .then(([data, own]) => {
        if (active) {
          setDetails(data);
          setViewerHousing(own.housing);
        }
      })
      .catch((error) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          auth.setUser(null);
          navigate("/login", { replace: true });
        } else {
          setNotFound(error instanceof ApiError && error.status === 404);
          setError(
            error instanceof Error
              ? error.message
              : "Unable to load this profile.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, roommateId, attempt]);
  /** Apply the server-confirmed relationship while retaining the current profile. */
  async function connect() {
    if (!details) return;
    setBusy(true);
    setActionError("");
    try {
      const current = details.relationship;
      const { connection } = current.status === "pending" && current.direction === "incoming" && current.connection_id
        ? await api.changeConnection(current.connection_id, "accept") : await api.sendConnection(details.roommate.id);
      setDetails((previous) => previous?.roommate.id === details.roommate.id ? { ...previous, relationship: connection.relationship } : previous);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        auth.setUser(null);
        navigate("/login", { replace: true });
      } else setActionError(error instanceof Error ? error.message : "Unable to update this connection.");
    } finally { setBusy(false); }
  }
  const firstName = roommate?.full_name.split(" ")[0];
  return (
    <>
      <main className="roommate-detail">
        <Link className="back-to-discovery" to={fromLiked ? "/app/liked" : `/app${location.search}`}>
          <Icon name="back" />
          {fromLiked ? "Back to liked profiles" : "Back to roommates"}
        </Link>
        {loading ? (
          <div className="discovery-empty" role="status">
            Opening their profile…
          </div>
        ) : error ? (
          <div className="discovery-empty">
            <h1>
              {notFound
                ? "This recommendation isn’t available"
                : "We couldn’t load this profile"}
            </h1>
            <p role="alert">{error}</p>
            {!notFound && (
              <button
                className="button primary"
                onClick={() => setAttempt(attempt + 1)}
              >
                Try again
              </button>
            )}
            <Link className="button profile-link" to={`/app${location.search}`}>
              Browse roommates
            </Link>
          </div>
        ) : (
          roommate &&
          details && (
            <div className="profile-detail-grid">
              <aside
                className="profile-introduction"
                aria-label="Roommate introduction"
              >
                <img
                  className="profile-portrait"
                  src={roommate.photo_url}
                  alt={`Profile photo of ${roommate.full_name}`}
                />
                <div className="profile-identity">
                  {roommate.is_demo && <span className="demo-badge">Demo profile</span>}
                  <h1>
                    {roommate.full_name}{roommate.age ? `, ${roommate.age}` : ""}
                  </h1>
                  <p>{roommate.occupation}</p>
                </div>
                <div className="profile-summary-facts">
                  <p>
                    <Icon name="pin" />
                    {roommate.housing?.city} · {roommate.housing?.neighborhood}
                  </p>
                  <p>
                    <Icon name="money" />
                    {budgetLabel(roommate)} / month
                  </p>
                  <p>
                    <Icon name="calendar" />
                    Move-in {moveInLabel(roommate.housing?.move_in_date)}
                  </p>
                </div>
                <p className="profile-bio">
                  {roommate.bio || "A little more about them is coming soon."}
                </p>
                <ConnectionAction relationship={details.relationship} busy={busy} onAction={connect} />
                {actionError && <p className="connection-feedback" role="alert">{actionError}</p>}
              </aside>
              <div className="profile-sections">
                <section className="profile-overview profile-panel">
                  <div>
                    <p className="discovery-eyebrow">ROOMMATE PROFILE</p>
                    <h2>Get to know {firstName}</h2>
                    {recommendation && hasConflict(recommendation) ? <>
                      <h3>Must-have conflict</h3>
                      {!recommendation.viewer_to_candidate.requirements_passed &&
                        <p>Your unmet must-haves · {conflictFields(recommendation.viewer_to_candidate)}</p>}
                      {!recommendation.candidate_to_viewer.requirements_passed &&
                        <p>Their unmet must-haves · {conflictFields(recommendation.candidate_to_viewer)}</p>}
                      <p>{Math.round(recommendation.mutual_score)}% fit on flexible preferences only</p>
                    </> : recommendation ? <>
                      <p className="compatibility-score">{Math.round(recommendation.mutual_score)}% compatible</p>
                      <p>Compatibility combines both people’s preferences. All must-haves passed in both directions.</p>
                    </> : <p>A current compatibility score isn’t available. Connections are separate from your current compatibility scores.</p>}
                  </div>
                  <div className="profile-emblem" aria-hidden="true">
                    <Icon name="home" />
                  </div>
                </section>
                <section className="profile-panel">
                  <div className="profile-panel-heading">
                    <span className="section-symbol">
                      <Icon name="home" />
                    </span>
                    <div>
                      <h2>Housing preferences</h2>
                      <p>Where and when they’re hoping to make a home</p>
                    </div>
                  </div>
                  <ProfileFact icon="pin" title="Neighborhood">
                    {roommate.housing?.neighborhood || "Not provided"} ·{" "}
                    {roommate.housing?.city || "Not provided"}
                  </ProfileFact>
                  <ProfileFact icon="money" title="Monthly budget">
                    {budgetLabel(roommate)} for their share of rent
                  </ProfileFact>
                  <ProfileFact icon="calendar" title="Move-in & lease">
                    {moveInLabel(roommate.housing?.move_in_date)} ·{" "}
                    {roommate.housing?.lease_months
                      ? `${roommate.housing.lease_months}-month lease`
                      : "Not provided"}
                  </ProfileFact>
                </section>
                <section className="profile-panel">
                  <div className="profile-panel-heading">
                    <span className="section-symbol lavender">
                      <Icon name="sparkles" />
                    </span>
                    <div>
                      <h2>Lifestyle at home</h2>
                      <p>The everyday things that make a space feel right</p>
                    </div>
                  </div>
                  <dl className="lifestyle-detail-grid">
                    {[
                      { key: "cleanliness", label: "Cleanliness" },
                      { key: "roommate_dynamic", label: "Social style" },
                      { key: "smoking", label: "Smoking" },
                      {
                        key: "daytime_visitors",
                        label: "Daytime visitors (days/week)",
                      },
                      {
                        key: "overnight_guests",
                        label: "Overnight guests (nights/week)",
                      },
                    ].map(({ key, label }) => (
                      <div key={key}>
                        <dt>{label}</dt>
                        <dd>
                          {lifestyleLabel(key, roommate.lifestyle[key], true)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <section className="profile-panel">
                  <div className="profile-panel-heading">
                    <span className="section-symbol amber">
                      <Icon name="sparkles" />
                    </span>
                    <div>
                      <h2>Worth talking about</h2>
                      <p>A good home starts with a conversation</p>
                    </div>
                  </div>
                  <ProfileFact icon="calendar" title="Daily routine">
                    {lifestyleLabel(
                      "sleep_schedule",
                      roommate.lifestyle.sleep_schedule,
                    )}{" "}
                    · {lifestyleLabel("noise", roommate.lifestyle.noise)}
                  </ProfileFact>
                  <ProfileFact icon="heart" title="Pets">
                    {lifestyleLabel("pets", roommate.lifestyle.pets)}
                  </ProfileFact>
                  <ProfileFact icon="home" title="Work from home">
                    Their work-from-home schedule hasn’t been added.
                  </ProfileFact>
                </section>
                {recommendation && <><AnswerComparison
                  direction={recommendation.viewer_to_candidate}
                  viewerHousing={viewerHousing}
                  roommate={roommate}
                />
                <AnswerComparison
                  direction={recommendation.candidate_to_viewer}
                  viewerHousing={viewerHousing}
                  roommate={roommate}
                  reverse
                /></>}
                {roommate.is_demo && <p className="profile-demo-note">This is a fictional demo roommate with a placeholder portrait.</p>}
              </div>
            </div>
          )
        )}
      </main>
    </>
  );
}
