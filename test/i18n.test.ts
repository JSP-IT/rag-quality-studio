import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { fi } from '../src/i18n/fi';
import { REPORT_TEXTS } from '../server/src/reports/labels.ts';
import { VERDICT_TEXTS } from '../server/src/reports/verdict.ts';

// The type checker already refuses a Finnish text without an English key and the other way round. These tests check
// the same at run time, and what types cannot: the placeholders of each text and that no text is empty.

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('translations', () => {
  it('have the same keys in Finnish and English', () => {
    expect(Object.keys(fi).sort()).toEqual(Object.keys(en).sort());
  });

  it('have the same placeholders in both languages', () => {
    const english: Record<string, string> = en;
    const differing = Object.entries(fi)
      .filter(([key, text]) => JSON.stringify(placeholders(text)) !== JSON.stringify(placeholders(english[key] ?? '')))
      .map(([key]) => key);
    expect(differing).toEqual([]);
  });

  it('have no empty texts', () => {
    const empty = [...Object.entries(en), ...Object.entries(fi)].filter(([, text]) => text.trim() === '').map(([key]) => key);
    expect(empty).toEqual([]);
  });

  it.each([REPORT_TEXTS, VERDICT_TEXTS])('have the same report texts in both languages', (texts) => {
    expect(Object.keys(texts.fi).sort()).toEqual(Object.keys(texts.en).sort());
    const english: Record<string, string> = texts.en;
    const differing = Object.entries(texts.fi)
      .filter(([key, text]) => JSON.stringify(placeholders(text)) !== JSON.stringify(placeholders(english[key] ?? '')))
      .map(([key]) => key);
    expect(differing).toEqual([]);
  });

  it('use the Finnish product name in Finnish', () => {
    expect(fi['app.name']).toBe('RAG-laadunvarmistus');
    expect(en['app.name']).toBe('RAG Quality Studio');
  });
});
