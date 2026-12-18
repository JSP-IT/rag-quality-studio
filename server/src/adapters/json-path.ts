// A small, safe JSONPath subset for mapping endpoint responses: $ (the root), .name, ['name'], [n] and [*] (every
// element of a list or every value of an object). Paths without a leading $ are relative ("id", "meta.docId").
// Nothing is evaluated as code.

type Step = { kind: 'name'; name: string } | { kind: 'index'; index: number } | { kind: 'all' };

export class PathError extends Error {}

export function parsePath(path: string): Step[] {
  let p = path.trim();
  if (p === '') throw new PathError('Empty path');
  if (p.startsWith('$')) p = p.slice(1);
  else p = `.${p}`;
  const steps: Step[] = [];
  let i = 0;
  while (i < p.length) {
    const c = p[i];
    if (c === '.') {
      if (p[i + 1] === '*') {
        steps.push({ kind: 'all' });
        i += 2;
        continue;
      }
      const m = /^[A-Za-z_$][\w$-]*/.exec(p.slice(i + 1));
      if (!m) throw new PathError(`Expected a field name at position ${i + 1} of ${path}`);
      steps.push({ kind: 'name', name: m[0] });
      i += 1 + m[0].length;
    } else if (c === '[') {
      const rest = p.slice(i);
      let m: RegExpExecArray | null;
      if ((m = /^\[\*\]/.exec(rest))) steps.push({ kind: 'all' });
      else if ((m = /^\[(\d{1,6})\]/.exec(rest))) steps.push({ kind: 'index', index: Number(m[1]) });
      else if ((m = /^\['([^'\\]*)'\]/.exec(rest)) || (m = /^\["([^"\\]*)"\]/.exec(rest))) steps.push({ kind: 'name', name: m[1]! });
      else throw new PathError(`Unsupported expression at position ${i} of ${path}`);
      i += m[0].length;
    } else {
      throw new PathError(`Unexpected character "${c}" at position ${i} of ${path}`);
    }
  }
  if (steps.length > 32) throw new PathError('The path is too long');
  return steps;
}

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Every value the path selects (an empty list when nothing matches). */
export function selectAll(path: string, root: unknown): unknown[] {
  let current: unknown[] = [root];
  for (const step of parsePath(path)) {
    const next: unknown[] = [];
    for (const v of current) {
      if (v === null || typeof v !== 'object') continue;
      if (step.kind === 'name') {
        if (!Array.isArray(v) && own(v, step.name)) next.push((v as Record<string, unknown>)[step.name]);
      } else if (step.kind === 'index') {
        if (Array.isArray(v) && step.index < v.length) next.push(v[step.index]);
      } else {
        next.push(...(Array.isArray(v) ? v : Object.values(v)));
      }
    }
    current = next;
    if (current.length > 100_000) throw new PathError('The path selects too many values');
  }
  return current;
}

/** The values as a list: a path that selects one list gives its elements; a path ending in [*] gives the values. */
export function selectList(path: string, root: unknown): unknown[] {
  const values = selectAll(path, root);
  if (values.length === 1 && Array.isArray(values[0])) return values[0];
  return values;
}

/** The first value the path selects, or undefined. */
export function selectOne(path: string, root: unknown): unknown {
  return selectAll(path, root)[0];
}
