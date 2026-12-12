import {
  createMemoryHistory,
  createRouter,
  createWebHistory,
  type RouteRecordRaw,
  type Router,
  type RouterHistory,
} from 'vue-router';
import { extractConversationIdParam } from './navigation';
import { APP_ROUTES } from './routes';
import { ROUTE_NAMES } from './types';

export type ConversationValidator = (conversationId: string) => boolean;

export interface CreateAppRouterOptions {
  history?: RouterHistory;
  hasConversation?: ConversationValidator;
  stubComponents?: boolean;
}

export interface AppRouterInstance {
  router: Router;
  setConversationValidator: (validator: ConversationValidator | null) => void;
}

const STUB_ROUTE_COMPONENT = { render: () => null };

function cloneRoutesWithStubComponents(routes: RouteRecordRaw[]): RouteRecordRaw[] {
  return routes.map((route) => {
    const cloned: Record<string, unknown> = { ...route };
    if ('component' in route && route.component) {
      cloned.component = STUB_ROUTE_COMPONENT;
    }
    if ('children' in route && Array.isArray(route.children)) {
      cloned.children = cloneRoutesWithStubComponents(route.children);
    }
    return cloned as unknown as RouteRecordRaw;
  });
}

export function createAppRouter(options: CreateAppRouterOptions = {}): AppRouterInstance {
  let validator: ConversationValidator | null = options.hasConversation ?? null;

  const history =
    options.history ??
    (typeof window !== 'undefined' ? createWebHistory() : createMemoryHistory());

  const routes = options.stubComponents ? cloneRoutesWithStubComponents(APP_ROUTES) : APP_ROUTES;

  const router = createRouter({
    history,
    routes,
  });

  router.beforeEach((to) => {
    if (!to.meta.requiresConversation) {
      return true;
    }

    const conversationId = extractConversationIdParam(to);
    if (!conversationId) {
      return { name: ROUTE_NAMES.navigation, replace: true };
    }

    if (validator && !validator(conversationId)) {
      return { name: ROUTE_NAMES.navigation, replace: true };
    }

    return true;
  });

  return {
    router,
    setConversationValidator(nextValidator) {
      validator = nextValidator;
    },
  };
}

const defaultRouterInstance = createAppRouter();

export const router = defaultRouterInstance.router;
export const setConversationValidator = defaultRouterInstance.setConversationValidator;
