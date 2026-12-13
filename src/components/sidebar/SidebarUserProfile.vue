<script setup lang="ts">
import { useI18n } from 'vue-i18n';

interface Props {
  planName: string;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'open-profile'): void;
}>();

const { t } = useI18n();
</script>

<template>
  <footer class="sidebar-user-profile" :aria-label="t('navigation.workspaceProfile')">
    <button
      type="button"
      class="sidebar-user-profile__trigger"
      :aria-label="t('navigation.openSubscriptionSettings')"
      @click="emit('open-profile')"
    >
      <span class="sidebar-user-profile__avatar" aria-hidden="true">
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.85"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </svg>
      </span>

      <span class="sidebar-user-profile__meta">
        <span class="sidebar-user-profile__label">{{ t('navigation.localSession') }}</span>
        <span class="sidebar-user-profile__plan">
          {{ t('navigation.planBadge', { plan: planName }) }}
        </span>
      </span>

      <svg
        class="sidebar-user-profile__chevron"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.85"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="m9 18 6-6-6-6" />
      </svg>
    </button>
  </footer>
</template>

<style scoped lang="scss">
.sidebar-user-profile {
  flex-shrink: 0;
  padding: 10px 14px;
  border-top: 1px solid $color-border-subtle;

  &__trigger {
    width: 100%;
    padding: 8px 10px;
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
    color: $color-text-secondary;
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

  &__chevron {
    flex-shrink: 0;
    color: $color-text-muted;
  }
}
</style>
