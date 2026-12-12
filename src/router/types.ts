import 'vue-router';

export type NavigationLayer = 'primary' | 'secondary' | 'surface';

export const ROUTE_NAMES = {
  navigation: 'sidebar-navigation',
  conversation: 'sidebar-conversation',
  settings: 'sidebar-settings',
  settingsLanguage: 'sidebar-settings-language',
  settingsSubscription: 'sidebar-settings-subscription',
  settingsAppearance: 'sidebar-settings-appearance',
  playground: 'sidebar-playground',
} as const;

export type AppRouteName = (typeof ROUTE_NAMES)[keyof typeof ROUTE_NAMES];

export type SettingsSurfaceKey = 'language' | 'subscription' | 'appearance';

export interface AppRouteMeta {
  layer: NavigationLayer;
  title?: string;
  requiresConversation?: boolean;
  showSidebarChrome?: boolean;
  parentRouteName?: AppRouteName;
  settingsSurfaceKey?: SettingsSurfaceKey;
}

declare module 'vue-router' {
  interface RouteMeta extends AppRouteMeta {}
}
