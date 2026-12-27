import type { FastifyInstance, FastifyRequest } from 'fastify';
import { attachment, body, pageQuery, reportLanguage, slug, type AppContext } from '../context.ts';
import type { Run } from '../domain/types.ts';
import { runInput } from '../domain/validation.ts';
import { compareRuns } from '../eval/compare.ts';
import { HttpError } from '../http.ts';
import { actorOf, needs, requireOwnWork } from '../security/access.ts';
import {
  comparisonReportCsv,
  comparisonReportHtml,
  comparisonReportJson,
  runReportCsv,
  runReportHtml,
  runReportJson,
} from '../reports/reports.ts';

type Params = { id: string };

/** The HTML reports allow inline styles and nothing else: no scripts, no requests. */
const REPORT_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; sandbox";

const finished = (run: Run) => run.status === 'completed' || run.status === 'cancelled' || run.status === 'failed';

export async function registerRunRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { store, runner, config, audit } = ctx;
  const named = (r: Run) => ({ id: r.id, name: r.label || r.endpoint.name });

  app.get('/api/v1/runs', needs('read'), async (req) => {
    const { limit, cursor } = pageQuery(req);
    const datasetId = (req.query as Record<string, string | undefined>).datasetId;
    return store.listRuns(limit, cursor, datasetId || undefined);
  });

  app.post('/api/v1/runs', needs('work'), async (req, reply) => {
    const input = body(runInput, req.body);
    const dataset = store.getDataset(input.datasetId);
    const endpoint = store.getEndpoint(input.endpointId);
    const issues: { path: string; message: string }[] = [];
    if (!dataset) issues.push({ path: 'datasetId', message: 'Unknown dataset' });
    if (!endpoint) issues.push({ path: 'endpointId', message: 'Unknown endpoint' });
    if (issues.length) throw new HttpError(400, 'validation', undefined, issues);
    let judge = null;
    if (input.judgeId) {
      // Subjective answer evaluation needs all three: the server setting, the dataset's authorisation and a judge.
      if (!config.judgeEnabled) throw new HttpError(409, 'judge_disabled');
      if (!dataset!.judgeAuthorised) throw new HttpError(409, 'judge_not_authorised');
      judge = store.getJudge(input.judgeId);
      if (!judge) throw new HttpError(400, 'validation', undefined, [{ path: 'judgeId', message: 'Unknown judge' }]);
    }
    const questions = store.allQuestions(dataset!.id);
    if (questions.length === 0) throw new HttpError(409, 'empty_dataset');
    const run = ctx.record(
      req,
      'run.started',
      () => store.createRun({ dataset: dataset!, endpoint: endpoint!, judge, input, questions, createdBy: req.auth?.person?.id }),
      (r) => ({ ...named(r), details: { dataset: r.datasetName, endpoint: r.endpoint.name, ...(r.judgeName ? { model: r.judgeName } : {}) } }),
    );
    runner.start(run.id);
    reply.status(202);
    reply.header('Location', `/api/v1/runs/${run.id}`);
    return store.requireRun(run.id);
  });

  app.get<{ Params: Params }>('/api/v1/runs/:id', needs('read'), async (req) => store.requireRun(req.params.id));

  app.delete<{ Params: Params }>('/api/v1/runs/:id', needs('work'), async (req, reply) => {
    const run = store.requireRun(req.params.id);
    requireOwnWork(req, run.createdBy);
    ctx.record(req, 'run.deleted', () => store.deleteRun(run.id), () => named(run));
    return reply.status(204).send();
  });

  app.post<{ Params: Params }>('/api/v1/runs/:id/cancel', needs('work'), async (req) => {
    const run = store.requireRun(req.params.id);
    if (finished(run)) throw new HttpError(409, 'conflict', 'The run has already finished');
    audit.write(actorOf(req), 'run.cancelled', named(run));
    runner.cancel(run.id);
    await runner.wait(run.id);
    return store.requireRun(run.id);
  });

  app.get<{ Params: Params }>('/api/v1/runs/:id/results', needs('read'), async (req) => {
    store.requireRun(req.params.id);
    const { limit, cursor } = pageQuery(req);
    return store.listResults(req.params.id, limit, cursor);
  });

  const formatOf = (req: FastifyRequest) => {
    const format = (req.query as Record<string, string | undefined>).format ?? 'json';
    if (!['json', 'csv', 'html'].includes(format)) throw new HttpError(400, 'validation', undefined, [{ path: 'format', message: 'json, csv or html' }]);
    return format as 'json' | 'csv' | 'html';
  };
  const day = () => store.now().slice(0, 10);

  app.get<{ Params: Params }>('/api/v1/runs/:id/report', needs('read'), async (req, reply) => {
    const run = store.requireRun(req.params.id);
    if (!finished(run)) throw new HttpError(409, 'run_not_finished');
    const format = formatOf(req);
    const language = reportLanguage(req);
    const results = store.runResults(run.id);
    if (req.method !== 'HEAD') audit.write(actorOf(req), 'run.exported', { ...named(run), details: { format } });
    const name = `rag-report-${slug(run.label || run.endpoint.name)}-${day()}`;
    if (format === 'csv') {
      attachment(reply, `${name}.csv`, 'text/csv; charset=utf-8');
      return runReportCsv(run, results, language);
    }
    if (format === 'html') {
      attachment(reply, `${name}.html`, 'text/html; charset=utf-8');
      reply.header('Content-Security-Policy', REPORT_CSP);
      return runReportHtml(run, results, language, ctx.appVersion, store.now());
    }
    attachment(reply, `${name}.json`, 'application/json; charset=utf-8');
    return JSON.stringify(runReportJson(run, results, ctx.appVersion, store.now()), null, 2);
  });

  const comparison = (req: FastifyRequest) => {
    const q = req.query as Record<string, string | undefined>;
    if (!q.baseline || !q.candidate) {
      throw new HttpError(400, 'validation', undefined, [{ path: q.baseline ? 'candidate' : 'baseline', message: 'Required' }]);
    }
    const baseline = store.requireRun(q.baseline);
    const candidate = store.requireRun(q.candidate);
    if (baseline.datasetId !== candidate.datasetId) throw new HttpError(409, 'different_datasets');
    if (!baseline.summary || !candidate.summary) throw new HttpError(409, 'run_not_finished');
    return compareRuns({ run: baseline, results: store.runResults(baseline.id) }, { run: candidate, results: store.runResults(candidate.id) });
  };

  app.get('/api/v1/comparisons', needs('read'), async (req) => comparison(req));

  app.get('/api/v1/comparisons/report', needs('read'), async (req, reply) => {
    const c = comparison(req);
    const format = formatOf(req);
    const language = reportLanguage(req);
    const name = `rag-comparison-${slug(c.datasetName)}-${day()}`;
    if (req.method !== 'HEAD') audit.write(actorOf(req), 'comparison.exported', { id: c.datasetId, name: c.datasetName, details: { format } });
    if (format === 'csv') {
      attachment(reply, `${name}.csv`, 'text/csv; charset=utf-8');
      return comparisonReportCsv(c, language);
    }
    if (format === 'html') {
      attachment(reply, `${name}.html`, 'text/html; charset=utf-8');
      reply.header('Content-Security-Policy', REPORT_CSP);
      return comparisonReportHtml(c, language, ctx.appVersion, store.now());
    }
    attachment(reply, `${name}.json`, 'application/json; charset=utf-8');
    return JSON.stringify(comparisonReportJson(c, ctx.appVersion, store.now()), null, 2);
  });
}
