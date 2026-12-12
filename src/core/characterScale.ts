import type { CharacterSize } from '@/types/settings';

export type { CharacterSize };

export const DEFAULT_CHARACTER_SIZE: CharacterSize = 'md';

export const CHARACTER_SCALE: Record<CharacterSize, number> = {
  sm: 0.8,
  md: 1,
  lg: 1.2,
} as const;

export interface CharacterSizeOption {
  id: CharacterSize;
  label: string;
  shortLabel: string;
  description: string;
  scale: number;
}

export const CHARACTER_SIZE_OPTIONS: readonly CharacterSizeOption[] = [
  {
    id: 'sm',
    label: 'Small',
    shortLabel: 'SM',
    description: 'Compact character presentation',
    scale: CHARACTER_SCALE.sm,
  },
  {
    id: 'md',
    label: 'Medium',
    shortLabel: 'MD',
    description: 'Balanced default size',
    scale: CHARACTER_SCALE.md,
  },
  {
    id: 'lg',
    label: 'Large',
    shortLabel: 'LG',
    description: 'Larger character presentation',
    scale: CHARACTER_SCALE.lg,
  },
] as const;

export const CHARACTER_BASE_MIN_PX = 210;
export const CHARACTER_BASE_MAX_PX = 336;
export const CHARACTER_BASE_VMIN_RATIO = 0.34;
export const CHARACTER_VIEWPORT_MAX_PX = 420;
export const CHARACTER_VIEWPORT_MIN_BOUND_PX = 132;
export const CHARACTER_VIEWPORT_DVH_RATIO = 0.44;
export const CHARACTER_HORIZONTAL_GUTTER_PX = 28;

export function isValidCharacterSize(value: unknown): value is CharacterSize {
  return value === 'sm' || value === 'md' || value === 'lg';
}

export function normalizeCharacterSize(value: unknown): CharacterSize {
  return isValidCharacterSize(value) ? value : DEFAULT_CHARACTER_SIZE;
}

export function getCharacterScaleFactor(size: unknown): number {
  return CHARACTER_SCALE[normalizeCharacterSize(size)];
}

export interface ResponsiveCharacterDimensionInput {
  size: unknown;
  viewportWidth: number;
  viewportHeight: number;
  /** Available horizontal width inside the primary character stage, when constrained (e.g. open sidebar on small tablet). */
  containerWidth?: number;
}

/**
 * Mirrors the CSS responsive clamp and containment rules so layout sizing can be verified
 * across mobile, tablet, and desktop breakpoints without mutating the user's saved preference.
 */
export function resolveResponsiveCharacterSizePx(
  input: ResponsiveCharacterDimensionInput,
): number {
  const safeWidth =
    Number.isFinite(input.viewportWidth) && input.viewportWidth > 0 ? input.viewportWidth : 1280;
  const safeHeight =
    Number.isFinite(input.viewportHeight) && input.viewportHeight > 0 ? input.viewportHeight : 800;

  const vmin = Math.min(safeWidth, safeHeight);
  const baseSize = Math.max(
    CHARACTER_BASE_MIN_PX,
    Math.min(CHARACTER_BASE_MAX_PX, vmin * CHARACTER_BASE_VMIN_RATIO),
  );
  const targetSize = baseSize * getCharacterScaleFactor(input.size);

  const heightBound = Math.max(
    CHARACTER_VIEWPORT_MIN_BOUND_PX,
    Math.min(CHARACTER_VIEWPORT_MAX_PX, safeHeight * CHARACTER_VIEWPORT_DVH_RATIO),
  );
  const widthBound =
    typeof input.containerWidth === 'number' &&
    Number.isFinite(input.containerWidth) &&
    input.containerWidth > 0
      ? input.containerWidth
      : Math.max(CHARACTER_VIEWPORT_MIN_BOUND_PX, safeWidth - CHARACTER_HORIZONTAL_GUTTER_PX);

  return Math.round(Math.min(targetSize, widthBound, heightBound) * 100) / 100;
}
