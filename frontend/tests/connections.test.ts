import { activityRows, groupActivity } from "../src/pages/activity.ts";
import { after, afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";
import {
  createApiClient,
  type Connection,
  type Relationship,
} from "../src/api/client.ts";

const server = await createServer({
  server: { middlewareMode: true, hmr: { port: 0 } },
  appType: "custom",
});
after(() => server.close());
afterEach(() => mock.restoreAll());
const { ConnectionAction } = await server.ssrLoadModule(
  "/src/components/ConnectionAction.tsx",
);
const { ActivityRow } = await server.ssrLoadModule(
  "/src/pages/Connections.tsx",
);

/** Render a connection action using the real router-aware component. */
function actionMarkup(relationship?: Relationship) {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(ConnectionAction, { relationship }),
    ),
  );
}

test("connection controls reflect direction and the accepted conversation ID", () => {
  assert.match(actionMarkup(), />Connect<\/button>/);
  const pending: Relationship = {
    status: "pending",
    direction: "outgoing",
    connection_id: 3,
    conversation_id: null,
  };
  assert.match(actionMarkup(pending), /disabled=""[^>]*>Pending/);
  assert.match(
    actionMarkup({ ...pending, direction: "incoming" }),
    />Accept request<\/button>/,
  );
  assert.match(
    actionMarkup({ ...pending, status: "connected", conversation_id: 17 }),
    /href="\/app\/messages\/17"[^>]*>Message/,
  );
});

test("request cards expose only actions appropriate to the relationship", () => {
  const connection: Connection = {
    id: 3,
    sender_id: 1,
    recipient_id: 2,
    status: "pending",
    created_at: "2027-01-01T00:00:00Z",
    updated_at: "2027-01-01T00:00:00Z",
    roommate: {
      id: 2,
      full_name: "Blake",
      age: 26,
      occupation: "Designer",
      bio: "Hello",
      life_stage: "Student",
      photo_url: "/images/sf_blake.jpg",
      is_demo: true,
      housing: null,
      lifestyle: {},
    },
    relationship: {
      status: "pending",
      direction: "incoming",
      connection_id: 3,
      conversation_id: null,
    },
  };
  /** Render the same card in each relationship state. */
  function render() {
    const kind =
      connection.status === "accepted"
        ? "accepted"
        : connection.relationship.direction;
    const row = {
      kind,
      connection,
      time: connection.updated_at,
      unread: true,
      id: 3,
    };
    return renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(ActivityRow, { row, now: new Date(), busy: false }),
      ),
    );
  }
  assert.match(render(), /Accept</);
  assert.match(render(), /Ignore</);
  assert.doesNotMatch(render(), /Withdraw</);
  connection.relationship.direction = "outgoing";
  assert.match(render(), /Withdraw</);
  assert.doesNotMatch(render(), /Accept</);
  connection.status = "accepted";
  connection.relationship.status = "connected";
  connection.relationship.conversation_id = 17;
  assert.match(render(), /\/app\/messages\/17/);
  assert.match(render(), /\/app\/roommates\/2/);
  assert.doesNotMatch(render(), /Ignore|Withdraw/);
  const now = new Date(2027, 0, 3, 12);
  const rows = activityRows({
    incoming: [],
    outgoing: [],
    accepted: [connection],
    messages: [
      {
        id: 11,
        sender_id: 2,
        conversation_id: 17,
        sent_at: now.toISOString(),
        read_at: null,
        content: "Hello",
        notification_unread: true,
      },
    ],
  });
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["messages", "accepted"],
  );
  assert.deepEqual(
    [...groupActivity(rows, "all", true, now).keys()],
    ["Today"],
  );
  assert.equal(groupActivity(rows, "accepted", true, now).size, 0);
  assert.equal(groupActivity(rows, "accepted", false, now).size, 1);
});

test("connection writes use fresh CSRF tokens and preserve the returned conversation", async () => {
  const calls: { url: string; options?: RequestInit }[] = [];
  mock.method(
    globalThis,
    "fetch",
    async (url: string, options?: RequestInit) => {
      calls.push({ url, options });
      return Response.json(
        url.endsWith("csrf")
          ? { csrf_token: "test-token" }
          : { connection: { relationship: { conversation_id: 17 } } },
      );
    },
  );
  const api = createApiClient();
  await api.sendConnection(2);
  const response = await api.changeConnection(3, "accept");
  assert.equal(response.connection.relationship.conversation_id, 17);
  assert.deepEqual(
    calls.map((row) => row.url),
    [
      "/api/auth/csrf",
      "/api/connections",
      "/api/auth/csrf",
      "/api/connections/3/accept",
    ],
  );
  assert.equal(calls[1].options?.body, JSON.stringify({ recipient_id: 2 }));
  assert.equal(calls[3].options?.body, "{}");
  assert.equal(
    (calls[3].options?.headers as Record<string, string>)["X-CSRF-Token"],
    "test-token",
  );
});
