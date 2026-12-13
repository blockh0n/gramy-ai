/**
 * Shared Plain-Text Message Normalization Utilities
 *
 * Single source of truth for normalizing line endings and outer whitespace while
 * strictly preserving internal line breaks, consecutive blank lines, paragraph
 * spacing, and indentation. Zero Vue, DOM, or Node-only dependencies.
 */

/**
 * Normalizes CRLF (\r\n) and legacy CR (\r) line endings to canonical LF (\n)
 * without altering any other whitespace or characters.
 */
export function normalizeLineEndings(raw: string): string {
  if (!raw || (!raw.includes('\r'))) {
    return raw;
  }
  return raw.replace(/\r\n?/g, '\n');
}

/**
 * Normalizes a user or assistant message string before submission, persistence,
 * or API validation:
 * - Converts \r\n and \r to \n.
 * - Trims only leading/trailing outer whitespace (including leading/trailing empty lines),
 *   consistent with the existing outer-whitespace normalization policy.
 * - Preserves all internal line breaks, consecutive blank lines, paragraph spacing,
 *   and internal indentation verbatim.
 */
export function normalizeOutgoingMessage(raw: string): string {
  return normalizeLineEndings(raw).trim();
}

/**
 * Returns true if the message contains at least one non-whitespace character.
 */
export function hasNonWhitespaceContent(raw: string): boolean {
  return normalizeOutgoingMessage(raw).length > 0;
}

/**
 * Counts actual message characters including line breaks using canonical LF line endings.
 */
export function countMessageCharacters(raw: string): number {
  return normalizeLineEndings(raw).length;
}
