<script setup lang="ts">
import type { ViewportMode } from '@/composables/useAppLayout';
import SidebarRegion from './SidebarRegion.vue';
import PrimaryRegion from './PrimaryRegion.vue';

interface Props {
  sidebarOpen: boolean;
  sidebarWidth: number;
  viewportMode: ViewportMode;
  isResizing?: boolean;
}

withDefaults(defineProps<Props>(), {
  isResizing: false,
});

const emit = defineEmits<{
  (e: 'close-sidebar'): void;
}>();
</script>

<template>
  <div
    class="app-layout"
    :class="[
      `app-layout--${viewportMode}`,
      {
        'app-layout--sidebar-open': sidebarOpen,
        'app-layout--resizing': isResizing,
      },
    ]"
    :style="{ '--layout-sidebar-width': `${sidebarWidth}px` }"
  >
    <SidebarRegion
      :is-open="sidebarOpen"
      :is-mobile="viewportMode === 'mobile'"
      @close="emit('close-sidebar')"
    >
      <template v-if="$slots['sidebar-header']" #header>
        <slot name="sidebar-header" />
      </template>

      <slot name="sidebar" />

      <template v-if="$slots['sidebar-footer']" #footer>
        <slot name="sidebar-footer" />
      </template>
    </SidebarRegion>

    <PrimaryRegion
      :sidebar-open="sidebarOpen"
      :is-mobile="viewportMode === 'mobile'"
      @peek-close="emit('close-sidebar')"
    >
      <slot name="primary" />
    </PrimaryRegion>
  </div>
</template>

<style scoped lang="scss">
.app-layout {
  --layout-sidebar-width: min(440px, 90vw);
  --layout-transition-duration: 320ms;
  --layout-transition-easing: #{$ease-out-expo};

  position: relative;
  display: flex;
  flex-direction: row;
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  background:
    radial-gradient(
      62% 54% at 50% 47%,
      var(--stage-radial-inner) 0%,
      var(--stage-radial-mid) 45%,
      transparent 76%
    ),
    $color-bg-base;
  transition: background-color $duration-base $ease-out-expo;

  @media (max-width: 600px) {
    --layout-sidebar-width: 95vw;
  }

  &--resizing {
    --layout-transition-duration: 0ms;
  }

  @include reduced-motion {
    --layout-transition-duration: 0ms;
  }
}
</style>
