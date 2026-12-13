<script setup lang="ts">
import { useI18n } from 'vue-i18n';

interface Props {
  sidebarOpen: boolean;
  isMobile: boolean;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'peek-close'): void;
}>();

const { t } = useI18n();
</script>

<template>
  <div
    class="primary-region"
    :class="{
      'primary-region--sidebar-open': sidebarOpen,
      'primary-region--mobile': isMobile,
    }"
  >
    <div
      class="primary-region__viewport"
      :inert="isMobile && sidebarOpen ? true : undefined"
    >
      <slot />
    </div>

    <button
      v-if="isMobile && sidebarOpen"
      type="button"
      class="primary-region__peek-dismiss"
      :aria-label="t('navigation.returnToCompanion')"
      @click="emit('peek-close')"
    />
  </div>
</template>

<style scoped lang="scss">
.primary-region {
  position: relative;
  flex: 1 1 0%;
  min-width: 0;
  height: 100%;
  overflow: hidden;

  &__viewport {
    position: relative;
    width: 100%;
    height: 100%;
    min-width: 0;
  }

  // Keep Primary's internal rendering dimensions stable on mobile so pushing 95vw right
  // clips cleanly to a 5% continuation strip without squishing the character scene.
  &--mobile &__viewport {
    width: 100vw;
    min-width: 100vw;
  }

  &__peek-dismiss {
    position: absolute;
    inset: 0;
    z-index: 60;
    border: none;
    background: transparent;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;

    &:focus-visible {
      @include focus-ring;
    }
  }
}
</style>
