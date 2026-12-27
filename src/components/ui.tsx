import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ApiError, type AppInfo, type Permission } from '../api';
import { useI18n } from '../i18n';
import type { Preferences } from '../preferences';

// Small shared building blocks: page header, notices, fields, badges, data loading and status messages.

export function PageHeader({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {children}
      </div>
      {actions ? <div className="actions">{actions}</div> : null}
    </div>
  );
}

export type Tone = 'info' | 'warning' | 'error' | 'success';

export function Notice({ tone = 'info', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

/** The error of a failed request: the server's message in the user's language and the invalid fields. */
export function ErrorNotice({ error }: { error: unknown }) {
  const { t } = useI18n();
  if (!error) return null;
  if (error instanceof ApiError) {
    return (
      <Notice tone="error">
        <p>{error.message || t('error.generic')}</p>
        {error.issues.length > 0 ? (
          <ul>
            {error.issues.map((issue, i) => (
              <li key={i}>
                {issue.path ? <code>{issue.path}</code> : null} {issue.message}
              </li>
            ))}
          </ul>
        ) : null}
      </Notice>
    );
  }
  return (
    <Notice tone="error">
      <p>{error instanceof Error && error.message ? error.message : t('error.generic')}</p>
    </Notice>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  children: (id: string, describedBy: string | undefined) => ReactNode;
  className?: string;
}

/** A labelled form field; the hint is linked to the control with aria-describedby. */
export function Field({ label, hint, children, className }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={`field ${className ?? ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id, hintId)}
      {hint ? (
        <p className="hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
  hint,
  disabled,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="check">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-describedby={hint ? `${id}-hint` : undefined} />
      <label htmlFor={id}>{label}</label>
      {hint ? (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Loading() {
  const { t } = useI18n();
  return (
    <p className="loading" role="status">
      {t('common.loading')}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export interface Loaded<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

/** Loads data when the dependencies change; reload() loads again without clearing what is shown. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: unknown; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let active = true;
    setState((s) => ({ ...s, loading: true }));
    loadRef.current().then(
      (data) => active && setState({ data, error: null, loading: false }),
      (error: unknown) => active && setState((s) => ({ data: s.data, error, loading: false })),
    );
    return () => {
      active = false;
    };
    // The dependencies are the caller's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { ...state, reload };
}

/** Reads a chosen file as text. */
export function readFile(file: File): Promise<string> {
  return file.text();
}

/** Status messages ("Saved") announced to screen readers and shown for a few seconds. */
const ToastContext = createContext<(message: string) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [messages, setMessages] = useState<{ id: number; text: string }[]>([]);
  const next = useRef(1);
  const show = useCallback((text: string) => {
    const id = next.current++;
    setMessages((m) => [...m, { id, text }]);
    window.setTimeout(() => setMessages((m) => m.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" aria-live="polite" role="status">
        {messages.map((m) => (
          <div className="toast" key={m.id}>
            {m.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): (message: string) => void {
  return useContext(ToastContext);
}

/** What every page needs to know about the server and the user's choices. */
export interface AppState extends Preferences {
  info: AppInfo;
  reloadInfo: () => void;
}

export const AppStateContext = createContext<AppState | null>(null);

export function useAppState(): AppState {
  const state = useContext(AppStateContext);
  if (!state) throw new Error('AppStateContext missing');
  return state;
}

/** What the person may do. The server decides; the page only hides what would be refused. */
export function useCan(): (permission: Permission) => boolean {
  const { info } = useAppState();
  return (permission) => info.permissions.includes(permission);
}

/** Whether the person may delete this work: administrators all, operators their own. */
export function useCanDelete(work: { createdBy: string | null }): boolean {
  const { info } = useAppState();
  const can = useCan();
  return can('admin') || (can('work') && work.createdBy !== null && work.createdBy === info.person?.id);
}

export function NotAllowed() {
  const { t } = useI18n();
  return (
    <>
      <h1>{t('notAllowed.title')}</h1>
      <p>{t('notAllowed.text')}</p>
    </>
  );
}
