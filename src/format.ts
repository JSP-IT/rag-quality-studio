import type { Language } from './api';

const locale = (language: Language) => (language === 'fi' ? 'fi-FI' : 'en-GB');

/** A metric value: three decimals, a dash when the metric does not apply. */
export function metric(value: number | null | undefined, language: Language, digits = 3): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '–';
  return new Intl.NumberFormat(locale(language), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

/** A change between two metric values, always with its sign. */
export function delta(value: number | null | undefined, language: Language, digits = 3): string {
  if (value === null || value === undefined) return '–';
  const text = metric(Math.abs(value), language, digits);
  if (value > 0) return `+${text}`;
  if (value < 0) return `−${text}`;
  return text;
}

export function integer(value: number | null | undefined, language: Language): string {
  if (value === null || value === undefined) return '–';
  return new Intl.NumberFormat(locale(language), { maximumFractionDigits: 0 }).format(value);
}

export function dateTime(value: string | null | undefined, language: Language): string {
  if (!value) return '–';
  return new Intl.DateTimeFormat(locale(language), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

/** The metric value at the largest k of a run (the one tables show). */
export function atLargestK(values: Record<string, number | null> | undefined, kValues: number[]): number | null {
  const k = kValues[kValues.length - 1];
  return k === undefined || !values ? null : (values[String(k)] ?? null);
}
