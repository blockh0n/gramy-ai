import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { nextTick } from 'vue';
import { createMemoryHistory } from 'vue-router';
import { parse as parseSfc, compileScript, compileTemplate } from '@vue/compiler-sfc';
import {
  APP_SETTINGS_LOCALE_STORAGE_KEY,
  DEFAULT_LOCALE,
  LOCALE_OPTIONS,
  SUPPORTED_LOCALES,
  createAppI18n,
  en,
  formatLocalizedMessageTimestamp,
  formatLocalizedNumber,
  formatLocalizedPercent,
  formatLocalizedRelativeTimestamp,
  formatLocalizedTimeWithSeconds,
  getActiveI18nLocale,
  getLanguagePromptName,
  getLocalizedErrorMessage,
  i18n,
  isKnownAIErrorCode,
  normalizeAppLocale,
  resolveInitialLocaleFromStorage,
  ru,
  russianPluralRule,
  setActiveI18nLocale,
} from '@/i18n';
import { useAppSettings } from '@/composables/useAppSettings';
import { useConversations } from '@/composables/useConversations';
import { useCharacter } from '@/composables/useCharacter';
import { useSidebarState } from '@/composables/useSidebarState';
import { createAppRouter } from '@/router';
import { ROUTE_NAMES } from '@/router/types';
import { buildCompanionAIRequest } from '@/intelligence/contextBuilder';
import { ALL_CHARACTER_MOODS, ALL_CHARACTER_STATES } from '@/types/character';
import { CHARACTER_SIZE_OPTIONS } from '@/core/characterScale';
import { AUTONOMOUS_ACTION_LIST } from '@/core/autonomousBehavior';
import { GRAMY_DEFAULT_PERSONALITY, PERSONALITY_PROFILES } from '@/core/personalityEngine';
import type { AIErrorCode } from '@/types/intelligence';

class MemoryStorage {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

function withMockBrowserEnv(
  storage: MemoryStorage,
  fn: (docEl: { lang: string; dataset: Record<string, string> }) => void | Promise<void>,
): Promise<void> | void {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const attrs: Record<string, string> = {};
  const docEl = {
    lang: 'en',
    dataset: {} as Record<string, string>,
    style: { colorScheme: '' },
    setAttribute: (name: string, value: string) => {
      attrs[name] = value;
      if (name === 'data-theme') {
        docEl.dataset.theme = value;
      }
    },
    getAttribute: (name: string) => attrs[name] ?? null,
  };

  (globalThis as Record<string, unknown>).window = {
    localStorage: storage,
    sessionStorage: new MemoryStorage(),
    matchMedia: () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  };
  (globalThis as Record<string, unknown>).document = {
    documentElement: docEl,
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const restore = () => {
    setActiveI18nLocale('en');
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
    if (prevDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  };

  try {
    const result = fn(docEl);
    if (result && typeof (result as Promise<void>).then === 'function') {
      return (result as Promise<void>).finally(restore);
    }
    restore();
  } catch (err) {
    restore();
    throw err;
  }
}

function collectLeafEntries(
  obj: unknown,
  prefix = '',
): Array<{ key: string; value: unknown }> {
  const entries: Array<{ key: string; value: unknown }> = [];
  if (Array.isArray(obj)) {
    obj.forEach((item, index) => {
      const nextKey = prefix ? `${prefix}.${index}` : String(index);
      if (item !== null && typeof item === 'object') {
        entries.push(...collectLeafEntries(item, nextKey));
      } else {
        entries.push({ key: nextKey, value: item });
      }
    });
    return entries;
  }

  if (obj !== null && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const nextKey = prefix ? `${prefix}.${k}` : k;
      if (v !== null && typeof v === 'object') {
        entries.push(...collectLeafEntries(v, nextKey));
      } else {
        entries.push({ key: nextKey, value: v });
      }
    }
  }

  return entries;
}

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{[a-zA-Z0-9_]+\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

// ============================================================================
// 1. Configuration & Initialization Tests
// ============================================================================

test('Vue I18n initializes cleanly in Composition API mode with en default and ru support', () => {
  assert.deepEqual([...SUPPORTED_LOCALES], ['en', 'ru']);
  assert.equal(DEFAULT_LOCALE, 'en');
  assert.deepEqual(
    LOCALE_OPTIONS.map((o) => [o.id, o.nativeName]),
    [
      ['en', 'English'],
      ['ru', 'Русский'],
    ],
  );

  const instance = createAppI18n({ locale: 'en', warnInDev: false });
  assert.equal(instance.mode, 'composition');
  assert.equal(instance.global.locale.value, 'en');
  assert.equal(instance.global.fallbackLocale.value, 'en');
  assert.equal(instance.global.t('settings.title'), 'Settings');

  instance.global.locale.value = 'ru';
  assert.equal(instance.global.t('settings.title'), 'Настройки');
});

test('normalizeAppLocale normalizes canonical, BCP-47, and legacy language names and falls back to en', () => {
  assert.equal(normalizeAppLocale('en'), 'en');
  assert.equal(normalizeAppLocale('EN'), 'en');
  assert.equal(normalizeAppLocale('en-US'), 'en');
  assert.equal(normalizeAppLocale('en_GB'), 'en');
  assert.equal(normalizeAppLocale('English'), 'en');

  assert.equal(normalizeAppLocale('ru'), 'ru');
  assert.equal(normalizeAppLocale('RU'), 'ru');
  assert.equal(normalizeAppLocale('ru-RU'), 'ru');
  assert.equal(normalizeAppLocale('ru_RU'), 'ru');
  assert.equal(normalizeAppLocale('Russian'), 'ru');
  assert.equal(normalizeAppLocale('Русский'), 'ru');

  // Invalid / unsupported values must safely fall back to English
  assert.equal(normalizeAppLocale('Español'), 'en');
  assert.equal(normalizeAppLocale('fr'), 'en');
  assert.equal(normalizeAppLocale('de-DE'), 'en');
  assert.equal(normalizeAppLocale(''), 'en');
  assert.equal(normalizeAppLocale(null), 'en');
  assert.equal(normalizeAppLocale(undefined), 'en');
  assert.equal(normalizeAppLocale(42), 'en');
});

test('Pre-render startup locale resolution restores persisted ru before initial render with zero flash', () => {
  const storage = new MemoryStorage();
  storage.setItem(
    APP_SETTINGS_LOCALE_STORAGE_KEY,
    JSON.stringify({
      general: {
        characterName: 'Gramy',
        language: 'ru',
        appearance: 'dark',
        soundEffects: true,
      },
    }),
  );

  assert.equal(resolveInitialLocaleFromStorage(storage), 'ru');

  // Legacy saved display name migrates cleanly before initial mount
  storage.setItem(
    APP_SETTINGS_LOCALE_STORAGE_KEY,
    JSON.stringify({
      general: { language: 'Русский' },
    }),
  );
  assert.equal(resolveInitialLocaleFromStorage(storage), 'ru');

  // Corrupt or unsupported storage falls back safely to en
  storage.setItem(APP_SETTINGS_LOCALE_STORAGE_KEY, '{invalid-json');
  assert.equal(resolveInitialLocaleFromStorage(storage), 'en');

  storage.setItem(
    APP_SETTINGS_LOCALE_STORAGE_KEY,
    JSON.stringify({ general: { language: 'Deutsch' } }),
  );
  assert.equal(resolveInitialLocaleFromStorage(storage), 'en');

  // Empty storage defaults to en
  storage.clear();
  assert.equal(resolveInitialLocaleFromStorage(storage), 'en');

  // main.ts registers Vue I18n plugin before mount
  const mainSource = readProjectFile('src/main.ts');
  assert.match(mainSource, /import\s*\{\s*i18n\s*\}\s*from\s*['"](?:\.|@)\/i18n['"]/);
  assert.match(mainSource, /\.use\(i18n\)/);
});

// ============================================================================
// 2. Reactivity, Single Source of Truth & State Preservation
// ============================================================================

test('useAppSettings acts as single source of truth, persists language, and updates Vue I18n reactively', async () => {
  const storage = new MemoryStorage();

  await withMockBrowserEnv(storage, async (docEl) => {
    const appSettings = useAppSettings();
    assert.equal(appSettings.settings.general.language, 'en');
    assert.equal(getActiveI18nLocale(), 'en');
    assert.equal(docEl.lang, 'en');

    // Switch via setLanguage
    appSettings.setLanguage('ru');
    await nextTick();
    assert.equal(appSettings.settings.general.language, 'ru');
    assert.equal(getActiveI18nLocale(), 'ru');
    assert.equal(docEl.lang, 'ru');
    assert.equal(i18n.global.t('navigation.newConversation'), 'Новый разговор');

    // Verify persistence in gramy.settings.v1
    const saved = JSON.parse(storage.getItem(APP_SETTINGS_LOCALE_STORAGE_KEY) ?? '{}');
    assert.equal(saved.general.language, 'ru');

    // Simulate reload: fresh useAppSettings restores 'ru' immediately
    setActiveI18nLocale('en');
    const restored = useAppSettings();
    assert.equal(restored.settings.general.language, 'ru');
    assert.equal(getActiveI18nLocale(), 'ru');
    assert.equal(docEl.lang, 'ru');

    // Switch back via direct v-model mutation (how SettingsLanguageSection binds)
    restored.settings.general.language = 'en';
    await nextTick();
    assert.equal(getActiveI18nLocale(), 'en');
    assert.equal(docEl.lang, 'en');
    assert.equal(i18n.global.t('navigation.newConversation'), 'New conversation');
  });
});

test('Legacy installation without language field defaults cleanly to en while preserving existing settings', () => {
  const storage = new MemoryStorage();
  storage.setItem(
    APP_SETTINGS_LOCALE_STORAGE_KEY,
    JSON.stringify({
      general: {
        characterName: 'Cloudy',
        appearance: 'light',
        soundEffects: false,
      },
      character: {
        characterSize: 'lg',
      },
    }),
  );

  withMockBrowserEnv(storage, () => {
    const appSettings = useAppSettings();
    assert.equal(appSettings.settings.general.language, 'en');
    assert.equal(appSettings.settings.general.characterName, 'Cloudy');
    assert.equal(appSettings.settings.general.appearance, 'light');
    assert.equal(appSettings.settings.general.soundEffects, false);
    assert.equal(appSettings.settings.character.characterSize, 'lg');
  });
});

test('Switching language preserves route, active conversation content, character state, size, and AI config', async () => {
  const storage = new MemoryStorage();

  await withMockBrowserEnv(storage, async () => {
    const appSettings = useAppSettings();
    const conversations = useConversations();
    const character = useCharacter({
      settings: appSettings.settings,
      conversations,
    });

    const conv = conversations.createConversation(true);
    conversations.renameConversation(conv.id, 'My Custom Trip Notes');
    conversations.appendMessageToConversation(
      conv.id,
      'user',
      'Hello, keep this user message untouched!',
      'text',
    );
    conversations.appendMessageToConversation(
      conv.id,
      'assistant',
      'This AI response must remain untouched as well.',
      'text',
    );

    appSettings.setCharacterSize('lg');
    character.setPinnedMood('curious');

    const { router } = createAppRouter({
      history: createMemoryHistory(),
      hasConversation: (id) => Boolean(conversations.getConversationById(id)),
      stubComponents: true,
    });
    await router.push('/app/settings/language');
    await router.isReady();
    const sidebarState = useSidebarState({ conversations, router });

    assert.equal(router.currentRoute.value.fullPath, '/app/settings/language');

    // Switch EN -> RU -> EN
    appSettings.setLanguage('ru');
    await nextTick();

    assert.equal(router.currentRoute.value.fullPath, '/app/settings/language');
    assert.equal(sidebarState.isSettingsRoute.value, true);
    assert.equal(router.currentRoute.value.name, ROUTE_NAMES.settingsLanguage);
    assert.equal(conversations.activeConversationId.value, conv.id);
    assert.equal(conversations.activeConversation.value?.title, 'My Custom Trip Notes');
    assert.equal(
      conversations.activeConversation.value?.messages[0]?.content,
      'Hello, keep this user message untouched!',
    );
    assert.equal(
      conversations.activeConversation.value?.messages[1]?.content,
      'This AI response must remain untouched as well.',
    );
    assert.equal(appSettings.settings.character.characterSize, 'lg');
    assert.equal(character.mood.value, 'curious');

    // Verify Layer 4 context builder maps canonical locale to prompt language name
    const activeConv = conversations.activeConversation.value!;
    const ruRequest = buildCompanionAIRequest({
      requestId: 'req-i18n-test-1',
      conversation: activeConv,
      userMessage: 'Привет',
      channel: 'text',
      personality: GRAMY_DEFAULT_PERSONALITY,
      emotionalSnapshot: character.getEmotionalSnapshot(),
      settings: appSettings.settings,
      model: 'google/gemini-3.8-flash',
    });
    assert.equal(ruRequest.userContext.language, 'Russian');
    assert.match(ruRequest.systemPrompt, /Preferred language: Russian/);
    assert.equal(getLanguagePromptName('ru'), 'Russian');
    assert.equal(getLanguagePromptName('en'), 'English');
  });
});

// ============================================================================
// 3. Translation Dictionary Integrity, Placeholders, Pluralization & Formatting
// ============================================================================

test('en and ru dictionaries have identical key structure, non-empty values, and matching placeholders', () => {
  const enEntries = collectLeafEntries(en);
  const ruEntries = collectLeafEntries(ru);

  const enMap = new Map(enEntries.map((e) => [e.key, e.value]));
  const ruMap = new Map(ruEntries.map((e) => [e.key, e.value]));

  const missingInRu = enEntries.filter((e) => !ruMap.has(e.key)).map((e) => e.key);
  const extraInRu = ruEntries.filter((e) => !enMap.has(e.key)).map((e) => e.key);

  assert.deepEqual(missingInRu, [], `Keys missing in ru.ts: ${missingInRu.join(', ')}`);
  assert.deepEqual(extraInRu, [], `Extra keys in ru.ts: ${extraInRu.join(', ')}`);
  assert.ok(enEntries.length >= 250, `Expected comprehensive dictionary, got ${enEntries.length} keys`);

  for (const { key, value: enVal } of enEntries) {
    const ruVal = ruMap.get(key);
    assert.equal(typeof enVal, 'string', `en.${key} must be a string`);
    assert.equal(typeof ruVal, 'string', `ru.${key} must be a string`);
    assert.ok((enVal as string).trim().length > 0, `en.${key} must not be empty`);
    assert.ok((ruVal as string).trim().length > 0, `ru.${key} must not be empty`);

    const enPlaceholders = extractPlaceholders(enVal as string);
    const ruPlaceholders = extractPlaceholders(ruVal as string);
    assert.deepEqual(
      ruPlaceholders,
      enPlaceholders,
      `Interpolation placeholder mismatch for key "${key}": en=${enPlaceholders.join(',')} vs ru=${ruPlaceholders.join(',')}`,
    );
  }
});

test('Domain mappings cover all CharacterSize, CharacterState, CharacterMood, AIErrorCode, AutonomousActionId, and PersonalityProfile keys', () => {
  const instance = createAppI18n({ locale: 'en', warnInDev: false });

  // Character Size localization & internal value preservation
  assert.deepEqual(
    CHARACTER_SIZE_OPTIONS.map((o) => o.id),
    ['sm', 'md', 'lg'],
  );
  assert.equal(instance.global.t('settings.character.size.title'), 'Character Size');
  assert.equal(
    instance.global.t('settings.character.size.description'),
    'Choose the preferred size of your character.',
  );
  assert.equal(instance.global.t('settings.character.size.options.sm.label'), 'Small');
  assert.equal(instance.global.t('settings.character.size.options.md.label'), 'Medium');
  assert.equal(instance.global.t('settings.character.size.options.lg.label'), 'Large');

  instance.global.locale.value = 'ru';
  assert.equal(instance.global.t('settings.character.size.options.sm.label'), 'Маленький');
  assert.equal(instance.global.t('settings.character.size.options.md.label'), 'Средний');
  assert.equal(instance.global.t('settings.character.size.options.lg.label'), 'Большой');

  for (const loc of SUPPORTED_LOCALES) {
    instance.global.locale.value = loc;
    const t = (key: string) => instance.global.t(key);

    for (const state of ALL_CHARACTER_STATES) {
      assert.ok(t(`character.states.${state}`).length > 0);
      assert.notEqual(t(`character.states.${state}`), `character.states.${state}`);
    }
    for (const mood of ALL_CHARACTER_MOODS) {
      assert.ok(t(`character.moods.${mood}`).length > 0);
      assert.notEqual(t(`character.moods.${mood}`), `character.moods.${mood}`);
    }
    for (const action of AUTONOMOUS_ACTION_LIST) {
      assert.ok(t(`playground.autonomous.actions.${action.id}`).length > 0);
    }
    for (const profile of PERSONALITY_PROFILES) {
      assert.ok(t(`playground.intelligence.personalities.${profile.id}`).length > 0);
    }

    const errorCodes: AIErrorCode[] = [
      'NETWORK_ERROR',
      'PROVIDER_ERROR',
      'INVALID_REQUEST',
      'INVALID_RESPONSE',
      'EMPTY_RESPONSE',
      'TIMEOUT',
      'RATE_LIMIT',
      'CANCELLED',
      'INVALID_CONFIG',
    ];
    for (const code of errorCodes) {
      assert.equal(isKnownAIErrorCode(code), true);
      const localized = getLocalizedErrorMessage(code, t);
      assert.ok(localized.length > 0);
      assert.notEqual(localized, code);
      assert.notEqual(localized, `errors.codes.${code}`);
    }

    // Unknown backend error code uses safe localized fallback
    assert.equal(isKnownAIErrorCode('UNEXPECTED_RAW_CODE'), false);
    assert.equal(
      getLocalizedErrorMessage('UNEXPECTED_RAW_CODE', t),
      t('errors.fallback'),
    );
  }
});

test('English and Russian pluralization rules produce grammatically correct forms', () => {
  // Direct rule checks for 4-choice Russian pipe format (0 | 1 | 2-4 | 5+)
  assert.equal(russianPluralRule(0, 4), 0);
  assert.equal(russianPluralRule(1, 4), 1);
  assert.equal(russianPluralRule(21, 4), 1);
  assert.equal(russianPluralRule(101, 4), 1);
  assert.equal(russianPluralRule(2, 4), 2);
  assert.equal(russianPluralRule(3, 4), 2);
  assert.equal(russianPluralRule(4, 4), 2);
  assert.equal(russianPluralRule(22, 4), 2);
  assert.equal(russianPluralRule(24, 4), 2);
  assert.equal(russianPluralRule(5, 4), 3);
  assert.equal(russianPluralRule(11, 4), 3);
  assert.equal(russianPluralRule(12, 4), 3);
  assert.equal(russianPluralRule(14, 4), 3);
  assert.equal(russianPluralRule(25, 4), 3);
  assert.equal(russianPluralRule(111, 4), 3);

  const instance = createAppI18n({ locale: 'en', warnInDev: false });
  assert.equal(instance.global.t('conversations.messageCount', { count: 0 }, 0), 'No messages');
  assert.equal(instance.global.t('conversations.messageCount', { count: 1 }, 1), '1 message');
  assert.equal(instance.global.t('conversations.messageCount', { count: 5 }, 5), '5 messages');

  instance.global.locale.value = 'ru';
  assert.equal(instance.global.t('conversations.messageCount', { count: 0 }, 0), 'Нет сообщений');
  assert.equal(instance.global.t('conversations.messageCount', { count: 1 }, 1), '1 сообщение');
  assert.equal(instance.global.t('conversations.messageCount', { count: 2 }, 2), '2 сообщения');
  assert.equal(instance.global.t('conversations.messageCount', { count: 4 }, 4), '4 сообщения');
  assert.equal(instance.global.t('conversations.messageCount', { count: 5 }, 5), '5 сообщений');
  assert.equal(instance.global.t('conversations.messageCount', { count: 11 }, 11), '11 сообщений');
  assert.equal(instance.global.t('conversations.messageCount', { count: 21 }, 21), '21 сообщение');
  assert.equal(instance.global.t('conversations.messageCount', { count: 22 }, 22), '22 сообщения');
  assert.equal(instance.global.t('conversations.messageCount', { count: 25 }, 25), '25 сообщений');

  assert.equal(instance.global.t('playground.diag.recordCount', { count: 0 }, 0), '0 записей');
  assert.equal(instance.global.t('playground.diag.recordCount', { count: 1 }, 1), '1 запись');
  assert.equal(instance.global.t('playground.diag.recordCount', { count: 3 }, 3), '3 записи');
  assert.equal(instance.global.t('playground.diag.recordCount', { count: 12 }, 12), '12 записей');
});

test('Locale-aware number, percentage, date, time, and relative timestamp formatting adapts to en and ru', () => {
  const enNum = formatLocalizedNumber(123456, 'en');
  const ruNum = formatLocalizedNumber(123456, 'ru');
  assert.equal(enNum, '123,456');
  assert.notEqual(ruNum, enNum);
  assert.match(ruNum.replace(/\s/g, ' '), /123 456/);

  const enPct = formatLocalizedPercent(42.5, 'en', { isPercentValue: true, fractionDigits: 1 });
  const ruPct = formatLocalizedPercent(42.5, 'ru', { isPercentValue: true, fractionDigits: 1 });
  assert.equal(enPct, '42.5%');
  assert.match(ruPct, /42,5/);

  // Vue I18n built-in n() formats
  const instance = createAppI18n({ locale: 'en', warnInDev: false });
  assert.equal(instance.global.n(1.25, 'decimal2'), '1.25');
  assert.equal(instance.global.n(0.85, 'percent'), '85%');
  instance.global.locale.value = 'ru';
  assert.equal(instance.global.n(1.25, 'decimal2'), '1,25');
  assert.match(instance.global.n(0.85, 'percent'), /85/);

  // Timestamps
  const sampleTs = Date.UTC(2026, 4, 15, 14, 35, 20);
  assert.ok(formatLocalizedMessageTimestamp(sampleTs, 'en').length > 0);
  assert.ok(formatLocalizedMessageTimestamp(sampleTs, 'ru').length > 0);
  assert.ok(formatLocalizedTimeWithSeconds(sampleTs, 'en').length > 0);
  assert.ok(formatLocalizedTimeWithSeconds(sampleTs, 'ru').length > 0);

  // Relative timestamps
  const now = Date.UTC(2026, 4, 15, 15, 0, 0);
  const enI18n = createAppI18n({ locale: 'en', warnInDev: false });
  const ruI18n = createAppI18n({ locale: 'ru', warnInDev: false });
  const enTranslate = (k: string, named?: Record<string, unknown>, plural?: number) =>
    plural !== undefined
      ? enI18n.global.t(k, named ?? {}, { plural })
      : named
        ? enI18n.global.t(k, named)
        : enI18n.global.t(k);
  const ruTranslate = (k: string, named?: Record<string, unknown>, plural?: number) =>
    plural !== undefined
      ? ruI18n.global.t(k, named ?? {}, { plural })
      : named
        ? ruI18n.global.t(k, named)
        : ruI18n.global.t(k);

  assert.equal(formatLocalizedRelativeTimestamp(now - 10_000, 'en', enTranslate, now), 'Just now');
  assert.equal(formatLocalizedRelativeTimestamp(now - 10_000, 'ru', ruTranslate, now), 'Только что');
  assert.equal(
    formatLocalizedRelativeTimestamp(now - 5 * 60_000, 'en', enTranslate, now),
    '5m ago',
  );
  assert.equal(
    formatLocalizedRelativeTimestamp(now - 5 * 60_000, 'ru', ruTranslate, now),
    '5 мин назад',
  );
  assert.equal(
    formatLocalizedRelativeTimestamp(now - 24 * 60 * 60_000, 'en', enTranslate, now),
    'Yesterday',
  );
  assert.equal(
    formatLocalizedRelativeTimestamp(now - 24 * 60 * 60_000, 'ru', ruTranslate, now),
    'Вчера',
  );
});

test('Missing translation keys trigger the Vue I18n missing handler cleanly', () => {
  const missingCalls: Array<{ locale: string; key: string }> = [];
  const instance = createAppI18n({
    locale: 'ru',
    warnInDev: false,
    missing: (loc, key) => {
      missingCalls.push({ locale: loc, key });
    },
  });

  const result = instance.global.t('nonexistent.missing.key');
  assert.equal(result, 'nonexistent.missing.key');
  assert.ok(missingCalls.some((c) => c.key === 'nonexistent.missing.key'));
});

test('All localized Vue SFC components parse and compile cleanly', () => {
  const sfcFiles = [
    'src/views/HomeView.vue',
    'src/components/layout/PrimaryRegion.vue',
    'src/components/layout/SidebarRegion.vue',
    'src/components/sidebar/SidebarWorkspace.vue',
    'src/components/sidebar/SidebarNavigationContent.vue',
    'src/components/sidebar/SidebarApplicationMenu.vue',
    'src/components/sidebar/SidebarUserProfile.vue',
    'src/views/sidebar/SidebarSettingsRouteView.vue',
    'src/views/sidebar/SidebarSettingsSurfaceRouteView.vue',
    'src/views/sidebar/SidebarPlaygroundRouteView.vue',
    'src/components/chat/ConversationList.vue',
    'src/components/chat/ConversationWorkspace.vue',
    'src/components/chat/GramyChatInput.vue',
    'src/components/voice/GramyVoiceBar.vue',
    'src/components/ui/CharacterStatus.vue',
    'src/components/character/GramyCharacter.vue',
    'src/components/settings/SettingsLanguageSection.vue',
    'src/components/settings/SettingsGeneralSection.vue',
    'src/components/settings/SettingsAppearanceSection.vue',
    'src/components/settings/SettingsCharacterSection.vue',
    'src/components/settings/SettingsVoiceSection.vue',
    'src/components/settings/SubscriptionPlans.vue',
    'src/components/settings/SettingsAssistantSection.vue',
    'src/components/settings/SettingsCacheSection.vue',
    'src/components/ui/CharacterPlayground.vue',
  ];

  for (const file of sfcFiles) {
    const source = readProjectFile(file);
    const { descriptor, errors } = parseSfc(source, { filename: file });
    assert.equal(errors.length, 0, `SFC parse errors in ${file}`);
    compileScript(descriptor, { id: file });
    if (descriptor.template) {
      const tpl = compileTemplate({
        id: file,
        filename: file,
        source: descriptor.template.content,
      });
      assert.equal(tpl.errors.length, 0, `Template errors in ${file}: ${tpl.errors.join('; ')}`);
    }
  }
});
