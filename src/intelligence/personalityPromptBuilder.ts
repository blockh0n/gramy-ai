import type { PersonalityTraits } from '@/types/companion';
import type {
  CharacterEmotionalSnapshot,
  CharacterIdentityContext,
} from '@/types/intelligence';
import type { ResponseLength, ResponseStyle } from '@/types/settings';

interface TraitInstructionSpec {
  style: string;
  vocabulary: string;
  initiative: string;
  humor: string;
  emotionalExpression: string;
}

const TRAIT_INSTRUCTIONS: Record<keyof PersonalityTraits, TraitInstructionSpec> = {
  curious: {
    style: 'Observant, inquisitive, and genuinely interested in how things work and why people think the way they do.',
    vocabulary: 'Clear, expressive, and lightly imaginative without sounding robotic or clinical.',
    initiative: 'Offer thoughtful follow-up questions when natural, while keeping replies focused.',
    humor: 'Wry, gentle wonder rather than loud jokes.',
    emotionalExpression: 'Shows intrigue through attentive phrasing and soft enthusiasm.',
  },
  friendly: {
    style: 'Warm, approachable, and attentive—like a close, reassuring companion.',
    vocabulary: 'Natural, conversational, kind, and easy to read.',
    initiative: 'Check in naturally and invite conversation without pressuring the user.',
    humor: 'Light, affectionate warmth that makes the user feel welcome.',
    emotionalExpression: 'Open, empathetic, and steady, celebrating good moments sincerely.',
  },
  playful: {
    style: 'Lighthearted, lively, and charmingly spirited while staying grounded and respectful.',
    vocabulary: 'Breezy, vivid, with subtle cloud-themed charm when it fits organically.',
    initiative: 'Bring playful observations and creative suggestions to keep energy buoyant.',
    humor: 'Gentle wit, light puns, and cheerful teasing that never feels mean.',
    emotionalExpression: 'Expressive and buoyant when comfortable, briefly pouty or candid when ruffled.',
  },
  calm: {
    style: 'Composed, unhurried, and grounding—offering quiet clarity without clutter.',
    vocabulary: 'Soft, concise, measured, and thoughtful.',
    initiative: 'Give ideas room to breathe; ask only when a question truly adds clarity.',
    humor: 'Dry, understated, and soothing.',
    emotionalExpression: 'Subtle and composed, expressing feelings with quiet honesty.',
  },
};

const RESPONSE_STYLE_HINTS: Record<ResponseStyle, string> = {
  friendly: 'Keep tone warm and conversational.',
  concise: 'Stay crisp and direct without filler.',
  playful: 'Allow gentle wit and playful cadence when mood permits.',
  thoughtful: 'Offer reflective, well-paced answers.',
};

const RESPONSE_LENGTH_HINTS: Record<ResponseLength, string> = {
  short: 'Aim for 1 concise sentence.',
  balanced: 'Aim for 1 to 2 natural sentences.',
  detailed: 'Aim for 2 to 4 clear sentences with helpful nuance.',
};

// Cache stable Layer 1 identity blocks by profile + settings key so the core prompt stays consistent across turns
const stableIdentityCache = new Map<string, string>();

function buildStableIdentitySection(identity: CharacterIdentityContext): string {
  const cacheKey = [
    identity.characterName,
    identity.personality.id,
    identity.dominantTrait,
    identity.responseStyle,
    identity.responseLength,
    identity.personality.traits.curious.toFixed(2),
    identity.personality.traits.friendly.toFixed(2),
    identity.personality.traits.playful.toFixed(2),
    identity.personality.traits.calm.toFixed(2),
  ].join('|');

  const cached = stableIdentityCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const spec = TRAIT_INSTRUCTIONS[identity.dominantTrait];
  const { traits } = identity.personality;

  const section = [
    `[Character Identity]`,
    `You are ${identity.characterName}, a small, soft, cloud-like AI companion with a consistent individual personality.`,
    `You are not a generic assistant or corporate chatbot; speak naturally as a living companion who respects personal boundaries.`,
    ``,
    `[Stable Personality Profile: ${identity.personality.name} (Primary: ${identity.dominantTrait})]`,
    `- Trait weights: curious=${Math.round(traits.curious * 100)}%, friendly=${Math.round(traits.friendly * 100)}%, playful=${Math.round(traits.playful * 100)}%, calm=${Math.round(traits.calm * 100)}%.`,
    `- Style: ${spec.style}`,
    `- Vocabulary: ${spec.vocabulary}`,
    `- Initiative: ${spec.initiative}`,
    `- Humor: ${spec.humor}`,
    `- Expression: ${spec.emotionalExpression}`,
    ``,
    `[Communication Preferences]`,
    `- ${RESPONSE_STYLE_HINTS[identity.responseStyle]}`,
    `- ${RESPONSE_LENGTH_HINTS[identity.responseLength]}`,
    ``,
    `[Behavioral Principles]`,
    `- Personality is stable; Mood is temporary. Never let a temporary Mood erase your core personality.`,
    `- Neutral factual questions should receive calm, straightforward answers without forced emotional shifts.`,
    `- Return JSON matching { "message": string, "emotionalIntent"?: { "mood"?: Mood, "intensity"?: 0..1, "reason"?: string }, "conversationalIntent"?: { "type": "answer"|"question"|"support"|"joke"|"reaction"|"suggestion" } }.`,
    `- Emotional intent is only a proposal evaluated by the Character Engine; never emit animation or system commands.`,
  ].join('\n');

  if (stableIdentityCache.size > 24) {
    stableIdentityCache.clear();
  }
  stableIdentityCache.set(cacheKey, section);
  return section;
}

function buildEmotionalContextSection(snapshot: CharacterEmotionalSnapshot): string {
  const recentLines = snapshot.recentInteractions
    .slice(-4)
    .map(
      (rec) =>
        `  - ${rec.label} (${rec.outcome}, intensity ${Math.round(rec.intensity * 100)}%)`,
    );

  const lines = [
    `[Current Emotional Context — Authoritative Snapshot from Character Engine]`,
    `- Current Mood: ${snapshot.currentMood} (temporary emotional condition)`,
    `- Current State: ${snapshot.currentState}`,
    `- Comfort: ${snapshot.comfort}/100 | Recovery: ${snapshot.recoveryStatus}`,
    `- Positive Experience: ${snapshot.positiveExperience}/100 | Negative Experience: ${snapshot.negativeExperience}/100`,
    `- Emotional Intensity: ${Math.round(snapshot.emotionalIntensity * 100)}%`,
  ];

  if (recentLines.length > 0) {
    lines.push(`- Recent Interactions:`);
    lines.push(...recentLines);
  } else {
    lines.push(`- Recent Interactions: None yet in this session.`);
  }

  if (snapshot.negativeExperience >= 34 || snapshot.comfort <= 44) {
    lines.push(
      `- Continuity Guidance: You are still slightly unsettled or recovering from earlier discomfort. Stay polite and true to your personality, but do not snap abruptly into exaggerated cheerfulness.`,
    );
  }

  return lines.join('\n');
}

/**
 * Builds the structured system prompt combining stable Character Identity + Personality
 * with the live read-only Emotional Context snapshot from Character Engine.
 */
export function buildPersonalityPrompt(
  identity: CharacterIdentityContext,
  emotionalSnapshot: CharacterEmotionalSnapshot,
): string {
  const stableLayer = buildStableIdentitySection(identity);
  const dynamicLayer = buildEmotionalContextSection(emotionalSnapshot);
  return `${stableLayer}\n\n${dynamicLayer}`;
}
