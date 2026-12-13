<script setup lang="ts">
import { useI18n } from 'vue-i18n';

interface Props {
  isOpen: boolean;
  isMobile: boolean;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const { t } = useI18n();

let touchStartX: number | null = null;
let touchStartY: number | null = null;

function handleTouchStart(event: TouchEvent): void {
  if (!props.isMobile || !props.isOpen || event.touches.length !== 1) {
    return;
  }
  touchStartX = event.touches[0].clientX;
  touchStartY = event.touches[0].clientY;
}

function handleTouchEnd(event: TouchEvent): void {
  if (!props.isMobile || !props.isOpen || touchStartX === null || touchStartY === null) {
    return;
  }
  const host = event.currentTarget as HTMLElement | null;
  if (host?.querySelector('[data-layer-swiping="true"]')) {
    touchStartX = null;
    touchStartY = null;
    return;
  }
  const touch = event.changedTouches[0];
  const dx = touch.clientX - touchStartX;
  const dy = Math.abs(touch.clientY - touchStartY);
  touchStartX = null;
  touchStartY = null;

  if (dx <= -64 && dy < 48) {
    emit('close');
  }
}
</script>

<template>
  <aside
    id="app-sidebar-region"
    class="sidebar-region"
    :class="{
      'sidebar-region--open': isOpen,
      'sidebar-region--mobile': isMobile,
    }"
    role="complementary"
    :aria-label="t('navigation.sidebar')"
    :aria-hidden="!isOpen"
    :inert="!isOpen ? true : undefined"
    @touchstart.passive="handleTouchStart"
    @touchend.passive="handleTouchEnd"
  >
    <div class="sidebar-region__surface">
      <div v-if="$slots.header" class="sidebar-region__header">
        <slot name="header" />
      </div>

      <div class="sidebar-region__content">
        <slot />
      </div>

      <div v-if="$slots.footer" class="sidebar-region__footer">
        <slot name="footer" />
      </div>
    </div>
  </aside>
</template>

<style scoped lang="scss">
.sidebar-region {
  position: relative;
  z-index: 20;
  flex: 0 0 var(--layout-sidebar-width);
  width: var(--layout-sidebar-width);
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  margin-left: calc(var(--layout-sidebar-width) * -1);
  visibility: hidden;
  pointer-events: none;
  will-change: margin-left;
  transition:
    margin-left var(--layout-transition-duration) var(--layout-transition-easing),
    visibility 0s linear var(--layout-transition-duration);

  &--open {
    margin-left: 0;
    visibility: visible;
    pointer-events: auto;
    transition:
      margin-left var(--layout-transition-duration) var(--layout-transition-easing),
      visibility 0s linear 0s;
  }

  &__surface {
    width: var(--layout-sidebar-width);
    height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding-top: env(safe-area-inset-top, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
    padding-left: env(safe-area-inset-left, 0px);
    background: linear-gradient(180deg, $glass-highlight 0%, $glass-bg 100%);
    border-right: 1px solid $color-border-subtle;
    box-shadow: 1px 0 28px $glass-shadow;
    backdrop-filter: blur($glass-backdrop-blur) saturate(135%);
    -webkit-backdrop-filter: blur($glass-backdrop-blur) saturate(135%);
    color: $color-text-primary;
    touch-action: pan-y;
  }

  &--mobile &__surface {
    background: linear-gradient(180deg, $glass-highlight 0%, $glass-bg-elevated 100%);
    border-right-color: $glass-border;
  }

  &__header,
  &__footer {
    flex-shrink: 0;
  }

  &__content {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
}
</style>
