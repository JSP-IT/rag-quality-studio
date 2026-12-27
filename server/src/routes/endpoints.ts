import type { FastifyInstance } from 'fastify';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import { body, ifMatch, pageOf, pageQuery, seenBy, withEtag, type AppContext } from '../context.ts';
import { createAdapter } from '../adapters/factory.ts';
import { AdapterError } from '../adapters/types.ts';
import { endpointWithoutKeys, judgeWithoutKeys } from '../domain/address.ts';
import { endpointInput, judgeInput, secretInput, type EndpointInput, type JudgeInputBody } from '../domain/validation.ts';
import type { Endpoint, Judge } from '../domain/types.ts';
import { detectAbstention } from '../eval/abstention.ts';
import { HttpError } from '../http.ts';
import { actorOf, needs } from '../security/access.ts';
import { checkUrl } from '../security/ssrf.ts';
import { redact, truncate } from '../security/redact.ts';

const BIG_BODY = { bodyLimit: 20 * 1024 * 1024 };
type Params = { id: string };

export async function registerEndpointRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { store, config, audit } = ctx;
  const named = (x: Endpoint | Judge) => ({ id: x.id, name: x.name });
  /** The names of the settings that differ. Values stay out of the log: an address may hold a key. */
  const changed = (before: object, after: object): string[] =>
    Object.keys(after).filter((k) => JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify((after as Record<string, unknown>)[k]));
  const endpointFields = (before: Endpoint, after: Endpoint) => [
    ...changed({ name: before.name, description: before.description, adapter: before.adapter }, { name: after.name, description: after.description, adapter: after.adapter }),
    ...changed({ ...before.settings, rest: null }, { ...after.settings, rest: null }),
    ...changed(before.settings.rest ?? {}, after.settings.rest ?? {}),
  ];
  const policy = { allowPrivateNetworks: config.allowPrivateNetworks, allowList: config.endpointAllowList };

  /** Checks what depends on the server's settings: the limits and an address that is a literal IP. */
  const checkEndpoint = (input: EndpointInput): EndpointInput => {
    const issues: { path: string; message: string }[] = [];
    if (input.settings.timeoutMs > config.maxTimeoutMs) issues.push({ path: 'settings.timeoutMs', message: `At most ${config.maxTimeoutMs} (MAX_TIMEOUT_MS)` });
    if (input.settings.maxResponseBytes > config.maxResponseBytes) {
      issues.push({ path: 'settings.maxResponseBytes', message: `At most ${config.maxResponseBytes} (MAX_RESPONSE_BYTES)` });
    }
    if (input.settings.rest) {
      try {
        checkUrl(input.settings.rest.url.replace(/\{\{\s*\w+\s*\}\}/g, 'x'), policy);
      } catch (err) {
        issues.push({ path: 'settings.rest.url', message: (err as Error).message });
      }
    }
    if (issues.length) throw new HttpError(400, 'validation', undefined, issues);
    return input;
  };

  const checkJudge = (input: JudgeInputBody): JudgeInputBody => {
    if (!config.judgeEnabled) throw new HttpError(409, 'judge_disabled');
    try {
      checkUrl(input.url, policy);
    } catch (err) {
      throw new HttpError(400, 'validation', undefined, [{ path: 'url', message: (err as Error).message }]);
    }
    if (input.timeoutMs > config.maxTimeoutMs) throw new HttpError(400, 'validation', undefined, [{ path: 'timeoutMs', message: `At most ${config.maxTimeoutMs}` }]);
    return input;
  };

  // Endpoints ------------------------------------------------------------------------------------------------------

  app.get('/api/v1/endpoints', needs('read'), async (req) => {
    const { limit, cursor } = pageQuery(req);
    return pageOf(store.listEndpoints(limit, cursor), seenBy(req, endpointWithoutKeys));
  });

  app.post('/api/v1/endpoints', needs('admin', BIG_BODY), async (req, reply) => {
    const input = checkEndpoint(body(endpointInput, req.body));
    const endpoint = ctx.record(req, 'endpoint.created', () => store.createEndpoint(input), named);
    reply.status(201);
    return withEtag(reply, endpoint);
  });

  app.get<{ Params: Params }>('/api/v1/endpoints/:id', needs('read'), async (req, reply) => withEtag(reply, seenBy(req, endpointWithoutKeys)(store.requireEndpoint(req.params.id))));

  app.put<{ Params: Params }>('/api/v1/endpoints/:id', needs('admin', BIG_BODY), async (req, reply) => {
    const input = checkEndpoint(body(endpointInput, req.body));
    const before = store.requireEndpoint(req.params.id);
    const endpoint = ctx.record(req, 'endpoint.changed', () => store.updateEndpoint(before.id, input, ifMatch(req)), (e) => ({ ...named(e), details: { fields: endpointFields(before, e) } }));
    return withEtag(reply, endpoint);
  });

  app.delete<{ Params: Params }>('/api/v1/endpoints/:id', needs('admin'), async (req, reply) => {
    const endpoint = store.requireEndpoint(req.params.id);
    ctx.record(req, 'endpoint.deleted', () => store.deleteEndpoint(endpoint.id, ifMatch(req)), () => named(endpoint));
    return reply.status(204).send();
  });

  app.put<{ Params: Params }>('/api/v1/endpoints/:id/secret', needs('admin'), async (req, reply) => {
    store.requireEndpoint(req.params.id);
    const { secret } = body(secretInput, req.body);
    return withEtag(reply, ctx.record(req, 'endpoint.credential_stored', () => store.setEndpointSecret(req.params.id, secret), named));
  });

  app.delete<{ Params: Params }>('/api/v1/endpoints/:id/secret', needs('admin'), async (req, reply) =>
    withEtag(reply, ctx.record(req, 'endpoint.credential_removed', () => store.setEndpointSecret(req.params.id, null), named)),
  );

  app.post<{ Params: Params }>(
    '/api/v1/endpoints/:id/test',
    needs('admin', { config: { rateLimit: { max: 30, timeWindow: 60_000 } } }),
    async (req) => {
      const endpoint = store.requireEndpoint(req.params.id);
      const input = body(
        z.object({ question: z.string().trim().min(1).max(4000).default('What does the handbook say about travel approvals?'), questionRef: z.string().max(80).default('') }),
        req.body,
      );
      // A test sends a question and the credential to another server, so it is written down as well.
      audit.write(actorOf(req), 'endpoint.tested', named(endpoint));
      let secret: string | null = null;
      const started = performance.now();
      try {
        secret = store.endpointSecret(endpoint.id);
        const adapter = createAdapter(endpoint, secret, ctx.transport);
        const response = await adapter.query({ question: input.question, questionId: 'test', questionRef: input.questionRef, language: 'en', topK: endpoint.settings.topK });
        return {
          ok: true,
          latencyMs: Math.round(performance.now() - started),
          retrieved: response.retrieved,
          answer: response.answer === null ? null : truncate(response.answer, 2000),
          citedIds: response.citedIds,
          abstainedFlag: response.abstainedFlag,
          abstention: detectAbstention(response, endpoint.settings.abstention),
          warnings: response.warnings,
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - started),
          errorCode: err instanceof AdapterError ? err.code : 'internal',
          errorMessage: truncate(redact(err instanceof Error ? err.message : String(err), [secret]), 500),
        };
      }
    },
  );

  // Judges (subjective, model-based answer evaluation) -------------------------------------------------------------

  app.get('/api/v1/judges', needs('read'), async (req) => {
    const { limit, cursor } = pageQuery(req);
    return pageOf(store.listJudges(limit, cursor), seenBy(req, judgeWithoutKeys));
  });

  app.post('/api/v1/judges', needs('admin'), async (req, reply) => {
    const input = checkJudge(body(judgeInput, req.body));
    const judge = ctx.record(req, 'judge.created', () => store.createJudge(input), named);
    reply.status(201);
    return withEtag(reply, judge);
  });

  app.get<{ Params: Params }>('/api/v1/judges/:id', needs('read'), async (req, reply) => withEtag(reply, seenBy(req, judgeWithoutKeys)(store.requireJudge(req.params.id))));

  app.put<{ Params: Params }>('/api/v1/judges/:id', needs('admin'), async (req, reply) => {
    const input = checkJudge(body(judgeInput, req.body));
    const before = store.requireJudge(req.params.id);
    const judge = ctx.record(req, 'judge.changed', () => store.updateJudge(before.id, input, ifMatch(req)), (j) => ({ ...named(j), details: { fields: changed(before, input) } }));
    return withEtag(reply, judge);
  });

  app.delete<{ Params: Params }>('/api/v1/judges/:id', needs('admin'), async (req, reply) => {
    const judge = store.requireJudge(req.params.id);
    ctx.record(req, 'judge.deleted', () => store.deleteJudge(judge.id, ifMatch(req)), () => named(judge));
    return reply.status(204).send();
  });

  app.put<{ Params: Params }>('/api/v1/judges/:id/secret', needs('admin'), async (req, reply) => {
    store.requireJudge(req.params.id);
    const { secret } = body(secretInput, req.body);
    return withEtag(reply, ctx.record(req, 'judge.credential_stored', () => store.setJudgeSecret(req.params.id, secret), named));
  });

  app.delete<{ Params: Params }>('/api/v1/judges/:id/secret', needs('admin'), async (req, reply) =>
    withEtag(reply, ctx.record(req, 'judge.credential_removed', () => store.setJudgeSecret(req.params.id, null), named)),
  );
}
