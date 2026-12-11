export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  channel: 'text' | 'voice';
  createdAt: number;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  isTitleManuallyEdited?: boolean;
}

export type ConversationEventKind =
  | 'created'
  | 'switched'
  | 'message-added'
  | 'renamed'
  | 'deleted'
  | 'restored';

export interface ConversationWorkspaceEvent {
  id: number;
  kind: ConversationEventKind;
  conversationId: string;
  detail: string;
  timestamp: number;
}

export interface ConversationWorkspaceDiagnostics {
  totalConversations: number;
  activeConversationId: string | null;
  activeConversationTitle: string;
  activeMessageCount: number;
  lastEvent: ConversationWorkspaceEvent | null;
  recentEvents: ConversationWorkspaceEvent[];
}
