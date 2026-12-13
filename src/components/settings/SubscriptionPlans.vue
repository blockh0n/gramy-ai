<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { SUBSCRIPTION_PLANS } from '@/data/subscriptionPlans';
import type { SubscriptionPlan, SubscriptionPlanId } from '@/types/settings';

interface Props {
  currentPlan: SubscriptionPlanId;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'select-plan', planId: SubscriptionPlanId): void;
}>();

const { t } = useI18n();

const activePlan = computed(
  () => SUBSCRIPTION_PLANS.find((p) => p.id === props.currentPlan) ?? SUBSCRIPTION_PLANS[0],
);

function getPlanName(planId: SubscriptionPlanId): string {
  return t(`settings.subscription.plans.${planId}.name`);
}

function getActionLabel(plan: SubscriptionPlan): string {
  if (plan.id === props.currentPlan) {
    return t('settings.subscription.currentPlan');
  }
  if (plan.id === 'free') {
    return t('settings.subscription.switchToFree');
  }
  return t('settings.subscription.upgradeTo', { plan: getPlanName(plan.id) });
}
</script>

<template>
  <div class="subscription-view">
    <div class="subscription-view__summary">
      <div class="subscription-view__active-line">
        <span class="subscription-view__active-label">
          {{ t('settings.subscription.activePlan') }}
        </span>
        <span class="subscription-view__sep" aria-hidden="true">·</span>
        <strong class="subscription-view__active-name">{{ getPlanName(activePlan.id) }}</strong>
      </div>
      <p class="subscription-view__note">
        {{ t('settings.subscription.demoNote') }}
      </p>
    </div>

    <div class="plans-grid">
      <article
        v-for="plan in SUBSCRIPTION_PLANS"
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
            <span
              v-else-if="plan.highlight"
              class="plan-card__meta"
            >
              {{ t('settings.subscription.recommended') }}
            </span>
          </div>

          <div class="plan-card__price-row">
            <span class="plan-card__price">
              {{ t(`settings.subscription.plans.${plan.id}.price`) }}
            </span>
            <span class="plan-card__period">{{ t('settings.subscription.perMonth') }}</span>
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

        <button
          type="button"
          class="plan-card__cta"
          :class="{
            'plan-card__cta--primary': plan.highlight && plan.id !== currentPlan,
            'plan-card__cta--current': plan.id === currentPlan,
          }"
          :disabled="plan.id === currentPlan"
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
  gap: 18px;

  &__summary {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-bottom: 14px;
    border-bottom: 1px solid $color-border-subtle;
  }

  &__active-line {
    display: flex;
    align-items: center;
    gap: 8px;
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

  &__note {
    font-size: $font-size-xs;
    color: $color-text-muted;
  }
}

.plans-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px;
}

.plan-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
  padding: 16px;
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

  &__price-row {
    display: flex;
    align-items: baseline;
    gap: 4px;
  }

  &__price {
    font-size: 1.5rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: $color-text-primary;
    font-variant-numeric: tabular-nums;
  }

  &__period {
    font-size: $font-size-xs;
    color: $color-text-muted;
  }

  &__tagline {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }

  &__features {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex: 1;
  }

  &__feature {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: $font-size-xs;
    line-height: 1.42;
    color: $color-text-secondary;
  }

  &__check {
    flex-shrink: 0;
    margin-top: 2px;
    color: $color-accent-text;
  }

  &__cta {
    width: 100%;
    min-height: 40px;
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
      cursor: default;
    }
  }
}
</style>
