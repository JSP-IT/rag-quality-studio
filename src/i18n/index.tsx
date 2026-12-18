import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Language } from '../api';
import { en, type MessageKey } from './en';
import { fi } from './fi';

export type { MessageKey };

const MESSAGES: Record<Language, Record<MessageKey, string>> = { en, fi };

export type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

export function translator(language: Language): Translate {
  const messages = MESSAGES[language];
  return (key, params) => {
    const text = messages[key] ?? en[key] ?? key;
    return params ? text.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m)) : text;
  };
}

const STORAGE_KEY = 'rag-quality-studio.language';

/** The saved language, else the browser's: Finnish for Finnish browsers, otherwise English. */
export function initialLanguage(): Language {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'fi' || saved === 'en') return saved;
  } catch {
    // Storage can be off; fall back to the browser's language.
  }
  const languages = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]);
  return languages.some((l) => l?.toLowerCase().startsWith('fi')) ? 'fi' : 'en';
}

export function saveLanguage(language: Language): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // Not saved; the choice lasts until the page is reloaded.
  }
}

interface I18n {
  language: Language;
  t: Translate;
}

const I18nContext = createContext<I18n>({ language: 'en', t: translator('en') });

export function I18nProvider({ language, children }: { language: Language; children: ReactNode }) {
  const value = useMemo(() => ({ language, t: translator(language) }), [language]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}
