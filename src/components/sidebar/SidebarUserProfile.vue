<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

interface Props {
  displayName?: string;
  planName: string | null;
  remainingTokens: number;
  tokenQuota: number;
  consumedTokens: number;
  remainingPercentage: number;
  isQuotaExceeded?: boolean;
  isLoading?: boolean;
  isUnavailable?: boolean;
  includesEstimatedUsage?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  displayName: 'Guest',
  isQuotaExceeded: false,
  isLoading: false,
  isUnavailable: false,
  includesEstimatedUsage: false,
});

const emit = defineEmits<{
  (e: 'open-profile'): void;
}>();

const { t, n } = useI18n();

const isPopoverPinned = ref(false);
const isPopoverHovered = ref(false);
const quotaWrapperRef = ref<HTMLElement | null>(null);

const isPopoverVisible = computed(() => isPopoverPinned.value || isPopoverHovered.value);

const clampedRemainingPct = computed(() =>
  Math.max(0, Math.min(100, Math.round(props.remainingPercentage))),
);

const RING_RADIUS = 10;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const ringDashOffset = computed(() => {
  if (props.isUnavailable) {
    return RING_CIRCUMFERENCE;
  }
  const ratio = clampedRemainingPct.value / 100;
  return RING_CIRCUMFERENCE * (1 - ratio);
});

const ringToneClass = computed(() => {
  if (props.isUnavailable) {
    return 'sidebar-user-profile__ring-progress--muted';
  }
  if (props.isQuotaExceeded || clampedRemainingPct.value <= 0) {
    return 'sidebar-user-profile__ring-progress--depleted';
  }
  if (clampedRemainingPct.value <= 15) {
    return 'sidebar-user-profile__ring-progress--low';
  }
  if (clampedRemainingPct.value <= 40) {
    return 'sidebar-user-profile__ring-progress--medium';
  }
  return 'sidebar-user-profile__ring-progress--healthy';
});

const avatarInitial = computed(() => {
  const trimmed = props.displayName.trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : 'G';
});

const resolvedPlanLabel = computed(() => {
  if (props.planName) {
    return props.planName;
  }
  if (props.isLoading) {
    return t('common.loading');
  }
  return t('common.unavailable');
});

function togglePopover(): void {
  isPopoverPinned.value = !isPopoverPinned.value;
}

function closePopover(): void {
  isPopoverPinned.value = false;
  isPopoverHovered.value = false;
}

function handleDocumentClick(event: MouseEvent): void {
  if (!isPopoverPinned.value) {
    return;
  }
  const target = event.target as Node | null;
  if (quotaWrapperRef.value && target && !quotaWrapperRef.value.contains(target)) {
    isPopoverPinned.value = false;
  }
}

function handleKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && isPopoverVisible.value) {
    closePopover();
  }
}

onMounted(() => {
  document.addEventListener('click', handleDocumentClick);
  window.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  document.removeEventListener('click', handleDocumentClick);
  window.removeEventListener('keydown', handleKeyDown);
});
</script>

<template>
  <footer class="sidebar-user-profile" :aria-label="t('navigation.workspaceProfile')">
    <div class="sidebar-user-profile__row">
      <button
        type="button"
        class="sidebar-user-profile__trigger"
        :aria-label="t('navigation.openProfile')"
        @click="emit('open-profile')"
      >
        <span class="sidebar-user-profile__avatar" aria-hidden="true">
          {{ avatarInitial }}
        </span>

        <span class="sidebar-user-profile__meta">
          <span class="sidebar-user-profile__label">{{ displayName }}</span>
          <span class="sidebar-user-profile__plan">
            {{
              planName
                ? t('navigation.planBadge', { plan: planName })
                : resolvedPlanLabel
            }}
          </span>
        </span>
      </button>

      <div
        ref="quotaWrapperRef"
        class="sidebar-user-profile__quota"
        @mouseenter="isPopoverHovered = true"
        @mouseleave="isPopoverHovered = false"
      >
        <button
          type="button"
          class="sidebar-user-profile__ring-btn"
          :aria-label="t('navigation.quotaIndicatorAria', { percent: clampedRemainingPct })"
          :aria-expanded="isPopoverVisible"
          aria-haspopup="dialog"
          @click.stop="togglePopover"
          @focus="isPopoverHovered = true"
          @blur="isPopoverHovered = false"
        >
          <svg
            class="sidebar-user-profile__ring"
            width="26"
            height="26"
            viewBox="0 0 26 26"
            aria-hidden="true"
          >
            <circle
              class="sidebar-user-profile__ring-track"
              cx="13"
              cy="13"
              :r="RING_RADIUS"
              fill="none"
              stroke-width="2.5"
            />
            <circle
              class="sidebar-user-profile__ring-progress"
              :class="ringToneClass"
              cx="13"
              cy="13"
              :r="RING_RADIUS"
              fill="none"
              stroke-width="2.5"
              stroke-linecap="round"
              :stroke-dasharray="RING_CIRCUMFERENCE"
              :stroke-dashoffset="ringDashOffset"
              transform="rotate(-90 13 13)"
            />
          </svg>
        </button>

        <Transition name="quota-popover">
          <div
            v-if="isPopoverVisible"
            class="sidebar-user-profile__popover"
            role="dialog"
            :aria-label="t('navigation.quotaIndicatorAria', { percent: clampedRemainingPct })"
            @click.stop
          >
            <template v-if="isLoading && !planName">
              <p class="sidebar-user-profile__popover-muted">
                {{ t('navigation.quotaTooltip.loading') }}
              </p>
            </template>

            <template v-else-if="isUnavailable || !planName">
              <p class="sidebar-user-profile__popover-muted">
                {{ t('navigation.quotaTooltip.unavailable') }}
              </p>
            </template>

            <template v-else>
              <div class="sidebar-user-profile__popover-head">
                <strong class="sidebar-user-profile__popover-plan">
                  {{ t('navigation.quotaTooltip.planTitle', { plan: planName }) }}
                </strong>
                <span
                  v-if="isQuotaExceeded"
                  class="sidebar-user-profile__popover-status sidebar-user-profile__popover-status--exceeded"
                >
                  {{ t('navigation.quotaTooltip.exceeded') }}
                </span>
              </div>

              <p class="sidebar-user-profile__popover-primary">
                {{ t('navigation.quotaTooltip.remaining', { percent: clampedRemainingPct }) }}
              </p>

              <p class="sidebar-user-profile__popover-tokens">
                {{
                  t('navigation.quotaTooltip.tokens', {
                    remaining: n(remainingTokens, 'integer'),
                    total: n(tokenQuota, 'integer'),
                  })
                }}
              </p>

              <p class="sidebar-user-profile__popover-used">
                {{
                  t('navigation.quotaTooltip.used', {
                    used: n(consumedTokens, 'integer'),
                  })
                }}
              </p>

              <p v-if="includesEstimatedUsage" class="sidebar-user-profile__popover-est">
                {{ t('navigation.quotaTooltip.estimatedTag') }}
              </p>
            </template>
          </div>
        </Transition>
      </div>
    </div>
  </footer>
</template>

<style scoped lang="scss">
.sidebar-user-profile {
  position: relative;
  flex-shrink: 0;
  padding: 10px 14px;
  border-top: 1px solid $color-border-subtle;

  &__row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  &__trigger {
    flex: 1;
    min-width: 0;
    padding: 7px 9px;
    border-radius: 11px;
    border: 1px solid transparent;
    background: transparent;
    display: flex;
    align-items: center;
    gap: 10px;
    text-align: left;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-bg);
      border-color: $color-border-subtle;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__avatar {
    width: 32px;
    height: 32px;
    border-radius: $radius-pill;
    border: 1px solid $color-border-subtle;
    background-color: var(--control-subtle-bg);
    color: $color-accent-text;
    font-size: 0.78rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  &__meta {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  &__label {
    font-size: 0.8125rem;
    font-weight: 500;
    color: $color-text-primary;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__plan {
    font-size: 0.6875rem;
    color: $color-text-muted;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__quota {
    position: relative;
    flex-shrink: 0;
  }

  &__ring-btn {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    border: 1px solid transparent;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-bg);
      border-color: $color-border-subtle;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__ring {
    display: block;
  }

  &__ring-track {
    stroke: $color-border-subtle;
  }

  &__ring-progress {
    transition:
      stroke-dashoffset 280ms $ease-out-expo,
      stroke 220ms $ease-out-expo;

    &--healthy {
      stroke: $color-accent-text;
    }

    &--medium {
      stroke: #e7c675;
    }

    &--low {
      stroke: #f09c67;
    }

    &--depleted {
      stroke: #f08e9a;
    }

    &--muted {
      stroke: $color-text-muted;
    }
  }

  &__popover {
    position: absolute;
    right: 0;
    bottom: calc(100% + 8px);
    z-index: 40;
    width: 224px;
    padding: 12px 13px;
    @include liquid-glass-elevated(12px);
    display: flex;
    flex-direction: column;
    gap: 5px;
    text-align: left;
    font-variant-numeric: tabular-nums;
  }

  &__popover-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  &__popover-plan {
    font-size: 0.78rem;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__popover-status {
    font-size: 0.65rem;
    font-weight: 600;

    &--exceeded {
      color: #f08e9a;
    }
  }

  &__popover-primary {
    font-size: 0.75rem;
    font-weight: 500;
    color: $color-accent-text;
  }

  &__popover-tokens {
    font-size: 0.72rem;
    color: $color-text-secondary;
  }

  &__popover-used {
    font-size: 0.7rem;
    color: $color-text-muted;
  }

  &__popover-est {
    margin-top: 2px;
    padding-top: 5px;
    border-top: 1px solid $color-border-subtle;
    font-size: 0.66rem;
    color: $color-text-muted;
  }

  &__popover-muted {
    font-size: 0.72rem;
    color: $color-text-secondary;
  }
}

.quota-popover-enter-active,
.quota-popover-leave-active {
  transition:
    opacity 150ms $ease-out-expo,
    transform 150ms $ease-out-expo;
}

.quota-popover-enter-from,
.quota-popover-leave-to {
  opacity: 0;
  transform: translate3d(0, 4px, 0);
}

@include reduced-motion {
  .sidebar-user-profile__ring-progress {
    transition: none;
  }

  .quota-popover-enter-active,
  .quota-popover-leave-active {
    transition: opacity 100ms linear;
  }

  .quota-popover-enter-from,
  .quota-popover-leave-to {
    transform: none;
  }
}
</style>
