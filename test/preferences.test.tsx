// @vitest-environment-options { "url": "http://rag.workbench.localhost/" }
import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { fakeServer, info } from './fake-server';

const NAME = 'workbench_preferences';
const share = (value: string) => (document.cookie = `${NAME}=${value}; Domain=workbench.localhost; Path=/`);
const clear = () => (document.cookie = `${NAME}=; Domain=workbench.localhost; Path=/; Max-Age=0`);
const shared = () => new URLSearchParams(document.cookie.replace(`${NAME}=`, ''));
let deviceIsDark = false;

/** What the script in the head of the page does before the first paint. */
function firstPaint(): string | undefined {
  new Function(readFileSync('public/theme-init.js', 'utf8'))();
  return document.documentElement.dataset.theme;
}

async function open(hash = '#/settings') {
  window.location.hash = hash;
  render(<App />);
  await screen.findByRole('heading', { level: 1 });
}
const comeBack = () => act(() => void window.dispatchEvent(new Event('focus')));

beforeEach(() => {
  clear();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  deviceIsDark = false;
  vi.stubGlobal('matchMedia', () => ({ matches: deviceIsDark, addEventListener: () => undefined, removeEventListener: () => undefined }));
  fakeServer({ 'GET /info': info({ judgeEnabled: false }), 'GET /settings': { allowedHosts: [], endpointAllowList: [] } });
});

describe('without the shared cookie', () => {
  it('the choices are kept here, the device decides the rest, and no cookie is made', async () => {
    deviceIsDark = true;
    expect(firstPaint()).toBe('dark');
    await open();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings');
    expect(document.documentElement.dataset.theme).toBe('dark');

    fireEvent.change(screen.getByLabelText('Theme'), { target: { value: 'light' } });
    fireEvent.change(document.getElementById('language')!, { target: { value: 'fi' } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Asetukset' })).toBeVisible();
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(document.documentElement).toHaveAttribute('lang', 'fi');
    expect(localStorage.getItem('rag-quality-studio.language')).toBe('fi');
    expect(firstPaint()).toBe('light');
    expect(document.cookie).toBe('');
  });
});

describe('with the shared cookie', () => {
  it('its values win when the page loads', async () => {
    localStorage.setItem('rag-quality-studio.language', 'en');
    localStorage.setItem('rag-quality-studio.theme', 'light');
    share('domain=workbench.localhost&theme=dark&language=fi');
    expect(firstPaint()).toBe('dark');
    await open();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Asetukset');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    // The own choices stay as they were.
    expect(localStorage.getItem('rag-quality-studio.theme')).toBe('light');
  });

  it.each([
    ['unknown values', 'language=sv&theme=pink&domain=workbench.localhost', 'light', 'Settings'],
    ['one unknown value', 'language=sv&theme=dark&domain=workbench.localhost', 'dark', 'Settings'],
    ['a foreign domain', 'language=fi&theme=dark&domain=example.com', 'light', 'Settings'],
    ['the end of a name that is not a parent', 'language=fi&theme=dark&domain=bench.localhost', 'light', 'Settings'],
    ['no domain', 'language=fi&theme=dark', 'light', 'Settings'],
  ])('ignores %s', async (_what, value, theme, title) => {
    share(value);
    expect(firstPaint()).toBe(theme);
    await open();
    expect(document.documentElement).toHaveAttribute('data-theme', theme);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title);
    const before = document.cookie;
    fireEvent.change(document.getElementById('language')!, { target: { value: 'en' } });
    if (!value.includes('domain=workbench.localhost')) expect(document.cookie).toBe(before);
  });

  it('the own switch writes it back and leaves the other parts', async () => {
    share('language=fi&theme=dark&domain=workbench.localhost&later=1');
    await open();
    const set = vi.spyOn(document, 'cookie', 'set');
    fireEvent.change(document.getElementById('language')!, { target: { value: 'en' } });
    expect(Object.fromEntries(shared())).toEqual({ language: 'en', theme: 'dark', domain: 'workbench.localhost', later: '1' });
    expect(set.mock.calls[0]![0]).toMatch(/; Domain=workbench\.localhost; Path=\/; Max-Age=31536000; SameSite=Lax$/);
    fireEvent.change(await screen.findByLabelText('Theme'), { target: { value: 'system' } });
    expect(shared().get('theme')).toBe('system');
  });

  it('a change made elsewhere comes into use on return, and what is being typed stays', async () => {
    share('language=en&theme=light&domain=workbench.localhost');
    await open('#/datasets');
    fireEvent.click(await screen.findByRole('button', { name: 'New dataset' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Half a na' } });
    share('language=fi&theme=dark&domain=workbench.localhost');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Datasets');
    comeBack();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Aineistot');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(screen.getByLabelText('Nimi')).toHaveValue('Half a na');
  });

  it('a choice made here can be taken back elsewhere', async () => {
    share('language=en&theme=dark&domain=workbench.localhost');
    await open();
    fireEvent.change(await screen.findByLabelText('Theme'), { target: { value: 'light' } });
    fireEvent.change(document.getElementById('language')!, { target: { value: 'fi' } });
    comeBack();
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    share('language=en&theme=dark&domain=workbench.localhost');
    comeBack();
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings');
  });
});
