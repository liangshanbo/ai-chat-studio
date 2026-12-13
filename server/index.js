import express from "express";
import cors from "cors";
import { store } from "./store.js";

const app = express();
const PORT = Number(process.env.PORT ?? 3001);
app.use(cors());
app.use(express.json({ limit: "1mb" }));

const listeners = new Map();

function notify(messageId, event) {
  const set = listeners.get(messageId);
  if (!set) return;
  for (const response of set) {
    response.write(`id: ${event.sequence}\n`);
    response.write(`event: ${event.type}\n`);
    response.write(`data: ${JSON.stringify(event)}\n\n`);
  }
}

function addListener(messageId, response) {
  if (!listeners.has(messageId)) listeners.set(messageId, new Set());
  listeners.get(messageId).add(response);
}
function removeListener(messageId, response) {
  const set = listeners.get(messageId);
  if (!set) return;
  set.delete(response);
  if (!set.size) listeners.delete(messageId);
}

function createEvent(messageId, type, extra = {}) {
  const stream = store.getStream(messageId);
  const event = {
    messageId,
    sequence: stream.events.length + 1,
    type,
    ...extra
  };
  store.appendEvent(messageId, event);
  notify(messageId, event);
  return event;
}

const sampleAnswer =
  "这是一个用于实践《实践论》的 AI 对话演示项目。\\n\\n" +
  "工程上，流式输出不能只考虑正常网络。还要处理断线、重复事件、取消请求和刷新恢复。\\n\\n" +
  "本项目使用 messageId 标识一次回答，sequence 标识事件顺序。客户端只接受下一个连续序号；重连时携带 lastSequence，服务端回放之后的事件。\\n\\n" +
  "注意：当前后端使用模拟文本，方便你本地运行和研究协议。接入真实模型时，应将生成器替换为模型 SDK 的流式调用，并在服务端保存事件后再向客户端推送。";

async function generateAnswer(messageId, userText) {
  const message = store.getMessage(messageId);
  if (!message) return;
  store.setStreamStatus(messageId, "streaming");
  message.status = "streaming";

  // Replace this async generator with your LLM provider stream.
  const answer = `${sampleAnswer}\\n\\n你刚才的问题是：${userText}\\n\\n下一步可以尝试刷新页面或断开网络，观察客户端如何从最后处理的序号恢复。`;
  const chunks = answer.match(/.{1,12}/gs) ?? [answer];

  for (const chunk of chunks) {
    const stream = store.getStream(messageId);
    if (stream.cancelled) {
      message.status = "cancelled";
      createEvent(messageId, "done", { status: "cancelled" });
      return;
    }
    message.content += chunk;
    createEvent(messageId, "delta", { content: chunk });
    await new Promise((resolve) => setTimeout(resolve, 90));
  }

  message.status = "done";
  store.setStreamStatus(messageId, "done");
  createEvent(messageId, "done", { status: "done" });
}

app.get("/api/health", (_req, res) => res.json({ ok: true }));

app.get("/api/conversations", (_req, res) => {
  res.json(store.allConversations());
});

app.post("/api/conversations", (req, res) => {
  const title = typeof req.body.title === "string" && req.body.title.trim()
    ? req.body.title.trim().slice(0, 80)
    : "新对话";
  res.status(201).json(store.createConversation(title));
});

app.get("/api/conversations/:id/messages", (req, res) => {
  if (!store.getConversation(req.params.id)) {
    return res.status(404).json({ error: "对话不存在" });
  }
  res.json(store.messagesForConversation(req.params.id));
});

app.post("/api/chat", (req, res) => {
  const { conversationId, content } = req.body ?? {};
  if (typeof conversationId !== "string" || typeof content !== "string" || !content.trim()) {
    return res.status(400).json({ error: "conversationId 和 content 必填" });
  }
  const conversation = store.getConversation(conversationId);
  if (!conversation) return res.status(404).json({ error: "对话不存在" });

  const text = content.trim();
  const userMessage = store.addMessage({
    id: crypto.randomUUID(),
    conversationId,
    role: "user",
    content: text,
    createdAt: Date.now()
  });
  const assistantMessage = store.addMessage({
    id: crypto.randomUUID(),
    conversationId,
    role: "assistant",
    content: "",
    status: "pending",
    createdAt: Date.now()
  });
  store.initStream(assistantMessage.id);

  if (conversation.title === "新对话") {
    store.updateConversation(conversationId, { title: text.slice(0, 28) });
  } else {
    store.updateConversation(conversationId, {});
  }

  // Generation continues even if the browser's SSE connection drops.
  void generateAnswer(assistantMessage.id, text).catch((error) => {
    console.error(error);
    const message = store.getMessage(assistantMessage.id);
    if (message) message.status = "error";
    createEvent(assistantMessage.id, "error", { error: "生成失败" });
  });

  res.status(201).json({ userMessage, assistantMessage });
});

app.get("/api/chat/:messageId/events", (req, res) => {
  const { messageId } = req.params;
  const message = store.getMessage(messageId);
  if (!message || message.role !== "assistant") {
    return res.status(404).json({ error: "消息不存在" });
  }

  const after = Math.max(0, Number(req.query.after ?? 0) || 0);
  res.status(200);
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });
  res.flushHeaders?.();

  // Replay first, then subscribe. JavaScript is single-threaded, so no event can
  // interleave between this synchronous replay and listener registration.
  const stream = store.getStream(messageId);
  for (const event of stream.events) {
    if (event.sequence <= after) continue;
    res.write(`id: ${event.sequence}\n`);
    res.write(`event: ${event.type}\n`);
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  }

  if (stream.status === "done" || stream.status === "cancelled" || stream.status === "error") {
    res.end();
    return;
  }

  addListener(messageId, res);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);
  req.on("close", () => {
    clearInterval(heartbeat);
    removeListener(messageId, res);
  });
});

app.post("/api/chat/:messageId/stop", (req, res) => {
  const message = store.getMessage(req.params.messageId);
  if (!message) return res.status(404).json({ error: "消息不存在" });
  store.cancelStream(message.id);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`AI Chat Studio API running at http://localhost:${PORT}`);
});
