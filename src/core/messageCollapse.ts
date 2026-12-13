/**
 * Centralized Sidebar Conversation Transcript Layout & Collapsible Message Utilities
 *
 * Keeps collapse thresholds and deterministic plain-text preview truncation
 * decoupled from Vue components so original stored message content is never
 * modified and collapse behavior is predictable and unit-testable.
 */

import { normalizeLineEndings } from '../../shared/messageText';

export const USER_MESSAGE_COLLAPSE_THRESHOLD = 550;
export const USER_MESSAGE_COLLAPSED_PREVIEW_LENGTH = 520;
export const USER_MESSAGE_WORD_BOUNDARY_LOOKBACK = 40;

export const TRANSCRIPT_LAYOUT_LIMITS = {
  userMaxWidthPercent: 86,
  assistantMaxWidthPercent: 88,
  mobileUserMaxWidthPercent: 88,
  mobileAssistantMaxWidthPercent: 90,
} as const;

export interface CollapsedMessagePreview {
  readonly isCollapsible: boolean;
  readonly previewText: string;
  readonly fullText: string;
  readonly threshold: number;
}

export interface CollapsePreviewOptions {
  threshold?: number;
  previewLength?: number;
  wordBoundaryLookback?: number;
}

/**
 * Returns true if the given message should be collapsible in the sidebar transcript.
 * Currently applies strictly to user messages exceeding USER_MESSAGE_COLLAPSE_THRESHOLD;
 * assistant responses always remain fully visible.
 */
export function shouldCollapseTranscriptMessage(
  content: string,
  role: 'user' | 'assistant',
  threshold = USER_MESSAGE_COLLAPSE_THRESHOLD,
): boolean {
  if (role !== 'user' || typeof content !== 'string') {
    return false;
  }
  const safeThreshold = Math.max(1, Math.round(threshold));
  return normalizeLineEndings(content).length > safeThreshold;
}

/**
 * Adjusts a slice index backwards by 1 if it lands between a UTF-16 high/low
 * surrogate pair so emojis and supplementary Unicode characters are never split.
 */
function avoidSplittingSurrogatePair(text: string, index: number): number {
  if (index <= 0 || index >= text.length) {
    return index;
  }
  const prevCode = text.charCodeAt(index - 1);
  if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
    return index - 1;
  }
  return index;
}

/**
 * Finds a readable word-boundary cut position near `targetIndex` without
 * sacrificing excessive preview length. Falls back cleanly to `targetIndex`
 * when encountering long unbroken strings (e.g., URLs or hashes).
 */
function findReadableCutIndex(
  text: string,
  targetIndex: number,
  maxLookback: number,
): number {
  const safeTarget = avoidSplittingSurrogatePair(text, Math.min(targetIndex, text.length));
  if (safeTarget >= text.length) {
    return text.length;
  }

  // If the character right at the boundary is already whitespace, we are not mid-word
  if (/\s/.test(text[safeTarget] ?? '')) {
    return safeTarget;
  }

  const minSearchIndex = Math.max(1, safeTarget - Math.max(0, maxLookback));
  for (let i = safeTarget - 1; i >= minSearchIndex; i -= 1) {
    if (/\s/.test(text[i] ?? '')) {
      return i;
    }
  }

  return safeTarget;
}

/**
 * Deterministically builds a collapsed display preview for long user messages
 * while preserving internal line breaks, paragraph structure, and leaving the
 * original stored message completely untouched.
 */
export function buildCollapsedMessagePreview(
  content: string,
  role: 'user' | 'assistant',
  options: CollapsePreviewOptions = {},
): CollapsedMessagePreview {
  const safeContent = typeof content === 'string' ? content : '';
  const fullText = normalizeLineEndings(safeContent);
  const threshold = Math.max(
    1,
    Math.round(options.threshold ?? USER_MESSAGE_COLLAPSE_THRESHOLD),
  );

  if (role !== 'user' || fullText.length <= threshold) {
    return {
      isCollapsible: false,
      previewText: fullText,
      fullText,
      threshold,
    };
  }

  const previewLength = Math.min(
    threshold,
    Math.max(1, Math.round(options.previewLength ?? USER_MESSAGE_COLLAPSED_PREVIEW_LENGTH)),
  );
  const lookback = Math.max(
    0,
    Math.round(options.wordBoundaryLookback ?? USER_MESSAGE_WORD_BOUNDARY_LOOKBACK),
  );

  const cutIndex = findReadableCutIndex(fullText, previewLength, lookback);
  const rawSlice = fullText.slice(0, cutIndex).trimEnd();
  const safePreview =
    rawSlice.length > 0
      ? rawSlice
      : fullText.slice(0, avoidSplittingSurrogatePair(fullText, previewLength));

  return {
    isCollapsible: true,
    previewText: `${safePreview}…`,
    fullText,
    threshold,
  };
}
