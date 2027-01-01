// Run and comparison reports as JSON, CSV and self-contained HTML. Each keeps retrieval quality, citation checks,
// abstention checks and the optional subjective, model-based answer evaluation in separate sections. Everything that
// comes from a dataset or an endpoint is untrusted text: the HTML report escapes all of it, carries a
// Content-Security-Policy that allows no scripts, and links nothing.
import { APP_ID } from '../config.ts';
import { runWithoutKeys } from '../domain/address.ts';
import type { Acceptance, Comparison, Language, MetricDelta, Run, RunResult, RunSummary, Verdict } from '../domain/types.ts';
import { toCsv } from '../services/csv.ts';
import { abstentionRules, kindLabel, metricLabel, outcomeLabel, reasonLabel, reportText, type ReportTextKey } from './labels.ts';
import { checkText, verdictLabel } from './verdict.ts';

export const RUN_REPORT_FORMAT = 'rag-quality-studio-run-report';
export const COMPARISON_REPORT_FORMAT = 'rag-quality-studio-comparison-report';

const NOTICE_EN = reportText('en', 'notice');

// JSON -------------------------------------------------------------------------------------------------------------

export function runReportJson(run: Run, results: RunResult[], appVersion: string, generatedAt: string) {
  const s = run.summary;
  return {
    format: RUN_REPORT_FORMAT,
    formatVersion: 1,
    app: APP_ID,
    appVersion,
    generatedAt,
    notice: NOTICE_EN,
    run: {
      id: run.id,
      label: run.label,
      status: run.status,
      datasetId: run.datasetId,
      datasetName: run.datasetName,
      // A report goes to others, so it never has the parts of an address or the values of headers that may hold a key.
      endpoint: runWithoutKeys(run).endpoint,
      datasetVersion: run.datasetVersion,
      datasetUpdatedAt: run.datasetUpdatedAt,
      endpointVersion: run.endpointVersion,
      kValues: run.kValues,
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      error: run.error,
    },
    // Whether the criteria were met. Never based on the answer evaluation by a model.
    verdict: run.verdict,
    acceptance: run.acceptance,
    counts: s ? { questions: s.questionCount, answerable: s.answerableCount, abstain: s.abstainCount, completed: s.completed, errors: s.errors } : null,
    retrieval: s?.retrieval ?? null,
    citations: s?.citations ?? null,
    abstention: s?.abstention ?? null,
    operations: s ? { errors: s.errors, latency: s.latency } : null,
    answerEvaluation: s?.answers ? { method: 'subjective_model_based', ...s.answers } : null,
    questions: results.map((r) => ({
      questionId: r.questionId,
      ref: r.ref,
      question: r.questionText,
      kind: r.kind,
      critical: r.critical,
      expectedSources: r.expectedSources,
      status: r.status,
      errorCode: r.errorCode,
      errorMessage: r.errorMessage,
      latencyMs: r.latencyMs,
      retrieval: { retrieved: r.retrieved, scores: r.retrieval },
      citations: { citedIds: r.citedIds, check: r.citations },
      abstention: r.abstention,
      answer: r.answer,
      warnings: r.warnings,
      answerEvaluation: r.judge ? { method: 'subjective_model_based', ...r.judge } : null,
    })),
  };
}

export function comparisonReportJson(comparison: Comparison, appVersion: string, generatedAt: string) {
  return { format: COMPARISON_REPORT_FORMAT, formatVersion: 1, app: APP_ID, appVersion, generatedAt, notice: NOTICE_EN, comparison };
}

// CSV --------------------------------------------------------------------------------------------------------------

const round = (v: number | null | undefined, digits = 4) => (v === null || v === undefined ? null : Number(v.toFixed(digits)));

export function runReportCsv(run: Run, results: RunResult[], language: Language): string {
  const ks = run.kValues;
  const header = [
    'ref',
    'question',
    'kind',
    'status',
    'error',
    'latency_ms',
    'expected_sources',
    'retrieved',
    'first_relevant_rank',
    'reciprocal_rank',
    ...ks.map((k) => `recall@${k}`),
    ...ks.map((k) => `precision@${k}`),
    ...ks.map((k) => `ndcg@${k}`),
    'cited_ids',
    'malformed',
    'not_retrieved',
    'not_expected',
    'missing_expected',
    'no_citations',
    'citation_issues',
    'declined',
    'abstention_reasons',
    'abstention_outcome',
    'model_score_subjective',
    'critical',
    'run_verdict',
    'run_accepted',
  ];
  const rows: (string | number | null)[][] = [header];
  for (const r of results) {
    const c = r.citations;
    rows.push([
      r.ref,
      r.questionText,
      r.kind,
      r.status,
      r.errorCode ? `${r.errorCode}: ${r.errorMessage ?? ''}` : '',
      r.latencyMs,
      r.expectedSources.map((e) => `${e.id}(${e.grade})`).join(' '),
      r.retrieved.slice(0, Math.max(...ks)).map((x) => x.id).join(' '),
      r.retrieval?.firstRelevantRank ?? null,
      round(r.retrieval?.reciprocalRank),
      ...ks.map((k) => round(r.retrieval?.recall[String(k)])),
      ...ks.map((k) => round(r.retrieval?.precision[String(k)])),
      ...ks.map((k) => round(r.retrieval?.ndcg[String(k)])),
      r.citedIds.join(' '),
      c ? c.malformed.join(' ') : '',
      c ? c.notRetrieved.join(' ') : '',
      c ? c.notExpected.join(' ') : '',
      c ? c.missingExpected.join(' ') : '',
      c ? (c.noCitations ? 'yes' : 'no') : '',
      c ? c.issueCount : null,
      r.abstention ? (r.abstention.detected ? 'yes' : 'no') : '',
      r.abstention ? r.abstention.reasons.join(' ') : '',
      r.abstention?.outcome ?? '',
      r.judge?.score ?? null,
      r.critical ? 'yes' : 'no',
      run.verdict.status,
      run.acceptance ? 'yes' : 'no',
    ]);
  }
  return toCsv(rows, language);
}

export function comparisonReportCsv(c: Comparison, language: Language): string {
  const ks = c.kValues;
  const header = [
    'ref',
    'question',
    'kind',
    'status',
    'changes',
    'baseline_status',
    'candidate_status',
    'baseline_first_relevant_rank',
    'candidate_first_relevant_rank',
    'baseline_reciprocal_rank',
    'candidate_reciprocal_rank',
    ...ks.flatMap((k) => [`baseline_recall@${k}`, `candidate_recall@${k}`]),
    'baseline_citation_issues',
    'candidate_citation_issues',
    'baseline_abstention_outcome',
    'candidate_abstention_outcome',
    'baseline_model_score_subjective',
    'candidate_model_score_subjective',
    'critical',
    'candidate_verdict',
    'candidate_accepted',
  ];
  const rows: (string | number | null)[][] = [header];
  for (const q of c.questions) {
    const b = q.baseline;
    const d = q.candidate;
    rows.push([
      q.ref,
      q.text,
      q.kind,
      q.status,
      q.reasons.join(' '),
      b?.status ?? '',
      d?.status ?? '',
      b?.firstRelevantRank ?? null,
      d?.firstRelevantRank ?? null,
      round(b?.reciprocalRank),
      round(d?.reciprocalRank),
      ...ks.flatMap((k) => [round(b?.recall[String(k)]), round(d?.recall[String(k)])]),
      b?.citationIssues ?? null,
      d?.citationIssues ?? null,
      b?.abstentionOutcome ?? '',
      d?.abstentionOutcome ?? '',
      b?.judgeScore ?? null,
      d?.judgeScore ?? null,
      q.critical ? 'yes' : 'no',
      c.verdict.status,
      c.acceptance ? 'yes' : 'no',
    ]);
  }
  return toCsv(rows, language);
}

// HTML -------------------------------------------------------------------------------------------------------------

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const LOCALES: Record<Language, string> = { en: 'en-GB', fi: 'fi-FI' };

function formatters(language: Language) {
  const n3 = new Intl.NumberFormat(LOCALES[language], { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const n0 = new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 0 });
  const date = new Intl.DateTimeFormat(LOCALES[language], { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  return {
    metric: (v: number | null | undefined) => (v === null || v === undefined ? '–' : n3.format(v)),
    count: (v: number | null | undefined) => (v === null || v === undefined ? '–' : n0.format(v)),
    signed: (v: number | null, isCount: boolean) => (v === null ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${(isCount ? n0 : n3).format(Math.abs(v))}`),
    date: (iso: string | null) => (iso ? `${date.format(new Date(iso))} UTC` : '–'),
  };
}

const STYLE = `
*{box-sizing:border-box}
body{margin:0;padding:2rem;font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#1b2430;background:#fff}
main{max-width:1100px;margin:0 auto}
h1{font-size:1.6rem;margin:0 0 .25rem}
h3{font-size:1rem;margin:.75rem 0 .25rem}
h2{font-size:1.15rem;margin:2rem 0 .5rem;padding-bottom:.25rem;border-bottom:2px solid #d6dde6}
p{margin:.25rem 0 .75rem}
.muted{color:#4d5966}
.notice{border:1px solid #c9a227;background:#fff8e1;padding:.6rem .8rem;border-radius:6px;margin:1rem 0}
.subjective{border-left:4px solid #6a4ce2;padding-left:.8rem}
table{border-collapse:collapse;width:100%;margin:.5rem 0 1rem}
th,td{border:1px solid #d6dde6;padding:.3rem .5rem;text-align:left;vertical-align:top}
th{background:#f1f4f8}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
dl{display:grid;grid-template-columns:max-content 1fr;gap:.15rem 1rem;margin:.5rem 0}
dt{font-weight:600}
dd{margin:0}
.tag{display:inline-block;padding:0 .35rem;border-radius:4px;font-size:.85em;font-weight:600}
.regressed{background:#fde8e6;color:#8a1c12}
.improved{background:#e3f3e8;color:#155c32}
.mixed{background:#fff3d6;color:#6b4500}
.ids{font-family:ui-monospace,Consolas,monospace;font-size:.85em;word-break:break-all}
@media print{body{padding:0}h2{break-after:avoid}tr{break-inside:avoid}}
`;

function page(language: Language, title: string, body: string): string {
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

const t = (language: Language, key: ReportTextKey, params?: Record<string, string | number>) => escapeHtml(reportText(language, key, params));

function table(headers: string[], rows: string[][], numeric: boolean[] = []): string {
  const th = headers.map((h, i) => `<th scope="col"${numeric[i] ? ' class="num"' : ''}>${h}</th>`).join('');
  const tr = rows.map((r) => `<tr>${r.map((c, i) => `<td${numeric[i] ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('\n');
  return `<table><thead><tr>${th}</tr></thead><tbody>\n${tr}\n</tbody></table>`;
}

function summarySections(language: Language, run: Run, s: RunSummary): string {
  const f = formatters(language);
  const ks = s.retrieval.kValues;
  const retrievalRows: string[][] = [[escapeHtml(metricLabel(language, 'mrr')), f.metric(s.retrieval.mrr)]];
  for (const k of ks) {
    for (const m of ['recall', 'precision', 'hit', 'ndcg'] as const) {
      const v = { recall: s.retrieval.meanRecall, precision: s.retrieval.meanPrecision, hit: s.retrieval.hitRate, ndcg: s.retrieval.meanNdcg }[m][String(k)];
      retrievalRows.push([escapeHtml(metricLabel(language, `${m}@${k}`)), f.metric(v)]);
    }
  }
  const c = s.citations;
  const citationRows = (
    [
      ['citations.citedTotal', f.count(c.citedTotal)],
      ['citations.citationPrecision', f.metric(c.citationPrecision)],
      ['citations.retrievedSupportRate', f.metric(c.retrievedSupportRate)],
      ['citations.malformed', f.count(c.malformed)],
      ['citations.notRetrieved', f.count(c.notRetrieved)],
      ['citations.notExpected', f.count(c.notExpected)],
      ['citations.missingExpected', f.count(c.missingExpected)],
      ['citations.answersWithoutCitations', f.count(c.answersWithoutCitations)],
      ['citations.questionsWithIssues', f.count(c.questionsWithIssues)],
    ] as const
  ).map(([k, v]) => [escapeHtml(metricLabel(language, k)), v]);
  const a = s.abstention;
  const abstentionRows = (
    [
      ['abstention.expectedAbstentions', f.count(a.expectedAbstentions)],
      ['abstention.correctAbstentions', f.count(a.correctAbstentions)],
      ['abstention.missedAbstentions', f.count(a.missedAbstentions)],
      ['abstention.falseAbstentions', f.count(a.falseAbstentions)],
      ['abstention.accuracy', f.metric(a.accuracy)],
      ['abstention.recall', f.metric(a.recall)],
      ['abstention.precision', f.metric(a.precision)],
    ] as const
  ).map(([k, v]) => [escapeHtml(metricLabel(language, k)), v]);
  const head = [t(language, 'metric'), t(language, 'value')];
  const answers = s.answers
    ? `<section class="subjective"><h2>${t(language, 'answers')}</h2><p>${t(language, 'answersNote', { model: s.answers.model, judge: s.answers.judgeName })}</p>${table(
        head,
        [
          [escapeHtml(metricLabel(language, 'answers.meanScore')), f.metric(s.answers.meanScore)],
          [escapeHtml(metricLabel(language, 'answers.judged')), f.count(s.answers.judged)],
          [escapeHtml(metricLabel(language, 'answers.errors')), f.count(s.answers.errors)],
        ],
        [false, true],
      )}</section>`
    : `<section class="subjective"><h2>${t(language, 'answers')}</h2><p class="muted">${t(language, 'noAnswers')}</p></section>`;
  return `
<section><h2>${t(language, 'retrieval')}</h2><p class="muted">${t(language, 'retrievalNote', { n: s.retrieval.evaluated })}</p>${table(head, retrievalRows, [false, true])}</section>
<section><h2>${t(language, 'citations')}</h2><p class="muted">${t(language, 'citationsNote', { n: c.evaluated })}</p>${table(head, citationRows, [false, true])}</section>
<section><h2>${t(language, 'abstention')}</h2><p class="muted">${t(language, 'abstentionNote', { n: a.evaluated, rules: abstentionRules(language, run.endpoint.settings.abstention) })}</p>${table(head, abstentionRows, [false, true])}</section>
${answers}
<section><h2>${t(language, 'operations')}</h2>${table(
    head,
    [
      [escapeHtml(metricLabel(language, 'errors')), f.count(s.errors)],
      [escapeHtml(metricLabel(language, 'latency.p50Ms')), f.count(s.latency.p50Ms)],
      [escapeHtml(metricLabel(language, 'latency.p95Ms')), f.count(s.latency.p95Ms)],
    ],
    [false, true],
  )}</section>`;
}

/** The verdict with its reasons in words. `refs` has the references of the questions by their ids. */
function verdictSection(language: Language, v: Verdict, a: Acceptance | null, refs: Map<string, string>, note?: ReportTextKey): string {
  const f = formatters(language);
  const list = (title: ReportTextKey, checks: Verdict['reasons']) =>
    checks.length
      ? `<h3>${t(language, title)}</h3><ul>${checks
          .map((c) => `<li>${escapeHtml(checkText(language, c))}${c.questionIds.length ? ` <span class="ids">${escapeHtml(c.questionIds.map((id) => refs.get(id) || id).join(', '))}</span>` : ''}</li>`)
          .join('')}</ul>`
      : '';
  const cls = v.status === 'failed' ? ' regressed' : v.status === 'passed' ? ' improved' : ' mixed';
  return `<section><h2>${t(language, 'verdict')}</h2>
<p><span class="tag${cls}">${escapeHtml(verdictLabel(language, v.status))}</span>${v.reason ? ` ${t(language, v.reason)}` : ''}</p>
<p class="muted">${note ? `${t(language, note)} ` : ''}${t(language, 'verdictNote')}</p>
${a ? `<p><strong>${t(language, 'accepted')}</strong><br>${t(language, 'acceptedText', { name: a.acceptedBy.name || reportText(language, 'someone'), date: f.date(a.acceptedAt), comment: a.comment })}</p>` : ''}
${list('notMet', v.reasons.filter((c) => c.result === 'not_met'))}${list('notChecked', v.reasons.filter((c) => c.result === 'not_checked'))}${list('metCriteria', v.met)}
${v.baseline ? `<p>${t(language, 'againstBaseline', { name: v.baseline.runLabel || v.baseline.runId, date: f.date(v.baseline.approvedAt) })}</p>` : ''}
${v.judgedAt ? `<p class="muted">${t(language, 'judgedText', { date: f.date(v.judgedAt), version: v.appVersion ?? '–' })}</p>` : ''}</section>`;
}

const criticalTag = (language: Language, critical: boolean) => (critical ? ` <span class="tag mixed">${t(language, 'critical')}</span>` : '');

export function runReportHtml(run: Run, results: RunResult[], language: Language, appVersion: string, generatedAt: string): string {
  const f = formatters(language);
  const s = run.summary;
  const ks = run.kValues;
  const maxK = Math.max(...ks);
  const yes = reportText(language, 'yes');
  const no = reportText(language, 'no');
  const questionRows = results.map((r) => {
    const c = r.citations;
    const issues = c
      ? [
          ...c.malformed.map((x) => `${metricLabel(language, 'citations.malformed')}: ${x}`),
          ...c.notRetrieved.map((x) => `${metricLabel(language, 'citations.notRetrieved')}: ${x}`),
          ...c.notExpected.map((x) => `${metricLabel(language, 'citations.notExpected')}: ${x}`),
          ...(c.noCitations ? [metricLabel(language, 'citations.answersWithoutCitations')] : []),
        ]
      : [];
    return [
      escapeHtml(r.ref),
      escapeHtml(r.questionText) + criticalTag(language, r.critical) + (r.errorCode ? `<br><strong>${t(language, 'error')}:</strong> ${escapeHtml(`${r.errorCode}: ${r.errorMessage ?? ''}`)}` : ''),
      escapeHtml(kindLabel(language, r.kind)),
      `<span class="ids">${escapeHtml(r.expectedSources.map((e) => `${e.id} (${e.grade})`).join(', ') || '–')}</span>`,
      `<span class="ids">${escapeHtml(r.retrieved.slice(0, maxK).map((x) => x.id).join(', ') || '–')}</span>`,
      f.count(r.retrieval?.firstRelevantRank ?? null),
      f.metric(r.retrieval?.reciprocalRank ?? null),
      ...ks.map((k) => f.metric(r.retrieval?.recall[String(k)] ?? null)),
      `<span class="ids">${escapeHtml(r.citedIds.join(', ') || '–')}</span>`,
      issues.length ? escapeHtml(issues.join('; ')) : c ? '0' : '–',
      r.abstention ? escapeHtml(`${r.abstention.detected ? yes : no} · ${outcomeLabel(language, r.abstention.outcome)}`) : '–',
      ...(s?.answers ? [r.judge ? (r.judge.score !== null ? f.count(r.judge.score) : escapeHtml(r.judge.error ?? '–')) : '–'] : []),
    ];
  });
  const headers = [
    t(language, 'ref'),
    t(language, 'question'),
    t(language, 'kind'),
    t(language, 'expected'),
    t(language, 'retrieved'),
    t(language, 'firstRelevant'),
    t(language, 'rr'),
    ...ks.map((k) => escapeHtml(metricLabel(language, `recall@${k}`))),
    t(language, 'cited'),
    t(language, 'issues'),
    t(language, 'outcome'),
    ...(s?.answers ? [t(language, 'judgeScore')] : []),
  ];
  const numeric = [false, false, false, false, false, true, true, ...ks.map(() => true), false, false, false, true];
  const title = `${reportText(language, 'runTitle')}: ${run.label || run.endpoint.name}`;
  const body = `
<h1>${escapeHtml(title)}</h1>
<p class="notice">${t(language, 'notice')}</p>
<dl>
<dt>${t(language, 'dataset')}</dt><dd>${escapeHtml(run.datasetName)}</dd>
<dt>${t(language, 'endpoint')}</dt><dd>${escapeHtml(run.endpoint.name)} (${escapeHtml(run.endpoint.adapter)})</dd>
<dt>${t(language, 'run')}</dt><dd>${escapeHtml(run.label || '–')} · <span class="ids">${escapeHtml(run.id)}</span></dd>
<dt>${t(language, 'status')}</dt><dd>${escapeHtml(run.status)}${run.error ? ` · ${escapeHtml(run.error)}` : ''}</dd>
<dt>${t(language, 'created')}</dt><dd>${f.date(run.createdAt)}</dd>
<dt>${t(language, 'finished')}</dt><dd>${f.date(run.finishedAt)}</dd>
<dt>${t(language, 'questions')}</dt><dd>${s ? `${f.count(s.questionCount)} (${t(language, 'answerable')} ${f.count(s.answerableCount)}, ${t(language, 'abstain')} ${f.count(s.abstainCount)}; ${t(language, 'failed')} ${f.count(s.errors)})` : '–'}</dd>
<dt>${t(language, 'kValues')}</dt><dd>${escapeHtml(ks.join(', '))}</dd>
<dt>${t(language, 'generated')}</dt><dd>${f.date(generatedAt)} · ${t(language, 'appVersion')} ${escapeHtml(appVersion)}</dd>
</dl>
${verdictSection(language, run.verdict, run.acceptance, new Map(results.map((r) => [r.questionId, r.ref])))}
${s ? summarySections(language, run, s) : ''}
<section><h2>${t(language, 'perQuestion')}</h2>${table(headers, questionRows, numeric)}</section>
<section><h2>${t(language, 'method')}</h2><p>${t(language, 'methodText')}</p></section>`;
  return page(language, title, body);
}

function changeTag(language: Language, change: string): string {
  const cls = change === 'regressed' ? 'regressed' : change === 'improved' ? 'improved' : change === 'mixed' ? 'mixed' : '';
  const label = reportText(language, change as ReportTextKey);
  return cls ? `<span class="tag ${cls}">${escapeHtml(label)}</span>` : escapeHtml(label);
}

const isCountMetric = (m: MetricDelta) => /^(citations\.(malformed|notRetrieved|notExpected|answersWithoutCitations|questionsWithIssues)|abstention\.(missed|false)Abstentions|errors|latency\.)/.test(m.metric);

export function comparisonReportHtml(c: Comparison, language: Language, appVersion: string, generatedAt: string): string {
  const f = formatters(language);
  const groups: [string, ReportTextKey][] = [
    ['retrieval', 'retrieval'],
    ['citations', 'citations'],
    ['abstention', 'abstention'],
    ['answers', 'answers'],
    ['operations', 'operations'],
  ];
  const head = [t(language, 'metric'), t(language, 'baseline'), t(language, 'candidate'), t(language, 'delta'), t(language, 'change')];
  const sections = groups
    .map(([group, key]) => {
      const rows = c.aggregate.filter((m) => m.group === group);
      if (!rows.length) return '';
      const fmt = (m: MetricDelta, v: number | null) => (isCountMetric(m) ? f.count(v) : f.metric(v));
      const body = table(
        head,
        rows.map((m) => [escapeHtml(metricLabel(language, m.metric)), fmt(m, m.baseline), fmt(m, m.candidate), f.signed(m.delta, isCountMetric(m)), changeTag(language, m.change)]),
        [false, true, true, true, false],
      );
      const note = group === 'answers' ? `<p>${t(language, 'answersCompareNote')}</p>` : '';
      return `<section${group === 'answers' ? ' class="subjective"' : ''}><h2>${t(language, key)}</h2>${note}${body}</section>`;
    })
    .join('\n');
  const ks = c.kValues;
  const qHead = [
    t(language, 'ref'),
    t(language, 'question'),
    t(language, 'change'),
    t(language, 'reasons'),
    `${t(language, 'rr')} (${t(language, 'baseline')} → ${t(language, 'candidate')})`,
    ...ks.map((k) => escapeHtml(metricLabel(language, `recall@${k}`))),
    t(language, 'issues'),
    t(language, 'outcome'),
  ];
  const arrow = (a: string, b: string) => `${a} → ${b}`;
  const qRows = c.questions.map((q) => [
    escapeHtml(q.ref),
    escapeHtml(q.text) + criticalTag(language, q.critical),
    changeTag(language, q.status),
    escapeHtml(q.reasons.map((r) => reasonLabel(language, r)).join(', ') || '–'),
    arrow(f.metric(q.baseline?.reciprocalRank ?? null), f.metric(q.candidate?.reciprocalRank ?? null)),
    ...ks.map((k) => arrow(f.metric(q.baseline?.recall[String(k)] ?? null), f.metric(q.candidate?.recall[String(k)] ?? null))),
    arrow(f.count(q.baseline?.citationIssues ?? null), f.count(q.candidate?.citationIssues ?? null)),
    escapeHtml(arrow(outcomeLabel(language, q.baseline?.abstentionOutcome ?? null), outcomeLabel(language, q.candidate?.abstentionOutcome ?? null))),
  ]);
  const regressions = c.questions.filter((q) => q.status === 'regressed' || q.status === 'mixed');
  const title = `${reportText(language, 'compareTitle')}: ${c.datasetName}`;
  const body = `
<h1>${escapeHtml(title)}</h1>
<p class="notice">${t(language, 'notice')}</p>
<dl>
<dt>${t(language, 'dataset')}</dt><dd>${escapeHtml(c.datasetName)}</dd>
<dt>${t(language, 'baseline')}</dt><dd>${escapeHtml(c.baseline.label || c.baseline.endpointName)} · ${escapeHtml(c.baseline.endpointName)} · ${f.date(c.baseline.createdAt)}</dd>
<dt>${t(language, 'candidate')}</dt><dd>${escapeHtml(c.candidate.label || c.candidate.endpointName)} · ${escapeHtml(c.candidate.endpointName)} · ${f.date(c.candidate.createdAt)}</dd>
<dt>${t(language, 'questions')}</dt><dd>${t(language, 'countsLine', { regressed: c.counts.regressed, improved: c.counts.improved, mixed: c.counts.mixed, unchanged: c.counts.unchanged })}</dd>
<dt>${t(language, 'generated')}</dt><dd>${f.date(generatedAt)} · ${t(language, 'appVersion')} ${escapeHtml(appVersion)}</dd>
</dl>
${verdictSection(language, c.verdict, c.acceptance, new Map(c.questions.map((q) => [q.questionId, q.ref])), 'verdictOfCandidate')}
${sections}
${regressions.length ? `<section><h2>${t(language, 'regressionsTitle')}</h2><ul>${regressions.map((q) => `<li><strong>${escapeHtml(q.ref)}</strong> ${escapeHtml(q.text)}: ${escapeHtml(q.reasons.map((r) => reasonLabel(language, r)).join(', '))}</li>`).join('')}</ul></section>` : ''}
<section><h2>${t(language, 'perQuestion')}</h2>${table(qHead, qRows, [false, false, false, false, true, ...ks.map(() => true), true, false])}</section>
<section><h2>${t(language, 'method')}</h2><p>${t(language, 'methodText')}</p></section>`;
  return page(language, title, body);
}
