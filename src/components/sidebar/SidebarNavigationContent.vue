<template>
  <section class="sidebar-navigation-content" aria-label="Navigation content">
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
