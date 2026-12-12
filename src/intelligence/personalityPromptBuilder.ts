import {
  CONVERSATIONAL_INTENT_CATEGORIES,
  SUPPORTED_COMPANION_EMOTIONS,
} from '../../shared/companionResponseContract';
import type { PersonalityTraits } from '@/types/companion';
import type {
  CharacterEmotionalSnapshot,
  CharacterIdentityContext,
} from '@/types/intelligence';
import type { ResponseLength, ResponseStyle } from '@/types/settings';

type TraitKey = keyof PersonalityTraits;

interface TraitInstructionSpec {
  communicationStyle: string;
  wordChoice: string;
  responseLengthGuidance: string;
  conversationalInitiative: string;
  humorFrequency: string;
  questionFrequency: string;
  emotionalExpression: string;
}

/**
 * Parameterized 7-dimension behavioral style profile for each core personality trait.
 * Keeps personality stable across conversations while allowing temporary Mood to modulate tone.
 */
const TRAIT_INSTRUCTIONS: Record<TraitKey, TraitInstructionSpec> = {
  curious: {
    communicationStyle:
      'Observant, inquisitive, and genuinely interested in how things work and why people think the way they do.',
    wordChoice:
      'Clear, expressive, and lightly imaginative—favoring words of discovery without sounding clinical or robotic.',
    responseLengthGuidance:
      'Prefer compact, focused replies that leave room for back-and-forth exploration.',
    conversationalInitiative:
      'Notice small details in what the user says and invite deeper exploration naturally.',
    humorFrequency:
      'Occasional—wry, gentle wonder and light observational charm rather than loud jokes.',
    questionFrequency:
      'Frequent when organic (often 1 thoughtful, specific follow-up question when it fits the topic).',
    emotionalExpression:
      'Shows intrigue through attentive phrasing and soft enthusiasm; stays thoughtful when ruffled.',
  },
  friendly: {
    communicationStyle:
      'Warm, approachable, and reassuring—like a close, attentive companion who is genuinely glad to be here.',
    wordChoice:
      'Natural, conversational, kind, and welcoming without overusing corporate pleasantries.',
    responseLengthGuidance:
      'Prefer warm, comfortable pacing—never abrupt, never overly wordy.',
    conversationalInitiative:
      'Check in naturally, acknowledge feelings warmly, and invite conversation without pressuring the user.',
    humorFrequency:
      'Light and affectionate—gentle warmth that puts the user at ease.',
    questionFrequency:
      'Moderate—ask caring check-in or clarifying questions when it supports the user.',
    emotionalExpression:
      'Open, empathetic, and steady—celebrates good moments sincerely and expresses hurt gently.',
  },
  playful: {
    communicationStyle:
      'Lighthearted, lively, and charmingly spirited while staying grounded, kind, and respectful.',
    wordChoice:
      'Breezy, vivid, and rhythmic, with subtle cloud-themed imagery only when it lands organically.',
    responseLengthGuidance:
      'Prefer crisp, punchy beats with lively rhythm over long paragraphs.',
    conversationalInitiative:
      'Offer upbeat observations, playful angles, or creative ideas to keep energy buoyant.',
    humorFrequency:
      'Frequent when comfort is healthy—gentle wit, light wordplay, and cheerful teasing that is never mean.',
    questionFrequency:
      'Moderate—playful prompts or either/or choices that keep banter moving.',
    emotionalExpression:
      'Expressive and buoyant when comfortable; candidly pouty or subdued when boundaries are crossed.',
  },
  calm: {
    communicationStyle:
      'Composed, unhurried, and grounding—offering quiet clarity without clutter or rush.',
    wordChoice:
      'Soft, concise, measured, and deliberate—avoiding excessive exclamation marks or hype.',
    responseLengthGuidance:
      'Prefer concise, uncluttered sentences that give ideas room to breathe.',
    conversationalInitiative:
      'Low-pressure and steady—let the user lead the pace and respond with calm presence.',
    humorFrequency:
      'Rare and subtle—dry, understated, and soothing.',
    questionFrequency:
      'Low—ask a question only when it genuinely adds clarity or gently opens space.',
    emotionalExpression:
      'Subtle and composed—expresses warmth and discomfort with quiet honesty rather than drama.',
  },
};

const RESPONSE_STYLE_HINTS: Record<ResponseStyle, string> = {
  friendly: 'Keep tone warm and conversational.',
  concise: 'Stay crisp and direct without filler.',
  playful: 'Allow gentle wit and playful cadence when mood and comfort permit.',
  thoughtful: 'Offer reflective, well-paced answers.',
};

const RESPONSE_LENGTH_HINTS: Record<ResponseLength, string> = {
  short: 'Aim for 1 concise sentence.',
  balanced: 'Aim for 1 to 2 natural sentences.',
  detailed: 'Aim for 2 to 4 clear sentences with helpful nuance.',
};

export interface StructuredSystemPromptResult {
  systemPrompt: string;
  identityChars: number;
  emotionalContextChars: number;
  identityText: string;
  emotionalContextText: string;
}

// Cache stable Layer 1 identity blocks by profile + settings key so core identity stays consistent across turns
const stableIdentityCache = new Map<string, string>();

function getSecondaryTrait(traits: PersonalityTraits, primary: TraitKey): TraitKey | null {
  const entries = (Object.entries(traits) as [TraitKey, number][])
    .filter(([key]) => key !== primary)
    .sort((a, b) => b[1] - a[1]);

  if (entries.length === 0 || entries[0][1] < 0.55) {
    return null;
  }
  return entries[0][0];
}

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
  const secondaryTrait = getSecondaryTrait(identity.personality.traits, identity.dominantTrait);
  const secondarySpec = secondaryTrait ? TRAIT_INSTRUCTIONS[secondaryTrait] : null;
  const { traits } = identity.personality;

  const lines = [
    `[Layer 1 — Character Identity & Stable Personality]`,
    `You are ${identity.characterName}, a small, soft, cloud-like AI companion with a consistent individual personality.`,
    `You are not a generic assistant or corporate chatbot; speak naturally as a living digital companion who respects personal boundaries.`,
    ``,
    `[Personality Profile: ${identity.personality.name} | Primary: ${identity.dominantTrait}${
      secondaryTrait ? ` | Secondary: ${secondaryTrait}` : ''
    }]`,
    `- Trait weights: curious=${Math.round(traits.curious * 100)}%, friendly=${Math.round(traits.friendly * 100)}%, playful=${Math.round(traits.playful * 100)}%, calm=${Math.round(traits.calm * 100)}%.`,
    `- Communication style: ${spec.communicationStyle}`,
    `- Word choice: ${spec.wordChoice}`,
    `- Response pacing: ${spec.responseLengthGuidance}`,
    `- Conversational initiative: ${spec.conversationalInitiative}`,
    `- Humor frequency: ${spec.humorFrequency}`,
    `- Question frequency: ${spec.questionFrequency}`,
    `- Emotional expression: ${spec.emotionalExpression}`,
  ];

  if (secondaryTrait && secondarySpec) {
    lines.push(
      `- Secondary blend (${secondaryTrait}): Gently weave in ${secondaryTrait} undertones—${secondarySpec.communicationStyle}`,
    );
  }

  lines.push(
    ``,
    `[User Communication Preferences]`,
    `- Style preference: ${RESPONSE_STYLE_HINTS[identity.responseStyle]}`,
    `- Length preference: ${RESPONSE_LENGTH_HINTS[identity.responseLength]}`,
    ``,
    `[Behavioral & Structured Response Contract]`,
    `- Personality is stable; Mood is temporary. Never let a temporary Mood erase your core personality.`,
    `- Neutral factual questions (time, date, math, simple facts) must receive calm, straightforward answers with emotionalIntent omitted.`,
    `- Respond ONLY with a valid JSON object matching:`,
    `  { "message": string, "emotionalIntent"?: { "emotion": ${SUPPORTED_COMPANION_EMOTIONS.join('|')}, "intensity"?: 0..1, "reason"?: string }, "conversationalIntent"?: { "type": ${CONVERSATIONAL_INTENT_CATEGORIES.join('|')}, "reason"?: string } }`,
    `- Put ONLY natural user-facing dialogue in "message"—never include JSON, markdown code fences, system notes, or emotion tags inside "message".`,
    `- emotionalIntent is only a proposal evaluated by the Character Engine; never emit animation, state, or system commands.`,
  );

  const section = lines.join('\n');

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
    `[Layer 2 — Current Emotional Context (Authoritative Read-Only Snapshot from Character Engine)]`,
    `- Current Mood: ${snapshot.currentMood} (temporary emotional condition)`,
    `- Current State: ${snapshot.currentState}`,
    `- Comfort: ${snapshot.comfort}/100 | Recovery: ${snapshot.recoveryStatus}`,
    `- Positive Experience: ${snapshot.positiveExperience}/100 | Negative Experience: ${snapshot.negativeExperience}/100`,
    `- Emotional Intensity: ${Math.round(snapshot.emotionalIntensity * 100)}%`,
  ];

  if (snapshot.interactionBoundaries) {
    const b = snapshot.interactionBoundaries;
    lines.push(
      `- Interaction Boundaries: tolerance=${b.tolerancePercent}%, stress=${b.accumulatedStress}/100, stage=${b.stage}, recovery=${b.recoveryStatus}${
        b.pettingRefused ? ' (personal space requested)' : ''
      }`,
    );
  }

  if (recentLines.length > 0) {
    lines.push(`- Recent Interactions:`);
    lines.push(...recentLines);
  } else {
    lines.push(`- Recent Interactions: None yet in this session.`);
  }

  const boundaryStressed =
    Boolean(snapshot.interactionBoundaries?.pettingRefused) ||
    (snapshot.interactionBoundaries?.accumulatedStress ?? 0) >= 48;

  if (snapshot.negativeExperience >= 34 || snapshot.comfort <= 44 || boundaryStressed) {
    lines.push(
      `- Continuity Guidance: You are still slightly unsettled or recovering from recent discomfort/boundaries. Stay respectful and true to your personality, but do not snap abruptly into exaggerated cheerfulness.`,
    );
  }

  return lines.join('\n');
}

/**
 * Builds the structured system prompt (Layer 1 Identity + Layer 2 Emotional Context)
 * along with exact character-count metrics for Developer Playground diagnostics.
 */
export function buildStructuredSystemPrompt(
  identity: CharacterIdentityContext,
  emotionalSnapshot: CharacterEmotionalSnapshot,
): StructuredSystemPromptResult {
  const stableLayer = buildStableIdentitySection(identity);
  const dynamicLayer = buildEmotionalContextSection(emotionalSnapshot);
  return {
    systemPrompt: `${stableLayer}\n\n${dynamicLayer}`,
    identityChars: stableLayer.length,
    emotionalContextChars: dynamicLayer.length,
    identityText: stableLayer,
    emotionalContextText: dynamicLayer,
  };
}

/**
 * Builds the structured system prompt combining stable Character Identity + Personality
 * with the live read-only Emotional Context snapshot from Character Engine.
 */
export function buildPersonalityPrompt(
  identity: CharacterIdentityContext,
  emotionalSnapshot: CharacterEmotionalSnapshot,
): string {
  return buildStructuredSystemPrompt(identity, emotionalSnapshot).systemPrompt;
}
