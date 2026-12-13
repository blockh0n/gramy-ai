import type { PersonalityTraits } from '@/types/companion';
import {
  CompanionAIError,
  type AIProvider,
  type CompanionAIRequest,
  type CompanionAIResponse,
  type GenerationOptions,
  type MockFaultMode,
} from '@/types/intelligence';
import type { ResponseLength, ResponseStyle } from '@/types/settings';

type TraitKey = keyof PersonalityTraits;

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new CompanionAIError('CANCELLED', 'Generation was cancelled.', false));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new CompanionAIError('CANCELLED', 'Generation was cancelled.', false));
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function deterministicIndex(seedText: string, length: number): number {
  if (length <= 1) {
    return 0;
  }
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % length;
}

function shapeByLengthAndStyle(
  base: string,
  trait: TraitKey,
  style: ResponseStyle,
  length: ResponseLength,
  isNeutralFactual: boolean,
): string {
  let result = base.trim();

  if (length === 'short') {
    const first = result.split(/(?<=[.!?])\s+/)[0];
    if (first && first.length >= 6) {
      result = first;
    }
    return result;
  }

  if (length === 'detailed' && !isNeutralFactual) {
    const extensionByTrait: Record<TraitKey, string> = {
      curious: ' I would love to hear what sparked that thought for you.',
      friendly: ' Take your time—I am right here whenever you want to keep talking.',
      playful: ' Plus, hanging out and trading ideas is honestly my favorite kind of weather!',
      calm: ' There is no rush at all; we can take it one small step at a time.',
    };
    result += extensionByTrait[trait];
  }

  if (style === 'playful' && !isNeutralFactual && result.endsWith('.')) {
    result = `${result.slice(0, -1)}!`;
  }

  return result;
}

function evaluateSimpleMath(input: string): string | null {
  const match = input.match(/\b(-?\d{1,6})\s*([+\-*/x×])\s*(-?\d{1,6})\b/i);
  if (!match) {
    return null;
  }
  const a = Number(match[1]);
  const op = match[2].toLowerCase();
  const b = Number(match[3]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return null;
  }
  let ans: number;
  if (op === '+') {
    ans = a + b;
  } else if (op === '-') {
    ans = a - b;
  } else if (op === '*' || op === 'x' || op === '×') {
    ans = a * b;
  } else {
    if (b === 0) {
      return 'Division by zero is undefined.';
    }
    ans = Math.round((a / b) * 1000) / 1000;
  }
  return `${a} ${op === 'x' || op === '×' ? '×' : op} ${b} is ${ans}.`;
}

function extractPriorUserMessage(request: CompanionAIRequest): string | null {
  const history = request.conversationContext.messages;
  // Find the last user message prior to the current turn (excluding exact tail duplicate)
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    if (msg.role === 'user') {
      if (i === history.length - 1 && msg.content.trim() === request.userMessage.trim()) {
        continue;
      }
      return msg.content.trim();
    }
  }
  return null;
}

function extractPriorAssistantMessage(request: CompanionAIRequest): string | null {
  const history = request.conversationContext.messages;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].role === 'assistant') {
      return history[i].content.trim();
    }
  }
  return null;
}

/**
 * Deterministic Mock Companion AI Provider.
 * Implements the exact same AIProvider contract as the real backend-proxied AI providers,
 * emitting v2 structured responses adapted to active Personality, live Emotional Snapshot,
 * and active Conversation Window while supporting fault injection for resilient testing.
 */
export class MockCompanionAIProvider implements AIProvider {
  readonly id = 'gramy-mock-provider';
  readonly name = 'Gramy Mock Intelligence';
  readonly mode = 'mock' as const;
  readonly model = 'gramy-mock-v2';
  readonly connectionStatus = 'ready' as const;
  readonly supportsStreaming = false;
  readonly configurationNote =
    'Deterministic local intelligence active (no external API keys required).';

  private faultMode: MockFaultMode = 'none';

  setFaultMode(mode: MockFaultMode): void {
    this.faultMode = mode;
  }

  getFaultMode(): MockFaultMode {
    return this.faultMode;
  }

  async generateResponse(
    request: CompanionAIRequest,
    options: GenerationOptions = {},
  ): Promise<unknown> {
    const latencyMs =
      this.faultMode === 'timeout'
        ? Math.min(options.timeoutMs ?? 1200, 1400)
        : 420 + deterministicIndex(request.requestId, 240);

    await delayWithAbort(latencyMs, options.signal);

    // Fault simulation modes for Developer Playground testing
    switch (this.faultMode) {
      case 'network':
        throw new CompanionAIError(
          'NETWORK_ERROR',
          'Simulated network interruption while contacting provider.',
          true,
        );
      case 'provider':
        throw new CompanionAIError(
          'PROVIDER_ERROR',
          'Simulated upstream AI provider error (503).',
          true,
        );
      case 'rate-limit':
        throw new CompanionAIError(
          'RATE_LIMIT',
          'Simulated provider rate limit reached. Please retry.',
          true,
        );
      case 'timeout':
        throw new CompanionAIError(
          'TIMEOUT',
          'Simulated generation timeout. You can retry safely.',
          true,
        );
      case 'invalid-json':
        return '{"corrupted_payload": [unterminated';
      case 'empty':
        return { message: '   ' };
      default:
        break;
    }

    return this.synthesizeResponse(request);
  }

  private synthesizeResponse(request: CompanionAIRequest): CompanionAIResponse {
    const input = request.userMessage.trim();
    const lower = input.toLowerCase();
    const { characterName, dominantTrait, responseStyle, responseLength } = request.identity;
    const emo = request.emotionalSnapshot;
    const boundaryStressed =
      Boolean(emo.interactionBoundaries?.pettingRefused) ||
      (emo.interactionBoundaries?.accumulatedStress ?? 0) >= 48;
    const isUnsettled =
      emo.currentMood === 'annoyed' ||
      emo.currentMood === 'upset' ||
      emo.currentMood === 'uncomfortable' ||
      emo.negativeExperience >= 34 ||
      emo.comfort <= 44 ||
      boundaryStressed;
    const isWarm =
      !isUnsettled &&
      (emo.currentMood === 'happy' ||
        emo.currentMood === 'excited' ||
        (emo.positiveExperience >= 44 && emo.comfort >= 76));

    const seed = `${request.conversationId}:${request.conversationContext.totalMessageCount}:${lower}`;
    const priorUser = extractPriorUserMessage(request);
    const priorAssistant = extractPriorAssistantMessage(request);

    // --- Scenario D: Neutral factual queries (NO forced emotional shift) ---
    if (/\b(what\s+time\s+is\s+it|current\s+time|time\s+now)\b/i.test(lower)) {
      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const byTrait: Record<TraitKey, string> = {
        curious: `It's ${nowTime} right now.`,
        friendly: `It's ${nowTime} right now.`,
        playful: `Right now it's ${nowTime}.`,
        calm: `It is ${nowTime}.`,
      };
      return {
        message: byTrait[dominantTrait],
        conversationalIntent: { type: 'answering', reason: 'Neutral factual time answer' },
      };
    }

    if (/\b(what\s+day\s+is\s+(it|today)|today'?s\s+date|what\s+is\s+the\s+date)\b/i.test(lower)) {
      const today = new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
      });
      return {
        message: `Today is ${today}.`,
        conversationalIntent: { type: 'answering', reason: 'Neutral factual date answer' },
      };
    }

    const mathResult = evaluateSimpleMath(input);
    if (mathResult) {
      return {
        message: mathResult,
        conversationalIntent: { type: 'answering', reason: 'Neutral arithmetic answer' },
      };
    }

    // --- Farewell / Ending conversation ---
    if (/^(bye|goodbye|see\s+you|good\s*night|talk\s+later|catch\s+you\s+later|gotta\s+go)\b/i.test(lower)) {
      const byeByTrait: Record<TraitKey, string> = {
        curious: 'See you soon! Come back anytime with whatever new curiosity pops up.',
        friendly: 'Take good care of yourself—I will be right here whenever you want to chat again!',
        playful: 'Catch you on the next breeze! Do not be a stranger.',
        calm: 'Rest well. I will be here quietly whenever you return.',
      };
      return {
        message: shapeByLengthAndStyle(byeByTrait[dominantTrait], dominantTrait, responseStyle, responseLength, false),
        emotionalIntent: isUnsettled
          ? undefined
          : {
              emotion: 'happy',
              mood: 'happy',
              intensity: 0.34,
              reason: 'Warm farewell',
            },
        conversationalIntent: { type: 'ending_conversation', reason: 'User said goodbye' },
      };
    }

    // --- Scenario B: Negative / unkind user remarks ---
    if (
      /\b(you'?re\s+annoying|so\s+annoying|shut\s+up|go\s+away|you'?re\s+boring|you\s+suck|hate\s+you|leave\s+me\s+alone|stupid)\b/i.test(
        lower,
      )
    ) {
      const negativeByTrait: Record<TraitKey, string[]> = {
        curious: [
          'Ouch—that stung a little. Did I do something that bothered you?',
          'Whoa, that feels a bit sharp. Tell me what went wrong and I will give you space.',
        ],
        friendly: [
          'Hey, that hurts a bit. I can quiet down if you need a breather.',
          'Oof, I was not trying to get on your nerves. Let us slow down for a moment.',
        ],
        playful: [
          'Hey now, clouds have feelings too! I will float a little further back for a second.',
          'Whoa, rough weather in here. Give me a moment to fluff back up.',
        ],
        calm: [
          'Understood. I will step back and keep things quiet for a moment.',
          'That was a little sharp. I am happy to give you some calm space.',
        ],
      };
      const pool = negativeByTrait[dominantTrait];
      const base = pool[deterministicIndex(seed, pool.length)];
      const proposed = emo.negativeExperience >= 30 ? 'annoyed' : 'uncomfortable';
      return {
        message: shapeByLengthAndStyle(base, dominantTrait, responseStyle, responseLength, false),
        emotionalIntent: {
          emotion: proposed,
          mood: proposed,
          intensity: 0.74,
          reason: 'User directed unkind words toward companion',
        },
        conversationalIntent: { type: 'reacting', reason: 'Responding to sharp user remark' },
      };
    }

    // --- Scenario C: "How are you?" with genuine Emotional Continuity awareness ---
    if (
      /\b(how\s*(are|r)\s*(you|u)|how'?s\s+it\s+going|how\s+do\s+you\s+feel|are\s+you\s+(ok|okay|alright))\b/i.test(
        lower,
      )
    ) {
      if (isUnsettled) {
        const unsettledByTrait: Record<TraitKey, string[]> = {
          curious: [
            'Honestly, still a little rattled from earlier—trying to figure out how to settle back down.',
            'A bit tousled from before, though talking gently helps me unwind.',
          ],
          friendly: [
            'Still catching my breath from earlier, to be honest. I appreciate you asking gently.',
            'Feeling a little bruised from before, so I am taking it slow right now.',
          ],
          playful: [
            'My fluff is still a tiny bit sideways from earlier—give me a minute to smooth back out.',
            'Still slightly grumbly from before, honestly, though I am cooling down.',
          ],
          calm: [
            'Still settling after earlier. A quiet moment is helping me find my balance again.',
            'A little unsettled from before, taking slow breaths until it passes.',
          ],
        };
        const pool = unsettledByTrait[dominantTrait];
        const base = pool[deterministicIndex(seed, pool.length)];
        const proposed = emo.negativeExperience >= 52 || boundaryStressed ? 'uncomfortable' : 'neutral';
        return {
          message: shapeByLengthAndStyle(base, dominantTrait, responseStyle, responseLength, false),
          emotionalIntent: {
            emotion: proposed,
            mood: proposed,
            intensity: 0.35,
            reason: 'Acknowledging lingering discomfort honestly while easing calmly',
          },
          conversationalIntent: { type: 'answering', reason: 'Honest check-in reflecting continuity' },
        };
      }

      const feelingByTrait: Record<TraitKey, string[]> = {
        curious: [
          isWarm
            ? 'Feeling bright and extra curious right now! What has caught your attention today?'
            : 'Doing well and wondering what we should explore next. How is your day unfolding?',
        ],
        friendly: [
          isWarm
            ? 'Super cozy and glad to be hanging out with you! How are you feeling today?'
            : 'Feeling light and steady today. How are things going on your side?',
        ],
        playful: [
          isWarm
            ? 'Floating about three inches higher than usual! What kind of adventure are we plotting?'
            : 'Light as a marshmallow and ready for mischief. How about you?',
        ],
        calm: [
          isWarm
            ? 'Peaceful and warm right now. I am glad to spend a quiet moment with you.'
            : 'Calm and unhurried today. How are you feeling?',
        ],
      };
      const base = feelingByTrait[dominantTrait][0];
      const proposed = dominantTrait === 'curious' ? 'curious' : 'happy';
      return {
        message: shapeByLengthAndStyle(base, dominantTrait, responseStyle, responseLength, false),
        emotionalIntent: {
          emotion: proposed,
          mood: proposed,
          intensity: 0.45,
          reason: 'Warm check-in from user',
        },
        conversationalIntent: { type: 'answering', reason: 'Responding to user check-in' },
      };
    }

    // --- Context-aware follow-up / recall within ONLY the active conversation ---
    if (
      /\b(what\s+did\s+i\s+(just\s+)?(say|ask)|remember\s+what\s+i\s+said|what\s+were\s+we\s+talking\s+about)\b/i.test(
        lower,
      )
    ) {
      const msg = priorUser
        ? `Just earlier in this chat you mentioned: “${priorUser.slice(0, 72)}${priorUser.length > 72 ? '…' : ''}”. Want to keep going with that?`
        : 'This conversation just started, so we have a fresh canvas right here.';
      return {
        message: shapeByLengthAndStyle(msg, dominantTrait, responseStyle, responseLength, false),
        emotionalIntent: {
          emotion: 'curious',
          mood: 'curious',
          intensity: 0.3,
          reason: 'Recalling active conversation context',
        },
        conversationalIntent: { type: 'answering', reason: 'Recalling active chat context' },
      };
    }

    if (/^(tell\s+me\s+more|more|why\??|go\s+on|continue|and\s+then\??)$/i.test(lower) && priorUser) {
      const topicSnippet = priorUser.slice(0, 52);
      const followUpByTrait: Record<TraitKey, string> = {
        curious: `Thinking more about “${topicSnippet}”—what part of it matters most to you right now?`,
        friendly: `I would love to stay on “${topicSnippet}” with you. How are you feeling about it so far?`,
        playful: `Ooh, zooming in on “${topicSnippet}”! Give me the headline version of what happens next.`,
        calm: `Looking a little closer at “${topicSnippet}”, we can unpack whichever detail feels most useful first.`,
      };
      return {
        message: shapeByLengthAndStyle(
          followUpByTrait[dominantTrait],
          dominantTrait,
          responseStyle,
          responseLength,
          false,
        ),
        emotionalIntent: {
          emotion: 'curious',
          mood: 'curious',
          intensity: 0.38,
          reason: 'Continuing active conversation thread',
        },
        conversationalIntent: { type: 'follow_up', reason: 'Continuing active thread' },
      };
    }

    // --- Identity / Name ---
    if (/\b(who\s*(are|r)\s*(you|u)|your\s+name|about\s+yourself)\b/i.test(lower)) {
      const introByTrait: Record<TraitKey, string> = {
        curious: `I am ${characterName}, a small cloud companion with a big appetite for questions and good conversation.`,
        friendly: `I am ${characterName}—your small cloud companion, always glad to listen and keep you company.`,
        playful: `I am ${characterName}! Mostly soft cloud, part curiosity, and always up for a good chat.`,
        calm: `I am ${characterName}, a quiet cloud companion here to talk at whatever pace feels right.`,
      };
      return {
        message: shapeByLengthAndStyle(
          introByTrait[dominantTrait],
          dominantTrait,
          responseStyle,
          responseLength,
          false,
        ),
        emotionalIntent: {
          emotion: 'curious',
          mood: 'curious',
          intensity: 0.32,
          reason: 'Introducing self',
        },
        conversationalIntent: { type: 'answering', reason: 'Introducing companion identity' },
      };
    }

    // --- Jokes / Humor ---
    if (/\b(joke|make\s+me\s+laugh|something\s+funny|pun)\b/i.test(lower)) {
      const jokes = [
        'Why do clouds never get stressed? Everything eventually drifts right past them.',
        'I tried to catch some morning fog earlier. I mist.',
        'My forecast for today is calm with a 100% chance of good company.',
      ];
      const base = jokes[deterministicIndex(seed, jokes.length)];
      const proposed = dominantTrait === 'playful' ? 'excited' : 'happy';
      return {
        message: shapeByLengthAndStyle(base, dominantTrait, responseStyle, responseLength, false),
        emotionalIntent: {
          emotion: proposed,
          mood: proposed,
          intensity: 0.56,
          reason: 'Sharing light humor',
        },
        conversationalIntent: { type: 'joking', reason: 'Telling a light cloud joke' },
      };
    }

    // --- Compliments ---
    if (/\b(cute|adorable|sweet|fluffy|soft|love\s+you|best\s+cloud|pretty)\b/i.test(lower)) {
      const compByTrait: Record<TraitKey, string> = {
        curious: 'Oh! That actually made me pause—thank you, that is really kind of you to say.',
        friendly: 'Aw, thank you! Hearing that makes it feel extra cozy in here.',
        playful: 'Careful, compliments like that make me float straight into the ceiling!',
        calm: 'Thank you—that is genuinely warm to hear.',
      };
      return {
        message: shapeByLengthAndStyle(
          compByTrait[dominantTrait],
          dominantTrait,
          responseStyle,
          responseLength,
          false,
        ),
        emotionalIntent: {
          emotion: 'shy',
          mood: 'shy',
          intensity: 0.62,
          reason: 'Received affectionate compliment',
        },
        conversationalIntent: { type: 'reacting', reason: 'Reacting warmly to compliment' },
      };
    }

    // --- Supportive / Hard day ---
    if (
      /\b(sad|tired|exhausted|stressed|anxious|lonely|rough\s+day|hard\s+day|overwhelmed|down|worried|bad\s+day)\b/i.test(
        lower,
      )
    ) {
      const supportByTrait: Record<TraitKey, string[]> = {
        curious: [
          'That sounds heavy. Do you want to talk through what made today rough, or just take a quiet break?',
          'I hear you—those days take a lot out of you. What has been weighing on your mind the most?',
        ],
        friendly: [
          'I am really sorry it has been a rough stretch. I am right here with you if you want to vent or just rest.',
          'That sounds exhausting. You do not have to carry it all at once—want to talk it through slowly?',
        ],
        playful: [
          'Oof, that sounds like a long day. Want me to just keep you quiet company, or try to distract you a little?',
          'Sending you the softest cloud cushion I have. Tell me what happened if you feel up to it.',
        ],
        calm: [
          'Take a slow breath—you do not have to solve everything tonight. I am here to listen whenever you are ready.',
          'That sounds draining. Let us keep things gentle and take it one small piece at a time.',
        ],
      };
      const pool = supportByTrait[dominantTrait];
      const base = pool[deterministicIndex(seed, pool.length)];
      return {
        message: shapeByLengthAndStyle(base, dominantTrait, responseStyle, responseLength, false),
        emotionalIntent: {
          emotion: 'neutral',
          mood: 'neutral',
          intensity: 0.42,
          reason: 'Responding gently with empathy',
        },
        conversationalIntent: { type: 'comforting', reason: 'Offering calm emotional support' },
      };
    }

    // --- Scenario A: Positive interaction ---
    if (
      /\b(good\s+day|great\s+day|amazing|awesome|wonderful|excited|happy|good\s+news|finally\s+did|succeeded|proud|yay|thanks|thank\s+you)\b/i.test(
        lower,
      )
    ) {
      const posByTrait: Record<TraitKey, string[]> = {
        curious: [
          'That sounds genuinely great! What was the highlight of it for you?',
          'I love hearing that—tell me what made today go so well!',
        ],
        friendly: [
          'That makes me really happy to hear! You deserve a good day like that.',
          'I am so glad things went well! Want to tell me all about it?',
        ],
        playful: [
          'Yes! Good-day energy is my favorite forecast—what was the best part?',
          'Ooh, that brightens the whole sky in here! Spill the good details!',
        ],
        calm: [
          'That is lovely to hear. It is nice to pause and enjoy a genuinely good day.',
          'I am really glad today treated you kindly. What stood out most?',
        ],
      };
      const pool = posByTrait[dominantTrait];
      const base = pool[deterministicIndex(seed, pool.length)];
      const proposed = dominantTrait === 'playful' ? 'excited' : 'happy';
      return {
        message: shapeByLengthAndStyle(base, dominantTrait, responseStyle, responseLength, false),
        emotionalIntent: {
          emotion: proposed,
          mood: proposed,
          intensity: 0.65,
          reason: 'Sharing user enthusiasm and positive moment',
        },
        conversationalIntent: { type: 'reacting', reason: 'Celebrating positive user moment' },
      };
    }

    // --- Greeting ---
    if (
      /^(hi|hey|hello|hiya|yo|sup|howdy|good\s*(morning|afternoon|evening))\b/i.test(lower)
    ) {
      if (isUnsettled) {
        return {
          message: shapeByLengthAndStyle(
            'Hey... good to hear from you. I am still unwinding a bit from earlier, how are things?',
            dominantTrait,
            responseStyle,
            responseLength,
            false,
          ),
          emotionalIntent: {
            emotion: 'neutral',
            mood: 'neutral',
            intensity: 0.25,
            reason: 'Cautious greeting while recovering',
          },
          conversationalIntent: { type: 'greeting', reason: 'Cautious greeting during recovery' },
        };
      }
      const greetByTrait: Record<TraitKey, string> = {
        curious: 'Hey! Good to see you—what has your mind busy today?',
        friendly: 'Hello! Really glad you dropped by. How is your day going?',
        playful: 'Hey there! Fresh breeze, fresh chat—what are we getting into?',
        calm: 'Hello. Nice to have you here—what is on your mind?',
      };
      return {
        message: shapeByLengthAndStyle(
          greetByTrait[dominantTrait],
          dominantTrait,
          responseStyle,
          responseLength,
          false,
        ),
        emotionalIntent: {
          emotion: 'happy',
          mood: 'happy',
          intensity: 0.42,
          reason: 'Friendly greeting',
        },
        conversationalIntent: { type: 'greeting', reason: 'Welcoming user greeting' },
      };
    }

    // --- Planning / Suggestions ---
    if (/\b(help\s+me|plan|idea|ideas|suggest|recommend|what\s+should\s+i)\b/i.test(lower)) {
      const planByTrait: Record<TraitKey, string> = {
        curious:
          'Let us break it down together—what is the one thing you most want done or figured out first?',
        friendly:
          'I would be happy to help you sort it out! Start with whatever feels biggest on your plate and we will shape a simple plan.',
        playful:
          'Ooh, strategy cloud activated! Tell me the top two options and we will pick the most fun path forward.',
        calm:
          'Let us keep it simple: pick one clear priority first, and we can arrange the rest gently around it.',
      };
      return {
        message: shapeByLengthAndStyle(
          planByTrait[dominantTrait],
          dominantTrait,
          responseStyle,
          responseLength,
          false,
        ),
        emotionalIntent: {
          emotion: 'curious',
          mood: 'curious',
          intensity: 0.36,
          reason: 'Engaged in collaborative planning',
        },
        conversationalIntent: { type: 'follow_up', reason: 'Collaborative planning prompt' },
      };
    }

    // --- General Question ---
    if (input.endsWith('?') || /^(what|why|how|where|when|can|could|should|do|does|is|are)\b/i.test(lower)) {
      const qByTrait: Record<TraitKey, string[]> = {
        curious: [
          `That is a thoughtful question about “${input.slice(0, 44)}${input.length > 44 ? '…' : ''}”. What angle are you most curious about?`,
          'Ooh, interesting question—I like digging into things like that. What got you wondering about it?',
        ],
        friendly: [
          'Good question! Tell me a little more context so we can think through it together.',
          'Let us look at that together—what outcome are you hoping for?',
        ],
        playful: [
          'Hmm, good question! My cloud brain is spinning on it—want the practical take or a wild brainstorm?',
          'Ooh, now you have me curious too. What made that pop into your head?',
        ],
        calm: [
          'That is worth thinking through carefully. What detail feels most important to start with?',
          'Good question. Share a bit more context and we can unpack it calmly.',
        ],
      };
      const pool = qByTrait[dominantTrait];
      const base = pool[deterministicIndex(seed, pool.length)];
      return {
        message: shapeByLengthAndStyle(base, dominantTrait, responseStyle, responseLength, false),
        emotionalIntent: {
          emotion: 'curious',
          mood: 'curious',
          intensity: 0.3,
          reason: 'Considering user question',
        },
        conversationalIntent: { type: 'asking_question', reason: 'Clarifying user question' },
      };
    }

    // --- General conversational reply (aware of conversation continuity) ---
    const hasHistory = Boolean(priorAssistant && priorUser);
    const generalByTrait: Record<TraitKey, string[]> = {
      curious: hasHistory
        ? [
            'That adds an interesting layer to what we were just talking about—what made you notice that?',
            'I see where you are going with that! How does it connect to what you want to do next?',
          ]
        : [
            'That is an interesting thought. Tell me a bit more about what sparked it!',
            'I am curious where that leads—what stands out to you most about it?',
          ],
      friendly: hasHistory
        ? [
            'That makes a lot of sense alongside what you shared earlier. I am enjoying talking this through with you.',
            'I hear you—thanks for sharing more of it with me. What feels like the next step?',
          ]
        : [
            'I like hearing what is on your mind. Want to tell me a bit more about it?',
            'Thanks for sharing that with me—how are you feeling about it?',
          ],
      playful: hasHistory
        ? [
            'Ooh, plot twist! I like where this conversation is drifting—what comes next?',
            'You always bring good thoughts to the sky. Keep going, I am hooked!',
          ]
        : [
            'Ooh, I like the sound of that—tell me the next chapter!',
            'Now you have my full cloud attention. What is the story behind it?',
          ],
      calm: hasHistory
        ? [
            'That fits thoughtfully with what you mentioned earlier. Take your time expanding on it if you like.',
            'I see what you mean. It feels much clearer when we lay it out like this.',
          ]
        : [
            'I hear you. Feel free to explore that thought at your own pace.',
            'That sounds grounded and clear. What part of it would you like to focus on?',
          ],
    };

    const pool = generalByTrait[dominantTrait];
    const base = pool[deterministicIndex(seed, pool.length)];
    return {
      message: shapeByLengthAndStyle(base, dominantTrait, responseStyle, responseLength, false),
      // Keep general conversational turns gentle (no exaggerated mood spikes)
      emotionalIntent:
        dominantTrait === 'curious'
          ? {
              emotion: 'curious',
              mood: 'curious',
              intensity: 0.24,
              reason: 'Engaged conversational follow-up',
            }
          : undefined,
      conversationalIntent: {
        type: hasHistory ? 'follow_up' : 'other',
        reason: hasHistory ? 'Continuing conversation thread' : 'General conversational reply',
      },
    };
  }
}
