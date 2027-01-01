import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, setApiLanguage, setRefusedHandler, type AppInfo, type Language, type Permission } from './api';
import { AppStateContext, ErrorNotice, Loading, NotAllowed, ToastProvider, useAppState, useCan, useToast, type AppState } from './components/ui';
import { I18nProvider, useI18n, type MessageKey } from './i18n';
import { Account } from './pages/Account';
import { AuditLog } from './pages/AuditLog';
import { Compare } from './pages/Compare';
import { DatasetDetail } from './pages/DatasetDetail';
import { Datasets } from './pages/Datasets';
import { EndpointEdit } from './pages/EndpointEdit';
import { Endpoints } from './pages/Endpoints';
import { Home } from './pages/Home';
import { NewRun } from './pages/NewRun';
import { People } from './pages/People';
import { RunDetail } from './pages/RunDetail';
import { Runs } from './pages/Runs';
import { Settings } from './pages/Settings';
import { SignIn } from './pages/SignIn';
import { usePreferences } from './preferences';
import { parseRoute, paths, sectionOf, useHash, type Route, type Section } from './router';

export function App() {
  const preferences = usePreferences();
  const { language, setLanguage } = preferences;
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);

  setApiLanguage(language);

  const reloadInfo = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let active = true;
    api.info().then(
      (value) => {
        if (!active) return;
        // The address of the sign-in asked for a language. It holds as if the person had chosen it here.
        if (value.language) setLanguage(value.language);
        setInfo(value);
        setError(null);
      },
      (err: unknown) => active && setError(err),
    );
    return () => {
      active = false;
    };
  }, [tick, setLanguage]);

  useEffect(() => {
    // The session ended, or an administrator changed the level: ask the server what holds now.
    setRefusedHandler((signedOut) => {
      if (signedOut) setInfo((i) => (i ? { ...i, authenticated: false } : i));
      reloadInfo();
    });
  }, [reloadInfo]);

  const state = useMemo<AppState | null>(() => (info ? { info, ...preferences, reloadInfo } : null), [info, preferences, reloadInfo]);

  return (
    <I18nProvider language={language}>
      <ToastProvider>
        {state ? (
          <AppStateContext.Provider value={state}>
            {state.info.authenticated ? <Shell /> : <SignIn />}
          </AppStateContext.Provider>
        ) : (
          <main className="boot" id="main">
            {error ? <ErrorNotice error={error} /> : <Loading />}
          </main>
        )}
      </ToastProvider>
    </I18nProvider>
  );
}

const NAV: { section: Section; href: string; label: MessageKey; needs?: Permission }[] = [
  { section: 'home', href: paths.home(), label: 'nav.home' },
  { section: 'datasets', href: paths.datasets(), label: 'nav.datasets' },
  { section: 'endpoints', href: paths.endpoints(), label: 'nav.endpoints' },
  { section: 'runs', href: paths.runs(), label: 'nav.runs' },
  { section: 'compare', href: paths.compare(), label: 'nav.compare' },
  { section: 'people', href: paths.people(), label: 'nav.people', needs: 'audit' },
  { section: 'audit', href: paths.audit(), label: 'nav.audit', needs: 'audit' },
  { section: 'settings', href: paths.settings(), label: 'nav.settings' },
];

function Shell() {
  const { t, language } = useI18n();
  const { info, setLanguage, reloadInfo } = useAppState();
  const can = useCan();
  const toast = useToast();
  const hash = useHash();
  const route = parseRoute(hash);
  const section = sectionOf(route);

  useEffect(() => {
    document.title = `${t(titleKey(route))} – ${t('app.name')}`;
  }, [route, t]);

  // Move the focus to the new page's heading for keyboard and screen reader users.
  useEffect(() => {
    const heading = document.querySelector<HTMLElement>('main h1');
    if (heading && document.activeElement && document.activeElement !== document.body) {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: false });
    }
  }, [hash]);

  async function signOut() {
    const answer = await api.signOut().catch(() => undefined);
    // The single sign-on ends too, and the person returns from there.
    if (answer?.signOutUrl) return window.location.assign(answer.signOutUrl);
    reloadInfo();
    toast(t('auth.signedOut'));
  }

  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>
        {t('nav.skip')}
      </a>
      <header className="topbar">
        <a className="brand" href={paths.home()}>
          <img src="./favicon.svg" alt="" width="28" height="28" />
          <span>{t('app.name')}</span>
        </a>
        <nav aria-label={t('nav.label')}>
          <ul>
            {NAV.filter((item) => !item.needs || can(item.needs)).map((item) => (
              <li key={item.section}>
                <a href={item.href} aria-current={section === item.section ? 'page' : undefined}>
                  {t(item.label)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="topbar-tools">
          <label className="visually-hidden" htmlFor="language">
            {t('settings.language')}
          </label>
          <select id="language" value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
            <option value="en">English</option>
            <option value="fi">Suomi</option>
          </select>
          {info.person ? (
            <a className="account-link" href={paths.account()} aria-label={t('account.link', { name: info.person.name })} aria-current={section === 'account' ? 'page' : undefined}>
              {info.person.name}
            </a>
          ) : null}
          {info.authRequired ? (
            <button type="button" className="button-ghost" onClick={signOut}>
              {t('auth.signOut')}
            </button>
          ) : null}
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <Page route={route} />
      </main>
      <footer className="footer">
        <span>
          {t('app.name')} {info.version}
        </span>
        <span>{t('common.disclaimerShort')}</span>
      </footer>
    </>
  );
}

function titleKey(route: Route): MessageKey {
  switch (route.page) {
    case 'home':
      return 'nav.home';
    case 'datasets':
    case 'dataset':
      return 'nav.datasets';
    case 'endpoints':
    case 'endpoint':
      return 'nav.endpoints';
    case 'runs':
    case 'run':
      return 'nav.runs';
    case 'newRun':
      return 'runs.new';
    case 'compare':
      return 'nav.compare';
    case 'people':
      return 'nav.people';
    case 'audit':
      return 'nav.audit';
    case 'account':
      return 'account.title';
    case 'settings':
      return 'nav.settings';
    default:
      return 'notFound.title';
  }
}

function Page({ route }: { route: Route }) {
  const { info } = useAppState();
  const can = useCan();
  if ((route.page === 'people' || route.page === 'audit') && !can('audit')) return <NotAllowed />;
  if (route.page === 'newRun' && !can('work')) return <NotAllowed />;
  if (route.page === 'endpoint' && route.id === null && !can('admin')) return <NotAllowed />;
  switch (route.page) {
    case 'home':
      return <Home />;
    case 'datasets':
      return <Datasets />;
    case 'dataset':
      return <DatasetDetail key={route.id} id={route.id} />;
    case 'endpoints':
      return <Endpoints />;
    case 'endpoint':
      return <EndpointEdit key={route.id ?? 'new'} id={route.id} />;
    case 'runs':
      return <Runs show={route.show} />;
    case 'newRun':
      return <NewRun datasetId={route.datasetId} />;
    case 'run':
      return <RunDetail key={route.id} id={route.id} />;
    case 'compare':
      return <Compare baseline={route.baseline} candidate={route.candidate} />;
    case 'people':
      return <People />;
    case 'audit':
      return <AuditLog />;
    case 'account':
      return info.person ? <Account person={info.person} /> : <NotFound />;
    case 'settings':
      return <Settings />;
    default:
      return <NotFound />;
  }
}

function NotFound() {
  const { t } = useI18n();
  return (
    <>
      <h1>{t('notFound.title')}</h1>
      <p>
        <a href={paths.home()}>{t('notFound.back')}</a>
      </p>
    </>
  );
}
