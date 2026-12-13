export type MessageStatus = "pending" | "streaming" | "done" | "error" | "cancelled";

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  status?: MessageStatus;
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface StreamEvent {
  messageId: string;
  sequence: number;
  type: "delta" | "done" | "error";
  content?: string;
  error?: string;
  status?: MessageStatus;
}
