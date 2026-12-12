import {
  computed,
  getCurrentInstance,
  onUnmounted,
  readonly,
  ref,
  watch,
  type ComputedRef,
  type DeepReadonly,
  type Ref,
} from 'vue';
import type {
  ChatMessage,
  ChatSession,
  ConversationEventKind,
  ConversationWorkspaceDiagnostics,
  ConversationWorkspaceEvent,
} from '@/types/conversation';

export const DEFAULT_CONVERSATION_TITLE = 'New conversation';

const MAX_AUTO_TITLE_LENGTH = 38;
const MAX_RECENT_EVENTS = 16;
const UNDO_WINDOW_MS = 6500;
const SESSION_STORAGE_KEY = 'gramy.conversations.v1';

interface PersistedConversationsPayload {
  sessions: ChatSession[];
  activeConversationId: string | null;
}

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
      return window.sessionStorage;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return null;
}

function readPersistedConversations(): PersistedConversationsPayload | null {
  const storage = getSafeSessionStorage();
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedConversationsPayload>;
    if (!Array.isArray(parsed.sessions)) {
      return null;
    }
    const validSessions = parsed.sessions.filter(
      (s): s is ChatSession =>
        Boolean(s) &&
        typeof s.id === 'string' &&
        typeof s.title === 'string' &&
        typeof s.createdAt === 'number' &&
        typeof s.updatedAt === 'number' &&
        Array.isArray(s.messages),
    );
    const activeId =
      typeof parsed.activeConversationId === 'string' &&
      validSessions.some((s) => s.id === parsed.activeConversationId)
        ? parsed.activeConversationId
        : null;
    return { sessions: validSessions, activeConversationId: activeId };
  } catch {
    return null;
  }
}

function writePersistedConversations(payload: PersistedConversationsPayload): void {
  const storage = getSafeSessionStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export interface DeletedConversationSnapshot {
  session: ChatSession;
  wasActive: boolean;
}

export interface ConversationWorkspaceController {
  sessions: DeepReadonly<Ref<ChatSession[]>>;
  sortedSessions: ComputedRef<readonly ChatSession[]>;
  activeConversationId: DeepReadonly<Ref<string | null>>;
  activeConversation: ComputedRef<ChatSession | null>;
  activeMessages: ComputedRef<readonly ChatMessage[]>;
  pendingUndo: DeepReadonly<Ref<DeletedConversationSnapshot | null>>;
  diagnostics: ComputedRef<ConversationWorkspaceDiagnostics>;
  createConversation: (activate?: boolean) => ChatSession;
  ensureActiveConversationId: () => string;
  selectConversation: (conversationId: string) => boolean;
  renameConversation: (conversationId: string, rawTitle: string) => boolean;
  deleteConversation: (conversationId: string) => boolean;
  undoDelete: () => boolean;
  dismissUndo: () => void;
  appendMessageToConversation: (
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    channel?: 'text' | 'voice',
  ) => ChatMessage | null;
  getConversationById: (conversationId: string) => ChatSession | null;
}

/**
 * Generates a concise, readable conversation title from the first user message.
 */
export function generateConversationTitle(rawMessage: string): string {
  const cleaned = rawMessage
    .replace(/\s+/g, ' ')
    .replace(/^["'“”‘’(\s]+|["'“”‘’)\s]+$/g, '')
    .trim();

  if (!cleaned) {
    return DEFAULT_CONVERSATION_TITLE;
  }

  const capitalized = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  if (capitalized.length <= MAX_AUTO_TITLE_LENGTH) {
    return capitalized;
  }

  const slice = capitalized.slice(0, MAX_AUTO_TITLE_LENGTH);
  const lastSpace = slice.lastIndexOf(' ');
  const trimmed =
    lastSpace >= 14 ? slice.slice(0, lastSpace) : slice.trimEnd();

  return `${trimmed.replace(/[,;:\-–—]+$/, '')}…`;
}

/**
 * Formats conversation activity timestamps into concise relative labels.
 */
export function formatRelativeTimestamp(timestamp: number, nowMs = Date.now()): string {
  const diffMs = Math.max(0, nowMs - timestamp);
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 45) {
    return 'Just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin} min ago`;
  }

  const targetDate = new Date(timestamp);
  const nowDate = new Date(nowMs);
  const isSameDay =
    targetDate.getFullYear() === nowDate.getFullYear() &&
    targetDate.getMonth() === nowDate.getMonth() &&
    targetDate.getDate() === nowDate.getDate();

  if (isSameDay) {
    const diffHours = Math.floor(diffMin / 60);
    return `${diffHours} hr ago`;
  }

  const yesterday = new Date(nowDate);
  yesterday.setDate(nowDate.getDate() - 1);
  const isYesterday =
    targetDate.getFullYear() === yesterday.getFullYear() &&
    targetDate.getMonth() === yesterday.getMonth() &&
    targetDate.getDate() === yesterday.getDate();

  if (isYesterday) {
    return 'Yesterday';
  }

  const sameYear = targetDate.getFullYear() === nowDate.getFullYear();
  return targetDate.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/**
 * Subtle clock timestamp for individual transcript entries.
 */
export function formatMessageTimestamp(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface UseConversationsOptions {
  persist?: boolean;
}

/**
 * Dedicated owner of multi-conversation state, completely decoupled from
 * Gramy's Mood, Personality, Interaction Tolerance, and Emotional Continuity.
 */
export function useConversations(options: UseConversationsOptions = {}): ConversationWorkspaceController {
  const shouldPersist = options.persist ?? true;
  const hydrated = shouldPersist ? readPersistedConversations() : null;

  const sessions = ref<ChatSession[]>(hydrated?.sessions ?? []);
  const activeConversationId = ref<string | null>(hydrated?.activeConversationId ?? null);
  const pendingUndo = ref<DeletedConversationSnapshot | null>(null);
  const recentEvents = ref<ConversationWorkspaceEvent[]>([]);

  let sessionCounter = sessions.value.length;
  let messageCounter = sessions.value.reduce((acc, s) => acc + s.messages.length, 0);
  let eventCounter = 0;
  let undoTimer: ReturnType<typeof setTimeout> | null = null;

  if (shouldPersist && getSafeSessionStorage()) {
    watch(
      [sessions, activeConversationId],
      ([nextSessions, nextActiveId]) => {
        writePersistedConversations({
          sessions: nextSessions,
          activeConversationId: nextActiveId,
        });
      },
      { deep: true },
    );
  }

  function clearUndoTimer(): void {
    if (undoTimer !== null) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
  }

  function recordEvent(
    kind: ConversationEventKind,
    conversationId: string,
    detail: string,
  ): void {
    eventCounter += 1;
    const entry: ConversationWorkspaceEvent = {
      id: eventCounter,
      kind,
      conversationId,
      detail,
      timestamp: Date.now(),
    };
    recentEvents.value = [entry, ...recentEvents.value].slice(0, MAX_RECENT_EVENTS);
  }

  function nextSessionId(): string {
    sessionCounter += 1;
    const suffix = Math.random().toString(36).slice(2, 6);
    return `conv-${sessionCounter}-${suffix}`;
  }

  function nextMessageId(): string {
    messageCounter += 1;
    return `msg-${Date.now().toString(36)}-${messageCounter}`;
  }

  function getConversationById(conversationId: string): ChatSession | null {
    return sessions.value.find((s) => s.id === conversationId) ?? null;
  }

  function createConversation(activate = true): ChatSession {
    const now = Date.now();
    const session: ChatSession = {
      id: nextSessionId(),
      title: DEFAULT_CONVERSATION_TITLE,
      createdAt: now,
      updatedAt: now,
      messages: [],
      isTitleManuallyEdited: false,
    };

    sessions.value = [session, ...sessions.value];
    if (activate) {
      activeConversationId.value = session.id;
    }

    recordEvent('created', session.id, session.title);
    return session;
  }

  function ensureActiveConversationId(): string {
    if (activeConversationId.value) {
      const existing = getConversationById(activeConversationId.value);
      if (existing) {
        return existing.id;
      }
    }
    const created = createConversation(true);
    return created.id;
  }

  function selectConversation(conversationId: string): boolean {
    const target = getConversationById(conversationId);
    if (!target) {
      return false;
    }
    if (activeConversationId.value === target.id) {
      return true;
    }
    activeConversationId.value = target.id;
    recordEvent('switched', target.id, target.title);
    return true;
  }

  function renameConversation(conversationId: string, rawTitle: string): boolean {
    const trimmed = rawTitle.replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      return false;
    }
    const idx = sessions.value.findIndex((s) => s.id === conversationId);
    if (idx === -1) {
      return false;
    }

    const existing = sessions.value[idx];
    const safeTitle = trimmed.slice(0, 64);
    if (existing.title === safeTitle && existing.isTitleManuallyEdited) {
      return true;
    }

    const updated: ChatSession = {
      ...existing,
      title: safeTitle,
      isTitleManuallyEdited: true,
    };

    const next = [...sessions.value];
    next[idx] = updated;
    sessions.value = next;

    recordEvent('renamed', updated.id, safeTitle);
    return true;
  }

  function deleteConversation(conversationId: string): boolean {
    const idx = sessions.value.findIndex((s) => s.id === conversationId);
    if (idx === -1) {
      return false;
    }

    const target = sessions.value[idx];
    const wasActive = activeConversationId.value === target.id;
    const remaining = sessions.value.filter((s) => s.id !== conversationId);
    sessions.value = remaining;

    clearUndoTimer();
    pendingUndo.value = {
      session: {
        ...target,
        messages: [...target.messages],
      },
      wasActive,
    };
    undoTimer = setTimeout(() => {
      undoTimer = null;
      pendingUndo.value = null;
    }, UNDO_WINDOW_MS);

    recordEvent('deleted', target.id, target.title);

    if (wasActive) {
      if (remaining.length > 0) {
        const nextMostRecent = [...remaining].sort((a, b) => b.updatedAt - a.updatedAt)[0];
        activeConversationId.value = nextMostRecent.id;
        recordEvent('switched', nextMostRecent.id, `fallback → ${nextMostRecent.title}`);
      } else {
        // Create a fresh empty conversation when the active (and last) conversation is removed
        createConversation(true);
      }
    }

    return true;
  }

  function undoDelete(): boolean {
    const snapshot = pendingUndo.value;
    if (!snapshot) {
      return false;
    }
    clearUndoTimer();
    pendingUndo.value = null;

    // Avoid restoring duplicate ID
    if (getConversationById(snapshot.session.id)) {
      return false;
    }

    // If a single empty placeholder conversation was auto-created upon deleting the last chat, replace it cleanly
    const isSingleEmptyPlaceholder =
      sessions.value.length === 1 &&
      sessions.value[0].messages.length === 0 &&
      !sessions.value[0].isTitleManuallyEdited &&
      sessions.value[0].title === DEFAULT_CONVERSATION_TITLE;

    if (isSingleEmptyPlaceholder && snapshot.wasActive) {
      sessions.value = [snapshot.session];
    } else {
      sessions.value = [snapshot.session, ...sessions.value];
    }

    if (snapshot.wasActive) {
      activeConversationId.value = snapshot.session.id;
    }

    recordEvent('restored', snapshot.session.id, snapshot.session.title);
    return true;
  }

  function dismissUndo(): void {
    clearUndoTimer();
    pendingUndo.value = null;
  }

  /**
   * Appends a message strictly to the specified conversation ID.
   * If that conversation no longer exists (e.g., deleted while an async reply was in flight),
   * safely drops the orphaned message rather than leaking it into another conversation.
   */
  function appendMessageToConversation(
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    channel: 'text' | 'voice' = 'text',
  ): ChatMessage | null {
    const trimmed = content.trim();
    if (!trimmed) {
      return null;
    }

    const idx = sessions.value.findIndex((s) => s.id === conversationId);
    if (idx === -1) {
      return null;
    }

    const existing = sessions.value[idx];
    const now = Date.now();
    const message: ChatMessage = {
      id: nextMessageId(),
      role,
      content: trimmed,
      channel,
      createdAt: now,
    };

    const hadUserMessage = existing.messages.some((m) => m.role === 'user');
    const shouldAutoTitle =
      role === 'user' && !existing.isTitleManuallyEdited && !hadUserMessage;

    const updated: ChatSession = {
      ...existing,
      title: shouldAutoTitle ? generateConversationTitle(trimmed) : existing.title,
      updatedAt: now,
      messages: [...existing.messages, message],
    };

    const next = [...sessions.value];
    next[idx] = updated;
    sessions.value = next;

    recordEvent(
      'message-added',
      updated.id,
      `${role} (${channel}) · ${updated.messages.length} msgs`,
    );

    return message;
  }

  const sortedSessions = computed<readonly ChatSession[]>(() =>
    [...sessions.value].sort((a, b) => b.updatedAt - a.updatedAt),
  );

  const activeConversation = computed<ChatSession | null>(() => {
    if (!activeConversationId.value) {
      return null;
    }
    return getConversationById(activeConversationId.value);
  });

  const activeMessages = computed<readonly ChatMessage[]>(
    () => activeConversation.value?.messages ?? [],
  );

  const diagnostics = computed<ConversationWorkspaceDiagnostics>(() => {
    const active = activeConversation.value;
    return {
      totalConversations: sessions.value.length,
      activeConversationId: active?.id ?? null,
      activeConversationTitle: active?.title ?? 'None',
      activeMessageCount: active?.messages.length ?? 0,
      lastEvent: recentEvents.value[0] ?? null,
      recentEvents: recentEvents.value,
    };
  });

  if (getCurrentInstance()) {
    onUnmounted(() => {
      clearUndoTimer();
    });
  }

  return {
    sessions: readonly(sessions),
    sortedSessions,
    activeConversationId: readonly(activeConversationId),
    activeConversation,
    activeMessages,
    pendingUndo: readonly(pendingUndo),
    diagnostics,
    createConversation,
    ensureActiveConversationId,
    selectConversation,
    renameConversation,
    deleteConversation,
    undoDelete,
    dismissUndo,
    appendMessageToConversation,
    getConversationById,
  };
}
