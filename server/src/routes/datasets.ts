import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { attachment, body, ifMatch, pageQuery, reportLanguage, slug, withEtag, type AppContext } from '../context.ts';
import type { AuditEntry, Dataset, Question } from '../domain/types.ts';
import { datasetInput, questionInput } from '../domain/validation.ts';
import { HttpError } from '../http.ts';
import { actorOf, needs, requireOwnWork } from '../security/access.ts';
import { can } from '../domain/roles.ts';
import { datasetDocument, importDatasetDocument, questionsCsv, questionsFromCsv } from '../services/transfer.ts';

const BIG_BODY = { bodyLimit: 20 * 1024 * 1024 };
type Params = { id: string };

export async function registerDatasetRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { store, audit } = ctx;
  const named = (d: Dataset) => ({ id: d.id, name: d.name });
  /** Letting the content go to a language model is worth its own mark in the log. */
  const modelEvaluation = (before: boolean, after: boolean): AuditEntry['details'] => (before === after ? {} : { modelEvaluation: after ? 'allowed' : 'not_allowed' });
  /** Questions are named by their reference, never by their text. */
  const ofQuestion = (q: Question) => ({ id: q.id, name: store.requireDataset(q.datasetId).name, details: { question: q.ref || String(q.position) } });

  app.get('/api/v1/datasets', needs('read'), async (req) => {
    const { limit, cursor } = pageQuery(req);
    return store.listDatasets(limit, cursor);
  });

  app.post('/api/v1/datasets', needs('work'), async (req, reply) => {
    const input = body(datasetInput, req.body);
    const dataset = ctx.record(
      req,
      'dataset.created',
      () => store.createDataset(input, { createdBy: req.auth?.person?.id }),
      (d) => ({ ...named(d), details: modelEvaluation(false, d.judgeAuthorised) }),
    );
    reply.status(201);
    return withEtag(reply, dataset);
  });

  app.post('/api/v1/datasets/import', needs('work', BIG_BODY), async (req, reply) => {
    const dataset = ctx.record(req, 'dataset.imported', () => importDatasetDocument(store, req.body, req.auth?.person?.id), (d) => ({ ...named(d), details: { questions: d.questionCount } }));
    reply.status(201);
    return withEtag(reply, dataset);
  });

  app.get<{ Params: Params }>('/api/v1/datasets/:id', needs('read'), async (req, reply) => withEtag(reply, store.requireDataset(req.params.id)));

  app.put<{ Params: Params }>('/api/v1/datasets/:id', needs('work'), async (req, reply) => {
    const input = body(datasetInput, req.body);
    const before = store.requireDataset(req.params.id);
    const dataset = ctx.record(
      req,
      'dataset.changed',
      () => store.updateDataset(before.id, input, ifMatch(req)),
      (d) => ({ ...named(d), details: modelEvaluation(before.judgeAuthorised, d.judgeAuthorised) }),
    );
    return withEtag(reply, dataset);
  });

  app.delete<{ Params: Params }>('/api/v1/datasets/:id', needs('work'), async (req, reply) => {
    const dataset = store.requireDataset(req.params.id);
    requireOwnWork(req, dataset.createdBy);
    // Its runs are deleted too, so they must all be the same person's.
    if (!can(req.auth!.role, 'admin') && store.hasRunsOfOthers(dataset.id, dataset.createdBy!)) throw new HttpError(403, 'not_own_work');
    ctx.record(req, 'dataset.deleted', () => store.deleteDataset(dataset.id, ifMatch(req)), () => named(dataset));
    return reply.status(204).send();
  });

  app.get<{ Params: Params }>('/api/v1/datasets/:id/export', needs('read'), async (req, reply) => {
    const dataset = store.requireDataset(req.params.id);
    const format = (req.query as Record<string, string | undefined>).format ?? 'json';
    const name = `dataset-${slug(dataset.name)}`;
    if (req.method !== 'HEAD') audit.write(actorOf(req), 'dataset.exported', { ...named(dataset), details: { format: format === 'csv' ? 'csv' : 'json' } });
    if (format === 'csv') {
      attachment(reply, `${name}.csv`, 'text/csv; charset=utf-8');
      return questionsCsv(store, dataset.id, reportLanguage(req));
    }
    attachment(reply, `${name}.json`, 'application/json; charset=utf-8');
    return JSON.stringify(datasetDocument(store, dataset, ctx.appVersion), null, 2);
  });

  app.get<{ Params: Params }>('/api/v1/datasets/:id/questions', needs('read'), async (req) => {
    store.requireDataset(req.params.id);
    const { limit, cursor } = pageQuery(req);
    return store.listQuestions(req.params.id, limit, cursor);
  });

  app.post<{ Params: Params }>('/api/v1/datasets/:id/questions', needs('work'), async (req, reply) => {
    const input = body(questionInput, req.body);
    const question = ctx.record(req, 'question.created', () => store.createQuestion(req.params.id, input), ofQuestion);
    reply.status(201);
    return withEtag(reply, question);
  });

  app.post<{ Params: Params }>('/api/v1/datasets/:id/questions/import', needs('work', BIG_BODY), async (req, reply) => {
    const dataset = store.requireDataset(req.params.id);
    const { csv } = body(z.object({ csv: z.string().min(1).max(10 * 1024 * 1024) }), req.body);
    const questions = questionsFromCsv(csv);
    const created = ctx.record(req, 'question.imported', () => store.importQuestions(dataset.id, questions), (all) => ({ ...named(dataset), details: { questions: all.length } }));
    reply.status(201);
    return { imported: created.length };
  });

  app.get<{ Params: Params }>('/api/v1/questions/:id', needs('read'), async (req, reply) => withEtag(reply, store.requireQuestion(req.params.id)));

  app.put<{ Params: Params }>('/api/v1/questions/:id', needs('work'), async (req, reply) => {
    const input = body(questionInput, req.body);
    return withEtag(reply, ctx.record(req, 'question.changed', () => store.updateQuestion(req.params.id, input, ifMatch(req)), ofQuestion));
  });

  app.delete<{ Params: Params }>('/api/v1/questions/:id', needs('work'), async (req, reply) => {
    const question = store.requireQuestion(req.params.id);
    ctx.record(req, 'question.deleted', () => store.deleteQuestion(question.id, ifMatch(req)), () => ofQuestion(question));
    return reply.status(204).send();
  });
}
