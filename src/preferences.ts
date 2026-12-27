// The language and the colour theme. They are this application's own choices, kept in the browser. When the start page
// of a workbench has set a cookie for the common domain, its choices win, and the switches here write it back, so that
// one choice holds in every application there. This application never creates the cookie (docs/people-and-levels.md).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Language } from './api';

export type Theme = 'system' | 'light' | 'dark';
export const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

const COOKIE = 'workbench_preferences';
const LANGUAGE_KEY = 'rag-quality-studio.language';
const THEME_KEY = 'rag-quality-studio.theme';

const asLanguage = (value: string | null | undefined): Language | null => (value === 'en' || value === 'fi' ? value : null);
const asTheme = (value: string | null | undefined): Theme | null => ((THEMES as readonly (string | null | undefined)[]).includes(value) ? (value as Theme) : null);

/** The parts of the shared cookie, if it is there and belongs to this address or to a parent of it. */
function sharedValue(): URLSearchParams | null {
  const cookie = document.cookie.split('; ').find((c) => c.startsWith(`${COOKIE}=`));
  if (!cookie) return null;
  const value = new URLSearchParams(cookie.slice(COOKIE.length + 1));
  const domain = value.get('domain');
  const host = window.location.hostname;
  return domain && (host === domain || host.endsWith(`.${domain}`)) ? value : null;
}

export interface Shared {
  language: Language | null;
  theme: Theme | null;
}

/** What the shared cookie says. Each part is checked on its own; an unknown value is the same as none. */
export function readShared(): Shared {
  const value = sharedValue();
  return { language: asLanguage(value?.get('language')), theme: asTheme(value?.get('theme')) };
}

/** Writes a choice to the shared cookie, if it is there; its other parts stay as they are. */
export function writeShared(part: 'language' | 'theme', choice: string): void {
  const value = sharedValue();
  if (!value) return;
  value.set(part, choice);
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${COOKIE}=${value.toString()}; Domain=${value.get('domain')}; Path=/; Max-Age=${365 * 24 * 3600}; SameSite=Lax${secure}`;
}

function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // Storage can be off.
  }
}

function store(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not saved; the choice lasts until the page is reloaded.
  }
}

/** The shared choice, else the one made here, else the browser's: Finnish for Finnish browsers, otherwise English. */
export function initialLanguage(): Language {
  const known = readShared().language ?? asLanguage(stored(LANGUAGE_KEY));
  if (known) return known;
  const languages = navigator.languages ?? [navigator.language];
  return languages.some((l) => l?.toLowerCase().startsWith('fi')) ? 'fi' : 'en';
}

export function initialTheme(): Theme {
  return readShared().theme ?? asTheme(stored(THEME_KEY)) ?? 'system';
}

export interface Preferences {
  language: Language;
  theme: Theme;
  setLanguage: (language: Language) => void;
  setTheme: (theme: Theme) => void;
}

export function usePreferences(): Preferences {
  const [language, setLanguageState] = useState(initialLanguage);
  const [theme, setThemeState] = useState(initialTheme);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    const device = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'dark' || (theme === 'system' && device?.matches) ? 'dark' : 'light';
    };
    apply();
    if (theme !== 'system') return;
    device?.addEventListener('change', apply);
    return () => device?.removeEventListener('change', apply);
  }, [theme]);

  // A choice made in another application comes into use when the person returns here. Only a changed cookie counts, so
  // that a choice made here holds also where the cookie cannot be written.
  const seen = useRef<Shared | null>(null);
  useEffect(() => {
    seen.current = readShared();
    const look = () => {
      if (document.visibilityState === 'hidden') return;
      const now = readShared();
      if (now.language && now.language !== seen.current?.language) setLanguageState(now.language);
      if (now.theme && now.theme !== seen.current?.theme) setThemeState(now.theme);
      seen.current = now;
    };
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
    };
  }, []);

  const setLanguage = useCallback((value: Language) => {
    store(LANGUAGE_KEY, value);
    writeShared('language', value);
    seen.current = readShared();
    setLanguageState(value);
  }, []);
  const setTheme = useCallback((value: Theme) => {
    store(THEME_KEY, value);
    writeShared('theme', value);
    seen.current = readShared();
    setThemeState(value);
  }, []);
  return useMemo(() => ({ language, theme, setLanguage, setTheme }), [language, theme, setLanguage, setTheme]);
}
