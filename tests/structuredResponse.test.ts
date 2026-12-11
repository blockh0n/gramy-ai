import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUPPORTED_COMPANION_EMOTIONS,
  validateAndNormalizeCompanionResponse,
} from '../shared/companionResponseContract.ts';
import { parseAndValidateAIResponse } from '@/intelligence/responseParser';
import { CompanionAIError } from '@/types/intelligence';

test('valid structured v2 JSON response parses cleanly without sanitization notes', () => {
  const raw = JSON.stringify({
    message: 'That sounds like a really bright spot in your day!',
    emotionalIntent: {
      emotion: 'happy',
      intensity: 0.65,
      reason: 'User shared happy news',
    },
    conversationalIntent: {
      type: 'reacting',
      reason: 'Celebrating positive update',
    },
  });

  const validated = parseAndValidateAIResponse(raw);
  assert.equal(validated.validationStatus, 'valid');
  assert.deepEqual(validated.validationNotes, []);
  assert.equal(validated.message, 'That sounds like a really bright spot in your day!');
  assert.equal(validated.emotionalIntent?.emotion, 'happy');
  assert.equal(validated.emotionalIntent?.mood, 'happy');
  assert.equal(validated.emotionalIntent?.intensity, 0.65);
  assert.equal(validated.conversationalIntent, 'reacting');
  assert.equal(validated.conversationalIntentReason, 'Celebrating positive update');
});

test('missing optional emotionalIntent and conversationalIntent succeed cleanly', () => {
  const validated = parseAndValidateAIResponse({ message: 'It is 3:15 PM.' });
  assert.equal(validated.validationStatus, 'valid');
  assert.equal(validated.message, 'It is 3:15 PM.');
  assert.equal(validated.emotionalIntent, null);
  assert.equal(validated.conversationalIntent, 'answering');
  assert.equal(validated.normalizedResponse.emotionalIntent, undefined);
});

test('backward-compatible v1 mood and conversationalIntent aliases normalize cleanly', () => {
  const result = validateAndNormalizeCompanionResponse({
    message: 'Want to talk through what happened?',
    emotionalIntent: { mood: 'curious', intensity: 0.4 },
    conversationalIntent: { type: 'support' },
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.response.emotionalIntent?.emotion, 'curious');
    assert.equal(result.response.emotionalIntent?.mood, 'curious');
    assert.equal(result.response.conversationalIntent?.type, 'comforting');
    assert.equal(result.validationStatus, 'sanitized');
  }
});

test('unsupported emotion is safely ignored while preserving valid message', () => {
  const validated = parseAndValidateAIResponse({
    message: 'Whoa, that is quite a plot twist!',
    emotionalIntent: {
      emotion: 'hyper_galactic_fury',
      intensity: 0.9,
    },
    conversationalIntent: { type: 'reacting' },
  });

  assert.equal(validated.message, 'Whoa, that is quite a plot twist!');
  assert.equal(validated.emotionalIntent, null);
  assert.equal(validated.validationStatus, 'sanitized');
  assert.ok(
    validated.validationNotes.some((note) => note.includes('Ignored unsupported emotion')),
  );
});

test('controlled emotion aliases map strictly onto Character Engine moods', () => {
  const validated = parseAndValidateAIResponse({
    message: 'I am really glad that worked out for you.',
    emotionalIntent: { emotion: 'cheerful', intensity: 1.9 },
  });

  assert.equal(validated.emotionalIntent?.emotion, 'happy');
  assert.ok(
    (SUPPORTED_COMPANION_EMOTIONS as readonly string[]).includes(
      validated.emotionalIntent?.emotion ?? '',
    ),
  );
  assert.equal(validated.emotionalIntent?.intensity, 1);
  assert.equal(validated.validationStatus, 'sanitized');
});

test('forbidden command and reasoning fields are stripped and noted', () => {
  const validated = parseAndValidateAIResponse({
    message: 'All set here.',
    animation: 'spin-wildly',
    forceMood: 'excited',
    reasoning: 'secret chain of thought',
    state: 'sleeping',
  });

  assert.equal(validated.message, 'All set here.');
  assert.equal(validated.validationStatus, 'sanitized');
  assert.equal('animation' in validated.normalizedResponse, false);
  assert.equal('forceMood' in validated.normalizedResponse, false);
  assert.equal('reasoning' in validated.normalizedResponse, false);
  assert.equal('state' in validated.normalizedResponse, false);
  assert.ok(validated.validationNotes.length >= 4);
});

test('nested JSON inside message is unwrapped cleanly without exposing raw metadata', () => {
  const validated = parseAndValidateAIResponse({
    message: '{"message": "Clean inner reply!", "emotionalIntent": {"emotion": "happy"}}',
  });

  assert.equal(validated.message, 'Clean inner reply!');
  assert.equal(validated.validationStatus, 'sanitized');
});

test('truncated JSON with valid message recovers message and discards broken metadata', () => {
  const truncated =
    '{"message": "Still catching my breath, thanks for asking.", "emotionalIntent": {"emotion": "un';
  const validated = parseAndValidateAIResponse(truncated);

  assert.equal(validated.message, 'Still catching my breath, thanks for asking.');
  assert.equal(validated.emotionalIntent, null);
  assert.equal(validated.validationStatus, 'sanitized');
});

test('unrecoverable malformed JSON is rejected with INVALID_RESPONSE', () => {
  assert.throws(
    () => parseAndValidateAIResponse('{"broken_json": [unterminated'),
    (err: unknown) => err instanceof CompanionAIError && err.code === 'INVALID_RESPONSE',
  );
});

test('empty, whitespace-only, or null payloads are rejected with EMPTY_RESPONSE', () => {
  for (const bad of [null, undefined, '', '   ', { message: '   ' }]) {
    assert.throws(
      () => parseAndValidateAIResponse(bad),
      (err: unknown) => err instanceof CompanionAIError && err.code === 'EMPTY_RESPONSE',
    );
  }
});
