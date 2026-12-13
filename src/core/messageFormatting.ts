/**
 * Extensible Message Formatting & Preparation Layer
 *
 * Separates raw stored message strings from formatting/parsing logic and
 * rendered presentation components.
 *
 * Current supported format: 'plain-text' only (no Markdown, no HTML).
 * Future stages can extend MessageFormatMode and RenderableMessageBlock
 * (e.g., Markdown paragraphs, inline styles, lists, code blocks, links)
 * without changing the raw string storage contract.
 */

import { normalizeLineEndings } from '../../shared/messageText';

export type MessageFormatMode = 'plain-text';

export interface PlainTextMessageBlock {
  readonly type: 'plain-text';
  readonly text: string;
}

/**
 * Discriminated union of renderable message blocks.
 * Currently limited to safe plain-text blocks; designed to accept additional
 * structured block types in future formatting stages without storing HTML.
 */
export type RenderableMessageBlock = PlainTextMessageBlock;

export interface PreparedMessageRenderModel {
  readonly format: MessageFormatMode;
  readonly rawContent: string;
  readonly normalizedContent: string;
  readonly blocks: readonly RenderableMessageBlock[];
  readonly hasLineBreaks: boolean;
}

/**
 * Prepares a raw plain-text message string for safe rendering.
 * - Normalizes CRLF/CR line endings to LF.
 * - Preserves all internal line breaks, consecutive blank lines, paragraph
 *   spacing, and indentation verbatim.
 * - Never parses Markdown, never emits HTML, and never strips special characters.
 */
export function prepareMessageForRender(
  rawContent: string,
  format: MessageFormatMode = 'plain-text',
): PreparedMessageRenderModel {
  const safeRaw = typeof rawContent === 'string' ? rawContent : '';
  const normalizedContent = normalizeLineEndings(safeRaw);
  const blocks: RenderableMessageBlock[] =
    normalizedContent.length > 0
      ? [{ type: 'plain-text', text: normalizedContent }]
      : [];

  return {
    format,
    rawContent: safeRaw,
    normalizedContent,
    blocks,
    hasLineBreaks: normalizedContent.includes('\n'),
  };
}
