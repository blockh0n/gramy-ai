<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { CharacterMoodMeta, CharacterStatusMeta } from '@/types/character';

interface Props {
  status: CharacterStatusMeta;
  mood: CharacterMoodMeta;
}

defineProps<Props>();

const { t } = useI18n();
</script>

<template>
  <div
    class="character-status"
    :class="[
      `character-status--state-${status.state}`,
      `character-status--mood-${mood.mood}`,
    ]"
    aria-live="polite"
  >
    <span class="character-status__state">{{ t(`character.states.${status.state}`) }}</span>
    <span class="character-status__sep" aria-hidden="true">·</span>
    <span class="character-status__mood">{{ t(`character.moods.${mood.mood}`) }}</span>
  </div>
</template>

<style scoped lang="scss">
.character-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: $font-size-xs;
  line-height: 1.2;
  letter-spacing: 0.015em;
  white-space: nowrap;
  user-select: none;

  &__state {
    font-weight: 500;
    color: $color-text-secondary;
    transition: color $duration-base $ease-out-expo;
  }

  &__sep {
    color: $color-text-muted;
  }

  &__mood {
    font-weight: 500;
    color: $color-text-muted;
    transition: color $duration-base $ease-out-expo;
  }

  &--state-speaking,
  &--state-listening,
  &--state-thinking,
  &--state-reacting {
    .character-status__state {
      color: $color-accent-text;
    }
  }

  &--mood-happy,
  &--mood-excited,
  &--mood-curious,
  &--mood-surprised {
    .character-status__mood {
      color: $color-text-primary;
    }
  }

  &--mood-shy,
  &--mood-confused,
  &--mood-uncomfortable,
  &--mood-upset {
    .character-status__mood {
      color: $color-text-secondary;
    }
  }

  &--mood-annoyed {
    .character-status__mood {
      color: $color-accent-text;
    }
  }
}
</style>
