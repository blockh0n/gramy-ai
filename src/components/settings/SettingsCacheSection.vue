<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  formatLocalizedPercent,
  formatLocalizedTimeWithSeconds,
  type AppLocale,
} from '@/i18n';
import { formatByteSize } from '@/services/storage/cacheManager';
import type {
  CacheClearScope,
  CacheUsageReport,
  GramyStorageError,
} from '@/services/storage/storageTypes';

interface Props {
  report: CacheUsageReport | null;
  isInspecting?: boolean;
  isClearing?: boolean;
  storageAvailable?: boolean;
  lastError?: GramyStorageError | null;
  clearHandler: (scope: CacheClearScope) => Promise<void>;
}

const props = withDefaults(defineProps<Props>(), {
  isInspecting: false,
  isClearing: false,
  storageAvailable: true,
  lastError: null,
});

const emit = defineEmits<{
  (e: 'refresh-usage', forceRefresh: boolean): void;
  (e: 'request-persistent-storage'): void;
}>();

const { t, locale } = useI18n();

const currentLocale = computed<AppLocale>(() => (locale.value === 'ru' ? 'ru' : 'en'));

const pendingConfirmScope = ref<CacheClearScope | null>(null);
const feedbackNotice = ref<{ kind: 'success' | 'error'; message: string } | null>(null);
const requestingPersist = ref(false);

const formattedManagedTotal = computed(() => {
  if (!props.report || !props.storageAvailable) {
    return t('common.unavailable');
  }
  return formatByteSize(props.report.totalManagedEstimatedBytes, currentLocale.value);
});

const browserQuotaSupported = computed(
  () => Boolean(props.report?.browserStorage.supported),
);

const formattedBrowserUsage = computed(() => {
  const bytes = props.report?.browserStorage.usageBytes;
  return bytes !== null && bytes !== undefined
    ? formatByteSize(bytes, currentLocale.value)
    : t('common.unavailable');
});

const formattedBrowserQuota = computed(() => {
  const bytes = props.report?.browserStorage.quotaBytes;
  return bytes !== null && bytes !== undefined
    ? formatByteSize(bytes, currentLocale.value)
    : t('common.unavailable');
});

const formattedBrowserPercent = computed(() => {
  const pct = props.report?.browserStorage.usagePercent;
  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    return t('common.unavailable');
  }
  return formatLocalizedPercent(pct, currentLocale.value, {
    isPercentValue: true,
    fractionDigits: 1,
  });
});

const browserProgressPercent = computed(() => {
  const pct = props.report?.browserStorage.usagePercent;
  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    return 0;
  }
  return Math.min(100, Math.max(0, pct));
});

const persistenceStatusLabel = computed(() => {
  const persisted = props.report?.browserStorage.persisted;
  if (persisted === true) {
    return t('settings.cache.persistenceState.persisted');
  }
  if (persisted === false) {
    return t('settings.cache.persistenceState.bestEffort');
  }
  return t('common.unavailable');
});

const canRequestPersistentStorage = computed(
  () =>
    props.storageAvailable &&
    Boolean(props.report?.browserStorage.persistSupported) &&
    props.report?.browserStorage.persisted !== true,
);

const lastInspectedLabel = computed(() => {
  if (!props.report?.inspectedAt) {
    return t('common.notAvailable');
  }
  return formatLocalizedTimeWithSeconds(props.report.inspectedAt, currentLocale.value);
});

const conversationCount = computed(
  () => props.report?.categories.conversations.conversationCount ?? props.report?.conversationCount ?? 0,
);

const messageCount = computed(
  () => props.report?.categories.conversations.messageCount ?? props.report?.messageCount ?? 0,
);

const conversationsEstimatedSize = computed(() => {
  if (!props.report || !props.storageAvailable) {
    return t('common.unavailable');
  }
  return formatByteSize(props.report.categories.conversations.estimatedBytes, currentLocale.value);
});

const appCacheEntryCount = computed(
  () => props.report?.categories.applicationCache.entryCount ?? 0,
);

const appCacheEstimatedSize = computed(() => {
  if (!props.report || !props.storageAvailable) {
    return t('common.unavailable');
  }
  return formatByteSize(
    props.report.categories.applicationCache.estimatedBytes,
    currentLocale.value,
  );
});

const confirmTitle = computed(() => {
  if (pendingConfirmScope.value === 'conversations') {
    return t('settings.cache.confirm.conversationsTitle');
  }
  if (pendingConfirmScope.value === 'application-cache') {
    return t('settings.cache.confirm.appCacheTitle');
  }
  if (pendingConfirmScope.value === 'all') {
    return t('settings.cache.confirm.allTitle');
  }
  return '';
});

const confirmDescription = computed(() => {
  if (pendingConfirmScope.value === 'conversations') {
    return t('settings.cache.confirm.conversationsDesc');
  }
  if (pendingConfirmScope.value === 'application-cache') {
    return t('settings.cache.confirm.appCacheDesc');
  }
  if (pendingConfirmScope.value === 'all') {
    return t('settings.cache.confirm.allDesc');
  }
  return '';
});

function handleRefresh(): void {
  feedbackNotice.value = null;
  emit('refresh-usage', true);
}

function handleRequestPersistentStorage(): void {
  requestingPersist.value = true;
  feedbackNotice.value = null;
  emit('request-persistent-storage');
  // Clear transient button state once parent finishes refreshing
  setTimeout(() => {
    requestingPersist.value = false;
  }, 400);
}

function openConfirmation(scope: CacheClearScope): void {
  feedbackNotice.value = null;
  pendingConfirmScope.value = scope;
}

function cancelConfirmation(): void {
  pendingConfirmScope.value = null;
}

async function confirmClear(): Promise<void> {
  const scope = pendingConfirmScope.value;
  if (!scope || props.isClearing) {
    return;
  }

  try {
    await props.clearHandler(scope);
    pendingConfirmScope.value = null;
    if (scope === 'conversations') {
      feedbackNotice.value = {
        kind: 'success',
        message: t('settings.cache.feedback.conversationsCleared'),
      };
    } else if (scope === 'application-cache') {
      feedbackNotice.value = {
        kind: 'success',
        message: t('settings.cache.feedback.appCacheCleared'),
      };
    } else {
      feedbackNotice.value = {
        kind: 'success',
        message: t('settings.cache.feedback.allCleared'),
      };
    }
  } catch {
    feedbackNotice.value = {
      kind: 'error',
      message: t('settings.cache.feedback.clearFailed'),
    };
  }
}
</script>

<template>
  <div class="cache-settings" :aria-label="t('settings.cache.ariaLabel')">
    <div v-if="!storageAvailable" class="cache-banner cache-banner--warning" role="status">
      <p class="cache-banner__title">{{ t('settings.cache.unavailableTitle') }}</p>
      <p class="cache-banner__body">{{ t('settings.cache.unavailableDesc') }}</p>
    </div>

    <div
      v-if="feedbackNotice"
      class="cache-banner"
      :class="
        feedbackNotice.kind === 'error' ? 'cache-banner--error' : 'cache-banner--success'
      "
      role="status"
      aria-live="polite"
    >
      <p class="cache-banner__body">{{ feedbackNotice.message }}</p>
    </div>

    <!-- Storage Overview -->
    <section class="cache-card" :aria-label="t('settings.cache.overviewTitle')">
      <div class="cache-card__header">
        <div class="cache-card__heading-group">
          <h4 class="cache-card__title">{{ t('settings.cache.overviewTitle') }}</h4>
          <p class="cache-card__subtitle">{{ t('settings.cache.overviewDesc') }}</p>
        </div>
        <button
          type="button"
          class="cache-btn cache-btn--subtle"
          :disabled="isInspecting || isClearing"
          @click="handleRefresh"
        >
          {{ isInspecting ? t('common.refreshing') : t('settings.cache.recalculate') }}
        </button>
      </div>

      <div class="cache-metrics">
        <div class="cache-metric-row">
          <span class="cache-metric-row__label">
            {{ t('settings.cache.managedUsageLabel') }}
            <span class="cache-estimate-tag">{{ t('settings.cache.estimateBadge') }}</span>
          </span>
          <span class="cache-metric-row__value">{{ formattedManagedTotal }}</span>
        </div>

        <div class="cache-metric-row">
          <span class="cache-metric-row__label">{{ t('settings.cache.browserQuotaLabel') }}</span>
          <span class="cache-metric-row__value">
            <template v-if="browserQuotaSupported">
              {{ formattedBrowserUsage }} / {{ formattedBrowserQuota }}
            </template>
            <template v-else>
              {{ t('settings.cache.browserQuotaUnavailable') }}
            </template>
          </span>
        </div>

        <div v-if="browserQuotaSupported" class="cache-quota-bar-wrap">
          <div class="cache-quota-bar-header">
            <span>{{ t('settings.cache.browserPercentLabel') }}</span>
            <span>{{ formattedBrowserPercent }}</span>
          </div>
          <div class="cache-quota-bar" role="progressbar" :aria-valuenow="Math.round(browserProgressPercent)" aria-valuemin="0" aria-valuemax="100">
            <div class="cache-quota-bar__fill" :style="{ width: `${browserProgressPercent}%` }" />
          </div>
        </div>

        <div class="cache-metric-row">
          <span class="cache-metric-row__label">{{ t('settings.cache.persistenceLabel') }}</span>
          <span class="cache-metric-row__value">{{ persistenceStatusLabel }}</span>
        </div>

        <div class="cache-metric-row">
          <span class="cache-metric-row__label">{{ t('settings.cache.lastInspectedLabel') }}</span>
          <span class="cache-metric-row__value">{{ lastInspectedLabel }}</span>
        </div>
      </div>

      <div v-if="canRequestPersistentStorage" class="cache-persist-action">
        <button
          type="button"
          class="cache-btn cache-btn--subtle cache-btn--full"
          :disabled="requestingPersist || isInspecting"
          @click="handleRequestPersistentStorage"
        >
          {{ t('settings.cache.requestPersistentStorage') }}
        </button>
      </div>

      <p class="cache-note">
        {{ t('settings.cache.browserStorageNote') }}
      </p>
    </section>

    <!-- Storage Categories -->
    <section class="cache-card" :aria-label="t('settings.cache.categoriesTitle')">
      <div class="cache-card__header">
        <div class="cache-card__heading-group">
          <h4 class="cache-card__title">{{ t('settings.cache.categoriesTitle') }}</h4>
          <p class="cache-card__subtitle">{{ t('settings.cache.categoriesEstimateNote') }}</p>
        </div>
      </div>

      <div class="cache-category-list">
        <div class="cache-category-item">
          <div class="cache-category-item__top">
            <span class="cache-category-item__name">
              {{ t('settings.cache.categories.conversations.title') }}
            </span>
            <span class="cache-category-item__size">
              {{ t('settings.cache.approxSize', { size: conversationsEstimatedSize }) }}
            </span>
          </div>
          <p class="cache-category-item__desc">
            {{ t('settings.cache.categories.conversations.desc') }}
          </p>
          <div class="cache-category-item__stats">
            <span>{{ t('conversations.conversationCount', { count: conversationCount }, conversationCount) }}</span>
            <span aria-hidden="true">·</span>
            <span>{{ t('conversations.messageCount', { count: messageCount }, messageCount) }}</span>
          </div>
        </div>

        <div class="cache-category-item">
          <div class="cache-category-item__top">
            <span class="cache-category-item__name">
              {{ t('settings.cache.categories.applicationCache.title') }}
            </span>
            <span class="cache-category-item__size">
              {{ t('settings.cache.approxSize', { size: appCacheEstimatedSize }) }}
            </span>
          </div>
          <p class="cache-category-item__desc">
            {{ t('settings.cache.categories.applicationCache.desc') }}
          </p>
          <div class="cache-category-item__stats">
            <span>
              {{ t('settings.cache.categories.applicationCache.entries', { count: appCacheEntryCount }, appCacheEntryCount) }}
            </span>
          </div>
        </div>
      </div>

      <p v-if="report && report.corruptedRecordCount > 0" class="cache-note cache-note--warn">
        {{
          t(
            'settings.cache.corruptedCountNote',
            { count: report.corruptedRecordCount },
            report.corruptedRecordCount,
          )
        }}
      </p>
    </section>

    <!-- Cache Clearing -->
    <section class="cache-card" :aria-label="t('settings.cache.clearTitle')">
      <div class="cache-card__header">
        <div class="cache-card__heading-group">
          <h4 class="cache-card__title">{{ t('settings.cache.clearTitle') }}</h4>
          <p class="cache-card__subtitle">{{ t('settings.cache.clearDesc') }}</p>
        </div>
      </div>

      <div v-if="pendingConfirmScope" class="cache-confirm-box" role="alertdialog" :aria-label="confirmTitle">
        <p class="cache-confirm-box__title">{{ confirmTitle }}</p>
        <p class="cache-confirm-box__desc">{{ confirmDescription }}</p>
        <div class="cache-confirm-box__actions">
          <button
            type="button"
            class="cache-btn cache-btn--danger"
            :disabled="isClearing"
            @click="confirmClear"
          >
            {{ isClearing ? t('settings.cache.clearing') : t('settings.cache.confirmClearBtn') }}
          </button>
          <button
            type="button"
            class="cache-btn cache-btn--subtle"
            :disabled="isClearing"
            @click="cancelConfirmation"
          >
            {{ t('common.cancel') }}
          </button>
        </div>
      </div>

      <div v-else class="cache-clear-actions">
        <button
          type="button"
          class="cache-action-row"
          :disabled="!storageAvailable || isClearing"
          @click="openConfirmation('conversations')"
        >
          <span class="cache-action-row__text">
            <span class="cache-action-row__label">
              {{ t('settings.cache.actions.clearConversations') }}
            </span>
            <span class="cache-action-row__hint">
              {{ t('settings.cache.actions.clearConversationsHint') }}
            </span>
          </span>
        </button>

        <button
          type="button"
          class="cache-action-row"
          :disabled="!storageAvailable || isClearing"
          @click="openConfirmation('application-cache')"
        >
          <span class="cache-action-row__text">
            <span class="cache-action-row__label">
              {{ t('settings.cache.actions.clearAppCache') }}
            </span>
            <span class="cache-action-row__hint">
              {{ t('settings.cache.actions.clearAppCacheHint') }}
            </span>
          </span>
        </button>

        <button
          type="button"
          class="cache-action-row cache-action-row--danger"
          :disabled="!storageAvailable || isClearing"
          @click="openConfirmation('all')"
        >
          <span class="cache-action-row__text">
            <span class="cache-action-row__label">
              {{ t('settings.cache.actions.clearAll') }}
            </span>
            <span class="cache-action-row__hint">
              {{ t('settings.cache.actions.clearAllHint') }}
            </span>
          </span>
        </button>
      </div>

      <p class="cache-note">
        {{ t('settings.cache.protectedDataNote') }}
      </p>
    </section>
  </div>
</template>

<style scoped lang="scss">
.cache-settings {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.cache-banner {
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  display: flex;
  flex-direction: column;
  gap: 4px;

  &--warning {
    border-color: rgba(240, 179, 108, 0.36);
    background-color: rgba(240, 179, 108, 0.08);
  }

  &--success {
    border-color: rgba(114, 211, 162, 0.36);
    background-color: rgba(114, 211, 162, 0.08);
  }

  &--error {
    border-color: rgba(240, 142, 154, 0.36);
    background-color: rgba(240, 142, 154, 0.08);
  }

  &__title {
    font-size: $font-size-xs;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__body {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }
}

.cache-card {
  padding: 13px 12px;
  border-radius: 12px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  display: flex;
  flex-direction: column;
  gap: 12px;

  &__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  &__heading-group {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  &__title {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__subtitle {
    font-size: $font-size-xs;
    line-height: 1.4;
    color: $color-text-secondary;
  }
}

.cache-metrics {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cache-metric-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: $font-size-xs;

  &__label {
    color: $color-text-secondary;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  &__value {
    color: $color-text-primary;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
}

.cache-estimate-tag {
  font-size: 0.65rem;
  font-weight: 500;
  color: $color-text-muted;
  padding: 1px 5px;
  border-radius: 5px;
  border: 1px solid $color-border-subtle;
}

.cache-quota-bar-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 4px 0;
}

.cache-quota-bar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.7rem;
  color: $color-text-muted;
  font-variant-numeric: tabular-nums;
}

.cache-quota-bar {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background-color: $color-border-subtle;
  overflow: hidden;

  &__fill {
    height: 100%;
    border-radius: 999px;
    background-color: $color-accent-surface;
    transition: width 240ms $ease-out-expo;
  }
}

.cache-persist-action {
  display: flex;
}

.cache-category-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cache-category-item {
  padding: 10px;
  border-radius: 9px;
  border: 1px solid $color-border-subtle;
  background-color: $color-bg-elevated;
  display: flex;
  flex-direction: column;
  gap: 4px;

  &__top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  &__name {
    font-size: 0.8125rem;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__size {
    font-size: $font-size-xs;
    font-weight: 600;
    color: $color-text-primary;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  &__desc {
    font-size: $font-size-xs;
    line-height: 1.4;
    color: $color-text-secondary;
  }

  &__stats {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 0.72rem;
    color: $color-text-muted;
    font-variant-numeric: tabular-nums;
    padding-top: 2px;
  }
}

.cache-clear-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cache-action-row {
  width: 100%;
  padding: 10px 11px;
  border-radius: 9px;
  border: 1px solid $color-border-subtle;
  background-color: $color-bg-elevated;
  text-align: left;
  cursor: pointer;
  transition:
    background-color $duration-fast $ease-out-expo,
    border-color $duration-fast $ease-out-expo;

  &:hover:not(:disabled) {
    background-color: var(--control-subtle-hover);
    border-color: $color-border-hover;
  }

  &:focus-visible {
    @include focus-ring;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  &__text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  &__label {
    font-size: 0.8125rem;
    font-weight: 500;
    color: $color-text-primary;
  }

  &__hint {
    font-size: $font-size-xs;
    line-height: 1.35;
    color: $color-text-secondary;
  }

  &--danger {
    border-color: rgba(240, 142, 154, 0.28);

    .cache-action-row__label {
      color: #f08e9a;
    }

    &:hover:not(:disabled) {
      border-color: rgba(240, 142, 154, 0.52);
    }
  }
}

.cache-confirm-box {
  padding: 11px;
  border-radius: 10px;
  border: 1px solid rgba(240, 142, 154, 0.36);
  background-color: rgba(240, 142, 154, 0.07);
  display: flex;
  flex-direction: column;
  gap: 8px;

  &__title {
    font-size: $font-size-xs;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__desc {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }

  &__actions {
    display: flex;
    gap: 8px;
    padding-top: 2px;
  }
}

.cache-btn {
  min-height: 32px;
  padding: 0 11px;
  border-radius: 8px;
  border: 1px solid $color-border-subtle;
  font-size: $font-size-xs;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color $duration-fast $ease-out-expo,
    border-color $duration-fast $ease-out-expo,
    color $duration-fast $ease-out-expo;

  &:focus-visible {
    @include focus-ring;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  &--subtle {
    background-color: $color-bg-elevated;
    color: $color-text-primary;

    &:hover:not(:disabled) {
      background-color: var(--control-subtle-hover);
      border-color: $color-border-hover;
    }
  }

  &--danger {
    flex: 1;
    border-color: rgba(240, 142, 154, 0.42);
    background-color: rgba(240, 142, 154, 0.16);
    color: #f08e9a;

    &:hover:not(:disabled) {
      background-color: rgba(240, 142, 154, 0.25);
    }
  }

  &--full {
    width: 100%;
  }
}

.cache-note {
  font-size: 0.72rem;
  line-height: 1.45;
  color: $color-text-muted;

  &--warn {
    color: #f0b36c;
  }
}
</style>
