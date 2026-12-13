/**
 * Predictable keyboard interaction resolver for the multiline chat composer.
 *
 * Kept framework-agnostic so desktop, mobile, IME, and shortcut edge cases can
 * be unit-tested deterministically.
 */

export type ComposerKeyAction = 'submit' | 'newline' | 'ignore';

export interface ComposerKeyEventLike {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

export interface ComposerKeyContext {
  /** True on coarse-pointer / touch mobile environments where Enter should insert a newline. */
  isTouchDevice: boolean;
}

/**
 * Resolves how the multiline composer should respond to a keydown event.
 *
 * Rules:
 * - Never intercepts non-Enter keys (preserves global shortcuts and navigation).
 * - Never intercepts active IME composition events.
 * - Shift + Enter always inserts a newline.
 * - Ctrl + Enter / Cmd + Enter submits as an explicit cross-platform shortcut.
 * - Plain Enter submits on desktop and inserts a native newline on mobile touch devices.
 */
export function resolveComposerKeyAction(
  event: ComposerKeyEventLike,
  context: ComposerKeyContext,
): ComposerKeyAction {
  if (event.isComposing || event.keyCode === 229) {
    return 'ignore';
  }

  if (event.key !== 'Enter') {
    return 'ignore';
  }

  if (event.shiftKey) {
    return 'newline';
  }

  if (event.ctrlKey || event.metaKey) {
    return 'submit';
  }

  if (event.altKey) {
    return 'ignore';
  }

  return context.isTouchDevice ? 'newline' : 'submit';
}

/**
 * Detects whether the current viewport/input environment is primarily touch-driven
 * (coarse pointer with no fine pointer), so mobile native keyboard newline behavior
 * remains intact.
 */
export function detectTouchComposerDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const fine = window.matchMedia('(any-pointer: fine)').matches;
    return coarse && !fine;
  } catch {
    return false;
  }
}
