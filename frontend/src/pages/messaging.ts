import type { Message } from "../api/client";

export const MESSAGE_POLL_MS = 5000;

/** Merge overlapping pages by stable message ID without losing chronological history. */
export function mergeMessages(previous: Message[], incoming: Message[]) {
  const byId = new Map(previous.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((first, second) => first.id - second.id);
}

/** Present a readable local date and time while retaining the UTC value in the time element. */
export function messageTime(value: string) {
  return new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
