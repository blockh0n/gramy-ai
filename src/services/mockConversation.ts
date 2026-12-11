import type { CharacterMood } from '@/types/character';
import {
  demoConversationEngine,
  type ReplyOptions,
  type SimulatedVoiceExchange,
} from './demoConversationEngine';

export type { ReplyOptions, SimulatedVoiceExchange };

export interface GramyReplyResult {
  text: string;
  mood?: CharacterMood;
}

export function generateGramyReply(
  userInput: string,
  options: ReplyOptions = {},
): GramyReplyResult {
  const reply = demoConversationEngine.generateReply(userInput, options);
  return {
    text: reply.text,
    mood: reply.suggestedMood,
  };
}

export function generateGramyThought(): string {
  return demoConversationEngine.generateAutonomousThought();
}

export function generateVoiceDemoExchange(options: ReplyOptions = {}): SimulatedVoiceExchange {
  return demoConversationEngine.generateVoiceExchange(options);
}
