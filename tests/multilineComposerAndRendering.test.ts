import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { nextTick, readonly, ref } from 'vue';
import { parse as parseSfc, compileScript, compileTemplate } from '@vue/compiler-sfc';
import {
  countMessageCharacters,
  hasNonWhitespaceContent,
  normalizeLineEndings,
  normalizeOutgoingMessage,
} from '../shared/messageText.ts';
import { validateAndNormalizeCompanionResponse } from '../shared/companionResponseContract.ts';
import { SUBSCRIPTION_PLANS_BY_ID } from '../shared/subscription/subscriptionPlans.ts';
import { validateCompanionRequest } from '../server/validation.ts';
import { EntitlementService } from '../server/subscription/entitlementService.ts';
import { InMemorySessionEntitlementStore } from '../server/subscription/sessionEntitlementStore.ts';
import { BackendApiError } from '../server/errors.ts';
import { DEFAULT_COMPOSER_DIMENSIONS } from '@/core/composerConfig';
import { resolveComposerKeyAction } from '@/core/composerKeyboard';
import {
  computeAutosizeMetrics,
  useTextareaAutosize,
} from '@/composables/useTextareaAutosize';
import { prepareMessageForRender } from '@/core/messageFormatting';
import { getPersonalityProfileById } from '@/core/personalityEngine';
import { useConversations } from '@/composables/useConversations';
import { useCompanionIntelligence } from '@/composables/useCompanionIntelligence';
import type { CharacterController } from '@/composables/useCharacter';
import { buildCompanionAIRequest } from '@/intelligence/contextBuilder';
import { parseAndValidateAIResponse } from '@/intelligence/responseParser';
import type { AppSettings } from '@/types/settings';
import type {
  AIProvider,
  CharacterCoordinationResult,
  CharacterEmotionalSnapshot,
  CompanionAIRequest,
  CoordinatedCharacterPayload,
} from '@/types/intelligence';
import type { CharacterMood, CharacterState } from '@/types/character';
import type { CompanionApiRequestPayload } from '../shared/companionApi.ts';
import { en } from '@/i18n/locales/en';
import { ru } from '@/i18n/locales/ru';

function createTestSettings(): AppSettings {
  return {
    general: {
      characterName: 'Gramy',
      language: 'en',
      appearance: 'dark',
      soundEffects: false,
    },
    character: {
      characterSize: 'md',
      idleAnimationsEnabled: true,
      animationIntensity: 1,
      interactionSensitivity: 1,
      autoMoodEnabled: true,
    },
    voice: {
      voiceResponsesEnabled: false,
      volume: 0.7,
      speed: 1,
      selectedVoice: 'soft-cloud',
    },
    assistant: {
      responseStyle: 'friendly',
      responseLength: 'balanced',
      webSearchEnabled: false,
    },
    subscription: {
      currentPlan: 'free',
    },
  };
}

class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

interface MockTextareaElement {
  value: string;
  scrollHeight: number;
  clientWidth: number;
  style: {
    height: string;
    overflowY: string;
  };
}

function createMockTextarea(
  initialScrollHeight: number,
  clientWidth = 420,
): MockTextareaElement {
  let measuredScrollHeight = initialScrollHeight;
  const mock: MockTextareaElement = {
    value: '',
    clientWidth,
    style: {
      height: '',
      overflowY: 'hidden',
    },
    get scrollHeight(): number {
      return measuredScrollHeight;
    },
    set scrollHeight(next: number) {
      measuredScrollHeight = next;
    },
  };
  return mock;
}

function compileSfcFile(relativePath: string): {
  raw: string;
  template: string;
  styles: string;
} {
  const fullPath = path.resolve(process.cwd(), relativePath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const { descriptor, errors } = parseSfc(raw, { filename: fullPath });
  assert.equal(errors.length, 0, `${relativePath} SFC parse errors: ${errors.join(', ')}`);

  if (descriptor.script || descriptor.scriptSetup) {
    const compiledScript = compileScript(descriptor, { id: relativePath });
    if (descriptor.template) {
      const compiledTemplate = compileTemplate({
        source: descriptor.template.content,
        filename: fullPath,
        id: relativePath,
        compilerOptions: {
          bindingMetadata: compiledScript.bindings,
        },
      });
      assert.equal(
        compiledTemplate.errors.length,
        0,
        `${relativePath} template compile errors: ${compiledTemplate.errors.join(', ')}`,
      );
    }
  }

  return {
    raw,
    template: descriptor.template?.content ?? '',
    styles: descriptor.styles.map((s) => s.content).join('\n'),
  };
}

// ============================================================================
// 1. Composer Configuration & Autosize Tests
// ============================================================================

test('Stage 2.1 — computeAutosizeMetrics handles empty, growing, max-clamped, scrollable, and shrinking states', () => {
  const { minHeightPx, maxHeightPx } = DEFAULT_COMPOSER_DIMENSIONS;
  assert.ok(minHeightPx >= 36 && minHeightPx <= 52);
  assert.ok(maxHeightPx >= 160 && maxHeightPx <= 220);

  // Empty content always resets to minHeight without scrolling
  const empty = computeAutosizeMetrics({
    scrollHeight: 120,
    minHeightPx,
    maxHeightPx,
    isEmpty: true,
  });
  assert.equal(empty.heightPx, minHeightPx);
  assert.equal(empty.isScrollable, false);
  assert.equal(empty.isMultiline, false);

  // Single line stays at minHeight
  const singleLine = computeAutosizeMetrics({
    scrollHeight: 44,
    minHeightPx,
    maxHeightPx,
    isEmpty: false,
  });
  assert.equal(singleLine.heightPx, minHeightPx);
  assert.equal(singleLine.isScrollable, false);
  assert.equal(singleLine.isMultiline, false);

  // Multi-line expands naturally below maxHeight
  const threeLines = computeAutosizeMetrics({
    scrollHeight: 92,
    minHeightPx,
    maxHeightPx,
    isEmpty: false,
  });
  assert.equal(threeLines.heightPx, 92);
  assert.equal(threeLines.isScrollable, false);
  assert.equal(threeLines.isMultiline, true);

  // Exceeding maxHeight clamps height and activates internal scrolling
  const overflowing = computeAutosizeMetrics({
    scrollHeight: 310,
    minHeightPx,
    maxHeightPx,
    isEmpty: false,
  });
  assert.equal(overflowing.heightPx, maxHeightPx);
  assert.equal(overflowing.isScrollable, true);
  assert.equal(overflowing.isMultiline, true);

  // Configurable custom maxHeight works without touching component internals
  const customMax = computeAutosizeMetrics({
    scrollHeight: 150,
    minHeightPx: 40,
    maxHeightPx: 120,
    isEmpty: false,
  });
  assert.equal(customMax.heightPx, 120);
  assert.equal(customMax.isScrollable, true);
});

test('Stage 2.1 — useTextareaAutosize grows, caps with scroll, shrinks on delete, and reacts to programmatic/plan changes', async () => {
  const textarea = createMockTextarea(44);
  const textareaRef = ref<HTMLTextAreaElement | null>(
    textarea as unknown as HTMLTextAreaElement,
  );
  const content = ref('');
  const maxMessageLength = ref(1024);
  const configurableMaxHeight = ref(184);

  const autosize = useTextareaAutosize({
    textareaRef,
    content,
    minHeight: 44,
    maxHeight: configurableMaxHeight,
    watchSources: [maxMessageLength],
  });

  // Initial empty state
  assert.equal(autosize.heightPx.value, 44);
  assert.equal(autosize.isScrollable.value, false);
  assert.equal(autosize.textareaStyle.value.overflowY, 'hidden');

  // Typing 3 lines expands height
  textarea.scrollHeight = 92;
  content.value = 'Line 1\nLine 2\nLine 3';
  await nextTick();
  assert.equal(autosize.heightPx.value, 92);
  assert.equal(autosize.isMultiline.value, true);
  assert.equal(autosize.isScrollable.value, false);
  assert.equal(textarea.style.height, '92px');
  assert.equal(textarea.style.overflowY, 'hidden');

  // Typing past maxHeight clamps and activates internal scrolling
  textarea.scrollHeight = 260;
  content.value = '1\n2\n3\n4\n5\n6\n7\n8\n9\n10';
  await nextTick();
  assert.equal(autosize.heightPx.value, 184);
  assert.equal(autosize.isScrollable.value, true);
  assert.equal(textarea.style.height, '184px');
  assert.equal(textarea.style.overflowY, 'auto');

  // Updating configurable maxHeight immediately recalculates
  configurableMaxHeight.value = 220;
  await nextTick();
  assert.equal(autosize.heightPx.value, 220);
  assert.equal(autosize.isScrollable.value, true);

  // Deleting text shrinks back down and disables scroll
  textarea.scrollHeight = 68;
  content.value = 'Line 1\nLine 2';
  await nextTick();
  assert.equal(autosize.heightPx.value, 68);
  assert.equal(autosize.isScrollable.value, false);
  assert.equal(textarea.style.overflowY, 'hidden');

  // Plan change triggers watchSource recalculation (e.g., if layout width shifts)
  textarea.scrollHeight = 92;
  maxMessageLength.value = 15360;
  await nextTick();
  assert.equal(autosize.heightPx.value, 92);

  // Clearing content resets cleanly to minHeight
  textarea.scrollHeight = 44;
  content.value = '';
  await nextTick();
  assert.equal(autosize.heightPx.value, 44);
  assert.equal(autosize.isMultiline.value, false);
  assert.equal(autosize.isScrollable.value, false);

  autosize.dispose();
});

// ============================================================================
// 2. Keyboard Behavior Tests
// ============================================================================

test('Stage 2.3 — resolveComposerKeyAction handles desktop, mobile, modifiers, IME, and global keys', () => {
  // Desktop Enter submits
  assert.equal(
    resolveComposerKeyAction({ key: 'Enter' }, { isTouchDevice: false }),
    'submit',
  );

  // Desktop Shift+Enter inserts a newline (never submits)
  assert.equal(
    resolveComposerKeyAction({ key: 'Enter', shiftKey: true }, { isTouchDevice: false }),
    'newline',
  );

  // Ctrl+Enter and Cmd+Enter submit on desktop and mobile
  assert.equal(
    resolveComposerKeyAction({ key: 'Enter', ctrlKey: true }, { isTouchDevice: false }),
    'submit',
  );
  assert.equal(
    resolveComposerKeyAction({ key: 'Enter', metaKey: true }, { isTouchDevice: false }),
    'submit',
  );
  assert.equal(
    resolveComposerKeyAction({ key: 'Enter', metaKey: true }, { isTouchDevice: true }),
    'submit',
  );

  // Mobile native Enter inserts a newline instead of submitting
  assert.equal(
    resolveComposerKeyAction({ key: 'Enter' }, { isTouchDevice: true }),
    'newline',
  );

  // Alt+Enter is ignored (does not accidentally submit)
  assert.equal(
    resolveComposerKeyAction({ key: 'Enter', altKey: true }, { isTouchDevice: false }),
    'ignore',
  );

  // IME composition does not accidentally submit
  assert.equal(
    resolveComposerKeyAction({ key: 'Enter', isComposing: true }, { isTouchDevice: false }),
    'ignore',
  );
  assert.equal(
    resolveComposerKeyAction({ key: 'Enter', keyCode: 229 }, { isTouchDevice: false }),
    'ignore',
  );

  // Non-Enter keys are ignored so global shortcuts (Escape, navigation, etc.) never conflict
  assert.equal(
    resolveComposerKeyAction({ key: 'Escape' }, { isTouchDevice: false }),
    'ignore',
  );
  assert.equal(
    resolveComposerKeyAction({ key: 'ArrowUp' }, { isTouchDevice: false }),
    'ignore',
  );
});

// ============================================================================
// 3. Whitespace, Line Break Normalization & Subscription Character Limits
// ============================================================================

test('Stage 2.4 & 3.1 — message text utilities preserve internal newlines, consecutive blank lines, indentation, and count line breaks', () => {
  const russianBtcPrompt =
    'Привет.\n\nРасскажи о последних изменениях BTC.\n\nТакже объясни, как это может повлиять на рынок.';
  assert.equal(normalizeOutgoingMessage(russianBtcPrompt), russianBtcPrompt);

  // Windows CRLF pasted text normalizes to LF without losing structure
  const pastedCrlf = 'Line 1\r\n\r\n  Indented line 2\r\n\r\n\r\nParagraph 3';
  assert.equal(
    normalizeOutgoingMessage(pastedCrlf),
    'Line 1\n\n  Indented line 2\n\n\nParagraph 3',
  );

  // Character count includes line breaks after LF normalization
  assert.equal(countMessageCharacters('a\nb'), 3);
  assert.equal(countMessageCharacters('a\r\nb'), 3);
  assert.equal(countMessageCharacters('a\n\nb'), 4);
  assert.equal(normalizeLineEndings('a\r\nb\rc'), 'a\nb\nc');

  // Empty and whitespace-only multiline input is rejected
  assert.equal(hasNonWhitespaceContent(''), false);
  assert.equal(hasNonWhitespaceContent('   \n\n\t  \r\n '), false);
  assert.equal(normalizeOutgoingMessage('   \n\n\t  '), '');
  assert.equal(hasNonWhitespaceContent('\n  Hello\n\n'), true);
});

test('Stage 2.4 — subscription plan maxMessageLength enforces multiline message lengths and updates immediately on plan switch', () => {
  const store = new InMemorySessionEntitlementStore();
  const entitlements = new EntitlementService(store);
  const sessionId = 'session-multiline-limit-test';

  // Free plan default: 1024 characters
  const freeSnapshot = entitlements.getProfile(sessionId);
  assert.equal(freeSnapshot.entitlements.maxMessageLength, SUBSCRIPTION_PLANS_BY_ID.free.maxMessageLength);
  assert.equal(freeSnapshot.entitlements.maxMessageLength, 1024);

  // Build a multiline message of 1025 characters (1000 chars + 25 newlines)
  const overFreeMessage = `${'a'.repeat(500)}\n${'\n'.repeat(24)}${'b'.repeat(500)}`;
  assert.equal(countMessageCharacters(overFreeMessage), 1025);

  const makePayload = (requestId: string, userMessage: string): CompanionApiRequestPayload => ({
    requestId,
    conversationId: 'conv-limit-1',
    systemPrompt: 'You are Gramy.',
    userMessage,
    messages: [],
    characterContext: { personality: 'Balanced', mood: 'neutral' },
  });

  assert.throws(
    () =>
      entitlements.authorizeAndReserveRequest(
        sessionId,
        makePayload('req-over-free', overFreeMessage),
      ),
    (err: unknown) =>
      err instanceof BackendApiError && err.code === 'MESSAGE_LENGTH_EXCEEDED',
  );

  // Switch to Lite plan (15,360 chars) — same multiline message is immediately accepted
  const liteSnapshot = entitlements.switchPlan(sessionId, 'lite');
  assert.equal(liteSnapshot.entitlements.maxMessageLength, SUBSCRIPTION_PLANS_BY_ID.lite.maxMessageLength);
  const reservation = entitlements.authorizeAndReserveRequest(
    sessionId,
    makePayload('req-allowed-lite', overFreeMessage),
  );
  entitlements.releaseReservation(reservation.sessionId, reservation.requestId);

  // Switch to Pro and Max — limits scale cleanly without duplication
  assert.equal(
    entitlements.switchPlan(sessionId, 'pro').entitlements.maxMessageLength,
    SUBSCRIPTION_PLANS_BY_ID.pro.maxMessageLength,
  );
  assert.equal(
    entitlements.switchPlan(sessionId, 'max').entitlements.maxMessageLength,
    SUBSCRIPTION_PLANS_BY_ID.max.maxMessageLength,
  );
});

// ============================================================================
// 4. Message Rendering, Formatting Separation & XSS Security Tests
// ============================================================================

test('Stage 4 & 5 — prepareMessageForRender preserves paragraphs, blank lines, indentation, long strings, Unicode, and keeps HTML/Markdown inert', () => {
  const englishExample = 'Hello.\n\nHow are you?\n\nI have another question.';
  const preparedEnglish = prepareMessageForRender(englishExample);
  assert.equal(preparedEnglish.format, 'plain-text');
  assert.equal(preparedEnglish.hasLineBreaks, true);
  assert.equal(preparedEnglish.blocks.length, 1);
  assert.equal(preparedEnglish.blocks[0].type, 'plain-text');
  assert.equal(preparedEnglish.blocks[0].text, englishExample);

  // Multiple consecutive blank lines & indentation
  const structured = 'Header\n\n\n  Indented item 1\n    Sub-item\n\nFooter 🚀✨';
  const preparedStructured = prepareMessageForRender(structured);
  assert.equal(preparedStructured.blocks[0].text, structured);

  // Long unbroken string stays intact for CSS overflow-wrap: anywhere
  const longToken = 'https://example.com/' + 'a'.repeat(240);
  assert.equal(prepareMessageForRender(longToken).blocks[0].text, longToken);

  // HTML / XSS payloads and Markdown syntax are never parsed or transformed into HTML
  const xssAndMarkdown =
    '<script>alert("xss")</script>\n\n**not bold** and # not heading\n<img src=x onerror=alert(1)>';
  const preparedXss = prepareMessageForRender(xssAndMarkdown);
  assert.equal(preparedXss.blocks.length, 1);
  assert.equal(preparedXss.blocks[0].type, 'plain-text');
  assert.equal(preparedXss.blocks[0].text, xssAndMarkdown);

  // Empty string produces zero blocks
  assert.equal(prepareMessageForRender('').blocks.length, 0);
});

test('Stage 4 & 2 — Vue SFC components compile cleanly, preserve whitespace safely, and never use v-html or white-space: pre', () => {
  const rendererSfc = compileSfcFile('src/components/chat/MessageRenderer.vue');
  const composerSfc = compileSfcFile('src/components/chat/GramyChatInput.vue');
  const workspaceSfc = compileSfcFile('src/components/chat/ConversationWorkspace.vue');
  const messageItemSfc = compileSfcFile('src/components/chat/ConversationMessageItem.vue');
  const chatMessageSfc = compileSfcFile('src/components/chat/GramyChatMessage.vue');
  const speechBubbleSfc = compileSfcFile('src/components/character/GramySpeechBubble.vue');

  // Security: NO v-html or innerHTML in any message rendering component
  for (const [name, sfc] of [
    ['MessageRenderer.vue', rendererSfc],
    ['ConversationWorkspace.vue', workspaceSfc],
    ['ConversationMessageItem.vue', messageItemSfc],
    ['GramyChatMessage.vue', chatMessageSfc],
    ['GramySpeechBubble.vue', speechBubbleSfc],
  ] as const) {
    assert.equal(sfc.raw.includes('v-html'), false, `${name} must never use v-html`);
    assert.equal(sfc.raw.includes('innerHTML'), false, `${name} must never use innerHTML`);
  }

  // MessageRenderer.vue CSS guarantees
  assert.match(rendererSfc.styles, /white-space:\s*pre-wrap;/);
  assert.match(rendererSfc.styles, /overflow-wrap:\s*anywhere;/);
  assert.doesNotMatch(rendererSfc.styles, /white-space:\s*pre;/);

  // ConversationWorkspace -> ConversationMessageItem -> MessageRenderer & GramyChatMessage -> MessageRenderer
  assert.ok(workspaceSfc.template.includes('<ConversationMessageItem'));
  assert.ok(messageItemSfc.template.includes('<MessageRenderer'));
  assert.ok(chatMessageSfc.template.includes('<MessageRenderer'));

  // GramySpeechBubble.vue handles multiline text without clipping tail
  assert.ok(speechBubbleSfc.template.includes('speech-bubble--multiline'));
  assert.ok(speechBubbleSfc.template.includes('speech-bubble__content'));

  // GramyChatInput.vue uses autosizing textarea without silent maxlength truncation
  assert.ok(composerSfc.template.includes('<textarea'));
  assert.equal(composerSfc.template.includes('<input'), false);
  assert.equal(composerSfc.template.includes('maxlength='), false);
  assert.ok(composerSfc.raw.includes('useTextareaAutosize'));
  assert.ok(composerSfc.raw.includes('maxHeightPx'));
});

// ============================================================================
// 5. Persistence, Backend Validation & Assistant Response Pipeline Tests
// ============================================================================

test('Stage 3.2 — multiline messages survive conversation switching and sessionStorage reload restoration', async () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const storage = new MemoryStorage();
  (globalThis as { window: unknown }).window = { sessionStorage: storage };

  const userPrompt =
    'Привет.\n\nРасскажи о последних изменениях BTC.\n\nТакже объясни, как это может повлиять на рынок.';
  const assistantReply =
    'Вот краткий обзор:\n\n1. Цена показала повышенную волатильность.\n2. Объёмы торгов выросли.\n\n  Примечание: рынок реагирует на макроэкономику.';

  try {
    const convA = useConversations({ persist: true });
    const firstChat = convA.createConversation(true);
    convA.appendMessageToConversation(firstChat.id, 'user', userPrompt, 'text');
    convA.appendMessageToConversation(firstChat.id, 'assistant', assistantReply, 'text');

    // Auto-generated sidebar title should stay cleanly single-line
    const firstUpdated = convA.getConversationById(firstChat.id);
    assert.ok(firstUpdated);
    assert.equal(firstUpdated.title.includes('\n'), false);

    // Switch to another conversation and back
    const secondChat = convA.createConversation(true);
    convA.appendMessageToConversation(secondChat.id, 'user', 'Second thread', 'text');
    assert.equal(convA.activeConversationId.value, secondChat.id);

    convA.selectConversation(firstChat.id);
    assert.equal(convA.activeMessages.value.length, 2);
    assert.equal(convA.activeMessages.value[0].content, userPrompt);
    assert.equal(convA.activeMessages.value[1].content, assistantReply);

    // Flush Vue watcher to persist to sessionStorage
    await nextTick();

    // Simulate full app reload by creating a fresh useConversations instance
    const restored = useConversations({ persist: true });
    assert.equal(restored.activeConversationId.value, firstChat.id);
    assert.equal(restored.activeMessages.value.length, 2);
    assert.equal(restored.activeMessages.value[0].content, userPrompt);
    assert.equal(restored.activeMessages.value[1].content, assistantReply);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('Stage 3.1 & 4.3 — backend validation, context builder, and Companion Response Contract preserve multiline user & assistant content', async () => {
  const multilineUserInput =
    'Привет.\r\n\r\nРасскажи о последних изменениях BTC.\r\n\r\n  Отступ сохранён.';
  const expectedNormalizedUser =
    'Привет.\n\nРасскажи о последних изменениях BTC.\n\n  Отступ сохранён.';

  // Backend request validator preserves internal newlines while normalizing CRLF -> LF
  const validatedReq = validateCompanionRequest({
    requestId: 'req-multiline-1',
    conversationId: 'conv-multiline-1',
    systemPrompt: 'You are Gramy.',
    userMessage: multilineUserInput,
    messages: [
      { role: 'user', content: 'First line\r\n\r\nSecond paragraph' },
      { role: 'assistant', content: 'Reply para 1\n\nReply para 2' },
    ],
    characterContext: {
      personality: 'Balanced',
      mood: 'curious',
    },
  });

  assert.equal(validatedReq.userMessage, expectedNormalizedUser);
  assert.equal(validatedReq.messages[0].content, 'First line\n\nSecond paragraph');
  assert.equal(validatedReq.messages[1].content, 'Reply para 1\n\nReply para 2');

  // Companion Response Contract preserves multiline assistant responses across all input shapes
  const multilineAssistant =
    'First paragraph.\n\nSecond paragraph with detail.\n  Indented note.\n\nThird paragraph.';

  // 1) Structured object
  const fromObj = validateAndNormalizeCompanionResponse({
    message: multilineAssistant,
    emotionalIntent: { emotion: 'curious', intensity: 0.6 },
    conversationalIntent: { type: 'answering' },
  });
  assert.equal(fromObj.ok, true);
  if (fromObj.ok) {
    assert.equal(fromObj.response.message, multilineAssistant);
    assert.equal(fromObj.response.emotionalIntent?.emotion, 'curious');
  }

  // 2) JSON string with escaped newlines
  const fromJsonStr = validateAndNormalizeCompanionResponse(
    JSON.stringify({
      message: multilineAssistant,
      emotionalIntent: { emotion: 'happy', intensity: 0.5 },
    }),
  );
  assert.equal(fromJsonStr.ok, true);
  if (fromJsonStr.ok) {
    assert.equal(fromJsonStr.response.message, multilineAssistant);
  }

  // 3) Nested JSON inside message field
  const fromNested = validateAndNormalizeCompanionResponse({
    message: JSON.stringify({ message: multilineAssistant }),
  });
  assert.equal(fromNested.ok, true);
  if (fromNested.ok) {
    assert.equal(fromNested.response.message, multilineAssistant);
  }

  // 4) Malformed/truncated JSON recovery
  const fromTruncated = validateAndNormalizeCompanionResponse(
    '{"message": "Line one\\n\\nLine two", "emotionalIntent": {"emo',
  );
  assert.equal(fromTruncated.ok, true);
  if (fromTruncated.ok) {
    assert.equal(fromTruncated.response.message, 'Line one\n\nLine two');
  }

  // 5) Plain-text fallback
  const fromPlainText = validateAndNormalizeCompanionResponse(
    'Paragraph A\r\n\r\nParagraph B\r\n\r\n\r\nParagraph C',
  );
  assert.equal(fromPlainText.ok, true);
  if (fromPlainText.ok) {
    assert.equal(fromPlainText.response.message, 'Paragraph A\n\nParagraph B\n\n\nParagraph C');
  }

  // Frontend responseParser preserves multiline assistant response
  const parsedFrontend = parseAndValidateAIResponse({
    message: multilineAssistant,
    emotionalIntent: { emotion: 'happy', intensity: 0.4 },
    conversationalIntent: { type: 'answering' },
  });
  assert.equal(parsedFrontend.message, multilineAssistant);

  // Full Companion Intelligence pipeline round-trip with stub provider
  const conversations = useConversations({ persist: false });
  const settings = createTestSettings();

  const mood = ref<CharacterMood>('neutral');
  const state = ref<CharacterState>('idle');
  const personality = ref(getPersonalityProfileById('gramy-default'));
  const spokenMessages: string[] = [];

  const character = {
    mood: readonly(mood),
    state: readonly(state),
    personality: readonly(personality),
    getEmotionalSnapshot: (): CharacterEmotionalSnapshot => ({
      currentMood: mood.value,
      currentState: state.value,
      comfort: 72,
      positiveExperience: 10,
      negativeExperience: 0,
      emotionalIntensity: 0.15,
      recoveryStatus: 'stable',
      recentInteractions: [],
    }),
    beginConversationTurn: () => {
      state.value = 'thinking';
    },
    completeBackgroundTurn: () => {
      state.value = 'idle';
    },
    handleConversationInterrupted: () => {
      state.value = 'idle';
    },
    applyOrchestratedResponse: (
      payload: CoordinatedCharacterPayload,
    ): CharacterCoordinationResult => {
      spokenMessages.push(payload.text);
      const moodBefore = mood.value;
      if (payload.proposedMood) {
        mood.value = payload.proposedMood;
      }
      state.value = 'speaking';
      return {
        decision: 'accepted',
        moodBefore,
        proposedMood: payload.proposedMood ?? null,
        proposedIntensity: payload.proposedIntensity ?? null,
        finalMood: mood.value,
        finalState: state.value,
        triggeredEvent: 'SPEAK_MULTILINE',
        emittedEvents: ['SPEAK_MULTILINE'],
        note: 'Applied multiline companion response',
      };
    },
  } as unknown as CharacterController;

  let capturedRequest: CompanionAIRequest | null = null;
  const stubProvider: AIProvider = {
    id: 'mock',
    name: 'Stub Multiline Provider',
    mode: 'mock',
    model: 'stub-multiline',
    connectionStatus: 'ready',
    supportsStreaming: false,
    async generateResponse(request) {
      capturedRequest = request;
      return {
        message: multilineAssistant,
        emotionalIntent: { emotion: 'curious', intensity: 0.55 },
        conversationalIntent: { type: 'answering' },
      };
    },
  };

  const intelligence = useCompanionIntelligence({
    conversations,
    character,
    settings,
    initialProviderMode: 'mock',
    providers: { mock: stubProvider },
    storage: null,
  });

  const chat = conversations.createConversation(true);
  await intelligence.sendMessage(multilineUserInput, {
    conversationId: chat.id,
    channel: 'text',
  });

  // Verify request built for provider kept multiline user message & single-line topic hint
  assert.ok(capturedRequest);
  assert.equal((capturedRequest as CompanionAIRequest).userMessage, expectedNormalizedUser);
  assert.equal(
    (capturedRequest as CompanionAIRequest).conversationContext.currentTopic?.includes('\n'),
    false,
  );

  // Verify contextBuilder directly as well
  const updatedSession = conversations.getConversationById(chat.id);
  assert.ok(updatedSession);
  assert.equal(updatedSession.messages.length, 2);
  assert.equal(updatedSession.messages[0].content, expectedNormalizedUser);
  assert.equal(updatedSession.messages[1].content, multilineAssistant);
  assert.deepEqual(spokenMessages, [multilineAssistant]);

  const builtNextRequest = buildCompanionAIRequest({
    requestId: 'req-next',
    conversation: updatedSession,
    userMessage: 'Follow up\n\nLine 2',
    channel: 'text',
    personality: character.personality.value,
    emotionalSnapshot: character.getEmotionalSnapshot(),
    settings,
    model: 'stub-multiline',
  });
  assert.equal(builtNextRequest.userMessage, 'Follow up\n\nLine 2');
  assert.equal(builtNextRequest.conversationContext.messages[0].content, expectedNormalizedUser);
  assert.equal(builtNextRequest.conversationContext.messages[1].content, multilineAssistant);
});

// ============================================================================
// 6. Localization Parity Tests
// ============================================================================

test('Stage 6 — new multiline composer localization keys exist in EN and RU with matching placeholders', () => {
  const newKeys = [
    'messageInputLabel',
    'charCounterAria',
    'charCounterExceededAria',
    'composerShortcutHint',
  ] as const;

  const extractPlaceholders = (text: string): string[] =>
    Array.from(text.matchAll(/\{([a-zA-Z0-9_]+)\}/g))
      .map((m) => m[1])
      .sort();

  for (const key of newKeys) {
    const enValue = en.conversations[key];
    const ruValue = ru.conversations[key];
    assert.equal(typeof enValue, 'string');
    assert.equal(typeof ruValue, 'string');
    assert.ok(enValue.trim().length > 0, `EN conversations.${key} must be non-empty`);
    assert.ok(ruValue.trim().length > 0, `RU conversations.${key} must be non-empty`);
    assert.deepEqual(
      extractPlaceholders(ruValue),
      extractPlaceholders(enValue),
      `Placeholder mismatch for conversations.${key}`,
    );
  }
});
