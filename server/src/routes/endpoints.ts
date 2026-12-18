import type { FastifyInstance } from 'fastify';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import { body, ifMatch, pageQuery, withEtag, type AppContext } from '../context.ts';
import { createAdapter } from '../adapters/factory.ts';
import { AdapterError } from '../adapters/types.ts';
import { endpointInput, judgeInput, secretInput, type EndpointInput, type JudgeInputBody } from '../domain/validation.ts';
import { detectAbstention } from '../eval/abstention.ts';
import { HttpError } from '../http.ts';
import { checkUrl } from '../security/ssrf.ts';
import { redact, truncate } from '../security/redact.ts';

const BIG_BODY = { bodyLimit: 20 * 1024 * 1024 };
type Params = { id: string };

export async function registerEndpointRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { store, config } = ctx;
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

  app.get('/api/v1/endpoints', async (req) => {
    const { limit, cursor } = pageQuery(req);
    return store.listEndpoints(limit, cursor);
  });

  app.post('/api/v1/endpoints', BIG_BODY, async (req, reply) => {
    const endpoint = store.createEndpoint(checkEndpoint(body(endpointInput, req.body)));
    reply.status(201);
    return withEtag(reply, endpoint);
  });

  app.get<{ Params: Params }>('/api/v1/endpoints/:id', async (req, reply) => withEtag(reply, store.requireEndpoint(req.params.id)));

  app.put<{ Params: Params }>('/api/v1/endpoints/:id', BIG_BODY, async (req, reply) =>
    withEtag(reply, store.updateEndpoint(req.params.id, checkEndpoint(body(endpointInput, req.body)), ifMatch(req))),
  );

  app.delete<{ Params: Params }>('/api/v1/endpoints/:id', async (req, reply) => {
    store.deleteEndpoint(req.params.id, ifMatch(req));
    return reply.status(204).send();
  });

  app.put<{ Params: Params }>('/api/v1/endpoints/:id/secret', async (req, reply) => {
    store.requireEndpoint(req.params.id);
    return withEtag(reply, store.setEndpointSecret(req.params.id, body(secretInput, req.body).secret));
  });

  app.delete<{ Params: Params }>('/api/v1/endpoints/:id/secret', async (req, reply) => withEtag(reply, store.setEndpointSecret(req.params.id, null)));

  app.post<{ Params: Params }>(
    '/api/v1/endpoints/:id/test',
    { config: { rateLimit: { max: 30, timeWindow: 60_000 } } },
    async (req) => {
      const endpoint = store.requireEndpoint(req.params.id);
      const input = body(
        z.object({ question: z.string().trim().min(1).max(4000).default('What does the handbook say about travel approvals?'), questionRef: z.string().max(80).default('') }),
        req.body,
      );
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

  app.get('/api/v1/judges', async (req) => {
    const { limit, cursor } = pageQuery(req);
    return store.listJudges(limit, cursor);
  });

  app.post('/api/v1/judges', async (req, reply) => {
    const judge = store.createJudge(checkJudge(body(judgeInput, req.body)));
    reply.status(201);
    return withEtag(reply, judge);
  });

  app.get<{ Params: Params }>('/api/v1/judges/:id', async (req, reply) => withEtag(reply, store.requireJudge(req.params.id)));

  app.put<{ Params: Params }>('/api/v1/judges/:id', async (req, reply) =>
    withEtag(reply, store.updateJudge(req.params.id, checkJudge(body(judgeInput, req.body)), ifMatch(req))),
  );

  app.delete<{ Params: Params }>('/api/v1/judges/:id', async (req, reply) => {
    store.deleteJudge(req.params.id, ifMatch(req));
    return reply.status(204).send();
  });

  app.put<{ Params: Params }>('/api/v1/judges/:id/secret', async (req, reply) => {
    store.requireJudge(req.params.id);
    return withEtag(reply, store.setJudgeSecret(req.params.id, body(secretInput, req.body).secret));
  });

  app.delete<{ Params: Params }>('/api/v1/judges/:id/secret', async (req, reply) => withEtag(reply, store.setJudgeSecret(req.params.id, null)));
}
