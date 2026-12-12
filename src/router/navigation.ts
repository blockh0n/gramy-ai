import type { RouteLocationNormalizedLoaded, RouteLocationRaw } from 'vue-router';
import { ROUTE_NAMES } from './types';

export function extractConversationIdParam(
  route: Pick<RouteLocationNormalizedLoaded, 'params'>,
): string | null {
  const raw = route.params.conversationId;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(raw) && typeof raw[0] === 'string') {
    const trimmed = raw[0].trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

/**
 * Deterministic fallback target for Sidebar Back buttons based on explicit route parent relationships,
 * ensuring direct entry or browser refresh on nested routes always navigates safely.
 */
export function resolveBackTarget(
  route: Pick<RouteLocationNormalizedLoaded, 'meta'>,
): RouteLocationRaw {
  if (route.meta.parentRouteName) {
    return { name: route.meta.parentRouteName };
  }
  return { name: ROUTE_NAMES.navigation };
}

/**
 * Keys the Secondary RouterView transition by top-level matched Secondary route name so
 * nested Surface transitions keep the parent Secondary view mounted underneath and switching
 * between conversations preserves the focused workspace instance.
 */
export function resolveSecondaryTransitionKey(
  route: { matched: readonly { name?: unknown }[]; name?: unknown },
): string {
  const topMatched = route.matched[0]?.name;
  if (topMatched) {
    return String(topMatched);
  }
  return route.name ? String(route.name) : ROUTE_NAMES.navigation;
}
