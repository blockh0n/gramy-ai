<script setup lang="ts">
import { useI18n } from 'vue-i18n';

const { t } = useI18n();
</script>

<template>
  <section class="sidebar-navigation-content" :aria-label="t('navigation.navigationContent')">
    <slot />
  </section>
</template>

<style scoped lang="scss">
.sidebar-navigation-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
</style>
