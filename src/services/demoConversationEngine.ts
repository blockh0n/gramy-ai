import type { CharacterMood, ReactionVariant } from '@/types/character';
import type {
  ConversationIntent,
  ConversationReply,
  EmotionalContext,
  InteractionOutcome,
} from '@/types/companion';
import type { ResponseLength, ResponseStyle } from '@/types/settings';

export interface ReplyOptions {
  characterName?: string;
  style?: ResponseStyle;
  length?: ResponseLength;
  webSearchEnabled?: boolean;
  emotionalContext?: EmotionalContext;
}

export interface SimulatedVoiceExchange {
  transcript: string;
  reply: string;
  intent: ConversationIntent;
  mood: CharacterMood;
  emotionalTone: InteractionOutcome;
  emotionalImpact: number;
  reaction?: ReactionVariant;
  speakingDurationMs: number;
}

interface SpecificPatternRule {
  intent: ConversationIntent;
  patterns: RegExp[];
  responses: string[];
  mood: CharacterMood;
  emotionalTone: InteractionOutcome;
  emotionalImpact: number;
  reaction?: ReactionVariant;
}

const SPECIFIC_RULES: SpecificPatternRule[] = [
  {
    intent: 'question',
    patterns: [
      /\bhow\s*(are|r)\s*(you|u)\b/i,
      /\bhow'?s\s+it\s+going\b/i,
      /\bhow\s+do\s+you\s+feel\b/i,
      /\bare\s+you\s+(ok|okay|good|well)\b/i,
    ],
    responses: [
      "I'm doing great! Just floating around.",
      'Light as air today. How about you?',
      'Feeling pretty cozy in here, honestly.',
    ],
    mood: 'happy',
    emotionalTone: 'positive',
    emotionalImpact: 0.42,
    reaction: 'joyful-hop',
  },
  {
    intent: 'question',
    patterns: [
      /\bwhat\s*(are|r)\s*(you|u)\s*doing\b/i,
      /\bwhat'?s\s+up\b/i,
      /\bwyd\b/i,
    ],
    responses: [
      "Watching what you're up to!",
      'Just drifting gently and keeping you company.',
      'Practicing my best cloud impressions. Pretty convincing, right?',
    ],
    mood: 'curious',
    emotionalTone: 'neutral',
    emotionalImpact: 0.2,
    reaction: 'curious-wiggle',
  },
  {
    intent: 'question',
    patterns: [
      /\bwho\s*(are|r)\s*(you|u)\b/i,
      /\byour\s+name\b/i,
      /\bare\s+you\s+(alive|real|sentient)\b/i,
    ],
    responses: [
      "I'm {name}—a small cloud with big curiosity.",
      'Well... I like to think I have a cozy spark of life!',
      'Just {name}! Floating quietly and always glad to chat.',
    ],
    mood: 'curious',
    emotionalTone: 'neutral',
    emotionalImpact: 0.25,
    reaction: 'curious-wiggle',
  },
  {
    intent: 'positive',
    patterns: [/\b(cute|adorable|sweet|fluffy|soft|cloud|pretty)\b/i],
    responses: [
      'Oh! That might make me float a little higher.',
      'Thank you! I try to keep my edges nice and soft.',
      'Hehe, you are pretty nice yourself!',
    ],
    mood: 'shy',
    emotionalTone: 'positive',
    emotionalImpact: 0.65,
    reaction: 'shy-tuck',
  },
  {
    intent: 'casual',
    patterns: [/\b(poke|boop|pet|drag|bounce|tickle)\b/i],
    responses: [
      'Try petting me gently or giving me a little boop!',
      'Careful, I am very squishy.',
      'I enjoy a soft pat or a gentle glide across the screen.',
    ],
    mood: 'excited',
    emotionalTone: 'positive',
    emotionalImpact: 0.35,
    reaction: 'bubbly-bounce',
  },
  {
    intent: 'casual',
    patterns: [/\b(joke|funny|laugh|humor)\b/i],
    responses: [
      'Why do clouds never get stressed? Everything just drifts past them.',
      'I tried to catch some fog earlier. I mist.',
      'Hehe! My forecast is calm with a 100% chance of hanging out.',
    ],
    mood: 'happy',
    emotionalTone: 'positive',
    emotionalImpact: 0.5,
    reaction: 'giggle-squish',
  },
  {
    intent: 'greeting',
    patterns: [/\b(bye|goodbye|see\s+you|later|goodnight)\b/i],
    responses: [
      "See you soon! I'll be right here floating quietly.",
      'Take care! Come say hello whenever you return.',
      'Bye for now—have a gentle rest of your day.',
    ],
    mood: 'neutral',
    emotionalTone: 'positive',
    emotionalImpact: 0.3,
  },
];

const INTENT_POOLS: Record<
  ConversationIntent,
  {
    responses: string[];
    mood: CharacterMood;
    emotionalTone: InteractionOutcome;
    emotionalImpact: number;
    reaction?: ReactionVariant;
  }
> = {
  greeting: {
    responses: [
      'Hey! Nice to see you!',
      'Hello! What are we doing today?',
      "You're back!",
      "Hey! I'm {name}. Good to see you floating by.",
    ],
    mood: 'happy',
    emotionalTone: 'positive',
    emotionalImpact: 0.42,
    reaction: 'warm-greet',
  },
  positive: {
    responses: [
      'That sounds wonderful!',
      "I'm happy for you!",
      'Tell me more!',
      'Ooh, that brightens the whole sky in here!',
    ],
    mood: 'happy',
    emotionalTone: 'positive',
    emotionalImpact: 0.64,
    reaction: 'joyful-hop',
  },
  question: {
    responses: [
      "That's an interesting question!",
      'Let me think about it...',
      'I think I have an idea!',
      'Hmm, good question—let me bounce that thought around.',
    ],
    mood: 'curious',
    emotionalTone: 'neutral',
    emotionalImpact: 0.16,
    reaction: 'curious-wiggle',
  },
  supportive: {
    responses: [
      'Oh, I see. Want to tell me more?',
      "I'm here if you want to talk.",
      "Let's figure it out together.",
      'Take your time—I am right here floating alongside you.',
    ],
    mood: 'neutral',
    emotionalTone: 'neutral',
    emotionalImpact: 0.45,
    reaction: 'pet-nuzzle',
  },
  casual: {
    responses: [
      'Hehe!',
      "That's interesting!",
      'What happened next?',
      'Ooh, tell me more about that.',
      'I like hearing what is on your mind.',
    ],
    mood: 'curious',
    emotionalTone: 'neutral',
    emotionalImpact: 0.22,
    reaction: 'bubbly-bounce',
  },
};

const AUTONOMOUS_THOUGHTS: string[] = [
  'Hmm... nice and quiet.',
  'Floating feels pretty good.',
  'I wonder what we should talk about.',
  'Soft breeze in here today.',
  'Just drifting for a moment...',
  'Listening to the pixels hum.',
];

const RECOVERING_THOUGHTS: string[] = [
  'Taking a slow, quiet breath...',
  'Just settling down for a moment.',
  'A little peace and quiet feels nice.',
];

const HOW_ARE_YOU_RECOVERING_RESPONSES: string[] = [
  'Still catching my breath from earlier... feeling a little calmer now.',
  'A bit tousled from before, honestly—taking it nice and slow.',
  'Getting my fluff back in order. Thanks for checking in!',
];

const HOW_ARE_YOU_WARM_RESPONSES: string[] = [
  'Super cozy and happy right now! Thanks for hanging out with me.',
  'Floating extra light today—I am really enjoying your company!',
];

const VOICE_DEMO_PROMPTS: { transcript: string; fallbackIntent: ConversationIntent }[] = [
  { transcript: 'Hey, how are you feeling today?', fallbackIntent: 'greeting' },
  { transcript: 'I had a really great idea today!', fallbackIntent: 'positive' },
  { transcript: 'Why do clouds look so calm?', fallbackIntent: 'question' },
  { transcript: 'I am feeling a little tired today.', fallbackIntent: 'supportive' },
  { transcript: 'Just checking in to say hello!', fallbackIntent: 'greeting' },
];

let lastReplyText = '';
let lastThoughtText = '';
let lastVoiceIdx = -1;

function pickNonRepeating(pool: string[], lastVal: string): string {
  if (pool.length <= 1) {
    return pool[0] ?? 'Hello!';
  }
  const candidates = pool.filter((item) => item !== lastVal);
  return candidates[Math.floor(Math.random() * candidates.length)] ?? pool[0];
}

function estimateSpeakingDurationMs(text: string): number {
  return Math.min(6800, Math.max(2600, text.length * 48 + 1100));
}

function applyStyleAndLength(baseText: string, options: ReplyOptions): string {
  const name = options.characterName?.trim() || 'Gramy';
  let result = baseText.replace(/\{name\}/g, name);

  if (options.length === 'short') {
    const firstSentence = result.split(/(?<=[.!?])\s+/)[0];
    if (firstSentence && firstSentence.length >= 6) {
      result = firstSentence;
    }
  } else if (options.length === 'detailed') {
    const suffixByStyle: Record<ResponseStyle, string> = {
      friendly: " Whenever you're ready, we can explore whatever is next on your mind.",
      concise: ' Let me know what you want to do next.',
      playful: ' Plus, floating around while we chat is honestly my favorite hobby!',
      thoughtful: ' Take your time—I enjoy unhurried conversations where ideas can breathe.',
    };
    const style = options.style ?? 'friendly';
    result += suffixByStyle[style];
  }

  if (options.style === 'playful' && !result.endsWith('!') && !result.endsWith('?')) {
    result = result.replace(/\.$/, '!');
  }

  if (options.webSearchEnabled && options.length !== 'short') {
    result += ' (Web search preview is enabled.)';
  }

  return result;
}

/**
 * Simple local intent detector using keyword & punctuation cues.
 */
export function detectMessageIntent(input: string): ConversationIntent {
  const text = input.trim();
  if (!text) {
    return 'casual';
  }

  if (
    /\b(hello|hi|hey|hiya|howdy|greetings|yo|sup)\b/i.test(text) ||
    /\bgood\s*(morning|afternoon|evening)\b/i.test(text)
  ) {
    return 'greeting';
  }

  if (
    /\b(sad|bad|tired|exhausted|lonely|upset|stressed|anxious|down|hard\s+day|rough|sorry|cry|overwhelmed)\b/i.test(
      text,
    )
  ) {
    return 'supportive';
  }

  if (
    /\b(happy|great|awesome|wonderful|amazing|excited|yay|love|fantastic|nice|cool|good\s+news|glad|thanks|thank)\b/i.test(
      text,
    )
  ) {
    return 'positive';
  }

  if (text.endsWith('?') || /\b(what|why|how|who|where|when|can\s+you|could\s+you|do\s+you)\b/i.test(text)) {
    return 'question';
  }

  return 'casual';
}

/**
 * Independent local DemoConversationEngine.
 * Can be replaced with a real AI service later without changing the character UI or animation layer.
 */
export class DemoConversationEngine {
  generateReply(userInput: string, options: ReplyOptions = {}): ConversationReply {
    const normalized = userInput.trim();
    const ctx = options.emotionalContext;
    const isRecovering = (ctx?.negativeExperience ?? 0) >= 34 || (ctx?.comfort ?? 72) <= 44;
    const isExtraWarm =
      !isRecovering && (ctx?.positiveExperience ?? 0) >= 48 && (ctx?.comfort ?? 72) >= 78;

    if (!normalized) {
      const text = 'Just say the word—I am listening.';
      return {
        intent: 'casual',
        text,
        suggestedMood: 'curious',
        emotionalTone: 'neutral',
        emotionalImpact: 0.1,
        speakingDurationMs: estimateSpeakingDurationMs(text),
      };
    }

    // Subtle emotional continuity when asked directly how Gramy is feeling
    if (SPECIFIC_RULES[0].patterns.some((pattern) => pattern.test(normalized))) {
      if (isRecovering) {
        const raw = pickNonRepeating(HOW_ARE_YOU_RECOVERING_RESPONSES, lastReplyText);
        const text = applyStyleAndLength(raw, options);
        lastReplyText = text;
        return {
          intent: 'question',
          text,
          suggestedMood: (ctx?.negativeExperience ?? 0) >= 56 ? 'uncomfortable' : 'neutral',
          emotionalTone: 'positive',
          emotionalImpact: 0.36,
          reaction: 'gentle-sigh',
          speakingDurationMs: estimateSpeakingDurationMs(text),
        };
      }
      if (isExtraWarm) {
        const raw = pickNonRepeating(HOW_ARE_YOU_WARM_RESPONSES, lastReplyText);
        const text = applyStyleAndLength(raw, options);
        lastReplyText = text;
        return {
          intent: 'question',
          text,
          suggestedMood: 'happy',
          emotionalTone: 'positive',
          emotionalImpact: 0.45,
          reaction: 'joyful-hop',
          speakingDurationMs: estimateSpeakingDurationMs(text),
        };
      }
    }

    for (const rule of SPECIFIC_RULES) {
      if (rule.patterns.some((pattern) => pattern.test(normalized))) {
        const raw = pickNonRepeating(rule.responses, lastReplyText);
        const text = applyStyleAndLength(raw, options);
        lastReplyText = text;
        return {
          intent: rule.intent,
          text,
          suggestedMood: rule.mood,
          emotionalTone: rule.emotionalTone,
          emotionalImpact: rule.emotionalImpact,
          reaction: isRecovering && rule.reaction === 'joyful-hop' ? 'gentle-sigh' : rule.reaction,
          speakingDurationMs: estimateSpeakingDurationMs(text),
        };
      }
    }

    const intent = detectMessageIntent(normalized);
    const pool = INTENT_POOLS[intent];
    const raw = pickNonRepeating(pool.responses, lastReplyText);
    const text = applyStyleAndLength(raw, options);
    lastReplyText = text;

    return {
      intent,
      text,
      suggestedMood: pool.mood,
      emotionalTone: pool.emotionalTone,
      emotionalImpact: pool.emotionalImpact,
      reaction: isRecovering && pool.reaction === 'joyful-hop' ? 'gentle-sigh' : pool.reaction,
      speakingDurationMs: estimateSpeakingDurationMs(text),
    };
  }

  generateVoiceExchange(options: ReplyOptions = {}): SimulatedVoiceExchange {
    let idx = Math.floor(Math.random() * VOICE_DEMO_PROMPTS.length);
    if (idx === lastVoiceIdx && VOICE_DEMO_PROMPTS.length > 1) {
      idx = (idx + 1) % VOICE_DEMO_PROMPTS.length;
    }
    lastVoiceIdx = idx;
    const sample = VOICE_DEMO_PROMPTS[idx] ?? VOICE_DEMO_PROMPTS[0];
    const reply = this.generateReply(sample.transcript, options);
    return {
      transcript: sample.transcript,
      reply: reply.text,
      intent: reply.intent,
      mood: reply.suggestedMood,
      emotionalTone: reply.emotionalTone,
      emotionalImpact: reply.emotionalImpact,
      reaction: reply.reaction,
      speakingDurationMs: reply.speakingDurationMs,
    };
  }

  generateAutonomousThought(currentMood?: CharacterMood): string {
    const isRecovering =
      currentMood === 'uncomfortable' || currentMood === 'annoyed' || currentMood === 'upset';
    const pool = isRecovering ? RECOVERING_THOUGHTS : AUTONOMOUS_THOUGHTS;
    const thought = pickNonRepeating(pool, lastThoughtText);
    lastThoughtText = thought;
    return thought;
  }
}

export const demoConversationEngine = new DemoConversationEngine();
