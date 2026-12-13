import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parse as parseSfc, compileScript, compileTemplate } from '@vue/compiler-sfc';
import {
  buildCollapsedMessagePreview,
  shouldCollapseTranscriptMessage,
  TRANSCRIPT_LAYOUT_LIMITS,
  USER_MESSAGE_COLLAPSE_THRESHOLD,
} from '@/core/messageCollapse';
import { useMessageExpansion } from '@/composables/useMessageExpansion';
import { useConversations } from '@/composables/useConversations';
import { en } from '@/i18n/locales/en';
import { ru } from '@/i18n/locales/ru';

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

test('Stage 5.1 — collapse threshold defaults to 550 and applies only to user messages exceeding it', () => {
  assert.equal(USER_MESSAGE_COLLAPSE_THRESHOLD, 550);

  const exactLimit = 'a'.repeat(550);
  const justOverLimit = 'a'.repeat(551);

  assert.equal(shouldCollapseTranscriptMessage(exactLimit, 'user'), false);
  assert.equal(shouldCollapseTranscriptMessage(justOverLimit, 'user'), true);

  // Assistant responses must always remain fully visible even when well over 550 chars
  const longAssistant = 'Detailed explanation. '.repeat(60);
  assert.ok(longAssistant.length > 1000);
  assert.equal(shouldCollapseTranscriptMessage(longAssistant, 'assistant'), false);

  const assistantPreview = buildCollapsedMessagePreview(longAssistant, 'assistant');
  assert.equal(assistantPreview.isCollapsible, false);
  assert.equal(assistantPreview.previewText, longAssistant);
  assert.equal(assistantPreview.fullText, longAssistant);

  // Custom configurable threshold works without altering component internals
  assert.equal(shouldCollapseTranscriptMessage('a'.repeat(101), 'user', 100), true);
  assert.equal(shouldCollapseTranscriptMessage('a'.repeat(100), 'user', 100), false);
});

test('Stage 5.2 — collapsed preview preserves paragraphs, respects word boundaries, handles Unicode/unbroken strings, and never mutates original content', () => {
  const paragraph1 = 'Привет.\n\nРасскажи о последних изменениях BTC и макроэкономических факторах, которые влияют на ликвидность рынка сегодня.';
  const paragraph2 = 'Также подробно разбери, как решения центральных банков, притоки в спотовые ETF и динамика индекса доллара отражаются на краткосрочной и среднесрочной волатильности.';
  const paragraph3 = 'В третьей части приведи ключевые уровни поддержки и сопротивления, возможные сценарии на ближайшую неделю и основные риски, на которые стоит обратить внимание инвесторам и трейдерам в текущем рыночном цикле.';
  const paragraph4 = 'Добавь короткое резюме в конце, чтобы было удобно быстро перечитать выводы и вернуться к обсуждению завтра утром.';
  const longRussianMultiline = `${paragraph1}\n\n${paragraph2}\n\n${paragraph3}\n\n${paragraph4}`;

  assert.ok(longRussianMultiline.length > USER_MESSAGE_COLLAPSE_THRESHOLD);

  const result = buildCollapsedMessagePreview(longRussianMultiline, 'user');
  assert.equal(result.isCollapsible, true);
  assert.equal(result.fullText, longRussianMultiline);
  assert.ok(result.previewText.endsWith('…'));

  // Preview length stays cleanly in the readable ~480-550 window
  const previewBody = result.previewText.slice(0, -1);
  assert.ok(previewBody.length >= 480 && previewBody.length <= 550);

  // Preserves original paragraph breaks inside the collapsed preview
  assert.ok(previewBody.includes('Привет.\n\nРасскажи'));
  assert.ok(previewBody.includes('\n\nТакже подробно'));

  // Avoids cutting in the middle of a word: next char in original text after previewBody should be whitespace
  const charAtBoundary = longRussianMultiline[previewBody.length];
  assert.match(charAtBoundary ?? '', /\s/);

  // Long unbroken string (e.g., 700-char URL) truncates deterministically without failing
  const unbrokenUrl = `https://example.com/${'x'.repeat(680)}`;
  const urlPreview = buildCollapsedMessagePreview(unbrokenUrl, 'user');
  assert.equal(urlPreview.isCollapsible, true);
  assert.equal(urlPreview.fullText, unbrokenUrl);
  assert.ok(urlPreview.previewText.endsWith('…'));
  assert.ok(urlPreview.previewText.length <= 525);

  // Emoji surrogate pair sitting right across cut boundary is never split into a lone surrogate
  const emojiBorder = `${'a'.repeat(519)}🚀${'b'.repeat(80)}`;
  const emojiPreview = buildCollapsedMessagePreview(emojiBorder, 'user');
  assert.equal(emojiPreview.isCollapsible, true);
  const emojiBody = emojiPreview.previewText.slice(0, -1);
  const lastCode = emojiBody.charCodeAt(emojiBody.length - 1);
  assert.equal(lastCode >= 0xd800 && lastCode <= 0xdbff, false);
});

test('Stage 5.3 & 5.5 — useMessageExpansion isolates per-ID state across messages, conversation switches, and edits', () => {
  const expansion = useMessageExpansion();
  const conversations = useConversations({ persist: false });

  const longA = 'Alpha paragraph with detail. '.repeat(25).trim();
  const longB = 'Beta paragraph with detail. '.repeat(25).trim();
  const longC = 'Gamma paragraph with detail. '.repeat(25).trim();

  const conv1 = conversations.createConversation(true);
  const msgA = conversations.appendMessageToConversation(conv1.id, 'user', longA, 'text');
  const msgB = conversations.appendMessageToConversation(conv1.id, 'user', longB, 'text');
  assert.ok(msgA && msgB);

  const conv2 = conversations.createConversation(false);
  const msgC = conversations.appendMessageToConversation(conv2.id, 'user', longC, 'text');
  assert.ok(msgC);

  // Initially all collapsed
  assert.equal(expansion.isExpanded(msgA.id), false);
  assert.equal(expansion.isExpanded(msgB.id), false);
  assert.equal(expansion.isExpanded(msgC.id), false);

  // Expanding msgA does NOT expand msgB
  expansion.toggleExpanded(msgA.id);
  assert.equal(expansion.isExpanded(msgA.id), true);
  assert.equal(expansion.isExpanded(msgB.id), false);

  // Stored message content remains completely untouched
  assert.equal(conversations.getConversationById(conv1.id)?.messages[0].content, longA);

  // Switching to conv2 where msgC occupies index 0 must NOT inherit msgA's expanded state
  conversations.selectConversation(conv2.id);
  assert.equal(conversations.activeMessages.value[0].id, msgC.id);
  assert.equal(expansion.isExpanded(conversations.activeMessages.value[0].id), false);

  // Returning to conv1 and collapsing msgA restores collapsed state
  conversations.selectConversation(conv1.id);
  assert.equal(expansion.isExpanded(msgA.id), true);
  expansion.toggleExpanded(msgA.id);
  assert.equal(expansion.isExpanded(msgA.id), false);

  // Pruning removes deleted message IDs without affecting surviving ones
  expansion.setExpanded(msgA.id, true);
  expansion.setExpanded(msgB.id, true);
  expansion.pruneToMessageIds([msgB.id]);
  assert.equal(expansion.isExpanded(msgA.id), false);
  assert.equal(expansion.isExpanded(msgB.id), true);

  // If a message is edited below threshold, it is no longer collapsible
  assert.equal(buildCollapsedMessagePreview('Short edited text', 'user').isCollapsible, false);
});

test('Stage 2, 3, 4 & 7 — Sidebar transcript SFCs enforce chat alignment, fit-content widths, responsive gutters, and accessible toggle', () => {
  const workspaceSfc = compileSfcFile('src/components/chat/ConversationWorkspace.vue');
  const itemSfc = compileSfcFile('src/components/chat/ConversationMessageItem.vue');
  const rendererSfc = compileSfcFile('src/components/chat/MessageRenderer.vue');

  // Centralized responsive width limits stay within target 85-90% envelope
  assert.ok(TRANSCRIPT_LAYOUT_LIMITS.userMaxWidthPercent >= 85 && TRANSCRIPT_LAYOUT_LIMITS.userMaxWidthPercent <= 90);
  assert.ok(TRANSCRIPT_LAYOUT_LIMITS.assistantMaxWidthPercent >= 85 && TRANSCRIPT_LAYOUT_LIMITS.assistantMaxWidthPercent <= 90);

  // ConversationWorkspace uses stable :key="msg.id" and centralized gutter/max-width tokens
  assert.match(workspaceSfc.template, /:key="msg\.id"/);
  assert.match(workspaceSfc.styles, /--transcript-gutter-x:/);
  assert.match(workspaceSfc.styles, /--transcript-user-max-width:\s*86%/);
  assert.match(workspaceSfc.styles, /--transcript-assistant-max-width:\s*88%/);
  assert.match(workspaceSfc.styles, /overflow-x:\s*hidden;/);
  assert.match(workspaceSfc.styles, /@include mobile-only/);

  // ConversationMessageItem enforces right-aligned user & left-aligned assistant rows
  assert.match(itemSfc.styles, /&--user\s*\{\s*justify-content:\s*flex-end;/);
  assert.match(itemSfc.styles, /&--assistant\s*\{\s*justify-content:\s*flex-start;/);

  // Intrinsic content-driven sizing (width: fit-content) with max-width cap — never stretches bubbles to 100%
  assert.match(itemSfc.styles, /width:\s*fit-content;/);
  assert.match(itemSfc.styles, /max-width:\s*var\(--transcript-user-max-width,\s*86%\);/);
  assert.match(itemSfc.styles, /max-width:\s*var\(--transcript-assistant-max-width,\s*88%\);/);
  assert.match(itemSfc.styles, /min-width:\s*0;/);

  // Distinct user bubble vs assistant body (no forced bubble background on assistant)
  assert.ok(itemSfc.template.includes('class="transcript-entry__bubble"'));
  assert.ok(itemSfc.template.includes('class="transcript-entry__assistant-body"'));

  // Accessible semantic toggle button with localized labels and zero hardcoded EN/RU toggle copy
  assert.match(itemSfc.template, /<button[\s\S]*?type="button"[\s\S]*?class="transcript-entry__toggle"[\s\S]*?:aria-expanded="isCurrentlyExpanded"/);
  assert.ok(itemSfc.template.includes("t('conversations.showMore')"));
  assert.ok(itemSfc.template.includes("t('conversations.showLess')"));
  assert.equal(itemSfc.template.includes('Show more'), false);
  assert.equal(itemSfc.template.includes('Показать ещё'), false);
  assert.match(itemSfc.styles, /&:focus-visible\s*\{\s*@include focus-ring;/);

  // Preserves existing safe multiline rendering and metadata
  assert.ok(itemSfc.template.includes('<MessageRenderer'));
  assert.ok(itemSfc.template.includes('transcript-entry__time'));
  assert.ok(itemSfc.template.includes('transcript-entry__author'));
  assert.match(rendererSfc.styles, /white-space:\s*pre-wrap;/);
  assert.match(rendererSfc.styles, /overflow-wrap:\s*anywhere;/);
});

test('Stage 6 — EN and RU localization include showMore and showLess keys', () => {
  assert.equal(en.conversations.showMore, 'Show more');
  assert.equal(en.conversations.showLess, 'Show less');
  assert.equal(ru.conversations.showMore, 'Показать ещё');
  assert.equal(ru.conversations.showLess, 'Свернуть');
});
