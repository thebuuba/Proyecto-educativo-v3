import { describe, expect, it } from 'vitest';
import { getSubjectPalette } from '@/utils/subjectPalette';
import { subjectAccent } from './schedule-time';

describe('subjectAccent', () => {
  it('reuses the shared official AulaBase subject palette', () => {
    expect(subjectAccent('Matemática')).toBe(getSubjectPalette('Matemática').color);
    expect(subjectAccent('Biología')).toBe(getSubjectPalette('Biología').color);
    expect(subjectAccent('Asignatura Personalizada')).toBe(getSubjectPalette('Asignatura Personalizada').color);
  });

  it('accepts approved official appearance colors and ignores unauthorized hex accents', () => {
    expect(subjectAccent('Matemática', '#10B981')).toBe('#10B981');
    expect(subjectAccent('Matemática', '#8b5cf6')).toBe(getSubjectPalette('Matemática').color);
    expect(subjectAccent('Lengua Española', '#14b8a6')).toBe(getSubjectPalette('Lengua Española').color);
  });
});
