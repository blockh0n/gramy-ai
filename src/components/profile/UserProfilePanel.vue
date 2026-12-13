<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import SubscriptionPlans from '@/components/settings/SubscriptionPlans.vue';
import {
  DISPLAY_NAME_MAX_LENGTH,
  sanitizeProfileDisplayName,
} from '../../../shared/subscription/subscriptionUtils';
import type {
  EffectiveEntitlements,
  SessionProfile,
  SubscriptionPlanDefinition,
  SubscriptionPlanId,
  TokenUsageMetrics,
} from '../../../shared/subscription/subscriptionTypes';

interface Props {
  profile: SessionProfile | null;
  entitlements: EffectiveEntitlements | null;
  usage: TokenUsageMetrics | null;
  availablePlans: readonly SubscriptionPlanDefinition[];
  sessionId: string;
  characterName: string;
  isLoading: boolean;
  isUpdatingPlan: boolean;
  isUpdatingProfile: boolean;
  loadError: string | null;
  mutationError: string | null;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'update-display-name', displayName: string): void;
  (e: 'select-plan', planId: SubscriptionPlanId): void;
  (e: 'refresh'): void;
}>();

const { t, n } = useI18n();

const isEditingName = ref(false);
const draftName = ref('');
const nameValidationError = ref<string | null>(null);

watch(
  () => props.profile?.displayName,
  (nextName) => {
    if (!isEditingName.value && typeof nextName === 'string') {
      draftName.value = nextName;
    }
  },
  { immediate: true },
);

const resolvedDisplayName = computed(() => props.profile?.displayName ?? 'Guest');

const avatarInitial = computed(() => {
  const trimmed = resolvedDisplayName.value.trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : 'G';
});

const activePlanId = computed<SubscriptionPlanId | null>(
  () => props.entitlements?.planId ?? props.profile?.subscriptionPlan ?? null,
);

const activePlanName = computed<string | null>(() =>
  activePlanId.value ? t(`settings.subscription.plans.${activePlanId.value}.name`) : null,
);

const activePlanDef = computed<SubscriptionPlanDefinition | null>(() => {
  if (!activePlanId.value) {
    return null;
  }
  return props.availablePlans.find((plan) => plan.id === activePlanId.value) ?? null;
});

const usageBarWidth = computed(() => {
  const pct = props.entitlements?.usagePercentage ?? 0;
  return `${Math.max(0, Math.min(100, pct))}%`;
});

const usageSourceKey = computed(() => props.usage?.usageSource ?? 'none');
const showEstimatedNote = computed(
  () => usageSourceKey.value === 'estimated' || usageSourceKey.value === 'mixed',
);

const shortSessionId = computed(() => {
  const raw = props.profile?.sessionId ?? props.sessionId;
  if (raw.length <= 22) {
    return raw;
  }
  return `${raw.slice(0, 14)}…${raw.slice(-6)}`;
});

function startEditingName(): void {
  draftName.value = resolvedDisplayName.value;
  nameValidationError.value = null;
  isEditingName.value = true;
}

function cancelEditingName(): void {
  isEditingName.value = false;
  nameValidationError.value = null;
  draftName.value = resolvedDisplayName.value;
}

function submitDisplayName(): void {
  const sanitized = sanitizeProfileDisplayName(draftName.value);
  if (!sanitized) {
    nameValidationError.value = t('profile.displayNameInvalid', {
      max: DISPLAY_NAME_MAX_LENGTH,
    });
    return;
  }
  nameValidationError.value = null;
  emit('update-display-name', sanitized);
  isEditingName.value = false;
}
</script>

<template>
  <div class="profile-panel" :aria-label="t('profile.ariaLabel')">
    <section
      v-if="loadError && !entitlements"
      class="profile-card profile-card--error"
      role="alert"
    >
      <h4 class="profile-card__title">{{ t('profile.entitlementsUnavailableTitle') }}</h4>
      <p class="profile-card__text">{{ t('profile.entitlementsUnavailableBody') }}</p>
      <p class="profile-card__detail">{{ loadError }}</p>
      <button
        type="button"
        class="profile-btn profile-btn--primary"
        :disabled="isLoading"
        @click="emit('refresh')"
      >
        {{ isLoading ? t('common.refreshing') : t('common.retry') }}
      </button>
    </section>

    <template v-else>
      <!-- Section 1: User Information -->
      <section class="profile-card">
        <header class="profile-card__header">
          <h4 class="profile-card__section-title">{{ t('profile.sections.userInfo') }}</h4>
          <span class="profile-card__status-tag">{{ t('profile.guestSessionStatus') }}</span>
        </header>

        <div class="profile-identity">
          <div class="profile-identity__avatar" aria-hidden="true">
            {{ avatarInitial }}
          </div>

          <div class="profile-identity__content">
            <form
              v-if="isEditingName"
              class="profile-identity__edit-form"
              @submit.prevent="submitDisplayName"
            >
              <label for="profile-display-name-input" class="sr-only">
                {{ t('profile.displayNameLabel') }}
              </label>
              <input
                id="profile-display-name-input"
                v-model="draftName"
                type="text"
                class="profile-identity__input"
                :maxlength="DISPLAY_NAME_MAX_LENGTH"
                :placeholder="t('profile.displayNamePlaceholder')"
                autocomplete="off"
                @keydown.escape.stop.prevent="cancelEditingName"
              />
              <div class="profile-identity__edit-actions">
                <button
                  type="submit"
                  class="profile-btn profile-btn--primary"
                  :disabled="isUpdatingProfile"
                >
                  {{ isUpdatingProfile ? t('profile.savingName') : t('common.save') }}
                </button>
                <button
                  type="button"
                  class="profile-btn"
                  :disabled="isUpdatingProfile"
                  @click="cancelEditingName"
                >
                  {{ t('common.cancel') }}
                </button>
              </div>
              <p v-if="nameValidationError" class="profile-identity__error" role="alert">
                {{ nameValidationError }}
              </p>
            </form>

            <div v-else class="profile-identity__name-row">
              <strong class="profile-identity__name">{{ resolvedDisplayName }}</strong>
              <button
                type="button"
                class="profile-btn"
                :disabled="isLoading || isUpdatingProfile"
                @click="startEditingName"
              >
                {{ t('profile.editName') }}
              </button>
            </div>

            <p class="profile-identity__hint">
              {{ t('profile.displayNameHint', { characterName }) }}
            </p>
          </div>
        </div>

        <dl class="profile-meta-list">
          <div class="profile-meta-list__row">
            <dt>{{ t('profile.accountStatusLabel') }}</dt>
            <dd>{{ t('profile.guestSessionStatus') }}</dd>
          </div>
          <div class="profile-meta-list__row">
            <dt>{{ t('profile.sessionIdLabel') }}</dt>
            <dd class="profile-meta-list__mono" :title="profile?.sessionId ?? sessionId">
              {{ shortSessionId }}
            </dd>
          </div>
        </dl>

        <p class="profile-card__footnote">{{ t('profile.sessionDevNote') }}</p>
      </section>

      <!-- Section 2: Active Subscription -->
      <section class="profile-card">
        <header class="profile-card__header">
          <h4 class="profile-card__section-title">{{ t('profile.sections.subscription') }}</h4>
          <span class="profile-card__status-tag">{{ t('profile.devPlanBadge') }}</span>
        </header>

        <div v-if="entitlements" class="profile-sub-summary">
          <div class="profile-sub-summary__top">
            <strong class="profile-sub-summary__plan">{{ activePlanName }}</strong>
            <span class="profile-sub-summary__remaining">
              {{
                t('navigation.quotaTooltip.remaining', {
                  percent: entitlements.remainingPercentage,
                })
              }}
            </span>
          </div>

          <div
            class="profile-progress"
            role="progressbar"
            :aria-valuenow="entitlements.usagePercentage"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="profile-progress__fill"
              :class="{
                'profile-progress__fill--warn':
                  entitlements.usagePercentage >= 80 && !entitlements.isQuotaExceeded,
                'profile-progress__fill--exceeded': entitlements.isQuotaExceeded,
              }"
              :style="{ width: usageBarWidth }"
            />
          </div>

          <p
            v-if="entitlements.isQuotaExceeded"
            class="profile-card__alert"
            role="alert"
          >
            {{ t('profile.quotaExhaustedBanner', { plan: activePlanName }) }}
          </p>

          <dl class="profile-meta-list">
            <div class="profile-meta-list__row">
              <dt>{{ t('profile.currentQuota') }}</dt>
              <dd>{{ t('profile.tokensCount', { count: n(entitlements.tokenQuota, 'integer') }) }}</dd>
            </div>
            <div class="profile-meta-list__row">
              <dt>{{ t('profile.remainingQuota') }}</dt>
              <dd>
                {{ t('profile.tokensCount', { count: n(entitlements.remainingTokens, 'integer') }) }}
              </dd>
            </div>
            <div class="profile-meta-list__row">
              <dt>{{ t('profile.maxMessageLength') }}</dt>
              <dd>
                {{ t('profile.charsCount', { count: n(entitlements.maxMessageLength, 'integer') }) }}
              </dd>
            </div>
          </dl>

          <ul v-if="activePlanDef && activePlanId" class="profile-plan-features">
            <li
              v-for="(_feature, idx) in activePlanDef.features"
              :key="`active-f-${idx}`"
              class="profile-plan-features__item"
            >
              {{ t(`settings.subscription.plans.${activePlanId}.features.${idx}`) }}
            </li>
          </ul>
        </div>
      </section>

      <!-- Section 3: Session Token Usage -->
      <section class="profile-card">
        <header class="profile-card__header">
          <h4 class="profile-card__section-title">{{ t('profile.sections.usage') }}</h4>
          <button
            type="button"
            class="profile-btn"
            :disabled="isLoading"
            @click="emit('refresh')"
          >
            {{ isLoading ? t('common.refreshing') : t('common.refresh') }}
          </button>
        </header>

        <div v-if="entitlements && usage" class="profile-usage-grid">
          <div class="profile-metric">
            <span class="profile-metric__label">{{ t('profile.usageTotal') }}</span>
            <strong class="profile-metric__value">{{ n(usage.totalTokens, 'integer') }}</strong>
          </div>
          <div class="profile-metric">
            <span class="profile-metric__label">{{ t('profile.usageRemaining') }}</span>
            <strong class="profile-metric__value">
              {{ n(entitlements.remainingTokens, 'integer') }}
            </strong>
          </div>
          <div class="profile-metric">
            <span class="profile-metric__label">{{ t('profile.usageInput') }}</span>
            <strong class="profile-metric__value">{{ n(usage.inputTokens, 'integer') }}</strong>
          </div>
          <div class="profile-metric">
            <span class="profile-metric__label">{{ t('profile.usageOutput') }}</span>
            <strong class="profile-metric__value">{{ n(usage.outputTokens, 'integer') }}</strong>
          </div>
        </div>

        <dl v-if="entitlements && usage" class="profile-meta-list">
          <div class="profile-meta-list__row">
            <dt>{{ t('profile.usagePercent') }}</dt>
            <dd>{{ entitlements.usagePercentage }}%</dd>
          </div>
          <div class="profile-meta-list__row">
            <dt>{{ t('profile.usageSourceLabel') }}</dt>
            <dd>{{ t(`profile.usageSources.${usageSourceKey}`) }}</dd>
          </div>
        </dl>

        <p v-if="showEstimatedNote" class="profile-card__footnote">
          {{ t('profile.estimatedTransparencyNote') }}
        </p>
      </section>

      <!-- Section 4: Plan Management -->
      <section class="profile-card">
        <header class="profile-card__header">
          <h4 class="profile-card__section-title">{{ t('profile.sections.planManagement') }}</h4>
        </header>

        <SubscriptionPlans
          :current-plan="activePlanId"
          :plans="availablePlans"
          :consumed-tokens="entitlements?.consumedTokens ?? 0"
          :is-updating="isUpdatingPlan"
          :error-message="mutationError"
          @select-plan="emit('select-plan', $event)"
        />
      </section>
    </template>
  </div>
</template>

<style scoped lang="scss">
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.profile-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.profile-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border-radius: $radius-md;
  background-color: var(--control-subtle-bg);
  border: 1px solid $color-border-subtle;

  &--error {
    border-color: rgba(240, 142, 154, 0.4);
  }

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  &__section-title {
    font-size: $font-size-xs;
    font-weight: 600;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: $color-text-secondary;
  }

  &__title {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__text {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }

  &__detail {
    font-size: 0.72rem;
    color: #f08e9a;
  }

  &__status-tag {
    font-size: 0.6875rem;
    color: $color-text-muted;
  }

  &__footnote {
    font-size: 0.72rem;
    line-height: 1.42;
    color: $color-text-muted;
  }

  &__alert {
    padding: 9px 11px;
    border-radius: 8px;
    border: 1px solid rgba(240, 142, 154, 0.35);
    background-color: rgba(240, 142, 154, 0.08);
    color: #f08e9a;
    font-size: $font-size-xs;
    line-height: 1.4;
  }
}

.profile-identity {
  display: flex;
  align-items: flex-start;
  gap: 12px;

  &__avatar {
    width: 42px;
    height: 42px;
    border-radius: $radius-pill;
    border: 1px solid $color-border-hover;
    background-color: var(--control-subtle-hover);
    color: $color-accent-text;
    font-size: 1rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  &__content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  &__name-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  &__name {
    font-size: $font-size-md;
    font-weight: 600;
    color: $color-text-primary;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__edit-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  &__input {
    width: 100%;
    height: 36px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid $color-border-focus;
    background-color: $color-bg-elevated;
    color: $color-text-primary;
    font-size: $font-size-sm;
    outline: none;
  }

  &__edit-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  &__error {
    font-size: 0.72rem;
    color: #f08e9a;
  }

  &__hint {
    font-size: 0.72rem;
    line-height: 1.4;
    color: $color-text-muted;
  }
}

.profile-meta-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid $color-border-subtle;
  font-size: $font-size-xs;
  font-variant-numeric: tabular-nums;

  &__row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;

    dt {
      color: $color-text-muted;
    }

    dd {
      color: $color-text-primary;
      font-weight: 500;
      text-align: right;
    }
  }

  &__mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.7rem;
    color: $color-text-secondary;
  }
}

.profile-sub-summary {
  display: flex;
  flex-direction: column;
  gap: 10px;

  &__top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  &__plan {
    font-size: 1.15rem;
    font-weight: 700;
    color: $color-text-primary;
  }

  &__remaining {
    font-size: $font-size-xs;
    font-weight: 600;
    color: $color-accent-text;
    font-variant-numeric: tabular-nums;
  }
}

.profile-progress {
  width: 100%;
  height: 7px;
  border-radius: $radius-pill;
  background-color: var(--control-subtle-hover);
  overflow: hidden;

  &__fill {
    height: 100%;
    border-radius: $radius-pill;
    background-color: $color-accent-surface;
    transition: width 260ms $ease-out-expo;

    &--warn {
      background-color: #f09c67;
    }

    &--exceeded {
      background-color: #f08e9a;
    }
  }
}

.profile-plan-features {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 6px;
  border-top: 1px solid $color-border-subtle;

  &__item {
    font-size: 0.72rem;
    line-height: 1.4;
    color: $color-text-secondary;

    &::before {
      content: '· ';
      color: $color-accent-text;
      font-weight: 700;
    }
  }
}

.profile-usage-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.profile-metric {
  padding: 10px;
  border-radius: 10px;
  border: 1px solid $color-border-subtle;
  background-color: $color-bg-elevated;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-variant-numeric: tabular-nums;

  &__label {
    font-size: 0.6875rem;
    color: $color-text-muted;
  }

  &__value {
    font-size: 0.95rem;
    font-weight: 600;
    color: $color-text-primary;
  }
}

.profile-btn {
  height: 30px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-primary;
  font-size: $font-size-xs;
  font-weight: 500;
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
    opacity: 0.55;
    cursor: default;
  }

  &--primary {
    border-color: transparent;
    background-color: $color-accent-surface;
    color: $color-accent-ink;

    &:hover:not(:disabled) {
      background-color: $color-accent-surface-hover;
      border-color: transparent;
    }
  }
}
</style>
