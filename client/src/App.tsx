import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { ChatMessage, Conversation, StreamEvent } from "./types";

export default function App() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [connection, setConnection] = useState("就绪");
  const activeStream = useRef<EventSource | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const retryCount = useRef(0);
  const cursor = useRef(0);
  const currentAssistantId = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const closeStream = useCallback(() => {
    activeStream.current?.close();
    activeStream.current = null;
    if (reconnectTimer.current !== null) {
      window.clearTimeout(reconnectTimer.current);
      reconnectTimer.current = null;
    }
  }, []);

  const loadConversations = useCallback(async () => {
    const list = await api.conversations();
    setConversations(list);
    if (!activeId && list.length) setActiveId(list[0].id);
  }, [activeId]);

  const loadMessages = useCallback(async (id: string) => {
    const list = await api.messages(id);
    setMessages(list);
    const unfinished = [...list].reverse().find(
      (m) => m.role === "assistant" && (m.status === "pending" || m.status === "streaming")
    );
    if (unfinished) {
      currentAssistantId.current = unfinished.id;
      setBusy(true);
      cursor.current = 0;
      connectStream(unfinished.id);
    } else {
      setBusy(false);
    }
  }, []);

  // Declare stream connection separately to keep the cursor/reconnect logic explicit.
  const connectStream = useCallback((messageId: string) => {
    closeStream();
    const url = `/api/chat/${messageId}/events?after=${cursor.current}`;
    const source = new EventSource(url);
    activeStream.current = source;
    setConnection("连接中…");

    source.onopen = () => {
      retryCount.current = 0;
      setConnection("已连接");
    };

    const handle = (raw: MessageEvent) => {
      let event: StreamEvent;
      try {
        event = JSON.parse(raw.data) as StreamEvent;
      } catch {
        return;
      }

      // Idempotency: ignore events already applied or out of sequence.
      if (event.sequence <= cursor.current) return;
      if (event.sequence !== cursor.current + 1) {
        source.close();
        activeStream.current = null;
        scheduleReconnect(messageId);
        return;
      }

      cursor.current = event.sequence;

      setMessages((prev) =>
        prev.map((message) => {
          if (message.id !== messageId) return message;
          if (event.type === "delta") {
            return { ...message, content: message.content + (event.content ?? ""), status: "streaming" };
          }
          if (event.type === "done") {
            return { ...message, status: event.status ?? "done" };
          }
          return { ...message, status: "error", content: message.content };
        })
      );

      if (event.type === "done" || event.type === "error") {
        closeStream();
        currentAssistantId.current = null;
        setBusy(false);
        setConnection(event.type === "error" ? "生成失败" : "完成");
        void loadConversations();
      }
    };

    source.addEventListener("delta", handle as EventListener);
    source.addEventListener("done", handle as EventListener);
    source.addEventListener("error", handle as EventListener);
    source.onerror = () => {
      source.close();
      if (activeStream.current === source) activeStream.current = null;
      setConnection("连接中断，准备恢复…");
      scheduleReconnect(messageId);
    };
  }, [closeStream, loadConversations]);

  const scheduleReconnect = useCallback((messageId: string) => {
    if (reconnectTimer.current !== null) return;
    retryCount.current += 1;
    const delay = Math.min(1000 * 2 ** (retryCount.current - 1), 8000);
    setConnection(`第 ${retryCount.current} 次重连，${delay / 1000}s 后…`);
    reconnectTimer.current = window.setTimeout(() => {
      reconnectTimer.current = null;
      connectStream(messageId);
    }, delay);
  }, [connectStream]);

  useEffect(() => {
    void loadConversations().catch((error) => setConnection(error.message));
    return closeStream;
  }, []);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    closeStream();
    cursor.current = 0;
    void loadMessages(activeId).catch((error) => setConnection(error.message));
  }, [activeId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function createConversation() {
    closeStream();
    const conversation = await api.createConversation();
    setConversations((prev) => [conversation, ...prev]);
    setActiveId(conversation.id);
    setMessages([]);
  }

  async function sendMessage() {
    const content = draft.trim();
    if (!content || !activeId || busy) return;

    setDraft("");
    setBusy(true);
    setConnection("发送中…");
    try {
      const result = await api.send(activeId, content);
      setMessages((prev) => [...prev, result.userMessage, result.assistantMessage]);
      currentAssistantId.current = result.assistantMessage.id;
      cursor.current = 0;
      connectStream(result.assistantMessage.id);
      void loadConversations();
    } catch (error) {
      setBusy(false);
      setConnection(error instanceof Error ? error.message : "发送失败");
      setDraft(content);
    }
  }

  async function stopGeneration() {
    const id = currentAssistantId.current;
    if (!id) return;
    await api.stop(id);
    closeStream();
    currentAssistantId.current = null;
    setBusy(false);
    setConnection("已停止");
    setMessages((prev) =>
      prev.map((m) => m.id === id ? { ...m, status: "cancelled" } : m)
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">✦</span> AI Chat Studio</div>
        <button className="new-chat" onClick={() => void createConversation()}>＋ 新建对话</button>
        <div className="sidebar-label">最近对话</div>
        <div className="conversation-list">
          {conversations.map((conversation) => (
            <button
              key={conversation.id}
              className={`conversation ${activeId === conversation.id ? "active" : ""}`}
              onClick={() => setActiveId(conversation.id)}
              title={conversation.title}
            >
              <span>▤</span>
              <span className="conversation-title">{conversation.title}</span>
            </button>
          ))}
        </div>
        <div className="sidebar-footer">本地开发版 · JSON 持久化</div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <div className="top-title">AI 对话</div>
            <div className="top-subtitle">实践项目：流式输出与断线续传</div>
          </div>
          <div className="connection"><span className={busy ? "pulse" : "dot"} />{connection}</div>
        </header>

        <section className="chat-area">
          {!messages.length ? (
            <div className="welcome">
              <div className="welcome-icon">✦</div>
              <h1>从一个真实问题开始</h1>
              <p>发送一条消息，观察流式输出，再尝试刷新或断开网络。</p>
              <div className="prompt-cards">
                <button onClick={() => setDraft("解释一下 React Fiber 为什么需要可中断的更新")}>React Fiber 原理</button>
                <button onClick={() => setDraft("如何设计可靠的 SSE 断线续传协议？")}>SSE 断线续传</button>
                <button onClick={() => setDraft("长列表有哪些性能瓶颈和优化方案？")}>长列表性能优化</button>
              </div>
            </div>
          ) : (
            <div className="messages">
              {messages.map((message) => (
                <article key={message.id} className={`message ${message.role}`}>
                  <div className="avatar">{message.role === "user" ? "你" : "✦"}</div>
                  <div className="message-body">
                    <div className="message-heading">
                      <strong>{message.role === "user" ? "你" : "AI 助手"}</strong>
                      {message.role === "assistant" && message.status && (
                        <span className="message-status">{message.status}</span>
                      )}
                    </div>
                    <div className="message-content">
                      {message.content || (message.status === "pending" ? "正在准备…" : "")}
                      {message.status === "streaming" && <span className="cursor">▍</span>}
                    </div>
                  </div>
                </article>
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </section>

        <div className="composer-wrap">
          <div className="composer">
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder="给 AI 发送消息…（Enter 发送，Shift + Enter 换行）"
              rows={2}
              disabled={!activeId}
            />
            <div className="composer-bottom">
              <span>AI 输出为模拟流 · 可替换为真实模型 API</span>
              {busy ? (
                <button className="stop-button" onClick={() => void stopGeneration()}>■ 停止</button>
              ) : (
                <button className="send-button" disabled={!draft.trim() || !activeId} onClick={() => void sendMessage()}>
                  发送 ↗
                </button>
              )}
            </div>
          </div>
          <p className="disclaimer">演示项目。真实模型 API Key 应保存在服务端环境变量中，不要放进浏览器。</p>
        </div>
      </main>
    </div>
  );
}
