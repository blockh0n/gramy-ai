<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { SUBSCRIPTION_PLANS } from '@/data/subscriptionPlans';
import type { SubscriptionPlan, SubscriptionPlanId } from '@/types/settings';

interface Props {
  currentPlan: SubscriptionPlanId | null;
  plans?: readonly SubscriptionPlan[];
  consumedTokens?: number;
  isUpdating?: boolean;
  errorMessage?: string | null;
  hideSummary?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  plans: () => SUBSCRIPTION_PLANS,
  consumedTokens: 0,
  isUpdating: false,
  errorMessage: null,
  hideSummary: false,
});

const emit = defineEmits<{
  (e: 'select-plan', planId: SubscriptionPlanId): void;
}>();

const { t, n } = useI18n();

const catalogPlans = computed<readonly SubscriptionPlan[]>(() =>
  props.plans.length > 0 ? props.plans : SUBSCRIPTION_PLANS,
);

const activePlan = computed<SubscriptionPlan | null>(() => {
  if (!props.currentPlan) {
    return null;
  }
  return catalogPlans.value.find((p) => p.id === props.currentPlan) ?? null;
});

function getPlanName(planId: SubscriptionPlanId): string {
  return t(`settings.subscription.plans.${planId}.name`);
}

function getActionLabel(plan: SubscriptionPlan): string {
  if (plan.id === props.currentPlan) {
    return t('settings.subscription.currentPlan');
  }
  if (props.isUpdating) {
    return t('settings.subscription.switching');
  }
  return t('settings.subscription.switchToPlan', { plan: getPlanName(plan.id) });
}

function wouldExceedPlanQuota(plan: SubscriptionPlan): boolean {
  return plan.id !== props.currentPlan && props.consumedTokens > plan.tokenQuota;
}
</script>

<template>
  <div class="subscription-view">
    <div v-if="!hideSummary" class="subscription-view__summary">
      <div class="subscription-view__active-line">
        <span class="subscription-view__active-label">
          {{ t('settings.subscription.activePlan') }}
        </span>
        <span class="subscription-view__sep" aria-hidden="true">·</span>
        <strong class="subscription-view__active-name">
          {{ activePlan ? getPlanName(activePlan.id) : t('common.unavailable') }}
        </strong>
        <span class="subscription-view__dev-tag">
          {{ t('settings.subscription.developmentBadge') }}
        </span>
      </div>
      <p class="subscription-view__note">
        {{ t('settings.subscription.demoNote') }}
      </p>
    </div>

    <p v-if="errorMessage" class="subscription-view__error" role="alert">
      {{ errorMessage }}
    </p>

    <div class="plans-grid">
      <article
        v-for="plan in catalogPlans"
        :key="plan.id"
        class="plan-card"
        :class="{
          'plan-card--featured': plan.highlight,
          'plan-card--current': plan.id === currentPlan,
        }"
      >
        <div class="plan-card__top">
          <div class="plan-card__title-row">
            <h4 class="plan-card__name">{{ getPlanName(plan.id) }}</h4>
            <span
              v-if="plan.id === currentPlan"
              class="plan-card__meta plan-card__meta--active"
            >
              {{ t('common.active') }}
            </span>
            <span v-else-if="plan.highlight" class="plan-card__meta">
              {{ t('settings.subscription.recommended') }}
            </span>
          </div>

          <div class="plan-card__limits">
            <span class="plan-card__multiplier">
              {{ t('settings.subscription.multiplierLabel', { multiplier: plan.multiplier }) }}
            </span>
            <span class="plan-card__limit-line">
              {{
                t('settings.subscription.tokenQuotaLine', {
                  tokens: n(plan.tokenQuota, 'integer'),
                })
              }}
            </span>
            <span class="plan-card__limit-line">
              {{
                t('settings.subscription.maxMessageLine', {
                  chars: n(plan.maxMessageLength, 'integer'),
                })
              }}
            </span>
          </div>

          <p class="plan-card__tagline">
            {{ t(`settings.subscription.plans.${plan.id}.tagline`) }}
          </p>
        </div>

        <ul class="plan-card__features">
          <li
            v-for="(_feature, featureIdx) in plan.features"
            :key="`${plan.id}-f-${featureIdx}`"
            class="plan-card__feature"
          >
            <svg
              class="plan-card__check"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
            <span>{{ t(`settings.subscription.plans.${plan.id}.features.${featureIdx}`) }}</span>
          </li>
        </ul>

        <p v-if="wouldExceedPlanQuota(plan)" class="plan-card__warning">
          {{
            t('settings.subscription.overQuotaWarning', {
              used: n(consumedTokens, 'integer'),
              quota: n(plan.tokenQuota, 'integer'),
            })
          }}
        </p>

        <button
          type="button"
          class="plan-card__cta"
          :class="{
            'plan-card__cta--primary': plan.highlight && plan.id !== currentPlan,
            'plan-card__cta--current': plan.id === currentPlan,
          }"
          :disabled="plan.id === currentPlan || isUpdating"
          @click="emit('select-plan', plan.id)"
        >
          {{ getActionLabel(plan) }}
        </button>
      </article>
    </div>
  </div>
</template>

<style scoped lang="scss">
.subscription-view {
  display: flex;
  flex-direction: column;
  gap: 16px;

  &__summary {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding-bottom: 14px;
    border-bottom: 1px solid $color-border-subtle;
  }

  &__active-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    font-size: $font-size-sm;
  }

  &__active-label {
    color: $color-text-secondary;
  }

  &__sep {
    color: $color-text-muted;
  }

  &__active-name {
    color: $color-accent-text;
    font-weight: 600;
  }

  &__dev-tag {
    margin-left: auto;
    font-size: 0.675rem;
    font-weight: 500;
    color: $color-text-muted;
  }

  &__note {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-muted;
  }

  &__error {
    padding: 9px 12px;
    border-radius: $radius-sm;
    border: 1px solid rgba(240, 142, 154, 0.35);
    background-color: rgba(240, 142, 154, 0.08);
    color: #f08e9a;
    font-size: $font-size-xs;
    line-height: 1.4;
  }
}

.plans-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}

.plan-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  padding: 15px;
  border-radius: $radius-md;
  background-color: var(--control-subtle-bg);
  border: 1px solid $color-border-subtle;
  transition:
    border-color $duration-fast $ease-out-expo,
    background-color $duration-fast $ease-out-expo;

  &--featured {
    background: linear-gradient(
      180deg,
      rgba($color-lavender-300, 0.1) 0%,
      var(--control-subtle-bg) 100%
    );
    border-color: rgba($color-lavender-300, 0.3);
  }

  &--current {
    border-color: $color-border-focus;
  }

  &__top {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  &__title-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  &__name {
    font-size: $font-size-md;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__meta {
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: $color-text-muted;

    &--active {
      color: $color-accent-text;
    }
  }

  &__limits {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-variant-numeric: tabular-nums;
  }

  &__multiplier {
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: $color-text-primary;
  }

  &__limit-line {
    font-size: $font-size-xs;
    color: $color-text-secondary;
  }

  &__tagline {
    font-size: $font-size-xs;
    line-height: 1.42;
    color: $color-text-muted;
  }

  &__features {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 7px;
    flex: 1;
  }

  &__feature {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    font-size: $font-size-xs;
    line-height: 1.4;
    color: $color-text-secondary;
  }

  &__check {
    flex-shrink: 0;
    margin-top: 2px;
    color: $color-accent-text;
  }

  &__warning {
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid rgba(240, 156, 103, 0.32);
    background-color: rgba(240, 156, 103, 0.08);
    color: #f0b78a;
    font-size: 0.7rem;
    line-height: 1.4;
  }

  &__cta {
    width: 100%;
    min-height: 38px;
    padding: 0 12px;
    border-radius: $radius-sm;
    border: 1px solid $color-border-hover;
    background-color: var(--control-subtle-bg);
    color: $color-text-primary;
    font-size: $font-size-xs;
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo;

    &:hover:not(:disabled) {
      background-color: var(--control-subtle-hover);
      border-color: $color-border-focus;
    }

    &:focus-visible {
      @include focus-ring;
    }

    &:disabled {
      opacity: 0.65;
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

    &--current {
      border-color: $color-border-subtle;
      background-color: transparent;
      color: $color-text-muted;
      opacity: 1;
      cursor: default;
    }
  }
}
</style>
