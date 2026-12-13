import 'vue-router';

export type NavigationLayer = 'primary' | 'secondary' | 'surface';

export const ROUTE_NAMES = {
  navigation: 'sidebar-navigation',
  conversation: 'sidebar-conversation',
  settings: 'sidebar-settings',
  settingsGeneral: 'sidebar-settings-general',
  settingsLanguage: 'sidebar-settings-language',
  settingsSubscription: 'sidebar-settings-subscription',
  settingsAppearance: 'sidebar-settings-appearance',
  settingsCharacter: 'sidebar-settings-character',
  settingsVoice: 'sidebar-settings-voice',
  settingsAssistant: 'sidebar-settings-assistant',
  settingsCache: 'sidebar-settings-cache',
  profile: 'sidebar-profile',
  playground: 'sidebar-playground',
} as const;

export type AppRouteName = (typeof ROUTE_NAMES)[keyof typeof ROUTE_NAMES];

export type SettingsSurfaceKey =
  | 'general'
  | 'language'
  | 'subscription'
  | 'appearance'
  | 'character'
  | 'voice'
  | 'assistant'
  | 'cache';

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
