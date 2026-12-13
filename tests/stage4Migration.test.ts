import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  createRenderer,
  defineComponent,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  type VNode,
} from 'vue';
import {
  RouterView,
  createMemoryHistory,
  createRouter,
  useRoute,
  type RouteRecordRaw,
} from 'vue-router';
import { parse as parseSfc, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { useAppLayout } from '@/composables/useAppLayout';
import { useAppSettings } from '@/composables/useAppSettings';
import { useCharacter } from '@/composables/useCharacter';
import { useCompanionIntelligence } from '@/composables/useCompanionIntelligence';
import { useConversations } from '@/composables/useConversations';
import { useSessionEntitlements } from '@/composables/useSessionEntitlements';
import { useSidebarState } from '@/composables/useSidebarState';
import { provideWorkspaceContext, useWorkspaceContext } from '@/composables/useWorkspaceContext';
import { SUBSCRIPTION_PLANS } from '@/data/subscriptionPlans';
import { extractConversationIdParam, resolveSecondaryTransitionKey } from '@/router/navigation';
import { APP_ROUTES } from '@/router/routes';
import { ROUTE_NAMES } from '@/router/types';

interface MockNode {
  kind: 'element' | 'text' | 'comment';
  tag?: string;
  text?: string;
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
  patchProp() {},
  insert(child, parent, anchor) {
    if (child.parent) {
      const idx = child.parent.children.indexOf(child);
      if (idx !== -1) {
        child.parent.children.splice(idx, 1);
      }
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
    if (idx !== -1) {
      child.parent.children.splice(idx, 1);
    }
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

test('Vue Router lifecycle preserves Primary and Settings Hub across Secondary and nested Surface transitions', async () => {
  const counts = {
    primaryMounted: 0,
    primaryUnmounted: 0,
    navigationMounted: 0,
    navigationUnmounted: 0,
    conversationMounted: 0,
    conversationUnmounted: 0,
    settingsHubMounted: 0,
    settingsHubUnmounted: 0,
    surfaceMounted: [] as string[],
    surfaceUnmounted: [] as string[],
    playgroundMounted: 0,
    playgroundUnmounted: 0,
  };

  const conversations = useConversations({ persist: false });
  const c1 = conversations.createConversation(true);
  conversations.appendMessageToConversation(c1.id, 'user', 'Hello 1');
  const c2 = conversations.createConversation(false);
  conversations.appendMessageToConversation(c2.id, 'user', 'Hello 2');

  const layout = useAppLayout({ initialWidth: 1440 });
  const appSettings = useAppSettings();
  const character = useCharacter({ settings: appSettings.settings, conversations });
  const intelligence = useCompanionIntelligence({
    conversations,
    character,
    settings: appSettings.settings,
    initialProviderMode: 'mock',
  });

  const NavigationStub = defineComponent({
    name: 'NavigationStub',
    setup() {
      onMounted(() => counts.navigationMounted++);
      onUnmounted(() => counts.navigationUnmounted++);
      return () => h('div', { 'data-view': 'navigation' });
    },
  });

  const ConversationStub = defineComponent({
    name: 'ConversationStub',
    setup() {
      const route = useRoute();
      const ctx = useWorkspaceContext();
      onMounted(() => {
        counts.conversationMounted++;
        const id = extractConversationIdParam(route);
        if (id) ctx.conversations.selectConversation(id);
      });
      onUnmounted(() => counts.conversationUnmounted++);
      return () => h('div', { 'data-view': 'conversation' });
    },
  });

  const SettingsSurfaceStub = defineComponent({
    name: 'SettingsSurfaceStub',
    setup() {
      const route = useRoute();
      const key = String(route.meta.settingsSurfaceKey ?? 'unknown');
      onMounted(() => counts.surfaceMounted.push(key));
      onUnmounted(() => counts.surfaceUnmounted.push(key));
      return () => h('section', { 'data-surface': key });
    },
  });

  const SettingsHubStub = defineComponent({
    name: 'SettingsHubStub',
    setup() {
      onMounted(() => counts.settingsHubMounted++);
      onUnmounted(() => counts.settingsHubUnmounted++);
      return () =>
        h('div', { 'data-view': 'settings-hub' }, [
          h(RouterView, null, {
            default: ({ Component, route }: { Component?: VNode; route?: { name?: unknown; path: string } }) =>
              Component ? h(Component, { key: String(route?.name ?? route?.path ?? 'surface') }) : null,
          }),
        ]);
    },
  });

  const PlaygroundStub = defineComponent({
    name: 'PlaygroundStub',
    setup() {
      const ctx = useWorkspaceContext();
      onMounted(() => counts.playgroundMounted++);
      onUnmounted(() => counts.playgroundUnmounted++);
      return () =>
        h('div', { 'data-view': 'playground' }, ctx.character.state.value);
    },
  });

  function mapRoutesForLifecycle(routes: RouteRecordRaw[]): RouteRecordRaw[] {
    return routes.map((route) => {
      const cloned: Record<string, unknown> = { ...route };
      if (route.name === ROUTE_NAMES.navigation) cloned.component = NavigationStub;
      else if (route.name === ROUTE_NAMES.conversation) cloned.component = ConversationStub;
      else if (route.name === ROUTE_NAMES.settings) cloned.component = SettingsHubStub;
      else if (route.name === ROUTE_NAMES.playground) cloned.component = PlaygroundStub;
      else if (route.meta?.layer === 'surface') cloned.component = SettingsSurfaceStub;

      if ('children' in route && Array.isArray(route.children)) {
        cloned.children = mapRoutesForLifecycle(route.children);
      }
      return cloned as unknown as RouteRecordRaw;
    });
  }

  const router = createRouter({
    history: createMemoryHistory(),
    routes: mapRoutesForLifecycle(APP_ROUTES),
  });

  const PrimaryAndLayoutHost = defineComponent({
    name: 'PrimaryAndLayoutHost',
    setup() {
      onMounted(() => counts.primaryMounted++);
      onUnmounted(() => counts.primaryUnmounted++);
      provideWorkspaceContext({
        layout,
        conversations,
        character,
        intelligence,
        sessionEntitlements: useSessionEntitlements({ sessionId: 'sess_stage4_test' }),
        appSettings: {
          settings: appSettings.settings,
          displayName: appSettings.displayName,
          resolvedTheme: appSettings.resolvedTheme,
          currentPlanMeta: appSettings.currentPlanMeta,
          setLanguage: appSettings.setLanguage,
          setAppearance: appSettings.setAppearance,
          setCharacterSize: appSettings.setCharacterSize,
          selectSubscriptionPlan: appSettings.selectSubscriptionPlan,
        },
        sendMessage: (text: string) => {
          const activeId = conversations.ensureActiveConversationId();
          void intelligence.sendMessage(text, { conversationId: activeId, channel: 'text' });
        },
      });

      return () =>
        h('div', { 'data-root': 'app-layout' }, [
          h('aside', { 'data-region': 'sidebar' }, [
            h(RouterView, null, {
              default: ({
                Component,
                route,
              }: {
                Component?: VNode;
                route?: { matched: Array<{ name?: unknown }>; name?: unknown };
              }) =>
                Component
                  ? h(Component, {
                      key: resolveSecondaryTransitionKey({
                        matched: route?.matched ?? [],
                        name: route?.name,
                      }),
                    })
                  : null,
            }),
          ]),
          h('main', { 'data-region': 'primary' }),
        ]);
    },
  });

  await router.push('/app');
  await router.isReady();

  const rootContainer = createMockNode('element', 'root');
  const app = mockRenderer.createApp(PrimaryAndLayoutHost);
  app.use(router);
  app.mount(rootContainer);
  await nextTick();

  assert.equal(counts.primaryMounted, 1);
  assert.equal(counts.primaryUnmounted, 0);
  assert.equal(counts.navigationMounted, 1);

  // Navigate to conversation 1, then switch to conversation 2 (workspace instance remains mounted)
  await router.push({ name: ROUTE_NAMES.conversation, params: { conversationId: c1.id } });
  await nextTick();
  assert.equal(counts.navigationUnmounted, 1);
  assert.equal(counts.conversationMounted, 1);

  await router.push({ name: ROUTE_NAMES.conversation, params: { conversationId: c2.id } });
  await nextTick();
  assert.equal(counts.conversationMounted, 1);
  assert.equal(counts.conversationUnmounted, 0);
  assert.equal(counts.primaryMounted, 1);

  // Enter Settings Hub and cycle through all 8 Surface routes
  await router.push({ name: ROUTE_NAMES.settings });
  await nextTick();
  assert.equal(counts.conversationUnmounted, 1);
  assert.equal(counts.settingsHubMounted, 1);
  assert.equal(counts.settingsHubUnmounted, 0);

  const surfaceNames = [
    ROUTE_NAMES.settingsGeneral,
    ROUTE_NAMES.settingsLanguage,
    ROUTE_NAMES.settingsAppearance,
    ROUTE_NAMES.settingsCharacter,
    ROUTE_NAMES.settingsVoice,
    ROUTE_NAMES.settingsAssistant,
    ROUTE_NAMES.settingsCache,
    ROUTE_NAMES.settingsSubscription,
  ] as const;

  for (const routeName of surfaceNames) {
    await router.push({ name: routeName });
    await nextTick();
    assert.equal(counts.settingsHubMounted, 1, 'Settings Hub must not remount across Surface switches');
    assert.equal(counts.settingsHubUnmounted, 0, 'Settings Hub must remain mounted under Surfaces');
  }

  assert.deepEqual(counts.surfaceMounted, [
    'general',
    'language',
    'appearance',
    'character',
    'voice',
    'assistant',
    'cache',
    'subscription',
  ]);
  assert.deepEqual(counts.surfaceUnmounted, [
    'general',
    'language',
    'appearance',
    'character',
    'voice',
    'assistant',
    'cache',
  ]);

  // Return to Settings Hub root: Surface unmounts, Hub stays mounted
  await router.push({ name: ROUTE_NAMES.settings });
  await nextTick();
  assert.equal(counts.settingsHubUnmounted, 0);
  assert.equal(counts.surfaceUnmounted.length, 8);

  // Navigate to Playground and back to Navigation
  await router.push({ name: ROUTE_NAMES.playground });
  await nextTick();
  assert.equal(counts.settingsHubUnmounted, 1);
  assert.equal(counts.playgroundMounted, 1);

  await router.push({ name: ROUTE_NAMES.navigation });
  await nextTick();
  assert.equal(counts.playgroundUnmounted, 1);
  assert.equal(counts.navigationMounted, 2);

  // Primary remained mounted continuously across every single transition
  assert.equal(counts.primaryMounted, 1);
  assert.equal(counts.primaryUnmounted, 0);

  app.unmount();
  assert.equal(counts.primaryUnmounted, 1);
});

test('Shared settings, Character Engine, and in-flight AI generation survive route transitions without duplication or cancellation', async () => {
  const conversations = useConversations({ persist: false });
  const c1 = conversations.createConversation(true);
  const appSettings = useAppSettings();
  const character = useCharacter({ settings: appSettings.settings, conversations });
  const intelligence = useCompanionIntelligence({
    conversations,
    character,
    settings: appSettings.settings,
    initialProviderMode: 'mock',
  });

  const { router } = (await import('@/router')).createAppRouter({
    history: createMemoryHistory(),
    hasConversation: (id) => Boolean(conversations.getConversationById(id)),
    stubComponents: true,
  });
  await router.push('/app');
  await router.isReady();

  const sidebarState = useSidebarState({ conversations, router });

  // 1. Settings changes update shared useAppSettings immediately
  await sidebarState.openSettingsSurface('language');
  appSettings.settings.general.language = 'ru';
  assert.equal(appSettings.settings.general.language, 'ru');

  await sidebarState.openSettingsSurface('appearance');
  appSettings.setAppearance('light');
  assert.equal(appSettings.resolvedTheme.value, 'light');

  await sidebarState.openSettingsSurface('subscription');
  appSettings.selectSubscriptionPlan('max');
  assert.equal(appSettings.currentPlanMeta.value.id, 'max');
  assert.equal(
    SUBSCRIPTION_PLANS.map((p) => p.id).join(','),
    'free,lite,pro,max',
  );

  // 2. Playground mutations persist on the single shared Character Engine across navigation
  await sidebarState.openPlayground();
  assert.equal(sidebarState.isPlaygroundRoute.value, true);
  character.setPinnedMood('curious');
  character.adjustComfort(-20);
  const comfortInPlayground = character.diagnostics.value.continuity.comfort;

  await sidebarState.openSettingsSurface('assistant');
  assert.equal(sidebarState.isSettingsRoute.value, true);
  await sidebarState.openNavigation();

  assert.equal(character.mood.value, 'curious');
  assert.equal(character.diagnostics.value.continuity.comfort, comfortInPlayground);

  // 3. Navigating during an active AI request does not cancel, restart, or switch routes
  await sidebarState.openConversation(c1.id);
  const pendingSend = intelligence.sendMessage('Test continuity across routes', {
    conversationId: c1.id,
    channel: 'text',
  });
  assert.equal(intelligence.isGenerating.value, true);

  await sidebarState.openSettingsSurface('appearance');
  assert.equal(intelligence.isGenerating.value, true);
  await sidebarState.openPlayground();
  assert.equal(intelligence.isGenerating.value, true);

  await pendingSend;
  assert.equal(intelligence.isGenerating.value, false);
  assert.equal(intelligence.diagnostics.value.lastError, null);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.playground);
  assert.equal(
    conversations.getConversationById(c1.id)?.messages.some((m) => m.role === 'assistant'),
    true,
  );
});

test('All migrated Stage 4 SFC components compile cleanly and legacy modal navigation files/APIs are removed', () => {
  const migratedSfcs = [
    'src/views/HomeView.vue',
    'src/views/sidebar/SidebarSettingsRouteView.vue',
    'src/views/sidebar/SidebarSettingsSurfaceRouteView.vue',
    'src/views/sidebar/SidebarPlaygroundRouteView.vue',
    'src/components/ui/CharacterPlayground.vue',
    'src/components/settings/SubscriptionPlans.vue',
    'src/components/settings/SettingsGeneralSection.vue',
    'src/components/settings/SettingsLanguageSection.vue',
    'src/components/settings/SettingsAppearanceSection.vue',
    'src/components/settings/SettingsCharacterSection.vue',
    'src/components/settings/SettingsVoiceSection.vue',
    'src/components/settings/SettingsAssistantSection.vue',
  ];

  for (const relativePath of migratedSfcs) {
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

  // Legacy SettingsModal file must be deleted and unreferenced across src/
  assert.equal(
    fs.existsSync(path.join(process.cwd(), 'src/components/settings/SettingsModal.vue')),
    false,
  );

  const settingsHubSource = fs.readFileSync(
    path.join(process.cwd(), 'src/views/sidebar/SidebarSettingsRouteView.vue'),
    'utf8',
  );
  const surfaceSource = fs.readFileSync(
    path.join(process.cwd(), 'src/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
    'utf8',
  );
  const playgroundRouteSource = fs.readFileSync(
    path.join(process.cwd(), 'src/views/sidebar/SidebarPlaygroundRouteView.vue'),
    'utf8',
  );
  const homeSource = fs.readFileSync(path.join(process.cwd(), 'src/views/HomeView.vue'), 'utf8');

  assert.doesNotMatch(settingsHubSource, /openSettingsModal|SettingsModal/);
  assert.doesNotMatch(surfaceSource, /openSettingsModal|SettingsModal/);
  assert.match(playgroundRouteSource, /<CharacterPlayground/);
  assert.doesNotMatch(homeSource, /SettingsModal|CharacterPlayground|isSettingsOpen|openSettingsModal/);
});
