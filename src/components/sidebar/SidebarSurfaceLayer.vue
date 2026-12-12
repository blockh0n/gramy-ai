<script setup lang="ts">
import { computed, provide, ref, watch } from 'vue';
import { RouterView, useRoute, viewDepthKey } from 'vue-router';
import { useLayerSwipeBack } from '@/composables/useLayerSwipeBack';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';

// SurfaceLayer always resolves child route depth 1 so nested Surface views mount
// in their own persistent overlay container above SecondaryLayer without remounting Settings Hub.
provide(viewDepthKey, 1);

const route = useRoute();
const { conversations, character } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

const surfaceLayerRef = ref<HTMLElement | null>(null);
const isSurfaceActive = computed(() => route.meta.layer === 'surface');
const surfaceTransitionName = ref<'layer-slide' | 'layer-swap'>('layer-slide');

watch(
  [isSurfaceActive, () => route.name],
  ([nextActive], [prevActive]) => {
    surfaceTransitionName.value = nextActive && prevActive ? 'layer-swap' : 'layer-slide';
  },
  { flush: 'sync' },
);

const swipeBack = useLayerSwipeBack({
  enabled: isSurfaceActive,
  containerRef: surfaceLayerRef,
  prefersReducedMotion: character.prefersReducedMotion,
  onCommit: () => sidebarState.navigateBack(),
});
</script>

<template>
  <div
    ref="surfaceLayerRef"
    class="surface-layer"
    :class="{ 'surface-layer--active': isSurfaceActive }"
    :data-layer-swiping="swipeBack.isDragging.value ? 'true' : undefined"
    :aria-hidden="!isSurfaceActive || undefined"
    :inert="!isSurfaceActive || undefined"
    @pointerdown="swipeBack.handlers.onPointerDown"
    @pointermove="swipeBack.handlers.onPointerMove"
    @pointerup="swipeBack.handlers.onPointerUp"
    @pointercancel="swipeBack.handlers.onPointerCancel"
  >
    <RouterView v-slot="{ Component, route: surfaceRoute }">
      <Transition
        :name="surfaceTransitionName"
        @before-enter="swipeBack.onBeforeEnter"
        @after-leave="swipeBack.onAfterLeave"
      >
        <div
          v-if="surfaceRoute.meta.layer === 'surface' && Component"
          :key="String(surfaceRoute.name ?? surfaceRoute.path)"
          class="surface-layer__panel"
          :class="{ 'layer-panel--dragging': swipeBack.isDragging.value }"
          :style="swipeBack.panelStyle.value"
        >
          <component :is="Component" />
        </div>
      </Transition>
    </RouterView>
  </div>
</template>

<style scoped lang="scss">
.surface-layer {
  position: absolute;
  inset: 0;
  z-index: 3;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  pointer-events: none;

  &--active {
    pointer-events: auto;
  }

  &__panel {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background-color: $color-bg-elevated;
    box-shadow: -10px 0 28px $glass-shadow;
    touch-action: pan-y;
    will-change: transform;
    transform: translate3d(var(--layer-drag-x, 0px), 0, 0);
    transition: transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
}

.layer-panel--dragging {
  transition: none !important;
  user-select: none;
  -webkit-user-select: none;
}

.layer-slide-enter-active,
.layer-slide-leave-active {
  transition: transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.layer-slide-leave-active {
  pointer-events: none;
}

.layer-slide-enter-from {
  transform: translate3d(100%, 0, 0);
}

.layer-slide-leave-to {
  transform: translate3d(100%, 0, 0);
}

.layer-swap-enter-active {
  z-index: 2;
  transition: transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.layer-swap-leave-active {
  z-index: 1;
  pointer-events: none;
  transition:
    transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.layer-swap-enter-from {
  transform: translate3d(100%, 0, 0);
}

.layer-swap-leave-to {
  opacity: 0.4;
  transform: translate3d(-12%, 0, 0);
}

@include reduced-motion {
  .surface-layer__panel {
    transition: none;
  }

  .layer-slide-enter-active,
  .layer-slide-leave-active,
  .layer-swap-enter-active,
  .layer-swap-leave-active {
    transition: opacity 120ms linear;
  }

  .layer-slide-enter-from,
  .layer-slide-leave-to,
  .layer-swap-enter-from,
  .layer-swap-leave-to {
    opacity: 0;
    transform: none;
  }
}
</style>
