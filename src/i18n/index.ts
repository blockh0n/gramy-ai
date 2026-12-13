import { createI18n, type I18nOptions } from 'vue-i18n';
import type { AIErrorCode } from '@/types/intelligence';
import { en, type MessageSchema } from './locales/en';
import { ru } from './locales/ru';

export const SUPPORTED_LOCALES = ['en', 'ru'] as const;
export type AppLocale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: AppLocale = 'en';

export interface LocaleOption {
  readonly id: AppLocale;
  readonly nativeName: string;
}

export const LOCALE_OPTIONS: readonly LocaleOption[] = [
  { id: 'en', nativeName: 'English' },
  { id: 'ru', nativeName: 'Русский' },
] as const;

export const APP_SETTINGS_LOCALE_STORAGE_KEY = 'gramy.settings.v1';

export function isSupportedLocale(value: unknown): value is AppLocale {
  return value === 'en' || value === 'ru';
}

/**
 * Normalizes any persisted, legacy, or external language identifier to a supported AppLocale.
 * Supports canonical codes ('en', 'ru'), BCP-47 tags ('en-US', 'ru-RU'), and legacy display names
 * ('English', 'Русский', 'Russian'). Invalid or unsupported values safely fall back to English ('en').
 */
export function normalizeAppLocale(value: unknown): AppLocale {
  if (typeof value !== 'string') {
    return DEFAULT_LOCALE;
  }
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return DEFAULT_LOCALE;
  }
  if (
    normalized === 'ru' ||
    normalized.startsWith('ru-') ||
    normalized.startsWith('ru_') ||
    normalized === 'russian' ||
    normalized === 'русский'
  ) {
    return 'ru';
  }
  if (
    normalized === 'en' ||
    normalized.startsWith('en-') ||
    normalized.startsWith('en_') ||
    normalized === 'english'
  ) {
    return 'en';
  }
  return DEFAULT_LOCALE;
}

export function getLocaleNativeName(locale: AppLocale | string): string {
  const normalized = normalizeAppLocale(locale);
  return normalized === 'ru' ? 'Русский' : 'English';
}

export function getLanguagePromptName(locale: AppLocale | string): string {
  const normalized = normalizeAppLocale(locale);
  return normalized === 'ru' ? 'Russian' : 'English';
}

export function getIntlLocaleTag(locale: AppLocale | string): string {
  const normalized = normalizeAppLocale(locale);
  return normalized === 'ru' ? 'ru-RU' : 'en-US';
}

/**
 * Slavic pluralization rule for Russian in Vue I18n.
 * Supports 4-form messages: `0 | 1,21,31... | 2-4,22-24... | 5-20,25-30...`
 * and gracefully handles 2-form or 3-form strings when present.
 */
export function russianPluralRule(choice: number, choicesLength: number): number {
  const absChoice = Math.abs(Math.trunc(choice));
  if (absChoice === 0) {
    return 0;
  }

  const teen = absChoice % 100 > 10 && absChoice % 100 < 20;
  const endsWithOne = absChoice % 10 === 1;

  if (choicesLength < 4) {
    return !teen && endsWithOne ? 0 : Math.min(1, choicesLength - 1);
  }

  if (!teen && endsWithOne) {
    return 1;
  }
  if (!teen && absChoice % 10 >= 2 && absChoice % 10 <= 4) {
    return 2;
  }
  return 3;
}

export const datetimeFormats = {
  en: {
    shortTime: {
      hour: 'numeric',
      minute: '2-digit',
    },
    timeWithSeconds: {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    },
    shortDate: {
      month: 'short',
      day: 'numeric',
    },
    shortDateWithYear: {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    },
  },
  ru: {
    shortTime: {
      hour: '2-digit',
      minute: '2-digit',
    },
    timeWithSeconds: {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    },
    shortDate: {
      day: 'numeric',
      month: 'short',
    },
    shortDateWithYear: {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    },
  },
} as const satisfies NonNullable<I18nOptions['datetimeFormats']>;

export const numberFormats = {
  en: {
    integer: {
      maximumFractionDigits: 0,
    },
    decimal1: {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    },
    decimal2: {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    },
    percent: {
      style: 'percent',
      maximumFractionDigits: 0,
    },
    percent1: {
      style: 'percent',
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    },
  },
  ru: {
    integer: {
      maximumFractionDigits: 0,
    },
    decimal1: {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    },
    decimal2: {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    },
    percent: {
      style: 'percent',
      maximumFractionDigits: 0,
    },
    percent1: {
      style: 'percent',
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    },
  },
} as const satisfies NonNullable<I18nOptions['numberFormats']>;

export const messages: Record<AppLocale, MessageSchema> = {
  en,
  ru,
};

/**
 * Reads the persisted language preference synchronously from the existing settings storage key
 * before Vue renders so the interface mounts directly in the saved locale with zero flash.
 */
export function resolveInitialLocaleFromStorage(
  storage?: Pick<Storage, 'getItem'> | null,
): AppLocale {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.localStorage;
            } catch {
              return null;
            }
          })()
        : null;

  if (!targetStorage) {
    return DEFAULT_LOCALE;
  }

  try {
    const raw = targetStorage.getItem(APP_SETTINGS_LOCALE_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_LOCALE;
    }
    const parsed = JSON.parse(raw) as { general?: { language?: unknown } } | null;
    return normalizeAppLocale(parsed?.general?.language);
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function syncDocumentLanguage(locale: AppLocale): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = locale;
  }
}

export interface CreateAppI18nOptions {
  locale?: AppLocale;
  missing?: I18nOptions['missing'];
  warnInDev?: boolean;
}

export function createAppI18n(options: CreateAppI18nOptions = {}) {
  const initialLocale = normalizeAppLocale(options.locale ?? resolveInitialLocaleFromStorage());
  const isDev =
    options.warnInDev ??
    Boolean(
      typeof import.meta !== 'undefined' &&
        (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV,
    );

  const instance = createI18n<[MessageSchema], AppLocale, false>({
    legacy: false,
    locale: initialLocale,
    fallbackLocale: DEFAULT_LOCALE,
    messages,
    pluralRules: {
      ru: russianPluralRule,
    },
    datetimeFormats,
    numberFormats,
    missingWarn: isDev,
    fallbackWarn: isDev,
    ...(options.missing ? { missing: options.missing } : {}),
  });

  syncDocumentLanguage(initialLocale);
  return instance;
}

export const i18n = createAppI18n();

export function setActiveI18nLocale(locale: AppLocale): AppLocale {
  const normalized = normalizeAppLocale(locale);
  if (i18n.global.locale.value !== normalized) {
    i18n.global.locale.value = normalized;
  }
  syncDocumentLanguage(normalized);
  return normalized;
}

export function getActiveI18nLocale(): AppLocale {
  return normalizeAppLocale(i18n.global.locale.value);
}

const KNOWN_ERROR_CODES: readonly AIErrorCode[] = [
  'NETWORK_ERROR',
  'PROVIDER_ERROR',
  'INVALID_REQUEST',
  'INVALID_RESPONSE',
  'EMPTY_RESPONSE',
  'TIMEOUT',
  'RATE_LIMIT',
  'CANCELLED',
  'INVALID_CONFIG',
  'MESSAGE_LENGTH_EXCEEDED',
  'TOKEN_QUOTA_EXCEEDED',
  'SESSION_REQUIRED',
  'ENTITLEMENT_UNAVAILABLE',
] as const;

export function isKnownAIErrorCode(code: unknown): code is AIErrorCode {
  return typeof code === 'string' && (KNOWN_ERROR_CODES as readonly string[]).includes(code);
}

/**
 * Maps a normalized backend/client AIErrorCode to a localized user-facing explanation.
 * Preserves raw error codes intact for diagnostics while always providing a safe localized fallback.
 */
export function getLocalizedErrorMessage(
  errorCode: AIErrorCode | string | null | undefined,
  t: (key: string) => string = (key) => i18n.global.t(key),
): string {
  if (isKnownAIErrorCode(errorCode)) {
    return t(`errors.codes.${errorCode}`);
  }
  return t('errors.fallback');
}

export function formatLocalizedNumber(
  value: number,
  locale: AppLocale = getActiveI18nLocale(),
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(getIntlLocaleTag(locale), options).format(value);
}

export function formatLocalizedPercent(
  value: number,
  locale: AppLocale = getActiveI18nLocale(),
  options: { isPercentValue?: boolean; fractionDigits?: number } = {},
): string {
  const ratio = options.isPercentValue ? value / 100 : value;
  const digits = options.fractionDigits ?? 0;
  return new Intl.NumberFormat(getIntlLocaleTag(locale), {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(ratio);
}

export function formatLocalizedMessageTimestamp(
  timestamp: number,
  locale: AppLocale = getActiveI18nLocale(),
): string {
  return new Intl.DateTimeFormat(getIntlLocaleTag(locale), {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

export function formatLocalizedTimeWithSeconds(
  isoOrTimestamp: string | number,
  locale: AppLocale = getActiveI18nLocale(),
): string {
  const date = typeof isoOrTimestamp === 'number' ? new Date(isoOrTimestamp) : new Date(isoOrTimestamp);
  if (Number.isNaN(date.getTime())) {
    return String(isoOrTimestamp);
  }
  return new Intl.DateTimeFormat(getIntlLocaleTag(locale), {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

export function formatLocalizedRelativeTimestamp(
  timestamp: number,
  locale: AppLocale = getActiveI18nLocale(),
  translate: (key: string, named?: Record<string, unknown>, plural?: number) => string = (
    key,
    named,
    plural,
  ) =>
    plural !== undefined
      ? i18n.global.t(key, named ?? {}, { plural })
      : named
        ? i18n.global.t(key, named)
        : i18n.global.t(key),
  nowMs: number = Date.now(),
): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSec < 45) {
    return translate('common.time.justNow');
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return translate('common.time.minutesAgo', { count: diffMin }, diffMin);
  }

  const targetDate = new Date(timestamp);
  const nowDate = new Date(nowMs);
  const isSameDay =
    targetDate.getFullYear() === nowDate.getFullYear() &&
    targetDate.getMonth() === nowDate.getMonth() &&
    targetDate.getDate() === nowDate.getDate();

  if (isSameDay) {
    const diffHours = Math.max(1, Math.floor(diffMin / 60));
    return translate('common.time.hoursAgo', { count: diffHours }, diffHours);
  }

  const yesterday = new Date(nowDate);
  yesterday.setDate(nowDate.getDate() - 1);
  const isYesterday =
    targetDate.getFullYear() === yesterday.getFullYear() &&
    targetDate.getMonth() === yesterday.getMonth() &&
    targetDate.getDate() === yesterday.getDate();

  if (isYesterday) {
    return translate('common.time.yesterday');
  }

  const sameYear = targetDate.getFullYear() === nowDate.getFullYear();
  return new Intl.DateTimeFormat(getIntlLocaleTag(locale), {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(targetDate);
}

export { en, ru };
export type { MessageSchema };
