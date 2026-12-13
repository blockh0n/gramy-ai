import { inject, provide, type ComputedRef, type InjectionKey } from 'vue';
import type { AppLayoutController } from '@/composables/useAppLayout';
import type { CharacterController } from '@/composables/useCharacter';
import type { CompanionIntelligenceController } from '@/composables/useCompanionIntelligence';
import type { ConversationWorkspaceController } from '@/composables/useConversations';
import type { SessionEntitlementsController } from '@/composables/useSessionEntitlements';
import type {
  AppLocale,
  AppSettings,
  CharacterSize,
  SubscriptionPlan,
  ThemeAppearance,
} from '@/types/settings';

export interface WorkspaceContextValue {
  layout: AppLayoutController;
  conversations: ConversationWorkspaceController;
  character: CharacterController;
  intelligence: CompanionIntelligenceController;
  sessionEntitlements: SessionEntitlementsController;
  appSettings: {
    settings: AppSettings;
    displayName: ComputedRef<string>;
    resolvedTheme: ComputedRef<'dark' | 'light'>;
    currentPlanMeta: ComputedRef<SubscriptionPlan>;
    setLanguage: (locale: AppLocale | string) => void;
    setAppearance: (appearance: ThemeAppearance) => void;
    setCharacterSize: (size: CharacterSize) => void;
    selectSubscriptionPlan: (planId: AppSettings['subscription']['currentPlan']) => void;
  };
  sendMessage: (rawMessage: string) => void;
}

export const WORKSPACE_CONTEXT_KEY: InjectionKey<WorkspaceContextValue> =
  Symbol('gramy-workspace-context');

export function provideWorkspaceContext(value: WorkspaceContextValue): void {
  provide(WORKSPACE_CONTEXT_KEY, value);
}

export function useWorkspaceContext(): WorkspaceContextValue {
  const context = inject(WORKSPACE_CONTEXT_KEY);
  if (!context) {
    throw new Error('useWorkspaceContext() must be used inside HomeView workspace provider.');
  }
  return context;
}
