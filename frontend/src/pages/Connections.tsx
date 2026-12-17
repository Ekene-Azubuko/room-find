import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../api/AuthContext";
import { ApiError, type ActivityFeed } from "../api/client";
import { budgetLabel } from "./discovery";
import {
  activityRows,
  elapsed,
  groupActivity,
  tabs,
  type Activity,
  type Filter,
} from "./activity";

type Action = "accept" | "decline" | "withdraw";
const empty = {
  all: "No activity yet. Discover potential roommates to get started.",
  incoming: "No incoming requests.",
  outgoing: "No pending sent requests.",
  accepted: "No connections yet.",
};

/** Display a single notification using its current authorized actions. */
export function ActivityRow({
  row,
  now,
  busy,
  onAction,
  onRead,
}: {
  row: Activity;
  now: Date;
  busy: boolean;
  onAction: (id: number, action: Action) => void;
  onRead: (rows: Activity[]) => void;
}) {
  const { connection, kind, unread, time } = row;
  const person = connection.roommate;
  const profile = "/app/roommates/" + person.id;
  const thread = "/app/messages/" + connection.relationship.conversation_id;
  const housing = person.housing;
  const budget =
    budgetLabel(person) +
    (housing?.budget_min != null && housing.budget_max != null ? "/mo" : "");
  const description = [housing?.neighborhood || housing?.city, budget]
    .filter(Boolean)
    .join(" · ");
  const menu = useRef<HTMLDetailsElement>(null);
  /** Acknowledge this notification without changing the relationship. */
  function read() {
    if (unread) onRead([row]);
  }
  const name = (
    <Link to={profile} onClick={read}>
      {person.full_name}
    </Link>
  );
  return (
    <article className="activity-row" data-unread={unread}>
      <Link
        className="activity-photo"
        to={profile}
        onClick={read}
        aria-label={"View " + person.full_name + "’s profile"}
      >
        <img src={person.photo_url} alt="" />
      </Link>
      <h3>
        {unread && (
          <span className="activity-dot" aria-label="Unread" role="img" />
        )}
        {kind === "incoming" ? (
          <>{name} wants to connect</>
        ) : kind === "outgoing" ? (
          <>You sent a request to {name}</>
        ) : kind === "messages" ? (
          <>{name} sent you a message</>
        ) : connection.sender_id === person.id ? (
          <>You are now connected with {name}</>
        ) : (
          <>{name} accepted your request</>
        )}
      </h3>
      {kind === "messages" ? (
        <Link
          className="activity-description preview"
          to={thread}
          onClick={read}
        >
          {row.preview}
        </Link>
      ) : (
        <p className="activity-description">{description}</p>
      )}
      <div className="activity-actions">
        {kind === "incoming" ? (
          <>
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => onAction(connection.id, "decline")}
            >
              Ignore
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={() => onAction(connection.id, "accept")}
            >
              Accept
            </button>
          </>
        ) : kind === "outgoing" ? (
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => onAction(connection.id, "withdraw")}
          >
            Withdraw
          </button>
        ) : (
          <Link
            className="button secondary activity-message"
            to={thread}
            onClick={read}
          >
            <span className="icon activity-chat" aria-hidden="true" />
            {kind === "messages" ? "Reply" : "Message"}
          </Link>
        )}
      </div>
      <div className="activity-meta">
        <time dateTime={time} title={new Date(time).toLocaleString()}>
          {elapsed(time, now)}
        </time>
        <details
          ref={menu}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              event.currentTarget.open = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }
          }}
        >
          <summary aria-label={"More options for " + person.full_name}>
            <span className="icon activity-more" aria-hidden="true" />
          </summary>
          <div className="activity-options">
            <Link to={profile} onClick={read}>
              View profile
            </Link>
            {unread && (
              <button
                disabled={busy}
                onClick={() => {
                  if (menu.current) menu.current.open = false;
                  read();
                }}
              >
                Mark as read
              </button>
            )}
          </div>
        </details>
      </div>
    </article>
  );
}

/** Keep the feed current while protecting local updates from stale poll responses. */
export function Connections() {
  const api = useApi();
  const auth = useAuth();
  const [feed, setFeed] = useState<ActivityFeed | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [unread, setUnread] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  /** Route expired sessions through the shared authentication guard. */
  function failure(reason: unknown) {
    if (reason instanceof ApiError && reason.status === 401) auth.setUser(null);
    else
      setError(
        reason instanceof Error ? reason.message : "Unable to update activity.",
      );
  }

  useEffect(() => {
    if (busy) return;
    let active = true;
    let loading = false;
    /** Refresh visible activity without overlapping slow requests. */
    async function load() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const data = await api.activity();
        if (active) setFeed(data);
      } catch (reason) {
        if (active) failure(reason);
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = window.setInterval(load, 10000);
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [api, attempt, busy]);

  /** Apply the confirmed transition immediately, then reconcile with the server. */
  async function act(id: number, action: Action) {
    if (!feed || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { connection } = await api.changeConnection(id, action);
      setFeed({
        ...feed,
        incoming: feed.incoming.filter((item) => item.id !== id),
        outgoing: feed.outgoing.filter((item) => item.id !== id),
        accepted:
          action === "accept" ? [connection, ...feed.accepted] : feed.accepted,
      });
      setNotice(
        action === "accept"
          ? "You’re connected with " + connection.roommate.full_name + "."
          : action === "withdraw"
            ? "Request withdrawn."
            : "Request ignored.",
      );
    } catch (reason) {
      failure(reason);
    } finally {
      setBusy(false);
    }
  }

  /** Send the displayed IDs so a new request or message cannot be cleared by a late write. */
  async function markRead(items: Activity[]) {
    const ids = {
      incoming: [] as number[],
      accepted: [] as number[],
      messages: [] as number[],
    };
    for (const item of items) {
      if (item.unread && item.kind !== "outgoing") ids[item.kind].push(item.id);
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.readActivity(ids);
      setFeed(
        (current) =>
          current && {
            ...current,
            incoming: current.incoming.map((row) =>
              ids.incoming.includes(row.id)
                ? { ...row, notification_unread: false }
                : row,
            ),
            accepted: current.accepted.map((row) =>
              ids.accepted.includes(row.id)
                ? { ...row, notification_unread: false }
                : row,
            ),
            messages: current.messages.map((row) =>
              ids.messages.includes(row.id)
                ? { ...row, notification_unread: false }
                : row,
            ),
          },
      );
    } catch (reason) {
      failure(reason);
    } finally {
      setBusy(false);
    }
  }

  const rows = feed ? activityRows(feed) : [];
  const now = new Date();
  const groups = groupActivity(rows, filter, unread, now);
  return (
    <main className="connections-page">
      <div className="activity-header">
        <div className="activity-heading">
          <p className="discovery-eyebrow">ROOM FIND</p>
          <h1>Your connections</h1>
        </div>
        <div
          className="activity-tabs"
          role="group"
          aria-label="Filter connections"
        >
          {(Object.keys(tabs) as Filter[]).map((key) => (
            <button
              key={key}
              aria-pressed={key === filter}
              onClick={() => {
                setFilter(key);
                setNotice("");
              }}
            >
              {tabs[key]}
              {key === "incoming" && feed && (
                <span>{feed.incoming.length}</span>
              )}
            </button>
          ))}
        </div>
        <button
          className="activity-read"
          disabled={busy || !rows.some((row) => row.unread)}
          onClick={() => markRead(rows)}
        >
          <span className="icon activity-checks" aria-hidden="true" />
          Mark all as read
        </button>
        <label className="activity-toggle">
          <input
            type="checkbox"
            role="switch"
            checked={unread}
            onChange={(event) => {
              setUnread(event.target.checked);
              setNotice("");
            }}
          />
          Unread only
        </label>
      </div>
      {error && (
        <div className="connection-feedback" role="alert">
          {error}{" "}
          <button
            className="text-button"
            disabled={busy}
            onClick={() => {
              setError("");
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
      {notice && (
        <p className="connection-feedback success" role="status">
          {notice}
        </p>
      )}
      {!feed && !error && (
        <p className="activity-empty" role="status">
          Loading activity…
        </p>
      )}
      {feed && !groups.size && (
        <div className="activity-empty" role="status">
          <p>{unread ? "You’re all caught up." : empty[filter]}</p>
          {!unread && filter !== "incoming" && (
            <Link className="button primary" to="/app">
              Discover roommates
            </Link>
          )}
        </div>
      )}
      {[...groups].map(([label, items]) => (
        <section className="activity-group" key={label}>
          <h2>{label}</h2>
          {items.map((row) => (
            <ActivityRow
              key={row.kind + row.id}
              row={row}
              now={now}
              busy={busy}
              onAction={act}
              onRead={markRead}
            />
          ))}
        </section>
      ))}
    </main>
  );
}
