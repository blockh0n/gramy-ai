import type { RouteRecordRaw } from 'vue-router';
import { ROUTE_NAMES } from './types';

export const APP_ROUTES: RouteRecordRaw[] = [
  {
    path: '/',
    redirect: { name: ROUTE_NAMES.navigation },
  },
  {
    path: '/app',
    name: ROUTE_NAMES.navigation,
    component: () => import('@/views/sidebar/SidebarNavigationRouteView.vue'),
    meta: {
      layer: 'secondary',
      title: 'Conversations',
      showSidebarChrome: true,
    },
  },
  {
    path: '/app/conversations/:conversationId',
    name: ROUTE_NAMES.conversation,
    component: () => import('@/views/sidebar/SidebarConversationRouteView.vue'),
    meta: {
      layer: 'secondary',
      title: 'Conversation',
      requiresConversation: true,
      showSidebarChrome: false,
      parentRouteName: ROUTE_NAMES.navigation,
    },
  },
  {
    path: '/app/settings',
    name: ROUTE_NAMES.settings,
    component: () => import('@/views/sidebar/SidebarSettingsRouteView.vue'),
    meta: {
      layer: 'secondary',
      title: 'Settings',
      showSidebarChrome: false,
      parentRouteName: ROUTE_NAMES.navigation,
    },
    children: [
      {
        path: 'general',
        name: ROUTE_NAMES.settingsGeneral,
        component: () => import('@/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
        meta: {
          layer: 'surface',
          title: 'General',
          showSidebarChrome: false,
          parentRouteName: ROUTE_NAMES.settings,
          settingsSurfaceKey: 'general',
        },
      },
      {
        path: 'language',
        name: ROUTE_NAMES.settingsLanguage,
        component: () => import('@/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
        meta: {
          layer: 'surface',
          title: 'Language',
          showSidebarChrome: false,
          parentRouteName: ROUTE_NAMES.settings,
          settingsSurfaceKey: 'language',
        },
      },
      {
        path: 'subscription',
        name: ROUTE_NAMES.settingsSubscription,
        component: () => import('@/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
        meta: {
          layer: 'surface',
          title: 'Subscription',
          showSidebarChrome: false,
          parentRouteName: ROUTE_NAMES.settings,
          settingsSurfaceKey: 'subscription',
        },
      },
      {
        path: 'appearance',
        name: ROUTE_NAMES.settingsAppearance,
        component: () => import('@/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
        meta: {
          layer: 'surface',
          title: 'Appearance',
          showSidebarChrome: false,
          parentRouteName: ROUTE_NAMES.settings,
          settingsSurfaceKey: 'appearance',
        },
      },
      {
        path: 'character',
        name: ROUTE_NAMES.settingsCharacter,
        component: () => import('@/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
        meta: {
          layer: 'surface',
          title: 'Character',
          showSidebarChrome: false,
          parentRouteName: ROUTE_NAMES.settings,
          settingsSurfaceKey: 'character',
        },
      },
      {
        path: 'voice',
        name: ROUTE_NAMES.settingsVoice,
        component: () => import('@/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
        meta: {
          layer: 'surface',
          title: 'Voice',
          showSidebarChrome: false,
          parentRouteName: ROUTE_NAMES.settings,
          settingsSurfaceKey: 'voice',
        },
      },
      {
        path: 'assistant',
        name: ROUTE_NAMES.settingsAssistant,
        component: () => import('@/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
        meta: {
          layer: 'surface',
          title: 'AI Assistant',
          showSidebarChrome: false,
          parentRouteName: ROUTE_NAMES.settings,
          settingsSurfaceKey: 'assistant',
        },
      },
      {
        path: 'cache',
        name: ROUTE_NAMES.settingsCache,
        component: () => import('@/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
        meta: {
          layer: 'surface',
          title: 'Cache',
          showSidebarChrome: false,
          parentRouteName: ROUTE_NAMES.settings,
          settingsSurfaceKey: 'cache',
        },
      },
    ],
  },
  {
    path: '/app/profile',
    name: ROUTE_NAMES.profile,
    component: () => import('@/views/sidebar/SidebarProfileRouteView.vue'),
    meta: {
      layer: 'secondary',
      title: 'Profile',
      showSidebarChrome: false,
      parentRouteName: ROUTE_NAMES.navigation,
    },
  },
  {
    path: '/app/playground',
    name: ROUTE_NAMES.playground,
    component: () => import('@/views/sidebar/SidebarPlaygroundRouteView.vue'),
    meta: {
      layer: 'secondary',
      title: 'Developer Playground',
      showSidebarChrome: false,
      parentRouteName: ROUTE_NAMES.navigation,
    },
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: { name: ROUTE_NAMES.navigation },
  },
];
