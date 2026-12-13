import type { ChatMessage, Conversation } from "./types";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    }
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? `HTTP ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export const api = {
  conversations: () => request<Conversation[]>("/api/conversations"),
  createConversation: (title?: string) =>
    request<Conversation>("/api/conversations", {
      method: "POST",
      body: JSON.stringify({ title })
    }),
  messages: (conversationId: string) =>
    request<ChatMessage[]>(`/api/conversations/${conversationId}/messages`),
  send: (conversationId: string, content: string) =>
    request<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>(
      "/api/chat",
      {
        method: "POST",
        body: JSON.stringify({ conversationId, content })
      }
    ),
  stop: (messageId: string) =>
    request<{ ok: boolean }>(`/api/chat/${messageId}/stop`, {
      method: "POST"
    })
};
