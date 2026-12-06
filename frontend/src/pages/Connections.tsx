import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../api/AuthContext";
import { ApiError, type Connection, type ConnectionLists } from "../api/client";
import { ConnectionAction } from "../components/ConnectionAction";
import { DiscoverHeader } from "../components/DiscoverHeader";
import { budgetLabel } from "./discovery";

/** Keep each action tied to its request ID and reuse the shared roommate card styling. */
export function ConnectionCard({ connection, busy, onAction }: {
  connection: Connection;
  busy: boolean;
  onAction: (id: number, action: "accept" | "decline" | "withdraw") => void;
}) {
  const person = connection.roommate;
  const incoming = connection.relationship.direction === "incoming";
  return <article className="discovery-card connection-card">
    <Link to={`/app/roommates/${person.id}`} className="connection-portrait" aria-label={`View ${person.full_name}'s profile`}>
      <img src={person.photo_url} alt={person.full_name} />
    </Link>
    <div className="connection-card-body">
      <h3><Link to={`/app/roommates/${person.id}`}>{person.full_name}</Link></h3>
      <p>{person.occupation || "Roommate seeker"}</p>
      <p>{person.housing?.neighborhood || person.housing?.city || "Location not provided"} · {budgetLabel(person)} / mo</p>
      <p className="connection-date">{connection.status === "accepted" ? "Connected" : incoming ? "Received" : "Sent"} {new Date(connection.updated_at).toLocaleDateString()}</p>
      <div className="connection-card-actions">
        {connection.status === "accepted" ? <ConnectionAction relationship={connection.relationship} /> : incoming ? <>
          <button className="button primary" disabled={busy} onClick={() => onAction(connection.id, "accept")}>Accept request</button>
          <button className="button" disabled={busy} onClick={() => onAction(connection.id, "decline")}>Decline</button>
        </> : <button className="button" disabled={busy} onClick={() => onAction(connection.id, "withdraw")}>Withdraw request</button>}
        <Link className="button profile-link" to={`/app/roommates/${person.id}`}>View profile</Link>
      </div>
    </div>
  </article>;
}

/** Manage incoming, sent and accepted relationships without removing them on failed writes. */
export function Connections() {
  const api = useApi();
  const auth = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<ConnectionLists>({ incoming: [], outgoing: [], accepted: [] });
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api.connections().then((result) => { if (active) { setData(result); setLoaded(true); } }).catch((error) => {
      if (!active) return;
      if (error instanceof ApiError && error.status === 401) {
        auth.setUser(null);
        navigate("/login", { replace: true });
      } else setError(error instanceof Error ? error.message : "Unable to load connections.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, attempt]);
  /** Apply a successful server response immediately and leave a failed action retryable. */
  async function act(id: number, action: "accept" | "decline" | "withdraw") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { connection } = await api.changeConnection(id, action);
      setData((current) => ({
        incoming: current.incoming.filter((row) => row.id !== id),
        outgoing: current.outgoing.filter((row) => row.id !== id),
        accepted: connection.status === "accepted" ? [connection, ...current.accepted.filter((row) => row.id !== id)] : current.accepted,
      }));
      setNotice(action === "accept" ? `You’re connected with ${connection.roommate.full_name}. You can message them now.` : action === "decline" ? "Request declined." : "Request withdrawn.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        auth.setUser(null);
        navigate("/login", { replace: true });
      } else setError(error instanceof Error ? error.message : "Unable to update this request.");
    } finally { setBusy(false); }
  }
  const sections = [
    { key: "incoming" as const, title: "Incoming requests", empty: "No incoming requests yet. When someone wants to connect, you’ll see them here." },
    { key: "outgoing" as const, title: "Sent requests", empty: "You haven’t sent any pending requests. Find someone you’d like to meet in Discover." },
    { key: "accepted" as const, title: "Accepted connections", empty: "Your connections will appear here once you both agree to connect." },
  ];
  return <><DiscoverHeader /><main className="connections-page">
    <div className="connections-heading"><div><p className="discovery-eyebrow">MAKE YOURSELF AT HOME</p><h1>Your connections</h1><p>Meet your people, then start a conversation.</p></div>
      <button className="button" disabled={loading || busy} onClick={() => setAttempt((value) => value + 1)}>Refresh</button></div>
    {error && <div className="connection-feedback" role="alert"><p>{error}</p><button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></div>}
    {notice && <p className="connection-feedback success" role="status">{notice}</p>}
    {loading ? <div className="discovery-empty" role="status">Loading your connections…</div> : loaded ? sections.map((section) => (
      <section key={section.key} className="connections-section" aria-labelledby={`connections-${section.key}`}>
        <h2 id={`connections-${section.key}`}>{section.title} <span>{data[section.key].length}</span></h2>
        {data[section.key].length ? <div className="connection-list">{data[section.key].map((connection) => <ConnectionCard key={connection.id} connection={connection} busy={busy} onAction={act} />)}</div>
          : <p className="connections-empty">{section.empty}</p>}
      </section>
    )) : null}
    <Link className="button profile-link" to="/app">Discover roommates</Link>
  </main></>;
}
