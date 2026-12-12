<script setup lang="ts">
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';

const { layout, conversations, character, intelligence } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });
</script>

<template>
  <section class="sidebar-playground-route" aria-label="Developer playground">
    <header class="sidebar-playground-route__header">
      <button
        type="button"
        class="sidebar-playground-route__icon-btn"
        aria-label="Back to navigation"
        title="Back to navigation"
        @click="sidebarState.navigateBack()"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>

      <h2 class="sidebar-playground-route__title">Developer Playground</h2>

      <button
        type="button"
        class="sidebar-playground-route__icon-btn"
        aria-label="Close sidebar"
        title="Close sidebar"
        @click="layout.closeSidebar()"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
    </header>

    <div class="sidebar-playground-route__body">
      <dl class="sidebar-playground-route__stats">
        <div class="sidebar-playground-route__stat">
          <dt>Character state</dt>
          <dd>{{ character.state.value }}</dd>
        </div>
        <div class="sidebar-playground-route__stat">
          <dt>Character mood</dt>
          <dd>{{ character.mood.value }}</dd>
        </div>
        <div class="sidebar-playground-route__stat">
          <dt>AI provider</dt>
          <dd>{{ intelligence.diagnostics.value.activeProvider }}</dd>
        </div>
        <div class="sidebar-playground-route__stat">
          <dt>Provider mode</dt>
          <dd>{{ intelligence.providerMode.value }}</dd>
        </div>
      </dl>

      <p class="sidebar-playground-route__note">
        Interactive playground diagnostics stay anchored in the Primary companion view until Stage 4 route migration.
      </p>
    </div>
  </section>
</template>

<style scoped lang="scss">
.sidebar-playground-route {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;

  &__header {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 16px 14px 12px 12px;
    border-bottom: 1px solid $color-border-subtle;
  }

  &__title {
    flex: 1;
    min-width: 0;
    font-size: $font-size-sm;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: $color-text-primary;
  }

  &__icon-btn {
    width: 34px;
    height: 34px;
    border-radius: 9px;
    border: 1px solid transparent;
    background: transparent;
    color: $color-text-secondary;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo;

    @include mobile-only {
      width: 40px;
      height: 40px;
    }

    &:hover {
      background-color: var(--control-subtle-hover);
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  &__stats {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border-radius: 12px;
    border: 1px solid $color-border-subtle;
    background-color: var(--control-subtle-bg);
  }

  &__stat {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    font-size: $font-size-xs;

    dt {
      color: $color-text-muted;
    }

    dd {
      font-weight: 500;
      color: $color-text-primary;
      text-transform: capitalize;
    }
  }

  &__note {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }
}
</style>
