import type { ChatSession } from '@/types/conversation';
import type { PersonalityProfile } from '@/types/companion';
import type {
  CharacterEmotionalSnapshot,
  CharacterIdentityContext,
  CompanionAIRequest,
  ContextLayerMetrics,
  ContextMessageItem,
  ConversationWindowContext,
  GenerationConfig,
  UserRuntimeContext,
} from '@/types/intelligence';
import type { AppSettings } from '@/types/settings';
import { getLanguagePromptName } from '@/i18n';
import { getDominantPersonalityTrait } from '@/core/personalityEngine';
import {
  estimatePreparedConversationTokens,
  estimateTextTokens,
} from '../../shared/contextMonitoring';
import { buildStructuredSystemPrompt } from './personalityPromptBuilder';
import { normalizeOutgoingMessage } from '../../shared/messageText';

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
  /** Message IDs from failed or cancelled turns to omit from prompt history */
  excludedMessageIds?: ReadonlySet<string>;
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
  const latest = recentUserMessages[recentUserMessages.length - 1].content
    .replace(/\s+/g, ' ')
    .trim();
  if (!latest) {
    return undefined;
  }
  return latest.length > 64 ? `${latest.slice(0, 61)}…` : latest;
}

/**
 * Selects only the bounded recent message window from the active conversation.
 * - Preserves chronological order and exact user/assistant roles.
 * - Excludes failed/cancelled message IDs when supplied.
 * - Avoids duplicate consecutive copies of the current user message at the window tail.
 * Complete history remains preserved in Conversation Workspace storage.
 */
function buildConversationWindow(
  conversation: ChatSession,
  windowLimit: number,
  currentUserMessage: string,
  excludedMessageIds?: ReadonlySet<string>,
): ConversationWindowContext {
  const safeLimit = Math.max(2, Math.min(40, Math.round(windowLimit)));
  const totalMessageCount = conversation.messages.length;

  const eligibleMessages =
    excludedMessageIds && excludedMessageIds.size > 0
      ? conversation.messages.filter((msg) => !excludedMessageIds.has(msg.id))
      : conversation.messages;

  const recentSlice = eligibleMessages.slice(-safeLimit);

  const messages: ContextMessageItem[] = [];
  for (const msg of recentSlice) {
    const content = normalizeOutgoingMessage(msg.content);
    if (!content) {
      continue;
    }
    messages.push({
      role: msg.role,
      content,
      createdAt: msg.createdAt,
    });
  }

  // Collapse accidental duplicate trailing user message matching currentUserMessage
  const trimmedCurrent = normalizeOutgoingMessage(currentUserMessage);
  while (
    messages.length >= 2 &&
    messages[messages.length - 1].role === 'user' &&
    messages[messages.length - 2].role === 'user' &&
    messages[messages.length - 1].content === trimmedCurrent &&
    messages[messages.length - 2].content === trimmedCurrent
  ) {
    messages.pop();
  }

  return {
    conversationId: conversation.id,
    totalMessageCount,
    windowLimit: safeLimit,
    messages,
    currentTopic: inferConversationTopic(messages),
  };
}

function buildUserContextSection(userContext: UserRuntimeContext): string {
  return [
    `[Layer 4 — User Context]`,
    `- Preferred language: ${userContext.language}`,
    `- Interaction channel: ${userContext.channel}`,
    `- Style: ${userContext.responseStyle} | Length: ${userContext.responseLength}`,
  ].join('\n');
}

/**
 * Context Builder — prepares the 4-layer CompanionAIRequest strictly from:
 * Layer 1: Stable Character Identity & Personality
 * Layer 2: Live Character Emotional Snapshot & Interaction Boundaries (read-only from Character Engine)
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
    excludedMessageIds,
  } = params;

  const trimmedUserMessage = normalizeOutgoingMessage(userMessage);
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

  const conversationContext = buildConversationWindow(
    conversation,
    contextWindowSize,
    trimmedUserMessage,
    excludedMessageIds,
  );

  const userContext: UserRuntimeContext = {
    language: getLanguagePromptName(settings.general.language),
    responseStyle: settings.assistant.responseStyle,
    responseLength: settings.assistant.responseLength,
    channel,
  };

  const structuredPrompt = buildStructuredSystemPrompt(identity, emotionalSnapshot);
  const userContextSection = buildUserContextSection(userContext);
  const systemPrompt = `${structuredPrompt.systemPrompt}\n\n${userContextSection}`;

  const conversationChars = conversationContext.messages.reduce(
    (sum, msg) => sum + msg.content.length,
    0,
  );

  const characterIdentityTokens = estimateTextTokens(structuredPrompt.identityText);
  const emotionalContextTokens = estimateTextTokens(structuredPrompt.emotionalContextText);
  const currentConversationTokens = estimatePreparedConversationTokens(
    conversationContext.messages,
    trimmedUserMessage,
  );
  const userContextTokens = estimateTextTokens(userContextSection);

  const contextMetrics: ContextLayerMetrics = {
    identityChars: structuredPrompt.identityChars,
    emotionalContextChars: structuredPrompt.emotionalContextChars,
    conversationChars,
    userContextChars: userContextSection.length,
    totalPromptChars: systemPrompt.length + conversationChars,
    includedMessageCount: conversationContext.messages.length,
    totalConversationMessages: conversationContext.totalMessageCount,
    windowLimit: conversationContext.windowLimit,
    layerTokens: {
      characterIdentity: characterIdentityTokens,
      emotionalContext: emotionalContextTokens,
      currentConversation: currentConversationTokens,
      userContext: userContextTokens,
      totalEstimatedInput:
        characterIdentityTokens +
        emotionalContextTokens +
        currentConversationTokens +
        userContextTokens,
    },
  };

  const maxTokensByLength =
    settings.assistant.responseLength === 'short'
      ? 160
      : settings.assistant.responseLength === 'detailed'
        ? 420
        : 280;

  const generationConfig: GenerationConfig = {
    maxHistoryMessages: conversationContext.windowLimit,
    temperature: dominantTrait === 'playful' ? 0.8 : dominantTrait === 'calm' ? 0.55 : 0.7,
    maxTokens: maxTokensByLength,
    timeoutMs,
  };

  return {
    requestId,
    conversationId: conversation.id,
    userMessage: trimmedUserMessage,
    systemPrompt,
    identity,
    emotionalSnapshot,
    conversationContext,
    userContext,
    contextMetrics,
    model,
    generationConfig,
  };
}
