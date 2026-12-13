import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createMemoryHistory } from 'vue-router';
import { useAppLayout } from '@/composables/useAppLayout';
import { useConversations } from '@/composables/useConversations';
import { createAppRouter } from '@/router';
import {
  extractConversationIdParam,
  resolveBackTarget,
  resolveSecondaryTransitionKey,
} from '@/router/navigation';
import { APP_ROUTES } from '@/router/routes';
import { ROUTE_NAMES } from '@/router/types';

const ROOT_DIR = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

test('Router configuration defines explicit names, layers, nested Surface routes, and fallback redirects', async () => {
  const { router } = createAppRouter({
    history: createMemoryHistory(),
    stubComponents: true,
  });

  assert.ok(router.hasRoute(ROUTE_NAMES.navigation));
  assert.ok(router.hasRoute(ROUTE_NAMES.conversation));
  assert.ok(router.hasRoute(ROUTE_NAMES.settings));
  assert.ok(router.hasRoute(ROUTE_NAMES.settingsGeneral));
  assert.ok(router.hasRoute(ROUTE_NAMES.settingsLanguage));
  assert.ok(router.hasRoute(ROUTE_NAMES.settingsSubscription));
  assert.ok(router.hasRoute(ROUTE_NAMES.settingsAppearance));
  assert.ok(router.hasRoute(ROUTE_NAMES.settingsCharacter));
  assert.ok(router.hasRoute(ROUTE_NAMES.settingsVoice));
  assert.ok(router.hasRoute(ROUTE_NAMES.settingsAssistant));
  assert.ok(router.hasRoute(ROUTE_NAMES.settingsCache));
  assert.ok(router.hasRoute(ROUTE_NAMES.playground));

  // Verify nested Surface child routes live under /app/settings
  const settingsRecord = APP_ROUTES.find((r) => r.name === ROUTE_NAMES.settings);
  assert.ok(settingsRecord?.children && settingsRecord.children.length === 8);
  for (const child of settingsRecord.children) {
    assert.equal(child.meta?.layer, 'surface');
    assert.equal(child.meta?.parentRouteName, ROUTE_NAMES.settings);
    assert.equal(resolveSecondaryTransitionKey({ matched: [settingsRecord, child], name: child.name }), ROUTE_NAMES.settings);
    assert.deepEqual(resolveBackTarget({ meta: child.meta ?? { layer: 'surface' } }), {
      name: ROUTE_NAMES.settings,
    });
  }

  // Root redirects to /app default navigation
  await router.push('/');
  await router.isReady();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.navigation);
  assert.equal(router.currentRoute.value.fullPath, '/app');
  assert.equal(router.currentRoute.value.meta.layer, 'secondary');
  assert.equal(router.currentRoute.value.meta.showSidebarChrome, true);

  // Unknown paths safely redirect to default navigation
  await router.push('/non-existent/deep/path');
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.navigation);
  assert.equal(router.currentRoute.value.fullPath, '/app');
});

test('Conversation routes handle direct navigation, switching, browser Back/Forward, deletion, and invalid IDs', async () => {
  const conversations = useConversations({ persist: false });
  const c1 = conversations.createConversation(true);
  conversations.appendMessageToConversation(c1.id, 'user', 'First topic');
  const c2 = conversations.createConversation(false);
  conversations.appendMessageToConversation(c2.id, 'user', 'Second topic');

  const { router } = createAppRouter({
    history: createMemoryHistory(),
    hasConversation: (id) => Boolean(conversations.getConversationById(id)),
    stubComponents: true,
  });

  // Direct URL navigation to valid conversation works
  await router.push(`/app/conversations/${c1.id}`);
  await router.isReady();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);
  assert.equal(extractConversationIdParam(router.currentRoute.value), c1.id);
  assert.equal(router.currentRoute.value.meta.layer, 'secondary');
  assert.equal(router.currentRoute.value.meta.showSidebarChrome, false);

  // Switching to second conversation creates browser history entry
  await router.push({
    name: ROUTE_NAMES.conversation,
    params: { conversationId: c2.id },
  });
  assert.equal(router.currentRoute.value.fullPath, `/app/conversations/${c2.id}`);
  assert.equal(extractConversationIdParam(router.currentRoute.value), c2.id);

  // Browser Back returns to first conversation; Forward returns to second
  router.back();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(extractConversationIdParam(router.currentRoute.value), c1.id);

  router.forward();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(extractConversationIdParam(router.currentRoute.value), c2.id);

  // Deleting c1 then hitting Browser Back to c1 is intercepted cleanly and falls back to navigation
  conversations.deleteConversation(c1.id);
  router.back();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.navigation);

  // Invalid conversation IDs redirect safely to default navigation
  await router.push('/app/conversations/does-not-exist-999');
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.navigation);
});

test('Secondary and Surface routes preserve Secondary parent identity and deterministic Back targets', async () => {
  const { router } = createAppRouter({
    history: createMemoryHistory(),
    stubComponents: true,
  });

  // Direct navigation into a Surface route (simulating direct entry or browser refresh)
  await router.push('/app/settings/language');
  await router.isReady();

  const surfaceRoute = router.currentRoute.value;
  assert.equal(surfaceRoute.name, ROUTE_NAMES.settingsLanguage);
  assert.equal(surfaceRoute.meta.layer, 'surface');
  assert.equal(surfaceRoute.meta.settingsSurfaceKey, 'language');
  assert.equal(surfaceRoute.meta.showSidebarChrome, false);

  // Secondary transition key remains 'sidebar-settings' so parent Secondary stays mounted underneath
  assert.equal(resolveSecondaryTransitionKey(surfaceRoute), ROUTE_NAMES.settings);

  // Safe Back from Surface returns to parent Settings Secondary route (not blind browser history)
  const backFromSurface = resolveBackTarget(surfaceRoute);
  assert.deepEqual(backFromSurface, { name: ROUTE_NAMES.settings });
  await router.push(backFromSurface);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.settings);
  assert.equal(router.currentRoute.value.meta.layer, 'secondary');
  assert.equal(resolveSecondaryTransitionKey(router.currentRoute.value), ROUTE_NAMES.settings);

  // Safe Back from Settings Secondary returns to default navigation
  const backFromSettings = resolveBackTarget(router.currentRoute.value);
  assert.deepEqual(backFromSettings, { name: ROUTE_NAMES.navigation });
  await router.push(backFromSettings);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.navigation);
  assert.equal(router.currentRoute.value.meta.showSidebarChrome, true);

  // Playground route hides Sidebar chrome and resolves Back to default navigation
  await router.push({ name: ROUTE_NAMES.playground });
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.playground);
  assert.equal(router.currentRoute.value.meta.layer, 'secondary');
  assert.equal(router.currentRoute.value.meta.showSidebarChrome, false);
  assert.deepEqual(resolveBackTarget(router.currentRoute.value), { name: ROUTE_NAMES.navigation });
});

test('Responsive Stage 1 layout state remains independent across all Stage 3 routes', async () => {
  const { router } = createAppRouter({
    history: createMemoryHistory(),
    stubComponents: true,
  });
  await router.push('/app');
  await router.isReady();

  for (const [width, expectedOpen] of [
    [390, false],
    [800, false],
    [1440, true],
  ] as const) {
    const layout = useAppLayout({ initialWidth: width });
    assert.equal(layout.sidebarOpen.value, expectedOpen);

    // Toggling Sidebar open and navigating across Secondary & Surface keeps open state intact
    layout.openSidebar();
    await router.push({ name: ROUTE_NAMES.settings });
    await router.push({ name: ROUTE_NAMES.settingsAppearance });
    assert.equal(layout.sidebarOpen.value, true);

    // Closing Sidebar on mobile/tablet/desktop leaves current route unchanged
    layout.closeSidebar();
    assert.equal(layout.sidebarOpen.value, false);
    assert.equal(router.currentRoute.value.name, ROUTE_NAMES.settingsAppearance);
  }
});

test('Router views preserve persistent Secondary/Surface layered RouterView boundaries and main.ts registration', () => {
  const mainTs = readProjectFile('src/main.ts');
  const settingsRouteView = readProjectFile('src/views/sidebar/SidebarSettingsRouteView.vue');
  const settingsSurfaceView = readProjectFile(
    'src/views/sidebar/SidebarSettingsSurfaceRouteView.vue',
  );
  const surfaceLayer = readProjectFile('src/components/sidebar/SidebarSurfaceLayer.vue');
  const convRouteView = readProjectFile('src/views/sidebar/SidebarConversationRouteView.vue');

  assert.match(mainTs, /\.use\(router\)/);

  // SidebarSurfaceLayer hosts the depth-1 RouterView for Surface over Secondary
  assert.match(surfaceLayer, /provide\(viewDepthKey,\s*1\)/);
  assert.match(surfaceLayer, /<RouterView/);
  assert.match(surfaceLayer, /layer-slide/);
  assert.match(surfaceLayer, /layer-swap/);
  assert.match(surfaceLayer, /@include reduced-motion/);
  assert.match(surfaceLayer, /position:\s*absolute;/);
  assert.match(surfaceLayer, /z-index:\s*3;/);

  // SidebarSettingsRouteView serves as the persistent Settings Hub without duplicating Surface RouterView
  assert.doesNotMatch(settingsRouteView, /<RouterView/);
  assert.doesNotMatch(settingsSurfaceView, /position:\s*fixed;/);

  // Routes use lazy SFC imports from @/views/sidebar/
  const routesTs = readProjectFile('src/router/routes.ts');
  assert.match(routesTs, /@\/views\/sidebar\/SidebarNavigationRouteView\.vue/);
  assert.match(routesTs, /@\/views\/sidebar\/SidebarConversationRouteView\.vue/);
  assert.match(routesTs, /@\/views\/sidebar\/SidebarSettingsRouteView\.vue/);
  assert.match(routesTs, /@\/views\/sidebar\/SidebarSettingsSurfaceRouteView\.vue/);
  assert.match(routesTs, /@\/views\/sidebar\/SidebarPlaygroundRouteView\.vue/);

  // Conversation route resolves directly from useConversations single source of truth
  assert.match(convRouteView, /conversations\.getConversationById/);
  assert.match(convRouteView, /conversations\.selectConversation/);
});
