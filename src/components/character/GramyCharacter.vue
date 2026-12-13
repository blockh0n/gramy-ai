<script setup lang="ts">
import { computed, ref, type DeepReadonly, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type {
  CharacterMood,
  CharacterState,
  DragPhysicsState,
  MicroAnimationSignal,
  PointerSnapshot,
  ReactionVariant,
  SpeakingSignal,
} from '@/types/character';
import type { PersonalityTraits } from '@/types/companion';
import type { CharacterSize } from '@/types/settings';
import { getCharacterScaleFactor, normalizeCharacterSize } from '@/core/characterScale';
import {
  STATIC_CLOUD_PATH,
  useCharacterAnimation,
} from '@/composables/useCharacterAnimation';
import { useCharacterInteraction } from '@/composables/useCharacterInteraction';

interface Props {
  state: DeepReadonly<Ref<CharacterState>> | CharacterState;
  mood: DeepReadonly<Ref<CharacterMood>> | CharacterMood;
  personalityTraits?: DeepReadonly<Ref<PersonalityTraits>> | PersonalityTraits;
  characterName?: string;
  characterSize?: DeepReadonly<Ref<CharacterSize>> | CharacterSize;
  reactionVariant: DeepReadonly<Ref<ReactionVariant>> | ReactionVariant;
  reactionNonce: DeepReadonly<Ref<number>> | number;
  microSignal: DeepReadonly<Ref<MicroAnimationSignal>>;
  typingProgress: DeepReadonly<Ref<number>> | number;
  isDragging: DeepReadonly<Ref<boolean>> | boolean;
  avoidPointer?: DeepReadonly<Ref<boolean>> | boolean;
  thinkingBubblesVisible?: DeepReadonly<Ref<boolean>> | boolean;
  animationIntensity: Ref<number>;
  idleAnimationsEnabled: Ref<boolean>;
  interactionSensitivity: Ref<number>;
  prefersReducedMotion: Ref<boolean>;
  isDocumentHidden: Ref<boolean>;
  pointer: PointerSnapshot;
  dragPhysics: DragPhysicsState;
  speakingSignal: SpeakingSignal;
  dragDisabled?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  characterName: 'Gramy',
  characterSize: 'md',
  avoidPointer: false,
  thinkingBubblesVisible: false,
  dragDisabled: false,
});

const emit = defineEmits<{
  (e: 'interact'): void;
  (e: 'double-tap'): void;
  (e: 'hold-change', holding: boolean): void;
  (e: 'pet', intensity: number): void;
  (e: 'poke'): void;
  (e: 'press-change', pressed: boolean): void;
  (e: 'drag-start'): void;
  (e: 'drag-move', offsetX: number, offsetY: number, speed: number): void;
  (e: 'drag-end', releaseVx: number, releaseVy: number, cancelled: boolean): void;
  (e: 'cursor-near-face'): void;
}>();

const stateRef = computed<CharacterState>(() =>
  typeof props.state === 'string' ? props.state : props.state.value,
);
const moodRef = computed<CharacterMood>(() =>
  typeof props.mood === 'string' ? props.mood : props.mood.value,
);
const reactionVariantRef = computed<ReactionVariant>(() =>
  typeof props.reactionVariant === 'string'
    ? props.reactionVariant
    : props.reactionVariant.value,
);
const reactionNonceRef = computed<number>(() =>
  typeof props.reactionNonce === 'number' ? props.reactionNonce : props.reactionNonce.value,
);
const typingProgressRef = computed<number>(() =>
  typeof props.typingProgress === 'number'
    ? props.typingProgress
    : props.typingProgress.value,
);
const isDraggingRef = computed<boolean>(() =>
  typeof props.isDragging === 'boolean' ? props.isDragging : props.isDragging.value,
);
const avoidPointerRef = computed<boolean>(() =>
  typeof props.avoidPointer === 'boolean' ? props.avoidPointer : props.avoidPointer.value,
);
const thinkingBubblesVisibleRef = computed<boolean>(() =>
  typeof props.thinkingBubblesVisible === 'boolean'
    ? props.thinkingBubblesVisible
    : props.thinkingBubblesVisible.value,
);
const personalityTraitsRef = computed<PersonalityTraits | undefined>(() => {
  if (!props.personalityTraits) {
    return undefined;
  }
  return 'value' in props.personalityTraits
    ? props.personalityTraits.value
    : props.personalityTraits;
});
const dragDisabledRef = computed<boolean>(() => Boolean(props.dragDisabled));
const characterSizeRef = computed<CharacterSize>(() => {
  const raw =
    typeof props.characterSize === 'string'
      ? props.characterSize
      : props.characterSize?.value;
  return normalizeCharacterSize(raw);
});
const characterScaleRef = computed<number>(() =>
  getCharacterScaleFactor(characterSizeRef.value),
);

const containerRef = ref<HTMLElement | null>(null);
const dragWrapperRef = ref<HTMLElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
const bodyMotionGroupRef = ref<SVGGElement | null>(null);
const bodyRotateGroupRef = ref<SVGGElement | null>(null);
const bodyScaleGroupRef = ref<SVGGElement | null>(null);
const cloudPathRef = ref<SVGPathElement | null>(null);
const innerHighlightPathRef = ref<SVGPathElement | null>(null);
const eyesGroupRef = ref<SVGGElement | null>(null);
const leftEyeRef = ref<SVGEllipseElement | null>(null);
const rightEyeRef = ref<SVGEllipseElement | null>(null);
const mouthRef = ref<SVGEllipseElement | null>(null);
const sleepEyesGroupRef = ref<SVGGElement | null>(null);
const happyEyesGroupRef = ref<SVGGElement | null>(null);
const sadLidsGroupRef = ref<SVGGElement | null>(null);
const annoyedLidsGroupRef = ref<SVGGElement | null>(null);
const blushGroupRef = ref<SVGGElement | null>(null);
const shadowRef = ref<HTMLDivElement | null>(null);

useCharacterAnimation({
  state: stateRef,
  mood: moodRef,
  personalityTraits: personalityTraitsRef,
  reactionVariant: reactionVariantRef,
  reactionNonce: reactionNonceRef,
  microSignal: props.microSignal,
  typingProgress: typingProgressRef,
  avoidPointer: avoidPointerRef,
  animationIntensity: props.animationIntensity,
  idleAnimationsEnabled: props.idleAnimationsEnabled,
  interactionSensitivity: props.interactionSensitivity,
  prefersReducedMotion: props.prefersReducedMotion,
  isDocumentHidden: props.isDocumentHidden,
  pointer: props.pointer,
  dragPhysics: props.dragPhysics,
  speakingSignal: props.speakingSignal,
  onCursorNearFace: () => emit('cursor-near-face'),
  refs: {
    containerRef,
    dragWrapperRef,
    bodyMotionGroupRef,
    bodyRotateGroupRef,
    bodyScaleGroupRef,
    cloudPathRef,
    innerHighlightPathRef,
    eyesGroupRef,
    leftEyeRef,
    rightEyeRef,
    mouthRef,
    sleepEyesGroupRef,
    happyEyesGroupRef,
    sadLidsGroupRef,
    annoyedLidsGroupRef,
    blushGroupRef,
    shadowRef,
  },
});

const interaction = useCharacterInteraction({
  triggerRef,
  dragPhysics: props.dragPhysics,
  dragDisabled: dragDisabledRef,
  callbacks: {
    onTap: () => emit('interact'),
    onDoubleTap: () => emit('double-tap'),
    onHoldChange: (holding) => emit('hold-change', holding),
    onPet: (intensity = 1) => emit('pet', intensity),
    onPoke: () => emit('poke'),
    onPressChange: (pressed) => emit('press-change', pressed),
    onDragStart: () => emit('drag-start'),
    onDragMove: (x, y, speed) => emit('drag-move', x, y, speed),
    onDragEnd: (vx, vy, cancelled) => emit('drag-end', vx, vy, cancelled),
  },
});

const { t } = useI18n();

const ariaLabel = computed(() => {
  if (stateRef.value === 'sleeping') {
    return t('character.ariaSleeping', { name: props.characterName });
  }
  return t('character.ariaAwake', { name: props.characterName });
});
</script>

<template>
  <div
    ref="containerRef"
    class="gramy-stage"
    :class="[
      `gramy-stage--state-${stateRef}`,
      `gramy-stage--mood-${moodRef}`,
      `gramy-stage--size-${characterSizeRef}`,
      {
        'gramy-stage--dragging': isDraggingRef,
        'gramy-stage--drag-disabled': dragDisabledRef,
      },
    ]"
    :style="{ '--gramy-scale': String(characterScaleRef) }"
    :data-character-size="characterSizeRef"
  >
    <!-- Soft ground shadow anchored to home stage -->
    <div ref="shadowRef" class="gramy-shadow" aria-hidden="true" />

    <!-- Layer 1: GPU-translated drag & spring-return wrapper -->
    <div ref="dragWrapperRef" class="gramy-drag-wrapper">
      <!-- Separated aura ownership -->
      <div class="gramy-aura" aria-hidden="true">
        <div class="gramy-aura__pulse" />
      </div>

      <!-- Subtle tactile ripple on click reaction -->
      <div
        v-if="reactionNonceRef > 0"
        :key="reactionNonceRef"
        class="gramy-ripple"
        aria-hidden="true"
      />

      <!-- State effect: Abstract decorative thought bubbles while AI response is generating -->
      <Transition name="fx-fade">
        <div
          v-if="thinkingBubblesVisibleRef && stateRef === 'thinking'"
          class="gramy-thinking-bubbles"
          aria-hidden="true"
        >
          <span class="gramy-thinking-bubble gramy-thinking-bubble--trail-1" />
          <span class="gramy-thinking-bubble gramy-thinking-bubble--trail-2" />
          <div class="gramy-thinking-bubble gramy-thinking-bubble--cloud">
            <span class="gramy-thinking-dot gramy-thinking-dot--1" />
            <span class="gramy-thinking-dot gramy-thinking-dot--2" />
            <span class="gramy-thinking-dot gramy-thinking-dot--3" />
          </div>
        </div>
      </Transition>

      <!-- State effect: Floating Z particles while sleeping -->
      <Transition name="fx-fade">
        <div
          v-if="stateRef === 'sleeping'"
          class="gramy-sleep-zs"
          aria-hidden="true"
        >
          <span class="gramy-sleep-z gramy-sleep-z--1">z</span>
          <span class="gramy-sleep-z gramy-sleep-z--2">z</span>
          <span class="gramy-sleep-z gramy-sleep-z--3">Z</span>
        </div>
      </Transition>

      <!-- Mood effect: Soft floating light motes when happy or excited (and awake) -->
      <Transition name="fx-fade">
        <div
          v-if="stateRef !== 'sleeping' && (moodRef === 'happy' || moodRef === 'excited')"
          class="gramy-motes"
          :class="{ 'gramy-motes--excited': moodRef === 'excited' }"
          aria-hidden="true"
        >
          <span class="gramy-mote gramy-mote--1" />
          <span class="gramy-mote gramy-mote--2" />
          <span class="gramy-mote gramy-mote--3" />
        </div>
      </Transition>

      <!-- Mood effect: Crisp minimal accent rays when surprised (and awake) -->
      <Transition name="fx-fade">
        <svg
          v-if="stateRef !== 'sleeping' && moodRef === 'surprised'"
          class="gramy-surprise-rays"
          viewBox="0 0 48 48"
          aria-hidden="true"
        >
          <path
            d="M 12 34 L 20 18 M 24 38 L 36 28 M 6 24 L 8 10"
            fill="none"
            stroke="currentColor"
            stroke-width="2.6"
            stroke-linecap="round"
          />
        </svg>
      </Transition>

      <!-- Mood effect: Minimal floating question mark when confused (and awake) -->
      <Transition name="fx-fade">
        <div
          v-if="stateRef !== 'sleeping' && moodRef === 'confused'"
          class="gramy-confused-mark"
          aria-hidden="true"
        >
          ?
        </div>
      </Transition>

      <button
        ref="triggerRef"
        type="button"
        class="gramy-trigger"
        :aria-label="ariaLabel"
        @pointerdown="interaction.handlePointerDown"
        @pointermove="interaction.handlePointerMove"
        @pointerup="interaction.finishPointerInteraction($event, false)"
        @pointercancel="interaction.finishPointerInteraction($event, true)"
        @pointerleave="interaction.handlePointerLeave"
        @keydown="interaction.handleKeyDown"
      >
        <svg
          class="gramy-svg"
          viewBox="0 0 280 280"
          role="img"
          aria-hidden="true"
        >
          <defs>
            <radialGradient
              id="gramy-body-gradient"
              cx="45%"
              cy="37%"
              r="65%"
              fx="43%"
              fy="33%"
            >
              <stop offset="0%" stop-color="#ffffff" />
              <stop offset="44%" stop-color="#fbfaff" />
              <stop offset="72%" stop-color="#ede8fd" />
              <stop offset="90%" stop-color="#d5cbf5" />
              <stop offset="100%" stop-color="#c9bcef" />
            </radialGradient>

            <linearGradient
              id="gramy-velvet-sheen"
              x1="28%"
              y1="14%"
              x2="74%"
              y2="92%"
            >
              <stop offset="0%" stop-color="#ffffff" stop-opacity="0.52" />
              <stop offset="48%" stop-color="#ffffff" stop-opacity="0.06" />
              <stop offset="100%" stop-color="#b9a8ec" stop-opacity="0.22" />
            </linearGradient>

            <radialGradient id="gramy-blush-gradient" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#e5a8d4" stop-opacity="0.65" />
              <stop offset="100%" stop-color="#e5a8d4" stop-opacity="0" />
            </radialGradient>

            <filter id="gramy-soft-glow" x="-16%" y="-16%" width="132%" height="132%">
              <feDropShadow
                dx="0"
                dy="6"
                stdDeviation="9"
                flood-color="#9e8ede"
                flood-opacity="0.2"
              />
            </filter>
          </defs>

          <!-- Layer 2: Main body translation -->
          <g ref="bodyMotionGroupRef" filter="url(#gramy-soft-glow)">
            <!-- Layer 3: Rotation / tilt -->
            <g ref="bodyRotateGroupRef">
              <!-- Layer 4: Squash & stretch -->
              <g ref="bodyScaleGroupRef">
                <!-- Layer 5: Organic morphed cloud silhouette -->
                <path
                  ref="cloudPathRef"
                  :d="STATIC_CLOUD_PATH"
                  fill="url(#gramy-body-gradient)"
                />

                <path
                  ref="innerHighlightPathRef"
                  :d="STATIC_CLOUD_PATH"
                  fill="url(#gramy-velvet-sheen)"
                  pointer-events="none"
                />

                <!-- Layer 6: Independently tracked eyes & subtle speaking expression -->
                <g ref="eyesGroupRef">
                  <g ref="blushGroupRef" opacity="0" pointer-events="none">
                    <ellipse
                      cx="93"
                      cy="135"
                      rx="14"
                      ry="8.5"
                      fill="url(#gramy-blush-gradient)"
                    />
                    <ellipse
                      cx="173"
                      cy="135"
                      rx="14"
                      ry="8.5"
                      fill="url(#gramy-blush-gradient)"
                    />
                  </g>

                  <ellipse
                    ref="leftEyeRef"
                    cx="113"
                    cy="119"
                    rx="10.4"
                    ry="15.8"
                    fill="#17161f"
                  />
                  <ellipse
                    ref="rightEyeRef"
                    cx="153"
                    cy="119"
                    rx="10.4"
                    ry="15.8"
                    fill="#17161f"
                  />

                  <!-- Subtle vocal mouth resonance (fades in only while speaking) -->
                  <ellipse
                    ref="mouthRef"
                    cx="133"
                    cy="141"
                    rx="3.4"
                    ry="2.2"
                    fill="#262436"
                    opacity="0"
                    pointer-events="none"
                  />

                  <!-- Gentle slanted upper lid masks for sad mood -->
                  <g ref="sadLidsGroupRef" opacity="0" pointer-events="none">
                    <path
                      d="M 98 113 L 128 103 L 128 96 L 98 96 Z"
                      fill="#f8f6fe"
                    />
                    <path
                      d="M 138 103 L 168 113 L 168 96 L 138 96 Z"
                      fill="#f8f6fe"
                    />
                  </g>

                  <!-- Soft inward upper lid masks for uncomfortable / annoyed mood -->
                  <g ref="annoyedLidsGroupRef" opacity="0" pointer-events="none">
                    <path
                      d="M 98 103 L 128 115 L 128 96 L 98 96 Z"
                      fill="#f8f6fe"
                    />
                    <path
                      d="M 138 115 L 168 103 L 168 96 L 138 96 Z"
                      fill="#f8f6fe"
                    />
                  </g>

                  <!-- Gently closed curved eyes for sleeping -->
                  <g ref="sleepEyesGroupRef" opacity="0">
                    <path
                      d="M 103 120 Q 113 127 123 120"
                      fill="none"
                      stroke="#1d1c27"
                      stroke-width="3.6"
                      stroke-linecap="round"
                    />
                    <path
                      d="M 143 120 Q 153 127 163 120"
                      fill="none"
                      stroke="#1d1c27"
                      stroke-width="3.6"
                      stroke-linecap="round"
                    />
                  </g>

                  <!-- Playful curved eyes during happy mood & joyful reactions -->
                  <g ref="happyEyesGroupRef" opacity="0">
                    <path
                      d="M 103 123 Q 113 110 123 123"
                      fill="none"
                      stroke="#17161f"
                      stroke-width="3.8"
                      stroke-linecap="round"
                    />
                    <path
                      d="M 143 123 Q 153 110 163 123"
                      fill="none"
                      stroke="#17161f"
                      stroke-width="3.8"
                      stroke-linecap="round"
                    />
                  </g>
                </g>
              </g>
            </g>
          </g>
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.gramy-stage {
  --gramy-base-size: clamp(210px, 34vmin, 336px);
  --gramy-scale: 1;
  --gramy-max-size: clamp(132px, 44dvh, 420px);
  --gramy-resolved-size: min(
    calc(var(--gramy-base-size) * var(--gramy-scale)),
    100%,
    var(--gramy-max-size)
  );

  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: var(--gramy-resolved-size);
  max-width: 100%;
  height: auto;
  aspect-ratio: 1 / 1;
  flex-shrink: 0;
  transition: width 240ms $ease-out-expo;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;

  @include reduced-motion {
    transition: none;
  }

  &--state-sleeping,
  &--mood-sad,
  &--mood-upset {
    .gramy-aura {
      opacity: 0.45;
      transform: scale(0.92);
    }
  }

  &--mood-uncomfortable,
  &--mood-annoyed {
    .gramy-aura {
      opacity: 0.56;
      transform: scale(0.95);
    }
  }

  &--state-thinking,
  &--state-listening,
  &--mood-curious {
    .gramy-aura {
      opacity: 0.92;
      transform: scale(1.03);
    }
  }

  &--state-speaking,
  &--mood-happy {
    .gramy-aura {
      opacity: 1;
      transform: scale(1.07);
    }
  }

  &--state-reacting,
  &--mood-excited,
  &--mood-surprised {
    .gramy-aura {
      opacity: 1;
      transform: scale(1.1);
    }
  }

  &--dragging {
    z-index: 20;

    .gramy-trigger {
      cursor: grabbing;
    }
  }

  &--drag-disabled {
    .gramy-trigger {
      cursor: pointer;
    }
  }
}

.gramy-drag-wrapper {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  will-change: transform;
}

.gramy-aura {
  position: absolute;
  inset: 8%;
  pointer-events: none;
  opacity: 0.8;
  transform: scale(1);
  transition: opacity 520ms $ease-out-expo, transform 520ms $ease-out-expo;

  &__pulse {
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background: radial-gradient(
      circle,
      var(--character-aura-inner) 0%,
      var(--character-aura-mid) 48%,
      transparent 74%
    );
    animation: gramy-ambient-breathe 5.8s $ease-in-out-sine infinite;

    @include reduced-motion {
      animation: none;
    }
  }
}

.gramy-ripple {
  position: absolute;
  inset: 14%;
  border-radius: 50%;
  border: 1px solid var(--glass-border-focus);
  pointer-events: none;
  animation: gramy-reaction-ripple 620ms $ease-out-expo forwards;

  @include reduced-motion {
    display: none;
  }
}

.gramy-trigger {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;

  &:focus-visible {
    @include focus-ring;
  }
}

.gramy-svg {
  width: 100%;
  height: 100%;
  overflow: visible;
  display: block;
  pointer-events: none;
}

.gramy-shadow {
  position: absolute;
  bottom: -6px;
  width: 46%;
  height: 16px;
  border-radius: 50%;
  background: radial-gradient(
    ellipse at center,
    var(--character-shadow-core) 0%,
    var(--character-shadow-mid) 55%,
    transparent 78%
  );
  pointer-events: none;
  will-change: transform, opacity;
}

.gramy-sleep-zs {
  position: absolute;
  top: 12%;
  right: 12%;
  z-index: 3;
  pointer-events: none;
  width: 48px;
  height: 48px;
}

.gramy-sleep-z {
  position: absolute;
  left: 6px;
  bottom: 4px;
  font-weight: 500;
  color: $color-accent-text;
  letter-spacing: 0.04em;
  opacity: 0;
  animation: gramy-sleep-z 3.3s $ease-in-out-sine infinite;

  &--1 {
    font-size: 0.85rem;
    animation-delay: 0s;
  }

  &--2 {
    font-size: 1.05rem;
    left: 14px;
    animation-delay: 1.1s;
  }

  &--3 {
    font-size: 1.2rem;
    left: 20px;
    animation-delay: 2.2s;
  }

  @include reduced-motion {
    animation: none;
    opacity: 0;

    &--2 {
      opacity: 0.65;
      transform: translate3d(8px, -12px, 0);
    }
  }
}

.gramy-motes {
  position: absolute;
  inset: 4% 8% auto 8%;
  height: 36%;
  z-index: 3;
  pointer-events: none;

  &--excited {
    .gramy-mote {
      animation-duration: 1.75s;
    }
  }
}

.gramy-mote {
  position: absolute;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background-color: $color-accent-text;
  box-shadow: 0 0 8px rgba($color-lavender-300, 0.45);
  opacity: 0;
  animation: gramy-mote-rise 2.4s $ease-out-expo infinite;

  &--1 {
    left: 22%;
    top: 44%;
    animation-delay: 0s;
  }

  &--2 {
    left: 52%;
    top: 18%;
    width: 6px;
    height: 6px;
    animation-delay: 0.75s;
  }

  &--3 {
    right: 20%;
    top: 38%;
    width: 4px;
    height: 4px;
    animation-delay: 1.45s;
  }

  @include reduced-motion {
    animation: none;
    opacity: 0.45;
  }
}

.gramy-surprise-rays {
  position: absolute;
  top: 6%;
  right: 10%;
  width: 42px;
  height: 42px;
  z-index: 3;
  color: $color-accent-text;
  pointer-events: none;
  animation: gramy-surprise-pop 420ms $ease-out-expo forwards;

  @include reduced-motion {
    animation: none;
    opacity: 0.7;
  }
}

.gramy-confused-mark {
  position: absolute;
  top: 10%;
  right: 14%;
  z-index: 3;
  font-size: 1.35rem;
  font-weight: 500;
  color: $color-accent-text;
  pointer-events: none;
  animation: gramy-confused-drift 2.4s $ease-in-out-sine infinite;

  @include reduced-motion {
    animation: none;
  }
}

.gramy-thinking-bubbles {
  position: absolute;
  top: 4%;
  right: 2%;
  width: 24%;
  height: 22%;
  z-index: 3;
  pointer-events: none;
}

.gramy-thinking-bubble {
  position: absolute;
  pointer-events: none;
  @include liquid-glass($radius-pill);
  background: linear-gradient(180deg, $glass-highlight 0%, $glass-bg-elevated 100%);

  &--trail-1 {
    left: 6%;
    bottom: 6%;
    width: 14%;
    aspect-ratio: 1;
    border-radius: 50%;
    animation: gramy-thought-trail-pulse 2.2s $ease-in-out-sine infinite;
  }

  &--trail-2 {
    left: 22%;
    bottom: 24%;
    width: 20%;
    aspect-ratio: 1;
    border-radius: 50%;
    animation: gramy-thought-trail-pulse 2.2s $ease-in-out-sine infinite 0.35s;
  }

  &--cloud {
    right: 0;
    top: 4%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 40px;
    height: 24px;
    padding: 0 9px;
    animation: gramy-thought-float 2.8s $ease-in-out-sine infinite;
  }

  @include reduced-motion {
    animation: none;
  }
}

.gramy-thinking-dot {
  width: 4.5px;
  height: 4.5px;
  border-radius: 50%;
  background-color: $color-accent-text;
  opacity: 0.72;
  animation: gramy-thought-dot 1.35s $ease-in-out-sine infinite;

  &--2 {
    animation-delay: 0.2s;
  }

  &--3 {
    animation-delay: 0.4s;
  }

  @include reduced-motion {
    animation: none;
    opacity: 0.65;
  }
}

.fx-fade-enter-active,
.fx-fade-leave-active {
  transition: opacity 320ms $ease-out-expo;
}

.fx-fade-enter-from,
.fx-fade-leave-to {
  opacity: 0;
}
</style>
