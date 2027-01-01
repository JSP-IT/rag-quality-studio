// Acceptance criteria, approved baselines, verdicts and the acceptance of a run that did not meet the criteria.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { body, ifMatch, pageQuery, withEtag, type AppContext } from '../context.ts';
import type { Baseline, Decider, Run } from '../domain/types.ts';
import { acceptanceInput, baselineInput, criteriaInput } from '../domain/validation.ts';
import { HttpError } from '../http.ts';
import { needs } from '../security/access.ts';
import { judgeLater } from '../services/verdicts.ts';

type Params = { id: string };
type Pair = { id: string; endpointId: string };

/** A decision of a person. A program measures, but it does not decide what is good enough. */
function decider(req: FastifyRequest): Decider {
  if (req.auth!.bearer) throw new HttpError(403, 'people_only');
  return { id: req.auth!.person?.id ?? null, name: req.auth!.person?.name ?? '' };
}

/** The verdict of a run with what one needs to read it alone. */
export const verdictOf = (run: Run) => ({
  runId: run.id,
  runStatus: run.status,
  datasetId: run.datasetId,
  endpointId: run.endpointId,
  ...run.verdict,
  acceptance: run.acceptance,
});

export async function registerBaselineRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { store } = ctx;
  const named = (r: Run) => ({ id: r.id, name: r.label || r.endpoint.name });

  /** Both must exist. */
  const pairOf = ({ id, endpointId }: Pair) => ({ dataset: store.requireDataset(id), endpoint: store.requireEndpoint(endpointId) });

  app.get<{ Params: Pair }>('/api/v1/datasets/:id/criteria/:endpointId', needs('read'), async (req, reply) => {
    const { dataset, endpoint } = pairOf(req.params);
    return withEtag(reply, store.getCriteria(dataset.id, endpoint.id));
  });

  app.put<{ Params: Pair }>('/api/v1/datasets/:id/criteria/:endpointId', needs('work'), async (req, reply) => {
    const input = body(criteriaInput, req.body);
    const { dataset, endpoint } = pairOf(req.params);
    return withEtag(
      reply,
      ctx.record(req, 'criteria.changed', () => store.setCriteria(dataset.id, endpoint.id, input, ifMatch(req)), () => ({ id: dataset.id, name: dataset.name, details: { endpoint: endpoint.name } })),
    );
  });

  app.get('/api/v1/baselines', needs('read'), async (req) => {
    const { limit, cursor } = pageQuery(req);
    const q = req.query as Record<string, string | undefined>;
    return store.listBaselines(limit, cursor, { datasetId: q.datasetId, endpointId: q.endpointId, history: q.history === 'true' });
  });

  app.post('/api/v1/baselines', needs('work'), async (req, reply) => {
    const by = decider(req);
    const input = body(baselineInput, req.body);
    const run = store.getRun(input.runId);
    if (!run) throw new HttpError(400, 'validation', undefined, [{ path: 'runId', message: 'Unknown run' }]);
    const approved = ctx.record(req, 'baseline.approved', () => store.approveBaseline(run, input.comment, by), () => ({
      ...named(run),
      details: { dataset: run.datasetName, endpoint: run.endpoint.name },
    }));
    return reply.status(201).send(approved);
  });

  app.delete<{ Params: Params }>('/api/v1/baselines/:id', needs('work'), async (req, reply) => {
    const by = decider(req);
    const baseline: Baseline = store.requireBaseline(req.params.id);
    const dataset = store.requireDataset(baseline.datasetId).name;
    const endpoint = store.requireEndpoint(baseline.endpointId).name;
    ctx.record(req, 'baseline.removed', () => store.endBaseline(baseline.id, by), () => ({ id: baseline.runId, name: baseline.runLabel || endpoint, details: { dataset, endpoint } }));
    return reply.status(204).send();
  });

  app.get<{ Params: Params }>('/api/v1/runs/:id/verdict', needs('read'), async (req) => verdictOf(store.requireRun(req.params.id)));

  app.post<{ Params: Params }>('/api/v1/runs/:id/verdict', needs('work'), async (req) =>
    verdictOf(ctx.record(req, 'run.judged', () => judgeLater(store, req.params.id), (r) => ({ ...named(r), details: { verdict: r.verdict.status } }))),
  );

  app.put<{ Params: Params }>('/api/v1/runs/:id/acceptance', needs('work'), async (req) => {
    const by = decider(req);
    const { comment } = body(acceptanceInput, req.body);
    const run = store.requireRun(req.params.id);
    if (run.verdict.status !== 'failed') throw new HttpError(409, 'not_failed');
    return verdictOf(ctx.record(req, 'run.accepted', () => store.setAcceptance(run.id, { comment, acceptedBy: by, acceptedAt: store.now() }), named));
  });

  app.delete<{ Params: Params }>('/api/v1/runs/:id/acceptance', needs('work'), async (req) => {
    decider(req);
    const run = store.requireRun(req.params.id);
    if (!run.acceptance) throw new HttpError(404, 'not_found');
    return verdictOf(ctx.record(req, 'run.acceptance_removed', () => store.setAcceptance(run.id, null), named));
  });
}
