import { computed, onMounted, onUnmounted, readonly, ref } from 'vue';
import type { CharacterController } from './useCharacter';
import type { ConversationWorkspaceController } from './useConversations';
import type { AppSettings } from '@/types/settings';
import { VOICE_DEMO_OPTIONS } from '@/data/subscriptionPlans';
import { generateVoiceDemoExchange } from '@/services/mockConversation';

export type VoiceDemoPhase = 'inactive' | 'listening' | 'processing' | 'speaking';

const MAX_RECORDING_SECONDS = 12;
const PROCESSING_DURATION_MS = 920;

/**
 * Play a very soft, unobtrusive Web Audio tone if sound effects are enabled.
 * Safe no-op when audio is unavailable or blocked by autoplay policy.
 */
function playSoftChime(frequency: number, volume: number): void {
  if (typeof window === 'undefined' || volume <= 0.01) {
    return;
  }
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return;
    }
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequency, ctx.currentTime);
    const peakGain = Math.min(0.06, Math.max(0.01, volume * 0.055));
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(peakGain, ctx.currentTime + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
    osc.onended = () => {
      void ctx.close();
    };
  } catch {
    // Ignore audio context restrictions gracefully
  }
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Frontend Voice Interaction Demo controller.
 * Manages listening -> processing -> speaking -> idle lifecycle cleanly,
 * delegating character animation to CharacterController's decoupled speaking hooks.
 */
export function useVoiceDemo(
  character: CharacterController,
  settings: AppSettings,
  conversations?: ConversationWorkspaceController,
) {
  const phase = ref<VoiceDemoPhase>('inactive');
  const recordingSeconds = ref(0);
  const lastTranscript = ref('');

  let durationInterval: ReturnType<typeof setInterval> | null = null;
  let processingTimer: ReturnType<typeof setTimeout> | null = null;
  let speakingTimer: ReturnType<typeof setTimeout> | null = null;

  const isVoiceActive = computed(() => phase.value !== 'inactive');
  const formattedDuration = computed(() => formatDuration(recordingSeconds.value));
  const selectedVoiceMeta = computed(
    () =>
      VOICE_DEMO_OPTIONS.find((v) => v.id === settings.voice.selectedVoice) ??
      VOICE_DEMO_OPTIONS[0],
  );

  function clearVoiceTimers(): void {
    if (durationInterval !== null) {
      clearInterval(durationInterval);
      durationInterval = null;
    }
    if (processingTimer !== null) {
      clearTimeout(processingTimer);
      processingTimer = null;
    }
    if (speakingTimer !== null) {
      clearTimeout(speakingTimer);
      speakingTimer = null;
    }
  }

  function startRecordingCounter(): void {
    if (durationInterval !== null) {
      clearInterval(durationInterval);
    }
    recordingSeconds.value = 0;
    durationInterval = setInterval(() => {
      recordingSeconds.value += 1;
      if (recordingSeconds.value >= MAX_RECORDING_SECONDS && phase.value === 'listening') {
        finishListening();
      }
    }, 1000);
  }

  function startVoice(): void {
    clearVoiceTimers();
    lastTranscript.value = '';
    phase.value = 'listening';
    character.enterVoiceListening();
    startRecordingCounter();

    if (settings.general.soundEffects) {
      playSoftChime(528, settings.voice.volume);
    }
  }

  function finishListening(): void {
    if (phase.value !== 'listening') {
      return;
    }
    clearVoiceTimers();
    phase.value = 'processing';
    character.enterVoiceProcessing();

    if (settings.general.soundEffects) {
      playSoftChime(440, settings.voice.volume);
    }

    const originConversationId = conversations?.ensureActiveConversationId();
    const delayMs = character.prefersReducedMotion.value ? 360 : PROCESSING_DURATION_MS;
    processingTimer = setTimeout(() => {
      processingTimer = null;
      if (phase.value !== 'processing') {
        return;
      }

      const exchange = generateVoiceDemoExchange({
        characterName: settings.general.characterName,
        style: settings.assistant.responseStyle,
        length: settings.assistant.responseLength,
        webSearchEnabled: settings.assistant.webSearchEnabled,
      });

      lastTranscript.value = exchange.transcript;
      phase.value = 'speaking';
      character.startVoiceSpeaking(
        exchange.transcript,
        exchange.reply,
        exchange.mood,
        exchange.reaction,
        {
          conversationId: originConversationId,
          intent: exchange.intent,
          emotionalTone: exchange.emotionalTone,
          emotionalImpact: exchange.emotionalImpact,
        },
      );

      // Estimate natural speaking window scaled by voice speed setting
      const speedFactor = Math.max(0.65, settings.voice.speed || 1);
      const baseMs = settings.voice.voiceResponsesEnabled ? exchange.speakingDurationMs : 2200;
      const speakingDurationMs = Math.round(baseMs / speedFactor);

      speakingTimer = setTimeout(() => {
        speakingTimer = null;
        if (phase.value === 'speaking') {
          completeVoiceTurn();
        }
      }, speakingDurationMs);
    }, delayMs);
  }

  function completeVoiceTurn(): void {
    clearVoiceTimers();
    phase.value = 'inactive';
    recordingSeconds.value = 0;
    character.exitVoiceMode();
  }

  function interruptSpeaking(): void {
    if (phase.value !== 'speaking') {
      return;
    }
    clearVoiceTimers();
    character.stopSpeaking();
    phase.value = 'listening';
    lastTranscript.value = '';
    startRecordingCounter();

    if (settings.general.soundEffects) {
      playSoftChime(480, settings.voice.volume);
    }
  }

  function cancelVoice(): void {
    if (phase.value === 'inactive') {
      return;
    }
    clearVoiceTimers();
    phase.value = 'inactive';
    recordingSeconds.value = 0;
    lastTranscript.value = '';
    character.exitVoiceMode();
  }

  function handleVisibilityChange(): void {
    if (document.hidden && phase.value !== 'inactive') {
      cancelVoice();
    }
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  });

  onUnmounted(() => {
    clearVoiceTimers();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  });

  return {
    phase: readonly(phase),
    isVoiceActive,
    recordingSeconds: readonly(recordingSeconds),
    formattedDuration,
    lastTranscript: readonly(lastTranscript),
    selectedVoiceMeta,
    startVoice,
    finishListening,
    interruptSpeaking,
    cancelVoice,
  };
}
