/**
 * Centralized dimension configuration for the multiline message composer.
 *
 * Adjust these values to tune composer sizing without modifying component logic.
 */
export interface ComposerDimensionsConfig {
  /** Minimum textarea height in pixels (approx. one line of text content + vertical padding). */
  readonly minHeightPx: number;
  /** Maximum textarea height in pixels before internal vertical scrolling activates. */
  readonly maxHeightPx: number;
  /** Expected single-line text line-height in pixels. */
  readonly lineHeightPx: number;
}

export const DEFAULT_COMPOSER_DIMENSIONS: ComposerDimensionsConfig = {
  // 24px text line-height + 10px top & 10px bottom padding = 44px, matching the action button height.
  minHeightPx: 44,
  // ~7 lines of text (~164px text + 20px vertical padding) before internal scrolling activates.
  maxHeightPx: 184,
  lineHeightPx: 24,
} as const;
