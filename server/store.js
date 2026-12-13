import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { dirname } from "node:path";

const file = new URL("./data.json", import.meta.url);

const initialState = {
  conversations: [],
  messages: [],
  streams: {}
};

let state = structuredClone(initialState);
let writeQueue = Promise.resolve();

async function load() {
  try {
    state = JSON.parse(await readFile(file, "utf8"));
  } catch {
    state = structuredClone(initialState);
    await persist();
  }
}
await load();

function persist() {
  // Serialize writes to avoid overlapping temp-file replacements.
  writeQueue = writeQueue.then(async () => {
    const path = file.pathname;
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.tmp`;
    await writeFile(temp, JSON.stringify(state, null, 2), "utf8");
    await rename(temp, path);
  });
  return writeQueue;
}

export const store = {
  allConversations() {
    return [...state.conversations].sort((a, b) => b.updatedAt - a.updatedAt);
  },
  getConversation(id) {
    return state.conversations.find((item) => item.id === id);
  },
  createConversation(title = "新对话") {
    const now = Date.now();
    const item = { id: crypto.randomUUID(), title, createdAt: now, updatedAt: now };
    state.conversations.push(item);
    void persist();
    return item;
  },
  updateConversation(id, patch) {
    const item = state.conversations.find((x) => x.id === id);
    if (!item) return;
    Object.assign(item, patch, { updatedAt: Date.now() });
    void persist();
  },
  messagesForConversation(conversationId) {
    return state.messages
      .filter((m) => m.conversationId === conversationId)
      .sort((a, b) => a.createdAt - b.createdAt);
  },
  getMessage(id) {
    return state.messages.find((m) => m.id === id);
  },
  addMessage(message) {
    state.messages.push(message);
    void persist();
    return message;
  },
  getStream(id) {
    return state.streams[id] ?? { events: [], status: "pending", cancelled: false };
  },
  initStream(id) {
    state.streams[id] = { events: [], status: "pending", cancelled: false };
    void persist();
  },
  appendEvent(id, event) {
    const stream = state.streams[id];
    if (!stream) throw new Error("Stream not found");
    stream.events.push(event);
    if (event.type === "done") stream.status = event.status ?? "done";
    void persist();
    return event;
  },
  setStreamStatus(id, status) {
    const stream = state.streams[id];
    if (stream) stream.status = status;
    void persist();
  },
  cancelStream(id) {
    const stream = state.streams[id];
    if (stream) stream.cancelled = true;
    void persist();
  }
};
