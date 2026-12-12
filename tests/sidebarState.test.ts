import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { useAppLayout } from '@/composables/useAppLayout';
import { useConversations } from '@/composables/useConversations';
import { useSidebarState } from '@/composables/useSidebarState';

const ROOT_DIR = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

test('useSidebarState defaults to navigation and references conversations as single source of truth', () => {
  const conversations = useConversations();
  const sidebarState = useSidebarState({ conversations });

  assert.equal(sidebarState.view.value, 'navigation');
  assert.equal(sidebarState.isNavigationView.value, true);
  assert.equal(sidebarState.isFocusedConversationView.value, false);
  assert.equal(sidebarState.selectedConversationId.value, null);
  assert.ok(sidebarState.selectedConversation.value === null);

  // Rejects unknown conversation ID without leaving navigation
  assert.equal(sidebarState.openConversation('missing-conv-id'), false);
  assert.equal(sidebarState.view.value, 'navigation');

  const first = conversations.createConversation(true);
  conversations.appendMessageToConversation(first.id, 'user', 'Hello Gramy');
  const second = conversations.createConversation(false);
  conversations.appendMessageToConversation(second.id, 'user', 'Second chat topic');

  // Active conversation ID mirrors conversations composable immediately
  assert.equal(sidebarState.selectedConversationId.value, first.id);

  // Selecting first enters focused conversation view
  assert.equal(sidebarState.openConversation(first.id), true);
  assert.equal(sidebarState.view.value, 'conversation');
  assert.equal(sidebarState.isFocusedConversationView.value, true);
  assert.equal(sidebarState.isNavigationView.value, false);
  assert.equal(sidebarState.selectedConversationId.value, first.id);
  assert.equal(conversations.getConversationById(first.id)?.messages.length, 1);

  // Switching directly to second conversation keeps focused view and updates selection
  assert.equal(sidebarState.openConversation(second.id), true);
  assert.equal(sidebarState.view.value, 'conversation');
  assert.equal(sidebarState.selectedConversationId.value, second.id);
  assert.equal(conversations.activeConversationId.value, second.id);

  // Returning to navigation preserves active selection and message history
  sidebarState.returnToNavigation();
  assert.equal(sidebarState.view.value, 'navigation');
  assert.equal(sidebarState.isNavigationView.value, true);
  assert.equal(conversations.activeConversationId.value, second.id);
  assert.equal(conversations.getConversationById(first.id)?.messages.length, 1);
  assert.equal(conversations.getConversationById(second.id)?.messages.length, 1);
});

test('Sidebar view state stays independent from useAppLayout open/close and viewport resizes', () => {
  const layout = useAppLayout({ initialWidth: 1440 });
  const conversations = useConversations();
  const sidebarState = useSidebarState({ conversations });

  const chat = conversations.createConversation(true);
  conversations.appendMessageToConversation(chat.id, 'user', 'Keep me focused across resizes');
  assert.equal(sidebarState.openConversation(chat.id), true);
  assert.equal(sidebarState.view.value, 'conversation');

  // Closing and reopening sidebar must not reset focused view
  layout.closeSidebar();
  assert.equal(layout.sidebarOpen.value, false);
  assert.equal(sidebarState.view.value, 'conversation');

  layout.openSidebar();
  assert.equal(layout.sidebarOpen.value, true);
  assert.equal(sidebarState.view.value, 'conversation');

  // Resizing across tablet and mobile must not reset focused view
  layout.updateViewportWidth(800);
  assert.equal(layout.viewportMode.value, 'tablet');
  assert.equal(sidebarState.view.value, 'conversation');

  layout.updateViewportWidth(390);
  assert.equal(layout.viewportMode.value, 'mobile');
  assert.equal(sidebarState.view.value, 'conversation');
  assert.equal(sidebarState.selectedConversationId.value, chat.id);
});

test('syncAfterConversationDeleted handles active vs inactive deletion cleanly', () => {
  const conversations = useConversations();
  const sidebarState = useSidebarState({ conversations });

  const c1 = conversations.createConversation(true);
  conversations.appendMessageToConversation(c1.id, 'user', 'Chat one');
  const c2 = conversations.createConversation(false);
  conversations.appendMessageToConversation(c2.id, 'user', 'Chat two');

  sidebarState.openConversation(c1.id);
  assert.equal(sidebarState.view.value, 'conversation');

  // Deleting non-active conversation leaves focused view untouched
  conversations.deleteConversation(c2.id);
  sidebarState.syncAfterConversationDeleted(false);
  assert.equal(sidebarState.view.value, 'conversation');
  assert.equal(sidebarState.selectedConversationId.value, c1.id);

  // Deleting active (last populated) conversation falls back to empty placeholder -> returns to navigation
  conversations.deleteConversation(c1.id);
  sidebarState.syncAfterConversationDeleted(true);
  assert.equal(sidebarState.view.value, 'navigation');
});

test('Stage 2 Sidebar components enforce Menu/Content/Profile separation and remove list previews', () => {
  const workspace = readProjectFile('src/components/sidebar/SidebarWorkspace.vue');
  const appMenu = readProjectFile('src/components/sidebar/SidebarApplicationMenu.vue');
  const navContent = readProjectFile('src/components/sidebar/SidebarNavigationContent.vue');
  const userProfile = readProjectFile('src/components/sidebar/SidebarUserProfile.vue');
  const convList = readProjectFile('src/components/chat/ConversationList.vue');
  const focusedWorkspace = readProjectFile('src/components/chat/ConversationWorkspace.vue');
  const homeView = readProjectFile('src/views/HomeView.vue');

  // SidebarWorkspace separates navigation view (Menu + Content + Profile) from focused view
  assert.match(workspace, /<SidebarApplicationMenu/);
  assert.match(workspace, /<SidebarNavigationContent>/);
  assert.match(workspace, /<SidebarUserProfile/);
  assert.match(workspace, /<ConversationList/);
  assert.match(workspace, /<ConversationWorkspace/);
  assert.match(workspace, /v-if="!isFocusedConversation"/);
  assert.match(workspace, /v-else-if="activeConversation"/);
  assert.match(workspace, /@include reduced-motion/);
  assert.doesNotMatch(workspace, /position:\s*fixed/);

  // Application Menu has workspace header + New conversation + Settings entry point
  assert.match(appMenu, /aria-label="Application menu"/);
  assert.match(appMenu, /New conversation/);
  assert.match(appMenu, /Settings/);
  assert.doesNotMatch(appMenu, /position:\s*fixed/);

  // Navigation Content acts as flex center container
  assert.match(navContent, /flex:\s*1;/);
  assert.match(navContent, /min-height:\s*0;/);
  assert.match(navContent, /overflow:\s*hidden;/);

  // User Profile is anchored bottom with neutral representation and real plan name
  assert.match(userProfile, /flex-shrink:\s*0;/);
  assert.match(userProfile, /Local session/);
  assert.match(userProfile, /\{\{\s*planName\s*\}\}\s*plan/);
  assert.match(userProfile, /open-profile-settings/);

  // ConversationList omits message previews completely and keeps independent scroll + actions
  assert.doesNotMatch(convList, /getLastMessagePreview/);
  assert.doesNotMatch(convList, /conversation-row__preview/);
  assert.match(convList, /overflow-y:\s*auto;/);
  assert.match(convList, /Rename/);
  assert.match(convList, /Delete/);

  // Focused ConversationWorkspace provides Back navigation and transcript view without overlay
  assert.match(focusedWorkspace, /aria-label="Back to navigation"/);
  assert.match(focusedWorkspace, /emit\('back'\)/);
  assert.match(focusedWorkspace, /transcript-list/);
  assert.doesNotMatch(focusedWorkspace, /position:\s*fixed/);

  // HomeView delegates Sidebar state to useSidebarState without resetting view on toggle
  assert.match(homeView, /useSidebarState/);
  assert.match(homeView, /<SidebarWorkspace/);
  assert.doesNotMatch(homeView, /sidebarViewMode/);
});
