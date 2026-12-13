import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ref } from 'vue';
import { parse as parseSfc, compileScript, compileTemplate } from '@vue/compiler-sfc';
import {
  CHARACTER_SCALE,
  CHARACTER_SIZE_OPTIONS,
  DEFAULT_CHARACTER_SIZE,
  getCharacterScaleFactor,
  isValidCharacterSize,
  normalizeCharacterSize,
  resolveResponsiveCharacterSizePx,
} from '@/core/characterScale';
import {
  APP_SETTINGS_STORAGE_KEY,
  DEFAULT_APP_SETTINGS,
  normalizeAppSettings,
  useAppSettings,
  type SettingsStorageAdapter,
} from '@/composables/useAppSettings';
import { computeSidebarWidth } from '@/composables/useAppLayout';
import { useCharacterInteraction } from '@/composables/useCharacterInteraction';
import type { DragPhysicsState } from '@/types/character';

function createMemoryStorage(initialEntries: Record<string, string> = {}): SettingsStorageAdapter & {
  dump: () => Record<string, string>;
} {
  const store = new Map<string, string>(Object.entries(initialEntries));
  return {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    dump(): Record<string, string> {
      return Object.fromEntries(store.entries());
    },
  };
}

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');
}

test('Centralized character scale configuration defines sm, md, and lg options and normalizes inputs', () => {
  assert.equal(DEFAULT_CHARACTER_SIZE, 'md');
  assert.equal(CHARACTER_SCALE.md, 1);
  assert.ok(CHARACTER_SCALE.sm < CHARACTER_SCALE.md);
  assert.ok(CHARACTER_SCALE.md < CHARACTER_SCALE.lg);

  assert.deepEqual(
    CHARACTER_SIZE_OPTIONS.map((o) => ({
      id: o.id,
      label: o.label,
      description: o.description,
    })),
    [
      { id: 'sm', label: 'Small', description: 'Compact character presentation' },
      { id: 'md', label: 'Medium', description: 'Balanced default size' },
      { id: 'lg', label: 'Large', description: 'Larger character presentation' },
    ],
  );

  assert.equal(isValidCharacterSize('sm'), true);
  assert.equal(isValidCharacterSize('md'), true);
  assert.equal(isValidCharacterSize('lg'), true);
  assert.equal(isValidCharacterSize('xl'), false);
  assert.equal(isValidCharacterSize(null), false);

  assert.equal(normalizeCharacterSize('sm'), 'sm');
  assert.equal(normalizeCharacterSize('lg'), 'lg');
  assert.equal(normalizeCharacterSize('giant'), 'md');
  assert.equal(normalizeCharacterSize(undefined), 'md');
  assert.equal(normalizeCharacterSize(123), 'md');

  assert.equal(getCharacterScaleFactor('sm'), CHARACTER_SCALE.sm);
  assert.equal(getCharacterScaleFactor('md'), CHARACTER_SCALE.md);
  assert.equal(getCharacterScaleFactor('lg'), CHARACTER_SCALE.lg);
  assert.equal(getCharacterScaleFactor('invalid'), CHARACTER_SCALE.md);
});

test('Settings persistence stores, restores, migrates legacy payloads, and safely falls back on invalid characterSize', () => {
  // 1. Fresh initialization defaults to 'md'
  const freshStorage = createMemoryStorage();
  const initialController = useAppSettings({ storage: freshStorage });
  assert.equal(initialController.settings.character.characterSize, 'md');

  // 2. Updating characterSize immediately persists without confirmation
  initialController.settings.character.characterSize = 'lg';
  const rawSaved = freshStorage.getItem(APP_SETTINGS_STORAGE_KEY);
  assert.ok(rawSaved, 'Expected settings to persist immediately on mutation');
  assert.equal(JSON.parse(rawSaved).character.characterSize, 'lg');

  // 3. Startup restoration restores persisted 'lg'
  const restoredController = useAppSettings({ storage: freshStorage });
  assert.equal(restoredController.settings.character.characterSize, 'lg');

  // Calling setCharacterSize updates and persists 'sm'
  restoredController.setCharacterSize('sm');
  assert.equal(restoredController.settings.character.characterSize, 'sm');
  const afterSmall = useAppSettings({ storage: freshStorage });
  assert.equal(afterSmall.settings.character.characterSize, 'sm');

  // 4. Backward compatibility: legacy saved settings missing characterSize preserve other fields and default to 'md'
  const legacyPayload = {
    general: {
      characterName: 'Milo',
      language: 'Français',
      appearance: 'light',
      soundEffects: false,
    },
    character: {
      idleAnimationsEnabled: false,
      animationIntensity: 1.45,
      interactionSensitivity: 0.85,
      autoMoodEnabled: false,
    },
    voice: {
      voiceResponsesEnabled: false,
      volume: 0.45,
      speed: 1.25,
      selectedVoice: 'calm-echo',
    },
  };
  const legacyStorage = createMemoryStorage({
    [APP_SETTINGS_STORAGE_KEY]: JSON.stringify(legacyPayload),
  });
  const legacyRestored = useAppSettings({ storage: legacyStorage });
  assert.equal(legacyRestored.settings.character.characterSize, 'md');
  assert.equal(legacyRestored.settings.general.characterName, 'Milo');
  assert.equal(legacyRestored.settings.general.appearance, 'light');
  assert.equal(legacyRestored.settings.character.idleAnimationsEnabled, false);
  assert.equal(legacyRestored.settings.character.animationIntensity, 1.45);
  assert.equal(legacyRestored.settings.character.autoMoodEnabled, false);
  assert.equal(legacyRestored.settings.voice.selectedVoice, 'calm-echo');

  // 5. Invalid characterSize falls back to 'md' without resetting other valid settings
  const invalidSizeStorage = createMemoryStorage({
    [APP_SETTINGS_STORAGE_KEY]: JSON.stringify({
      general: { characterName: 'Nimbus', appearance: 'light' },
      character: {
        characterSize: 'mega-xl',
        animationIntensity: 1.5,
        autoMoodEnabled: false,
      },
    }),
  });
  const invalidSizeRestored = useAppSettings({ storage: invalidSizeStorage });
  assert.equal(invalidSizeRestored.settings.character.characterSize, 'md');
  assert.equal(invalidSizeRestored.settings.general.characterName, 'Nimbus');
  assert.equal(invalidSizeRestored.settings.general.appearance, 'light');
  assert.equal(invalidSizeRestored.settings.character.animationIntensity, 1.5);
  assert.equal(invalidSizeRestored.settings.character.autoMoodEnabled, false);

  // 6. Malformed JSON recovers cleanly to defaults
  const brokenStorage = createMemoryStorage({
    [APP_SETTINGS_STORAGE_KEY]: '{not-valid-json',
  });
  const brokenRestored = useAppSettings({ storage: brokenStorage });
  assert.deepEqual(brokenRestored.settings.character, DEFAULT_APP_SETTINGS.character);
  assert.equal(normalizeAppSettings(null).character.characterSize, 'md');
});

test('Responsive character scaling respects Mobile, Tablet, and Desktop bounds without mutating user preference', () => {
  const viewports = [
    { name: 'Mobile SE', width: 375, height: 667 },
    { name: 'Mobile Modern', width: 390, height: 844 },
    { name: 'Small Tablet', width: 768, height: 1024 },
    { name: 'Large Tablet', width: 1024, height: 768 },
    { name: 'Desktop', width: 1280, height: 800 },
    { name: 'Large Desktop', width: 1920, height: 1080 },
  ];

  for (const vp of viewports) {
    const sm = resolveResponsiveCharacterSizePx({
      size: 'sm',
      viewportWidth: vp.width,
      viewportHeight: vp.height,
    });
    const md = resolveResponsiveCharacterSizePx({
      size: 'md',
      viewportWidth: vp.width,
      viewportHeight: vp.height,
    });
    const lg = resolveResponsiveCharacterSizePx({
      size: 'lg',
      viewportWidth: vp.width,
      viewportHeight: vp.height,
    });

    assert.ok(sm < md, `${vp.name}: sm (${sm}) should be smaller than md (${md})`);
    assert.ok(md < lg, `${vp.name}: lg (${lg}) should be larger than md (${md})`);
    assert.ok(lg <= vp.width - 28, `${vp.name}: lg (${lg}) must not overflow viewport width`);
    assert.ok(lg <= vp.height * 0.65, `${vp.name}: lg (${lg}) must stay within stage height`);
  }

  // Verify Medium preserves original 210px mobile and 336px large desktop dimensions
  assert.equal(
    resolveResponsiveCharacterSizePx({ size: 'md', viewportWidth: 375, viewportHeight: 667 }),
    210,
  );
  assert.equal(
    resolveResponsiveCharacterSizePx({ size: 'md', viewportWidth: 1920, viewportHeight: 1080 }),
    336,
  );

  // Small Tablet (601px) with sidebar open constrains rendered lg size cleanly without altering saved preference
  const storage = createMemoryStorage();
  const appSettings = useAppSettings({ storage });
  appSettings.setCharacterSize('lg');

  const sidebarWidth = computeSidebarWidth(601);
  const primaryInnerWidth = 601 - sidebarWidth - 40; // 40px .home-stage horizontal padding
  const constrainedSize = resolveResponsiveCharacterSizePx({
    size: appSettings.settings.character.characterSize,
    viewportWidth: 601,
    viewportHeight: 900,
    containerWidth: primaryInnerWidth,
  });

  assert.ok(constrainedSize <= primaryInnerWidth);
  assert.equal(appSettings.settings.character.characterSize, 'lg');
});

test('SettingsCharacterSection, GramyCharacter, and HomeView compile cleanly and preserve transform isolation', () => {
  const files = [
    'src/components/settings/SettingsCharacterSection.vue',
    'src/components/character/GramyCharacter.vue',
    'src/views/HomeView.vue',
  ] as const;

  for (const file of files) {
    const source = readProjectFile(file);
    const { descriptor, errors } = parseSfc(source, { filename: file });
    assert.equal(errors.length, 0, `Parse errors in ${file}`);
    compileScript(descriptor, { id: file });
    if (descriptor.template) {
      const tpl = compileTemplate({
        id: file,
        filename: file,
        source: descriptor.template.content,
      });
      assert.equal(tpl.errors.length, 0, `Template errors in ${file}`);
    }
  }

  const settingsCharacterSource = readProjectFile(
    'src/components/settings/SettingsCharacterSection.vue',
  );
  assert.match(settingsCharacterSource, /settings\.character\.size\.title/);
  assert.match(settingsCharacterSource, /settings\.character\.size\.description/);
  assert.match(settingsCharacterSource, /role="radiogroup"/);
  assert.match(settingsCharacterSource, /role="radio"/);
  assert.match(settingsCharacterSource, /CHARACTER_SIZE_OPTIONS/);
  assert.match(settingsCharacterSource, /selectCharacterSize\(opt\.id\)/);
  assert.doesNotMatch(settingsCharacterSource, /Apply|Save changes|Confirm/i);

  const gramySource = readProjectFile('src/components/character/GramyCharacter.vue');
  assert.match(gramySource, /characterSize\?:/);
  assert.match(gramySource, /'--gramy-scale': String\(characterScaleRef\)/);
  assert.match(gramySource, /data-character-size="characterSizeRef"/);
  assert.match(gramySource, /--gramy-resolved-size:/);
  assert.match(gramySource, /aspect-ratio:\s*1 \/ 1/);
  // Scale never applies transform on .gramy-stage root or .gramy-drag-wrapper
  const stageRootProps =
    gramySource.match(/\.gramy-stage\s*\{([\s\S]*?)@include reduced-motion/)?.[1] ?? '';
  assert.ok(stageRootProps.length > 0);
  assert.doesNotMatch(stageRootProps, /transform\s*:/);
  const dragWrapperBlock =
    gramySource.match(/\.gramy-drag-wrapper\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.ok(dragWrapperBlock.length > 0);
  assert.doesNotMatch(dragWrapperBlock, /transform\s*:/);

  const homeSource = readProjectFile('src/views/HomeView.vue');
  assert.match(homeSource, /:character-size="settings\.character\.characterSize"/);
  assert.doesNotMatch(homeSource, /<GramyCharacter[^>]*v-if=/);
});

test('Character interaction hitbox, face-zone poke, tap, and drag remain aligned across sm, md, and lg sizes', () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;

  const mockWindow = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const mockDocument = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as Record<string, unknown>).window = mockWindow;
  (globalThis as Record<string, unknown>).document = mockDocument;

  try {
    for (const stageSizePx of [168, 210, 403]) {
      let tapCount = 0;
      let pokeCount = 0;
      let dragMoved: { x: number; y: number } | null = null;
      let capturedPointerId: number | null = null;

      const dragPhysics: DragPhysicsState = {
        isPressed: false,
        isDragging: false,
        targetX: 0,
        targetY: 0,
        currentX: 0,
        currentY: 0,
        velocityX: 0,
        velocityY: 0,
        pressAmount: 0,
      };

      const rectLeft = 200;
      const rectTop = 120;
      const triggerEl = {
        getBoundingClientRect: () => ({
          left: rectLeft,
          top: rectTop,
          width: stageSizePx,
          height: stageSizePx,
          right: rectLeft + stageSizePx,
          bottom: rectTop + stageSizePx,
          x: rectLeft,
          y: rectTop,
          toJSON: () => ({}),
        }),
        setPointerCapture: (id: number) => {
          capturedPointerId = id;
        },
        hasPointerCapture: (id: number) => capturedPointerId === id,
        releasePointerCapture: (id: number) => {
          if (capturedPointerId === id) {
            capturedPointerId = null;
          }
        },
      } as unknown as HTMLButtonElement;

      const triggerRef = ref<HTMLButtonElement | null>(triggerEl);
      const createControllerForGesture = () =>
        useCharacterInteraction({
          triggerRef,
          dragPhysics,
          callbacks: {
            onTap: () => {
              tapCount += 1;
            },
            onDoubleTap: () => {
              doubleTapCount += 1;
            },
            onHoldChange: () => {},
            onPet: () => {},
            onPoke: () => {
              pokeCount += 1;
            },
            onPressChange: () => {},
            onDragStart: () => {},
            onDragMove: (x, y) => {
              dragMoved = { x, y };
            },
            onDragEnd: () => {},
          },
        });

      let doubleTapCount = 0;

      // 1. Face-zone center (relX=0.5, relY=0.44) triggers poke at every scale
      const pokeController = createControllerForGesture();
      const faceX = rectLeft + stageSizePx * 0.5;
      const faceY = rectTop + stageSizePx * 0.44;
      pokeController.handlePointerDown({
        button: 0,
        pointerType: 'mouse',
        pointerId: 1,
        clientX: faceX,
        clientY: faceY,
      } as PointerEvent);
      pokeController.finishPointerInteraction(
        {
          pointerId: 1,
          clientX: faceX,
          clientY: faceY,
        } as PointerEvent,
        false,
      );
      assert.equal(pokeCount, 1, `Expected poke at scaled size ${stageSizePx}px`);

      // 2. Outer body tap (relX=0.18, relY=0.72) triggers tap rather than poke
      const tapController = createControllerForGesture();
      const bodyX = rectLeft + stageSizePx * 0.18;
      const bodyY = rectTop + stageSizePx * 0.72;
      tapController.handlePointerDown({
        button: 0,
        pointerType: 'mouse',
        pointerId: 2,
        clientX: bodyX,
        clientY: bodyY,
      } as PointerEvent);
      tapController.finishPointerInteraction(
        {
          pointerId: 2,
          clientX: bodyX,
          clientY: bodyY,
        } as PointerEvent,
        false,
      );
      assert.equal(tapCount, 1, `Expected tap at scaled size ${stageSizePx}px`);

      // Second quick tap triggers double-tap cleanly
      tapController.handlePointerDown({
        button: 0,
        pointerType: 'mouse',
        pointerId: 22,
        clientX: bodyX,
        clientY: bodyY,
      } as PointerEvent);
      tapController.finishPointerInteraction(
        {
          pointerId: 22,
          clientX: bodyX,
          clientY: bodyY,
        } as PointerEvent,
        false,
      );
      assert.equal(doubleTapCount, 1, `Expected double-tap at scaled size ${stageSizePx}px`);

      // 3. Drag gesture works cleanly at every scale
      const dragController = createControllerForGesture();
      dragController.handlePointerDown({
        button: 0,
        pointerType: 'mouse',
        pointerId: 3,
        clientX: bodyX,
        clientY: bodyY,
      } as PointerEvent);
      dragController.handlePointerMove({
        pointerId: 3,
        pointerType: 'mouse',
        buttons: 1,
        clientX: bodyX + 42,
        clientY: bodyY + 18,
      } as PointerEvent);
      dragController.finishPointerInteraction(
        {
          pointerId: 3,
          clientX: bodyX + 42,
          clientY: bodyY + 18,
        } as PointerEvent,
        false,
      );
      assert.deepEqual(dragMoved, { x: 42, y: 18 });
    }
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
    if (prevDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  }
});
