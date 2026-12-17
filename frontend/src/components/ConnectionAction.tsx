import { Link } from "react-router-dom";
import type { Relationship } from "../api/client";

/** Render the available relationship action without guessing whether a request succeeded. */
export function ConnectionAction({ relationship, busy = false, onAction }: {
  relationship?: Relationship;
  busy?: boolean;
  onAction?: () => void;
}) {
  if (relationship?.status === "connected") {
    return relationship.conversation_id ? (
      <Link className="button primary connection-action" to={`/app/messages/${relationship.conversation_id}`}>Message</Link>
    ) : <button className="button primary connection-action" disabled>Message</button>;
  }
  const outgoing = relationship?.status === "pending" && relationship.direction === "outgoing";
  const incoming = relationship?.status === "pending" && relationship.direction === "incoming";
  return <button className="button primary connection-action" type="button" disabled={busy || outgoing} onClick={onAction}>
    {busy ? "Updating…" : outgoing ? "Pending" : incoming ? "Accept request" : "Connect"}
  </button>;
}
