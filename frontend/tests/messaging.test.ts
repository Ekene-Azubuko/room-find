import { after, afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";
import { createApiClient, type Conversation, type Message } from "../src/api/client.ts";
import { mergeMessages, MESSAGE_POLL_MS } from "../src/pages/messaging.ts";

const server = await createServer({ server: { middlewareMode: true, hmr: { port: 0 } }, appType: "custom" });
after(() => server.close());
afterEach(() => mock.restoreAll());
const { MessageHistory, ConversationList } = await server.ssrLoadModule("/src/pages/Messages.tsx");

/** Build a complete message with a stable cursor for overlap and rendering tests. */
function message(id: number, content = `Message ${id}`): Message {
  return { id, conversation_id: 7, sender_id: id % 2 ? 1 : 2, content, sent_at: "2027-01-01T12:30:00Z", read_at: null };
}

test("polling and older pages merge chronologically without duplicates or dropped messages", () => {
  const original = [message(4), message(5)];
  const result = mergeMessages(original, [message(2), message(3), message(4, "Updated"), message(6)]);
  assert.deepEqual(result.map((row) => row.id), [2, 3, 4, 5, 6]);
  assert.equal(result[2].content, "Updated");
  assert.equal(original[0].content, "Message 4");
  assert.equal(MESSAGE_POLL_MS, 5000);
});

test("message history escapes content and renders both senders with timestamps", () => {
  const html = renderToStaticMarkup(createElement(MessageHistory, { messages: [message(1, "<script>alert('x')</script>"), message(2, "Hello\nagain")], userId: 1 }));
  assert.match(html, /message-row own/);
  assert.match(html, /message-row incoming/);
  assert.match(html, /dateTime="2027-01-01T12:30:00Z"/i);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test("conversation list shows latest text, unread counts and the selected roommate", () => {
  const conversation: Conversation = { id: 7, connection_id: 3, created_at: "2027-01-01T12:00:00Z", latest_message: message(2, "When are you moving?"), unread_count: 2,
    roommate: { id: 2, full_name: "Blake", age: 26, occupation: "Student", bio: "Hi", life_stage: "Student", photo_url: "/images/sf_blake.jpg", is_demo: true, housing: null, lifestyle: {} } };
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ConversationList, { conversations: [conversation], selectedId: 7 })));
  assert.match(html, /Blake/);
  assert.match(html, /When are you moving\?/);
  assert.match(html, /2 unread messages/);
  assert.match(html, /aria-current="page"/);
  assert.match(html, /href="\/app\/messages\/7"/);
});

test("messaging API retains cursors and uses CSRF for sends and read receipts", async () => {
  const calls: { url: string; options?: RequestInit }[] = [];
  mock.method(globalThis, "fetch", async (url: string, options?: RequestInit) => {
    calls.push({ url, options });
    return Response.json(url.endsWith("csrf") ? { csrf_token: "token" } : {});
  });
  const api = createApiClient();
  await api.messages(7, { after_id: 10, limit: 100 });
  await api.messages(7, { before_id: 2 });
  await api.sendMessage(7, "Hi");
  await api.markRead(7, 12);
  assert.deepEqual(calls.map((row) => row.url), ["/api/conversations/7/messages?after_id=10&limit=100", "/api/conversations/7/messages?before_id=2", "/api/auth/csrf", "/api/conversations/7/messages", "/api/auth/csrf", "/api/conversations/7/read"]);
  assert.equal(calls[3].options?.body, JSON.stringify({ content: "Hi" }));
  assert.equal(calls[5].options?.body, JSON.stringify({ through_id: 12 }));
  assert.equal((calls[5].options?.headers as Record<string, string>)["X-CSRF-Token"], "token");
});
