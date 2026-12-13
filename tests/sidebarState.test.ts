import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createMemoryHistory } from 'vue-router';
import { useAppLayout } from '@/composables/useAppLayout';
import { useConversations } from '@/composables/useConversations';
import { useSidebarState } from '@/composables/useSidebarState';
import { createAppRouter } from '@/router';
import { ROUTE_NAMES } from '@/router/types';

const ROOT_DIR = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

test('useSidebarState derives navigation state from Vue Router and keeps conversations single-source', async () => {
  const conversations = useConversations({ persist: false });
  const { router } = createAppRouter({
    history: createMemoryHistory(),
    hasConversation: (id) => Boolean(conversations.getConversationById(id)),
    stubComponents: true,
  });

  await router.push('/');
  await router.isReady();

  const sidebarState = useSidebarState({ conversations, router });

  assert.equal(sidebarState.isNavigationRoute.value, true);
  assert.equal(sidebarState.showSidebarChrome.value, true);
  assert.equal(sidebarState.activeLayer.value, 'secondary');
  assert.equal(sidebarState.routeConversationId.value, null);

  // Rejects unknown conversation ID without leaving navigation
  assert.equal(await sidebarState.openConversation('missing-conv-id'), false);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.navigation);

  const first = conversations.createConversation(true);
  conversations.appendMessageToConversation(first.id, 'user', 'Hello Gramy');
  const second = conversations.createConversation(false);
  conversations.appendMessageToConversation(second.id, 'user', 'Second chat topic');

  // Selecting first navigates to focused conversation route
  assert.equal(await sidebarState.openConversation(first.id), true);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);
  assert.equal(sidebarState.isConversationRoute.value, true);
  assert.equal(sidebarState.showSidebarChrome.value, false);
  assert.equal(sidebarState.routeConversationId.value, first.id);
  assert.equal(conversations.activeConversationId.value, first.id);

  // Switching directly to second updates route and active selection
  assert.equal(await sidebarState.openConversation(second.id), true);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);
  assert.equal(sidebarState.routeConversationId.value, second.id);
  assert.equal(conversations.activeConversationId.value, second.id);

  // Navigating back returns to default navigation route while preserving conversation data
  await sidebarState.navigateBack();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.navigation);
  assert.equal(sidebarState.showSidebarChrome.value, true);
  assert.equal(conversations.activeConversationId.value, second.id);
  assert.equal(conversations.getConversationById(first.id)?.messages.length, 1);
  assert.equal(conversations.getConversationById(second.id)?.messages.length, 1);
});

test('Sidebar route state stays independent from useAppLayout open/close and viewport resizes', async () => {
  const layout = useAppLayout({ initialWidth: 1440 });
  const conversations = useConversations({ persist: false });
  const { router } = createAppRouter({
    history: createMemoryHistory(),
    hasConversation: (id) => Boolean(conversations.getConversationById(id)),
    stubComponents: true,
  });

  await router.push('/');
  await router.isReady();

  const sidebarState = useSidebarState({ conversations, router });

  const chat = conversations.createConversation(true);
  conversations.appendMessageToConversation(chat.id, 'user', 'Keep route across resizes');
  await sidebarState.openConversation(chat.id);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);

  // Closing and reopening sidebar must not reset active route
  layout.closeSidebar();
  assert.equal(layout.sidebarOpen.value, false);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);
  assert.equal(sidebarState.routeConversationId.value, chat.id);

  layout.openSidebar();
  assert.equal(layout.sidebarOpen.value, true);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);

  // Resizing across tablet and mobile must preserve active route and conversation param
  layout.updateViewportWidth(800);
  assert.equal(layout.viewportMode.value, 'tablet');
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);

  layout.updateViewportWidth(390);
  assert.equal(layout.viewportMode.value, 'mobile');
  assert.equal(sidebarState.routeConversationId.value, chat.id);

  // Route navigation must not change layout.sidebarOpen
  await sidebarState.openSettings();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.settings);
  assert.equal(layout.sidebarOpen.value, true);
});

test('syncAfterConversationDeleted navigates cleanly after deleting active vs inactive conversation', async () => {
  const conversations = useConversations({ persist: false });
  const { router } = createAppRouter({
    history: createMemoryHistory(),
    hasConversation: (id) => Boolean(conversations.getConversationById(id)),
    stubComponents: true,
  });

  await router.push('/');
  await router.isReady();

  const sidebarState = useSidebarState({ conversations, router });

  const c1 = conversations.createConversation(true);
  conversations.appendMessageToConversation(c1.id, 'user', 'Chat one');
  const c2 = conversations.createConversation(false);
  conversations.appendMessageToConversation(c2.id, 'user', 'Chat two');

  await sidebarState.openConversation(c1.id);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);

  // Deleting non-active conversation leaves focused route untouched
  conversations.deleteConversation(c2.id);
  await sidebarState.syncAfterConversationDeleted(false);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.conversation);
  assert.equal(sidebarState.routeConversationId.value, c1.id);

  // Deleting active (last populated) conversation falls back to navigation route
  conversations.deleteConversation(c1.id);
  await sidebarState.syncAfterConversationDeleted(true);
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.navigation);
});

test('Layered Sidebar enforces persistent Navigation, Secondary, and Surface containers without redundant Home settings button', () => {
  const workspace = readProjectFile('src/components/sidebar/SidebarWorkspace.vue');
  const surfaceLayer = readProjectFile('src/components/sidebar/SidebarSurfaceLayer.vue');
  const appMenu = readProjectFile('src/components/sidebar/SidebarApplicationMenu.vue');
  const navContent = readProjectFile('src/components/sidebar/SidebarNavigationContent.vue');
  const userProfile = readProjectFile('src/components/sidebar/SidebarUserProfile.vue');
  const convList = readProjectFile('src/components/chat/ConversationList.vue');
  const focusedWorkspace = readProjectFile('src/components/chat/ConversationWorkspace.vue');
  const homeView = readProjectFile('src/views/HomeView.vue');
  const appRoot = readProjectFile('src/App.vue');

  // Root App + HomeView keep AppLayout & PrimaryRegion permanently mounted and omit redundant Home Settings button
  assert.doesNotMatch(appRoot, /<RouterView/);
  assert.match(homeView, /<AppLayout/);
  assert.doesNotMatch(homeView, /<RouterView/);
  assert.doesNotMatch(homeView, /SettingsModal/);
  assert.doesNotMatch(homeView, /CharacterPlayground/);
  assert.doesNotMatch(homeView, /isSettingsOpen/);
  assert.doesNotMatch(homeView, /openSettingsModal/);
  assert.doesNotMatch(homeView, /openSettingsRoute/);
  assert.doesNotMatch(homeView, /aria-label="Open settings"/);
  assert.match(homeView, /provideWorkspaceContext/);
  assert.match(homeView, /setConversationValidator/);

  // SidebarWorkspace renders persistent NavigationLayer (Header, NavContent, Footer never conditionally unmounted),
  // persistent SecondaryLayer (no mode="out-in"), and persistent SurfaceLayer.
  assert.match(workspace, /class="navigation-layer"/);
  assert.match(workspace, /class="secondary-layer"/);
  assert.match(workspace, /<SidebarSurfaceLayer\s*\/>/);
  assert.doesNotMatch(workspace, /v-if="sidebarState\.showSidebarChrome\.value"/);
  assert.doesNotMatch(workspace, /mode="out-in"/);
  assert.match(workspace, /<SidebarNavigationRouteView\s*\/>/);
  assert.match(workspace, /resolveSecondaryTransitionKey/);
  assert.doesNotMatch(workspace, /position:\s*fixed/);
  assert.match(surfaceLayer, /class="surface-layer"/);
  assert.doesNotMatch(surfaceLayer, /mode="out-in"/);

  // Application Menu + User Profile dispatch navigation actions
  assert.match(appMenu, /open-settings/);
  assert.match(appMenu, /open-playground/);
  assert.match(userProfile, /open-profile/);
  assert.match(navContent, /flex:\s*1;/);

  // ConversationList omits previews and ConversationWorkspace preserves focused transcript
  assert.doesNotMatch(convList, /getLastMessagePreview/);
  assert.doesNotMatch(convList, /conversation-row__preview/);
  assert.match(focusedWorkspace, /:aria-label="t\('navigation\.backToNavigation'\)"/);
  assert.match(focusedWorkspace, /transcript-list/);
});
