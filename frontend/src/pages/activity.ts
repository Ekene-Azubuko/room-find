import type { ActivityFeed, Connection } from "../api/client";

export const tabs = {
  all: "All activity",
  incoming: "Incoming",
  outgoing: "Sent",
  accepted: "Connected",
};
export type Filter = keyof typeof tabs;
export type Activity = {
  kind: keyof ActivityFeed;
  connection: Connection;
  id: number;
  time: string;
  unread: boolean;
  preview?: string;
};

/** Combine active requests, acceptances and one incoming preview per thread. */
export function activityRows(feed: ActivityFeed) {
  const rows: Activity[] = [];
  const threads = new Map(
    feed.accepted.map((row) => [row.relationship.conversation_id, row]),
  );
  for (const kind of ["incoming", "outgoing", "accepted"] as const) {
    for (const connection of feed[kind]) {
      rows.push({
        kind,
        connection,
        id: connection.id,
        time: connection.updated_at,
        unread: !!connection.notification_unread,
      });
    }
  }
  for (const message of feed.messages) {
    const connection = threads.get(message.conversation_id);
    if (connection)
      rows.push({
        kind: "messages",
        connection,
        id: message.id,
        time: message.sent_at,
        preview: message.content,
        unread: message.notification_unread,
      });
  }
  return rows.sort(
    (a, b) => Date.parse(b.time) - Date.parse(a.time) || b.id - a.id,
  );
}

/** Count local calendar days without a daylight-saving offset. */
function day(date: Date) {
  return (
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
  );
}

/** Group the selected rows by local date with Monday as the start of the week. */
export function groupActivity(
  rows: Activity[],
  filter: Filter,
  unread: boolean,
  now: Date,
) {
  const groups = new Map<string, Activity[]>();
  const weekday = (now.getDay() + 6) % 7;
  for (const row of rows) {
    if ((filter !== "all" && row.kind !== filter) || (unread && !row.unread))
      continue;
    const days = day(now) - day(new Date(row.time));
    const label =
      days <= 0
        ? "Today"
        : days === 1
          ? "Yesterday"
          : days <= weekday
            ? "Earlier this week"
            : days <= weekday + 7
              ? "Last week"
              : "Older";
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(row);
  }
  return groups;
}

/** Show elapsed minutes, hours or days beside the notification. */
export function elapsed(time: string, now: Date) {
  const minutes = Math.floor((now.getTime() - Date.parse(time)) / 60000);
  if (minutes < 1) return "Now";
  if (minutes < 60) return minutes + "m";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h";
  return Math.floor(minutes / 1440) + "d";
}
