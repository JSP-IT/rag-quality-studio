// Runs evaluations: asks every question of the run's dataset snapshot through the endpoint's adapter, a few at a time,
// and stores for each question the retrieval metrics, the citation checks, the abstention check and (only when the
// run names a judge and every authorisation is in place) the subjective, model-based verdict, all separately.
import { performance } from 'node:perf_hooks';
import type { Config } from '../config.ts';
import type { Endpoint, Judge, RunResult } from '../domain/types.ts';
import { createAdapter } from '../adapters/factory.ts';
import { OpenAICompatibleJudge } from '../adapters/judge.ts';
import type { Transport } from '../adapters/transport.ts';
import { AdapterError, type AnswerJudge, type RetrievalAdapter } from '../adapters/types.ts';
import { checkAbstention } from '../eval/abstention.ts';
import { summarise } from '../eval/aggregate.ts';
import { checkCitations, DEFAULT_SOURCE_ID_PATTERN, sourceIdRegExp } from '../eval/citations.ts';
import { retrievalScores } from '../eval/retrieval.ts';
import { redact, truncate } from '../security/redact.ts';
import { transaction } from '../db/database.ts';
import type { Store } from './store.ts';
import { judge as judgeRun } from './verdicts.ts';

export interface RunnerDeps {
  store: Store;
  config: Config;
  transport: Transport;
  /** Builds the judge; tests give a stand-in. */
  judgeFactory?: (judge: Judge, secret: string | null) => AnswerJudge;
  /** Builds the retrieval adapter; tests may give a stand-in. */
  adapterFactory?: (endpoint: Endpoint, secret: string | null) => RetrievalAdapter;
  log?: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void };
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const errorCode = (err: unknown) => (err instanceof AdapterError ? err.code : 'internal');

export class Runner {
  readonly #deps: RunnerDeps;
  readonly #active = new Map<string, { controller: AbortController; promise: Promise<void> }>();

  constructor(deps: RunnerDeps) {
    this.#deps = deps;
  }

  isActive(runId: string): boolean {
    return this.#active.has(runId);
  }

  start(runId: string): void {
    if (this.#active.has(runId)) return;
    const controller = new AbortController();
    const promise = this.#execute(runId, controller.signal)
      .catch((err) => {
        this.#deps.log?.warn({ runId, err: errorText(err) }, 'run failed');
        this.#deps.store.finishRun(runId, 'failed', null, truncate(redact(errorText(err)), 500));
      })
      .finally(() => this.#active.delete(runId));
    this.#active.set(runId, { controller, promise });
  }

  /** Resolves when the run has finished (immediately when it is not running). */
  async wait(runId: string): Promise<void> {
    await this.#active.get(runId)?.promise;
  }

  async waitAll(): Promise<void> {
    await Promise.all([...this.#active.values()].map((a) => a.promise));
  }

  cancel(runId: string): boolean {
    const active = this.#active.get(runId);
    if (!active) return false;
    active.controller.abort();
    return true;
  }

  async #execute(runId: string, signal: AbortSignal): Promise<void> {
    const { store, config, transport } = this.#deps;
    const run = store.requireRun(runId);
    const dataset = store.getDataset(run.datasetId);
    const endpoint = run.endpointId ? store.getEndpoint(run.endpointId) : null;
    if (!dataset || !endpoint) {
      store.finishRun(runId, 'failed', null, 'The dataset or the endpoint was deleted before the run started');
      return;
    }
    const secrets: (string | null)[] = [];
    let adapter: RetrievalAdapter;
    let judge: AnswerJudge | null = null;
    let judgeInfo: { name: string; model: string } | null = null;
    try {
      const secret = store.endpointSecret(endpoint.id);
      secrets.push(secret);
      adapter = (this.#deps.adapterFactory ?? ((e, s) => createAdapter(e, s, transport)))(endpoint, secret);
      if (run.judgeId) {
        const j = store.getJudge(run.judgeId);
        if (!j) throw new AdapterError('judge_missing', 'The judge was deleted before the run started');
        // Checked again when the run starts: the settings may have changed since the run was created.
        if (!config.judgeEnabled) throw new AdapterError('judge_disabled', 'Model-based answer evaluation is off (JUDGE_ENABLED)');
        if (!dataset.judgeAuthorised) throw new AdapterError('judge_not_authorised', 'The dataset does not authorise sending its content to a model');
        const judgeSecret = store.judgeSecret(j.id);
        secrets.push(judgeSecret);
        judge = (this.#deps.judgeFactory ?? ((jj, s) => new OpenAICompatibleJudge(jj, s, transport)))(j, judgeSecret);
        judgeInfo = { name: j.name, model: j.model };
      }
    } catch (err) {
      store.finishRun(runId, 'failed', null, truncate(redact(errorText(err), secrets), 500));
      return;
    }

    store.startRun(runId);
    this.#deps.log?.info({ runId, dataset: dataset.id, endpoint: endpoint.id, adapter: endpoint.adapter }, 'run started');
    const pattern = sourceIdRegExp(dataset.sourceIdPattern) ?? sourceIdRegExp(DEFAULT_SOURCE_ID_PATTERN)!;
    const settings = endpoint.settings;
    const pending = store.runResults(runId).filter((r) => r.status === 'pending');
    let next = 0;

    const evaluate = async (result: RunResult): Promise<void> => {
      const started = performance.now();
      try {
        const response = await adapter.query(
          { question: result.questionText, questionId: result.questionId, questionRef: result.ref, language: dataset.language, topK: settings.topK },
          signal,
        );
        const latencyMs = Math.round(performance.now() - started);
        const abstention = checkAbstention(result.kind, response, settings.abstention);
        const citations = checkCitations(
          { kind: result.kind, expectedSources: result.expectedSources, retrieved: response.retrieved, answer: response.answer, citedIds: response.citedIds, abstained: abstention.detected },
          pattern,
        );
        const out: RunResult = {
          ...result,
          status: 'ok',
          latencyMs,
          retrieved: response.retrieved,
          answer: response.answer,
          citedIds: response.citedIds,
          warnings: response.warnings.map((w) => truncate(redact(w, secrets), 300)),
          retrieval: retrievalScores(result.expectedSources, response.retrieved, run.kValues),
          citations,
          abstention,
          judge: null,
        };
        const answered = !abstention.detected && response.answer !== null && response.answer.trim() !== '';
        if (judge && answered && result.kind === 'answerable') {
          try {
            const verdict = await judge.evaluate(
              { question: result.questionText, referenceAnswer: store.referenceAnswerOf(result.id), answer: response.answer!, language: dataset.language },
              signal,
            );
            out.judge = { score: verdict.score, rationale: redact(verdict.rationale, secrets), error: null };
          } catch (err) {
            if (signal.aborted) return;
            out.judge = { score: null, rationale: '', error: truncate(redact(`${errorCode(err)}: ${errorText(err)}`, secrets), 300) };
          }
        }
        store.saveResult(out);
      } catch (err) {
        // A cancelled question stays pending; it is not a failure of the endpoint.
        if (signal.aborted) return;
        store.saveResult({
          ...result,
          status: 'error',
          errorCode: errorCode(err),
          errorMessage: truncate(redact(errorText(err), secrets), 500),
          latencyMs: Math.round(performance.now() - started),
          // A failed request retrieved nothing: retrieval metrics count it as zero.
          retrieval: retrievalScores(result.expectedSources, [], run.kValues),
          citations: null,
          abstention: null,
          judge: null,
        });
      }
    };

    const worker = async () => {
      while (!signal.aborted && next < pending.length) {
        const result = pending[next++]!;
        await evaluate(result);
      }
    };
    await Promise.all(Array.from({ length: Math.min(run.concurrency, Math.max(1, pending.length)) }, worker));

    const summary = summarise(store.runResults(runId), run.kValues, judgeInfo);
    transaction(store.db, () => {
      store.finishRun(runId, signal.aborted ? 'cancelled' : 'completed', summary, null);
      judgeRun(store, runId);
    });
    this.#deps.log?.info({ runId, status: signal.aborted ? 'cancelled' : 'completed', errors: summary.errors }, 'run finished');
  }
}
