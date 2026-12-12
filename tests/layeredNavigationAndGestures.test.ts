import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  computed,
  createRenderer,
  defineComponent,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  provide,
  ref,
  type VNode,
} from 'vue';
import {
  RouterView,
  createMemoryHistory,
  createRouter,
  useRoute,
  viewDepthKey,
  type RouteRecordRaw,
} from 'vue-router';
import { parse as parseSfc, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { useAppLayout } from '@/composables/useAppLayout';
import { useConversations } from '@/composables/useConversations';
import {
  SWIPE_BACK_CONFIG,
  useLayerSwipeBack,
  type SwipePointerEventLike,
} from '@/composables/useLayerSwipeBack';
import { extractConversationIdParam, resolveSecondaryTransitionKey } from '@/router/navigation';
import { APP_ROUTES } from '@/router/routes';
import { ROUTE_NAMES } from '@/router/types';

interface MockNode {
  kind: 'element' | 'text' | 'comment';
  tag?: string;
  text?: string;
  props?: Record<string, unknown>;
  parent: MockNode | null;
  children: MockNode[];
  getRootNode: () => MockNode;
}

function createMockNode(
  kind: MockNode['kind'],
  tag?: string,
  text?: string,
): MockNode {
  const node: MockNode = {
    kind,
    tag,
    text,
    props: {},
    parent: null,
    children: [],
    getRootNode() {
      let current: MockNode = node;
      while (current.parent) {
        current = current.parent;
      }
      return current;
    },
  };
  return node;
}

const mockRenderer = createRenderer<MockNode, MockNode>({
  patchProp(el, key, _prevValue, nextValue) {
    if (!el.props) el.props = {};
    el.props[key] = nextValue;
  },
  insert(child, parent, anchor) {
    if (child.parent) {
      const idx = child.parent.children.indexOf(child);
      if (idx !== -1) child.parent.children.splice(idx, 1);
    }
    child.parent = parent;
    if (anchor) {
      const anchorIdx = parent.children.indexOf(anchor);
      if (anchorIdx !== -1) {
        parent.children.splice(anchorIdx, 0, child);
        return;
      }
    }
    parent.children.push(child);
  },
  remove(child) {
    if (!child.parent) return;
    const idx = child.parent.children.indexOf(child);
    if (idx !== -1) child.parent.children.splice(idx, 1);
    child.parent = null;
  },
  createElement(type) {
    return createMockNode('element', type);
  },
  createText(text) {
    return createMockNode('text', undefined, text);
  },
  createComment(text) {
    return createMockNode('comment', undefined, text);
  },
  setText(node, text) {
    node.text = text;
  },
  setElementText(el, text) {
    el.children = text ? [createMockNode('text', undefined, text)] : [];
  },
  parentNode(node) {
    return node.parent;
  },
  nextSibling(node) {
    if (!node.parent) return null;
    const idx = node.parent.children.indexOf(node);
    return idx >= 0 && idx + 1 < node.parent.children.length ? node.parent.children[idx + 1] : null;
  },
  cloneNode(node) {
    return createMockNode(node.kind, node.tag, node.text);
  },
});

function createPointerEvent(
  overrides: Partial<SwipePointerEventLike> & { clientX: number; clientY: number },
): SwipePointerEventLike {
  return {
    pointerId: 1,
    pointerType: 'touch',
    button: 0,
    isPrimary: true,
    timeStamp: 1000,
    target: null,
    ...overrides,
  };
}

test('Three-layer Sidebar architecture keeps Navigation, Header, Footer, and Settings Hub mounted across routes and direct entry', async () => {
  const counts = {
    sidebarWorkspaceMounted: 0,
    sidebarWorkspaceUnmounted: 0,
    navHeaderMounted: 0,
    navHeaderUnmounted: 0,
    navContentMounted: 0,
    navContentUnmounted: 0,
    navFooterMounted: 0,
    navFooterUnmounted: 0,
    secondaryLayerMounted: 0,
    secondaryLayerUnmounted: 0,
    surfaceLayerMounted: 0,
    surfaceLayerUnmounted: 0,
    conversationMounted: 0,
    conversationUnmounted: 0,
    settingsHubMounted: 0,
    settingsHubUnmounted: 0,
    playgroundMounted: 0,
    playgroundUnmounted: 0,
    surfaceMounted: [] as string[],
    surfaceUnmounted: [] as string[],
  };

  const conversations = useConversations({ persist: false });
  const c1 = conversations.createConversation(true);
  conversations.appendMessageToConversation(c1.id, 'user', 'One');
  const c2 = conversations.createConversation(false);
  conversations.appendMessageToConversation(c2.id, 'user', 'Two');
  const layout = useAppLayout({ initialWidth: 1440 });

  const NavHeaderStub = defineComponent({
    name: 'SidebarApplicationMenu',
    setup() {
      onMounted(() => counts.navHeaderMounted++);
      onUnmounted(() => counts.navHeaderUnmounted++);
      return () => h('div', { 'data-layer-part': 'header' });
    },
  });

  const NavContentStub = defineComponent({
    name: 'SidebarNavigationRouteView',
    setup() {
      onMounted(() => counts.navContentMounted++);
      onUnmounted(() => counts.navContentUnmounted++);
      return () => h('div', { 'data-layer-part': 'conversation-list' });
    },
  });

  const NavFooterStub = defineComponent({
    name: 'SidebarUserProfile',
    setup() {
      onMounted(() => counts.navFooterMounted++);
      onUnmounted(() => counts.navFooterUnmounted++);
      return () => h('div', { 'data-layer-part': 'footer' });
    },
  });

  const ConversationStub = defineComponent({
    name: 'SidebarConversationRouteView',
    setup() {
      const route = useRoute();
      onMounted(() => counts.conversationMounted++);
      onUnmounted(() => counts.conversationUnmounted++);
      return () =>
        h('div', {
          'data-secondary': 'conversation',
          'data-conv-id': extractConversationIdParam(route) ?? '',
        });
    },
  });

  const SettingsHubStub = defineComponent({
    name: 'SidebarSettingsRouteView',
    setup() {
      onMounted(() => counts.settingsHubMounted++);
      onUnmounted(() => counts.settingsHubUnmounted++);
      return () => h('div', { 'data-secondary': 'settings-hub' });
    },
  });

  const PlaygroundStub = defineComponent({
    name: 'SidebarPlaygroundRouteView',
    setup() {
      onMounted(() => counts.playgroundMounted++);
      onUnmounted(() => counts.playgroundUnmounted++);
      return () => h('div', { 'data-secondary': 'playground' });
    },
  });

  const SettingsSurfaceStub = defineComponent({
    name: 'SidebarSettingsSurfaceRouteView',
    setup() {
      const route = useRoute();
      const key = String(route.meta.settingsSurfaceKey ?? 'unknown');
      onMounted(() => counts.surfaceMounted.push(key));
      onUnmounted(() => counts.surfaceUnmounted.push(key));
      return () => h('div', { 'data-surface': key });
    },
  });

  const SurfaceLayerHost = defineComponent({
    name: 'SidebarSurfaceLayerHost',
    setup() {
      provide(viewDepthKey, 1);
      onMounted(() => counts.surfaceLayerMounted++);
      onUnmounted(() => counts.surfaceLayerUnmounted++);
      return () =>
        h('div', { class: 'surface-layer' }, [
          h(RouterView, null, {
            default: ({
              Component,
              route,
            }: {
              Component?: VNode;
              route?: { name?: unknown; path: string; meta?: { layer?: string } };
            }) =>
              route?.meta?.layer === 'surface' && Component
                ? h('div', { class: 'surface-layer__panel', key: String(route.name ?? route.path) }, [
                    Component,
                  ])
                : null,
          }),
        ]);
    },
  });

  const SidebarWorkspaceHost = defineComponent({
    name: 'SidebarWorkspaceHost',
    setup() {
      onMounted(() => counts.sidebarWorkspaceMounted++);
      onUnmounted(() => counts.sidebarWorkspaceUnmounted++);
      const route = useRoute();
      const isSecondaryActive = computed(
        () => resolveSecondaryTransitionKey(route) !== ROUTE_NAMES.navigation,
      );

      return () =>
        h(
          'div',
          {
            class: 'sidebar-workspace',
            'data-sidebar-open': String(layout.sidebarOpen.value),
          },
          [
            h(
              'div',
              {
                class: 'navigation-layer',
                'aria-hidden': isSecondaryActive.value || undefined,
              },
              [h(NavHeaderStub), h(NavContentStub), h(NavFooterStub)],
            ),
            h(
              'div',
              {
                class: 'secondary-layer',
                'data-active': String(isSecondaryActive.value),
                onMounted: undefined,
              },
              [
                h(RouterView, null, {
                  default: ({
                    Component,
                    route: activeRoute,
                  }: {
                    Component?: VNode;
                    route?: { matched: Array<{ name?: unknown }>; name?: unknown };
                  }) => {
                    if (!activeRoute) return null;
                    const key = resolveSecondaryTransitionKey(activeRoute);
                    if (key === ROUTE_NAMES.navigation || !Component) {
                      return null;
                    }
                    return h('div', { class: 'secondary-layer__panel', key }, [Component]);
                  },
                }),
              ],
            ),
            h(SurfaceLayerHost),
          ],
        );
    },
  });

  function mapLayeredRoutes(routes: RouteRecordRaw[]): RouteRecordRaw[] {
    return routes.map((route) => {
      const cloned: Record<string, unknown> = { ...route };
      if (route.name === ROUTE_NAMES.navigation) cloned.component = NavContentStub;
      else if (route.name === ROUTE_NAMES.conversation) cloned.component = ConversationStub;
      else if (route.name === ROUTE_NAMES.settings) cloned.component = SettingsHubStub;
      else if (route.name === ROUTE_NAMES.playground) cloned.component = PlaygroundStub;
      else if (route.meta?.layer === 'surface') cloned.component = SettingsSurfaceStub;
      if ('children' in route && Array.isArray(route.children)) {
        cloned.children = mapLayeredRoutes(route.children);
      }
      return cloned as unknown as RouteRecordRaw;
    });
  }

  const router = createRouter({
    history: createMemoryHistory(),
    routes: mapLayeredRoutes(APP_ROUTES),
  });

  // Direct opening of a nested Surface URL (/app/settings/language) reconstructs all 3 layers cleanly!
  await router.push('/app/settings/language');
  await router.isReady();

  const root = createMockNode('element', 'root');
  const app = mockRenderer.createApp({
    setup() {
      onMounted(() => counts.secondaryLayerMounted++);
      onUnmounted(() => counts.secondaryLayerUnmounted++);
      return () => h(SidebarWorkspaceHost);
    },
  });
  app.use(router);
  app.mount(root);
  await nextTick();

  assert.equal(counts.navHeaderMounted, 1);
  assert.equal(counts.navContentMounted, 1);
  assert.equal(counts.navFooterMounted, 1);
  assert.equal(counts.settingsHubMounted, 1);
  assert.deepEqual(counts.surfaceMounted, ['language']);

  // Closing & reopening Sidebar preserves active nested route and avoids unmounting layers
  layout.closeSidebar();
  await nextTick();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.settingsLanguage);
  assert.equal(counts.navHeaderUnmounted, 0);
  assert.equal(counts.settingsHubUnmounted, 0);
  assert.equal(counts.surfaceUnmounted.length, 0);

  layout.openSidebar();
  await nextTick();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.settingsLanguage);

  // Switch Surface -> Appearance: Settings Hub and Navigation remain mounted underneath
  await router.push({ name: ROUTE_NAMES.settingsAppearance });
  await nextTick();
  assert.equal(counts.settingsHubMounted, 1);
  assert.equal(counts.settingsHubUnmounted, 0);
  assert.deepEqual(counts.surfaceMounted, ['language', 'appearance']);
  assert.deepEqual(counts.surfaceUnmounted, ['language']);

  // Dismiss Surface -> Settings Hub: Surface unmounts, Settings Hub & Navigation remain mounted
  await router.push({ name: ROUTE_NAMES.settings });
  await nextTick();
  assert.equal(counts.settingsHubUnmounted, 0);
  assert.deepEqual(counts.surfaceUnmounted, ['language', 'appearance']);

  // Switch Secondary -> Conversation c1, then Conversation c2, then Playground
  await router.push({ name: ROUTE_NAMES.conversation, params: { conversationId: c1.id } });
  await nextTick();
  assert.equal(counts.settingsHubUnmounted, 1);
  assert.equal(counts.conversationMounted, 1);
  assert.equal(counts.navHeaderUnmounted, 0);
  assert.equal(counts.navContentUnmounted, 0);
  assert.equal(counts.navFooterUnmounted, 0);

  await router.push({ name: ROUTE_NAMES.conversation, params: { conversationId: c2.id } });
  await nextTick();
  assert.equal(counts.conversationMounted, 1, 'Switching conversation IDs keeps ConversationWorkspace mounted');
  assert.equal(counts.conversationUnmounted, 0);

  await router.push({ name: ROUTE_NAMES.playground });
  await nextTick();
  assert.equal(counts.conversationUnmounted, 1);
  assert.equal(counts.playgroundMounted, 1);

  // Browser Back returns to c2, Forward returns to Playground
  router.back();
  await new Promise((resolve) => setTimeout(resolve, 15));
  await nextTick();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);
  assert.equal(extractConversationIdParam(router.currentRoute.value), c2.id);

  router.forward();
  await new Promise((resolve) => setTimeout(resolve, 15));
  await nextTick();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.playground);

  // Return to /app Navigation: Secondary & Surface empty, Navigation never unmounted once!
  await router.push({ name: ROUTE_NAMES.navigation });
  await nextTick();
  assert.equal(counts.navHeaderMounted, 1);
  assert.equal(counts.navHeaderUnmounted, 0);
  assert.equal(counts.navContentMounted, 1);
  assert.equal(counts.navContentUnmounted, 0);
  assert.equal(counts.navFooterMounted, 1);
  assert.equal(counts.navFooterUnmounted, 0);
  assert.equal(counts.surfaceLayerMounted, 1);
  assert.equal(counts.surfaceLayerUnmounted, 0);

  app.unmount();
});

test('useLayerSwipeBack handles distance thresholds, fast velocity flicks, cancel recovery, vertical scroll, interactive ignores, and single commit', async () => {
  const enabled = ref(true);
  const reducedMotion = ref(false);
  const containerRef = ref<HTMLElement | null>({ clientWidth: 400 } as HTMLElement);
  let commitCount = 0;

  const controller = useLayerSwipeBack({
    enabled,
    containerRef,
    prefersReducedMotion: reducedMotion,
    onCommit: () => {
      commitCount += 1;
    },
  });

  // 1. Short drag below 30% width (< 120px) and low velocity cancels cleanly
  controller.handlers.onPointerDown(createPointerEvent({ clientX: 20, clientY: 100, timeStamp: 1000 }));
  controller.handlers.onPointerMove(createPointerEvent({ clientX: 80, clientY: 102, timeStamp: 1300 }));
  assert.equal(controller.isDragging.value, true);
  assert.equal(controller.dragOffsetX.value, 60);
  controller.handlers.onPointerUp(createPointerEvent({ clientX: 80, clientY: 102, timeStamp: 1500 }));
  assert.equal(commitCount, 0);
  assert.equal(controller.isDragging.value, false);
  assert.equal(controller.dragOffsetX.value, 0);

  // 2. Drag past 30% threshold (>= 120px on 400px width) commits once and keeps offset for leave animation
  controller.handlers.onPointerDown(createPointerEvent({ clientX: 20, clientY: 100, timeStamp: 2000 }));
  controller.handlers.onPointerMove(createPointerEvent({ clientX: 165, clientY: 104, timeStamp: 2300 }));
  assert.equal(controller.dragOffsetX.value, 145);
  controller.handlers.onPointerUp(createPointerEvent({ clientX: 165, clientY: 104, timeStamp: 2400 }));
  assert.equal(commitCount, 1);
  assert.equal(controller.isCommitting.value, true);
  assert.equal(controller.dragOffsetX.value, 145);

  // Duplicate pointer gestures while committing are ignored
  controller.handlers.onPointerDown(createPointerEvent({ clientX: 10, clientY: 100, timeStamp: 2410 }));
  controller.handlers.onPointerUp(createPointerEvent({ clientX: 250, clientY: 100, timeStamp: 2450 }));
  assert.equal(commitCount, 1);

  controller.onAfterLeave();
  assert.equal(controller.isCommitting.value, false);
  assert.equal(controller.dragOffsetX.value, 0);

  // 3. Fast rightward flick with meaningful displacement (>= 28px) commits below 30% distance
  controller.handlers.onPointerDown(createPointerEvent({ clientX: 20, clientY: 100, timeStamp: 3000 }));
  controller.handlers.onPointerMove(createPointerEvent({ clientX: 70, clientY: 101, timeStamp: 3040 }));
  controller.handlers.onPointerUp(createPointerEvent({ clientX: 75, clientY: 101, timeStamp: 3045 }));
  assert.equal(commitCount, 2);
  controller.onAfterLeave();

  // 4. High velocity micro-flick below minVelocityDistancePx (< 28px) must NOT commit
  controller.handlers.onPointerDown(createPointerEvent({ clientX: 20, clientY: 100, timeStamp: 4000 }));
  controller.handlers.onPointerMove(createPointerEvent({ clientX: 38, clientY: 100, timeStamp: 4010 }));
  controller.handlers.onPointerUp(createPointerEvent({ clientX: 40, clientY: 100, timeStamp: 4015 }));
  assert.equal(commitCount, 2);
  assert.equal(controller.dragOffsetX.value, 0);

  // 5. Pointer cancel restores active layer cleanly
  controller.handlers.onPointerDown(createPointerEvent({ clientX: 10, clientY: 100, timeStamp: 5000 }));
  controller.handlers.onPointerMove(createPointerEvent({ clientX: 220, clientY: 100, timeStamp: 5200 }));
  assert.equal(controller.dragOffsetX.value, 210);
  controller.handlers.onPointerCancel(createPointerEvent({ clientX: 220, clientY: 100, timeStamp: 5210 }));
  assert.equal(commitCount, 2);
  assert.equal(controller.isDragging.value, false);
  assert.equal(controller.dragOffsetX.value, 0);

  // 6. Vertical scroll locks out horizontal swipe even if later pointer moves right
  controller.handlers.onPointerDown(createPointerEvent({ clientX: 100, clientY: 100, timeStamp: 6000 }));
  controller.handlers.onPointerMove(createPointerEvent({ clientX: 102, clientY: 125, timeStamp: 6040 }));
  controller.handlers.onPointerMove(createPointerEvent({ clientX: 300, clientY: 130, timeStamp: 6090 }));
  controller.handlers.onPointerUp(createPointerEvent({ clientX: 300, clientY: 130, timeStamp: 6100 }));
  assert.equal(commitCount, 2);
  assert.equal(controller.isDragging.value, false);
  assert.equal(controller.dragOffsetX.value, 0);

  // 7. Interactive controls (input / slider / data-swipe-ignore) do not start drag
  const rangeInput = {
    tagName: 'INPUT',
    closest: (sel: string) => (sel.includes('input') ? {} : null),
  } as unknown as EventTarget;
  controller.handlers.onPointerDown(
    createPointerEvent({ clientX: 20, clientY: 100, timeStamp: 7000, target: rangeInput }),
  );
  controller.handlers.onPointerMove(createPointerEvent({ clientX: 280, clientY: 100, timeStamp: 7080 }));
  controller.handlers.onPointerUp(createPointerEvent({ clientX: 280, clientY: 100, timeStamp: 7090 }));
  assert.equal(commitCount, 2);
  assert.equal(controller.isDragging.value, false);

  // 8. Leftward drag never triggers swipe-back
  controller.handlers.onPointerDown(createPointerEvent({ clientX: 200, clientY: 100, timeStamp: 8000 }));
  controller.handlers.onPointerMove(createPointerEvent({ clientX: 40, clientY: 100, timeStamp: 8100 }));
  controller.handlers.onPointerUp(createPointerEvent({ clientX: 40, clientY: 100, timeStamp: 8110 }));
  assert.equal(commitCount, 2);
  assert.equal(controller.dragOffsetX.value, 0);

  // Thresholds remain centrally configured
  assert.equal(SWIPE_BACK_CONFIG.dismissDistanceRatio, 0.3);
});

test('All layered navigation SFCs compile cleanly with @vue/compiler-sfc', () => {
  const layeredSfcs = [
    'src/components/sidebar/SidebarWorkspace.vue',
    'src/components/sidebar/SidebarSurfaceLayer.vue',
    'src/views/sidebar/SidebarNavigationRouteView.vue',
    'src/views/sidebar/SidebarSettingsRouteView.vue',
    'src/views/sidebar/SidebarSettingsSurfaceRouteView.vue',
    'src/components/layout/SidebarRegion.vue',
    'src/views/HomeView.vue',
  ];

  for (const relativePath of layeredSfcs) {
    const fullPath = path.join(process.cwd(), relativePath);
    const source = fs.readFileSync(fullPath, 'utf8');
    const { descriptor, errors } = parseSfc(source, { filename: fullPath });
    assert.equal(errors.length, 0, `${relativePath} had SFC parse errors`);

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
        `${relativePath} had template compile errors: ${compiledTemplate.errors.join(', ')}`,
      );
    }
  }
});
