import type { ChatSession } from '@/types/conversation';
import type { PersonalityProfile } from '@/types/companion';
import type {
  CharacterEmotionalSnapshot,
  CharacterIdentityContext,
  CompanionAIRequest,
  ContextMessageItem,
  ConversationWindowContext,
  GenerationConfig,
  UserRuntimeContext,
} from '@/types/intelligence';
import type { AppSettings } from '@/types/settings';
import { getDominantPersonalityTrait } from '@/core/personalityEngine';
import { buildPersonalityPrompt } from './personalityPromptBuilder';

export const DEFAULT_CONTEXT_WINDOW_SIZE = 10;
export const DEFAULT_GENERATION_TIMEOUT_MS = 12_000;

export interface BuildContextParams {
  requestId: string;
  conversation: ChatSession;
  userMessage: string;
  channel: 'text' | 'voice';
  personality: PersonalityProfile;
  emotionalSnapshot: CharacterEmotionalSnapshot;
  settings: AppSettings;
  model: string;
  contextWindowSize?: number;
  timeoutMs?: number;
}

/**
 * Extracts a lightweight topic hint from the active conversation's recent messages
 * without invoking any external summarizer or mixing other conversations.
 */
function inferConversationTopic(messages: readonly ContextMessageItem[]): string | undefined {
  const recentUserMessages = messages.filter((m) => m.role === 'user').slice(-3);
  if (recentUserMessages.length === 0) {
    return undefined;
  }
  const latest = recentUserMessages[recentUserMessages.length - 1].content.trim();
  if (!latest) {
    return undefined;
  }
  return latest.length > 64 ? `${latest.slice(0, 61)}…` : latest;
}

/**
 * Selects only the bounded recent message window from the active conversation.
 * Complete history remains preserved in Conversation Workspace storage.
 */
function buildConversationWindow(
  conversation: ChatSession,
  windowLimit: number,
): ConversationWindowContext {
  const safeLimit = Math.max(2, Math.min(40, Math.round(windowLimit)));
  const totalMessageCount = conversation.messages.length;
  const recentSlice = conversation.messages.slice(-safeLimit);

  const messages: ContextMessageItem[] = recentSlice.map((msg) => ({
    role: msg.role,
    content: msg.content,
    createdAt: msg.createdAt,
  }));

  return {
    conversationId: conversation.id,
    totalMessageCount,
    windowLimit: safeLimit,
    messages,
    currentTopic: inferConversationTopic(messages),
  };
}

/**
 * Context Builder — prepares the 4-layer CompanionAIRequest strictly from:
 * Layer 1: Stable Character Identity & Personality
 * Layer 2: Live Character Emotional Snapshot (read-only from Character Engine)
 * Layer 3: Bounded window from ONLY the active conversation
 * Layer 4: Explicit current User runtime settings
 */
export function buildCompanionAIRequest(params: BuildContextParams): CompanionAIRequest {
  const {
    requestId,
    conversation,
    userMessage,
    channel,
    personality,
    emotionalSnapshot,
    settings,
    model,
    contextWindowSize = DEFAULT_CONTEXT_WINDOW_SIZE,
    timeoutMs = DEFAULT_GENERATION_TIMEOUT_MS,
  } = params;

  const characterName = settings.general.characterName.trim() || 'Gramy';
  const dominantTrait = getDominantPersonalityTrait(personality.traits);

  const identity: CharacterIdentityContext = {
    characterName,
    personality: {
      ...personality,
      traits: { ...personality.traits },
    },
    dominantTrait,
    responseStyle: settings.assistant.responseStyle,
    responseLength: settings.assistant.responseLength,
  };

  const conversationContext = buildConversationWindow(conversation, contextWindowSize);

  const userContext: UserRuntimeContext = {
    language: settings.general.language || 'English',
    responseStyle: settings.assistant.responseStyle,
    responseLength: settings.assistant.responseLength,
    channel,
  };

  const systemPrompt = buildPersonalityPrompt(identity, emotionalSnapshot);

  const maxTokensByLength =
    settings.assistant.responseLength === 'short'
      ? 120
      : settings.assistant.responseLength === 'detailed'
        ? 340
        : 220;

  const generationConfig: GenerationConfig = {
    maxHistoryMessages: conversationContext.windowLimit,
    temperature: dominantTrait === 'playful' ? 0.8 : dominantTrait === 'calm' ? 0.55 : 0.7,
    maxTokens: maxTokensByLength,
    timeoutMs,
  };

  return {
    requestId,
    conversationId: conversation.id,
    userMessage: userMessage.trim(),
    systemPrompt,
    identity,
    emotionalSnapshot,
    conversationContext,
    userContext,
    model,
    generationConfig,
  };
}
