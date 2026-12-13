import { readonly, ref, type Ref } from 'vue';

export interface MessageExpansionController {
  /** Read-only set of currently expanded message IDs. */
  expandedIds: Readonly<Ref<ReadonlySet<string>>>;
  /** Returns true if the specific message ID is currently expanded. */
  isExpanded: (messageId: string) => boolean;
  /** Toggles expanded state for a single message ID without affecting others. */
  toggleExpanded: (messageId: string) => void;
  /** Explicitly sets expanded state for a single message ID. */
  setExpanded: (messageId: string, expanded: boolean) => void;
  /** Removes any tracked IDs that are no longer present in the active set. */
  pruneToMessageIds: (validIds: Iterable<string>) => void;
  /** Clears all expanded states. */
  reset: () => void;
}

/**
 * Manages per-message expanded/collapsed state keyed strictly by stable message ID
 * (never by array index), preventing state leakage across list reordering,
 * conversation switching, or message deletion.
 */
export function useMessageExpansion(): MessageExpansionController {
  const expandedIds = ref<ReadonlySet<string>>(new Set());

  function isExpanded(messageId: string): boolean {
    if (!messageId) {
      return false;
    }
    return expandedIds.value.has(messageId);
  }

  function setExpanded(messageId: string, expanded: boolean): void {
    if (!messageId) {
      return;
    }
    const currentlyExpanded = expandedIds.value.has(messageId);
    if (currentlyExpanded === expanded) {
      return;
    }
    const next = new Set(expandedIds.value);
    if (expanded) {
      next.add(messageId);
    } else {
      next.delete(messageId);
    }
    expandedIds.value = next;
  }

  function toggleExpanded(messageId: string): void {
    if (!messageId) {
      return;
    }
    setExpanded(messageId, !expandedIds.value.has(messageId));
  }

  function pruneToMessageIds(validIds: Iterable<string>): void {
    if (expandedIds.value.size === 0) {
      return;
    }
    const allowed = new Set(validIds);
    let changed = false;
    const next = new Set<string>();
    for (const id of expandedIds.value) {
      if (allowed.has(id)) {
        next.add(id);
      } else {
        changed = true;
      }
    }
    if (changed) {
      expandedIds.value = next;
    }
  }

  function reset(): void {
    if (expandedIds.value.size === 0) {
      return;
    }
    expandedIds.value = new Set();
  }

  return {
    expandedIds: readonly(expandedIds) as Readonly<Ref<ReadonlySet<string>>>,
    isExpanded,
    toggleExpanded,
    setExpanded,
    pruneToMessageIds,
    reset,
  };
}
