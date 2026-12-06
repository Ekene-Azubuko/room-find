import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../api/AuthContext";
import { ApiError, type Conversation, type Message } from "../api/client";
import { DiscoverHeader } from "../components/DiscoverHeader";
import { Icon } from "../components/Icon";
import { mergeMessages, messageTime, MESSAGE_POLL_MS } from "./messaging";

/** Render the connected roommate's identity, latest text and unread indicator. */
export function ConversationList({ conversations, selectedId }: { conversations: Conversation[]; selectedId: number | null }) {
  return <ul className="conversation-list">{conversations.map((conversation) => (
    <li key={conversation.id}><Link className={`conversation-link ${selectedId === conversation.id ? "selected" : ""}`} to={`/app/messages/${conversation.id}`} aria-current={selectedId === conversation.id ? "page" : undefined}>
      <img src={conversation.roommate.photo_url} alt="" />
      <span className="conversation-summary"><strong>{conversation.roommate.full_name}</strong>
        <span className="message-preview">{conversation.latest_message?.content || "Start your conversation"}</span>
        {conversation.latest_message && <time dateTime={conversation.latest_message.sent_at}>{messageTime(conversation.latest_message.sent_at)}</time>}
      </span>
      {conversation.unread_count > 0 && <span className="unread-badge" aria-label={`${conversation.unread_count} unread messages`}>{conversation.unread_count}</span>}
    </Link></li>
  ))}</ul>;
}

/** Keep message content as escaped plain text and show chronological timestamps. */
export function MessageHistory({ messages, userId }: { messages: Message[]; userId: number }) {
  return <ol className="message-history" aria-label="Message history">{messages.map((message) => (
    <li className={`message-row ${message.sender_id === userId ? "own" : "incoming"}`} key={message.id}>
      <div className="message-bubble"><span className="sr-only">{message.sender_id === userId ? "You" : "Roommate"}: </span><p>{message.content}</p>
        <time dateTime={message.sent_at} title={new Date(message.sent_at).toLocaleString()}>{messageTime(message.sent_at)}</time>
      </div>
    </li>
  ))}</ol>;
}

/** Poll a selected private thread, retain unsent drafts and page older history without jumping. */
function ConversationView({ id, onChanged }: { id: number; onChanged: () => void }) {
  const api = useApi();
  const auth = useAuth();
  const navigate = useNavigate();
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sendError, setSendError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [beforeId, setBeforeId] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [visibility, setVisibility] = useState(0);
  const alive = useRef(true);
  const latestId = useRef<number | undefined>(undefined);
  const readThrough = useRef(0);
  const reading = useRef(false);
  const sendingNow = useRef(false);
  const loadingOlder = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const scrollPlan = useRef<"bottom" | { height: number; top: number } | null>("bottom");
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  /** Clear an expired session instead of continuing to poll a signed-out account. */
  function handleError(problem: unknown) {
    if (problem instanceof ApiError && problem.status === 401) {
      auth.setUser(null);
      navigate("/login", { replace: true });
    } else {
      setError(problem instanceof Error ? problem.message : "Unable to load messages.");
      if (problem instanceof ApiError && problem.status === 404) setUnavailable(true);
    }
  }
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setUnavailable(false);
    /** Fetch successive newer pages without overlapping poll requests. */
    async function poll() {
      if (!active) return;
      if (document.hidden || loadingOlder.current) {
        timer = setTimeout(poll, MESSAGE_POLL_MS);
        return;
      }
      try {
        const initial = latestId.current === undefined;
        let cursor = latestId.current;
        let more = true;
        let received: Message[] = [];
        while (more && active) {
          const page = await api.messages(id, cursor === undefined ? { limit: 50 } : { after_id: cursor, limit: 100 });
          if (!active) return;
          setConversation(page.conversation);
          received = mergeMessages(received, page.messages);
          if (cursor === undefined) setBeforeId(page.next_before_id);
          more = cursor !== undefined && page.has_more;
          cursor = page.next_after_id ?? cursor;
        }
        if (!active) return;
        const element = scroller.current;
        if (initial || (element && element.scrollHeight - element.scrollTop - element.clientHeight < 90)) scrollPlan.current = "bottom";
        if (received.length) {
          latestId.current = Math.max(latestId.current || 0, received[received.length - 1].id);
          setMessages((current) => mergeMessages(current, received));
        }
        setError("");
        setVisibility((value) => value + 1);
      } catch (problem) {
        if (active) handleError(problem);
      } finally {
        if (active) {
          setLoading(false);
          timer = setTimeout(poll, MESSAGE_POLL_MS);
        }
      }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [api, id, attempt]);
  useEffect(() => {
    /** Reconsider read receipts when the user returns to this visible conversation. */
    function visible() { setVisibility((value) => value + 1); }
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    return () => { document.removeEventListener("visibilitychange", visible); window.removeEventListener("focus", visible); };
  }, []);
  useEffect(() => {
    const incoming = messages.filter((message) => message.sender_id !== auth.user?.id && !message.read_at && message.id > readThrough.current);
    if (document.hidden || !incoming.length || reading.current) return;
    const through = incoming[incoming.length - 1].id;
    reading.current = true;
    api.markRead(id, through).then(() => {
      if (!alive.current) return;
      readThrough.current = through;
      changed.current();
      // A message arriving during this receipt still needs its own read update.
      setVisibility((value) => value + 1);
    }).catch((problem) => { if (alive.current) handleError(problem); })
      .finally(() => { reading.current = false; });
  }, [api, id, messages, visibility, auth.user?.id]);
  useLayoutEffect(() => {
    const element = scroller.current;
    const plan = scrollPlan.current;
    if (element && plan) element.scrollTop = plan === "bottom" ? element.scrollHeight : element.scrollHeight - plan.height + plan.top;
    scrollPlan.current = null;
  }, [messages, loading]);
  /** Prepend one history page and preserve the reader's current position. */
  async function loadOlder() {
    if (beforeId === null || loadingOlder.current) return;
    loadingOlder.current = true;
    setOlderLoading(true);
    try {
      const page = await api.messages(id, { before_id: beforeId, limit: 50 });
      if (!alive.current) return;
      const element = scroller.current;
      if (element) scrollPlan.current = { height: element.scrollHeight, top: element.scrollTop };
      setMessages((current) => mergeMessages(current, page.messages));
      setBeforeId(page.next_before_id);
      setError("");
    } catch (problem) { if (alive.current) handleError(problem); }
    finally { loadingOlder.current = false; if (alive.current) setOlderLoading(false); }
  }
  /** Keep the draft on failure and append only the server-confirmed message on success. */
  async function send() {
    const content = draft.trim();
    if (!content || sendingNow.current || unavailable) return;
    sendingNow.current = true;
    setSending(true);
    setSendError("");
    try {
      const { message } = await api.sendMessage(id, content);
      if (!alive.current) return;
      scrollPlan.current = "bottom";
      setMessages((current) => mergeMessages(current, [message]));
      // Do not advance the poll cursor here: intervening incoming messages may not have been fetched yet.
      setDraft("");
      changed.current();
      setAttempt((value) => value + 1);
    } catch (problem) {
      if (!alive.current) return;
      if (problem instanceof ApiError && (problem.status === 401 || problem.status === 404)) handleError(problem);
      setSendError(problem instanceof Error ? problem.message : "Unable to send. Your draft is still here.");
    } finally { sendingNow.current = false; if (alive.current) setSending(false); }
  }
  return <section className="conversation-view" aria-label="Conversation">
    <header className="conversation-header">
      <Link className="messages-back" to="/app/messages" aria-label="Back to conversations"><Icon name="back" /></Link>
      {conversation && <><img src={conversation.roommate.photo_url} alt="" /><div><h1>{conversation.roommate.full_name}</h1><p>Connected roommate</p></div>
        <Link className="button profile-link" to={`/app/roommates/${conversation.roommate.id}`}>View profile</Link></>}
    </header>
    {error && <div className="message-error" role="alert">{error} {!unavailable && <button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}</div>}
    <div className="message-scroll" ref={scroller}>
      {loading ? <p className="message-empty" role="status">Loading your conversation…</p> : unavailable ? <div className="message-empty"><h2>This conversation isn’t available</h2><p>Only connected participants can view this thread.</p><Link to="/app/connections">View your connections</Link></div> : <>
        {beforeId !== null && <button className="button load-older" disabled={olderLoading} onClick={loadOlder}>{olderLoading ? "Loading…" : "Load older messages"}</button>}
        {messages.length ? <MessageHistory messages={messages} userId={auth.user?.id || 0} /> : !error && <div className="message-empty"><h2>Make the first move</h2><p>Say hello and start talking about the home you’d like to share.</p></div>}
      </>}
    </div>
    {!unavailable && <form className="message-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      {sendError && <p className="message-error" role="alert">{sendError} Your draft has been kept.</p>}
      <label htmlFor="message-draft" className="sr-only">Message</label>
      <div className="composer-controls"><textarea id="message-draft" placeholder="Write a message…" rows={2} maxLength={5000} value={draft} disabled={sending || !conversation}
        onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
        }} />
        <button className="button primary" type="submit" disabled={sending || !draft.trim() || !conversation}>{sending ? "Sending…" : "Send"}</button></div>
      <p className="composer-hint">Enter to send · Shift + Enter for a new line <span>{draft.length}/5000</span></p>
    </form>}
  </section>;
}

/** Show periodically refreshed conversation summaries and an isolated view for the selected thread. */
export function Messages() {
  const api = useApi();
  const auth = useAuth();
  const navigate = useNavigate();
  const { conversationId } = useParams();
  const selectedId = conversationId && /^\d+$/.test(conversationId) && Number(conversationId) > 0 ? Number(conversationId) : null;
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    /** Refresh summaries without overlapping requests or replacing good data on a failure. */
    async function poll() {
      try {
        if (!document.hidden) {
          const data = await api.conversations();
          if (active) { setConversations(data.conversations); setError(""); }
        }
      } catch (problem) {
        if (!active) return;
        if (problem instanceof ApiError && problem.status === 401) {
          auth.setUser(null);
          navigate("/login", { replace: true });
        } else setError(problem instanceof Error ? problem.message : "Unable to load conversations.");
      } finally {
        if (active) { setLoading(false); timer = setTimeout(poll, MESSAGE_POLL_MS); }
      }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [api, refresh]);
  return <><DiscoverHeader /><main className={`messages-page ${selectedId ? "has-thread" : ""}`}>
    <div className="messages-layout">
      <aside className="conversation-sidebar" aria-label="Your conversations">
        <div className="messages-title"><p className="discovery-eyebrow">KEEP IN TOUCH</p><h1>Messages</h1><p>A good home starts with a conversation.</p></div>
        {error && <p className="message-error" role="alert">{error} <button className="text-button" onClick={() => setRefresh((value) => value + 1)}>Try again</button></p>}
        {loading ? <p className="message-empty" role="status">Loading conversations…</p> : conversations.length ? <ConversationList conversations={conversations} selectedId={selectedId} /> : !error && <div className="message-empty"><h2>No conversations yet</h2><p>Accept a connection request to start chatting.</p><Link className="button profile-link" to="/app/connections">View connections</Link></div>}
      </aside>
      {selectedId ? <ConversationView key={selectedId} id={selectedId} onChanged={() => setRefresh((value) => value + 1)} /> : <section className="conversation-placeholder"><Icon name="home" /><h2>A place to connect</h2><p>Select a conversation to say hello, compare plans, and get to know your next roommate.</p></section>}
    </div>
  </main></>;
}
