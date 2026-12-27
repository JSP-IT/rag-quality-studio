# Adapters

An **endpoint** is the RAG system under test. Its adapter sends each question of a dataset and turns the response into
the same internal form: a ranked list of retrieved source ids, an answer, the cited source ids and an optional
declined flag. The evaluation (`server/src/eval`) never sees HTTP or JSON paths; it only sees that form.

Two adapters are built in:

- **REST**: calls any HTTP JSON API, with a request template and a response mapping.
- **Fixture**: answers from recorded responses, without any network call. For tests, demos, CI and for evaluating
  responses that you captured elsewhere.

Every endpoint also has:

| Setting | Default | Meaning |
|---|---|---|
| `topK` | 10 | Number of sources to ask for, sent as `{{topK}}`. Use at least the largest k of your runs |
| `timeoutMs` | 30 000 | Time limit of one request (100 ms to 10 minutes; the server's `MAX_TIMEOUT_MS` caps it) |
| `maxResponseBytes` | 2 MiB | Largest accepted response (the server's `MAX_RESPONSE_BYTES` caps it) |
| `abstention` | flag on | How a declined answer is recognised: the declined flag, empty citations and phrases (see [metrics.md](metrics.md#3-abstention-checks)) |

## REST adapter

### Request

| Setting | Default | Notes |
|---|---|---|
| `url` | | `http://` or `https://`. Placeholders are allowed and are URL-encoded |
| `method` | `POST` | `POST` sends the body template as JSON; `GET` sends no body (put the question in the URL) |
| `headers` | none | Extra headers without secrets, at most 20. Only administrators see the values; others get `•••`, which cannot be saved as a value. `Host`, `Content-Length`, `Connection`, `Transfer-Encoding`, `Cookie`, `Authorization`, `Proxy-Authorization`, `TE` and `Upgrade` cannot be set here |
| `authHeader` | `Authorization` | The header that carries the stored credential |
| `authPrefix` | `Bearer ` | Text before the credential, for example `Bearer ` or empty for an API key header |
| `bodyTemplate` | the native contract | A JSON document with placeholders |

Placeholders: `{{question}}`, `{{questionId}}`, `{{questionRef}}`, `{{topK}}` and `{{language}}`.

The body template is parsed as JSON **before** the placeholders are filled in, and the values are inserted into
the strings of the parsed document. A question can therefore never change the structure of the request, whatever
quotes or braces it contains. A string that is exactly `"{{topK}}"` becomes the number; everything else stays a
string. The default template is the [native integration contract](integration-contract.md):

```json
{
  "contract": "rag-evaluation/1",
  "question": "{{question}}",
  "questionId": "{{questionId}}",
  "topK": "{{topK}}",
  "language": "{{language}}"
}
```

The **credential** (an API key or token) is stored separately, encrypted, and sent as `authHeader: authPrefix +
credential`. It is never returned by the API, never written to logs, exports or reports, and it is removed from
error messages. See [security.md](security.md).

Requests carry `Accept: application/json`, `User-Agent: rag-quality-studio` and, for `POST`, `Content-Type:
application/json`. Redirects are **not** followed (a redirect is reported as an HTTP status error), so a request
cannot be sent on to an address the SSRF guard would refuse.

### Response mapping

The response must be JSON. The mapping says where each field is, with a small subset of JSONPath:

| Syntax | Meaning |
|---|---|
| `$` | The root (optional at the start) |
| `.name` or `['name']` | A property |
| `[n]` | An item of a list (0-based) |
| `[*]` | Every item of a list |

Inherited properties such as `__proto__` are never read.

| Field | Native contract | Required | Notes |
|---|---|---|---|
| `retrievedPath` | `$.retrieved` | yes | The list of retrieved items. A missing list makes the response malformed; an empty list is a valid answer that retrieved nothing |
| `retrievedIdField` | `id` | yes | Path inside each item to its source id (a string, or a number which is turned into text) |
| `retrievedRankField` | `rank` | no | Path inside each item to its rank; empty uses the order of the list. Items are sorted by rank, duplicates keep their best rank, and the ranks are renumbered 1, 2, 3, … |
| `retrievedScoreField` | `score` | no | Shown in reports only; never used by the metrics |
| `answerPath` | `$.answer` | no | The answer text; empty for a retrieval-only endpoint |
| `citedIdsPath` | `$.citations[*].id` | no | The cited source ids |
| `abstainedPath` | `$.abstained` | no | `true` when the system declined |

Examples for other response shapes:

```text
{"hits": [{"doc": {"id": "a"}, "score": 0.9}], "answer": "…", "sources": ["a"]}
  retrievedPath $.hits   retrievedIdField doc.id   retrievedRankField (empty)   citedIdsPath $.sources[*]

{"data": {"results": [{"chunk_id": 12, "position": 1}]}}
  retrievedPath $.data.results   retrievedIdField chunk_id   retrievedRankField position   answerPath (empty)
```

Fields of the wrong type are ignored with a warning (shown with the result); a response that is not JSON, is too
large or lacks the retrieved list fails the question with an error code.

Limits: at most 1 000 retrieved items and 500 cited ids are read, ids are cut at 500 characters and answers at
20 000 characters.

### Error codes

| Code | Meaning |
|---|---|
| `timeout` | No complete response within `timeoutMs` |
| `http_status` | The endpoint answered with a status other than 2xx (including redirects) |
| `malformed` | The response is not valid JSON, not an object or list, or has no retrieved list at `retrievedPath` |
| `mapping` | A mapping path cannot be applied to the response |
| `too_large` | The response is larger than `maxResponseBytes` |
| `network` | The connection failed (DNS, refused, reset, TLS) |
| `blocked_address` | The host resolves to an address the SSRF guard refuses (see [security.md](security.md#outgoing-requests-ssrf)) |
| `template` | The body template is not valid JSON |
| `secret_unavailable` | A credential is stored but the server has no `SECRET_KEY` to decrypt it |
| `cancelled` | The run was cancelled |

Use **Test the endpoint** on the endpoint page to send one question and see exactly what the evaluation reads from
the response.

## Fixture adapter

The fixture adapter answers from a document of recorded responses, in the response format of the native contract:

```json
{
  "format": "rag-quality-studio-fixture",
  "formatVersion": 1,
  "responses": [
    {
      "match": { "ref": "q-001" },
      "response": {
        "retrieved": [{ "id": "travel-policy#approval", "rank": 1, "score": 0.91 }],
        "answer": "At least 14 days before departure.",
        "citations": [{ "id": "travel-policy#approval" }],
        "abstained": false
      }
    },
    { "match": { "question": "What is the CEO's salary?" }, "response": { "retrieved": [], "answer": "I don't know.", "citations": [], "abstained": true } },
    { "match": { "ref": "q-009" }, "error": "timeout" }
  ],
  "fallback": { "retrieved": [], "answer": null, "citations": [], "abstained": true }
}
```

- An entry matches by the question's `ref` first, then by its exact text.
- `error` simulates a failure: `timeout`, `http_500` or `malformed`. They fail the question with the codes
  `timeout`, `http_status` and `malformed`, as the REST adapter would.
- `fallback` answers questions without an entry; without it such a question fails with `not_in_fixture`.
- The fixture is read through the native contract's mapping, with the same limits as REST responses.

The demo and [samples/](../samples) use fixtures: `fixture-baseline-*.json` and `fixture-candidate-*.json` are the
two systems of the demo, in English and Finnish.

## Writing a new adapter

Adapters implement one interface (`server/src/adapters/types.ts`):

```ts
interface RagAdapter {
  query(request: AdapterRequest, signal?: AbortSignal): Promise<AdapterResponse>;
}
```

`AdapterRequest` has the question, its id and ref, `topK` and the dataset language; `AdapterResponse` has the
retrieved items (id, rank, score), the answer, the cited ids, the declined flag and warnings. Failures throw an
`AdapterError` with one of the codes above. `server/src/adapters/factory.ts` picks the adapter of an endpoint. Any
network access must go through the guarded transport (`server/src/adapters/transport.ts`), which applies the SSRF
guard, the timeout and the size limit.

## The language model for answer evaluation

The optional, subjective answer evaluation uses an **OpenAI-compatible chat completions** endpoint: any server that
accepts `POST {"model", "temperature", "messages": [{"role", "content"}]}` and answers
`{"choices": [{"message": {"content": "…"}}]}`. No vendor is built in; the administrator configures the URL, the
model name and a credential (sent as `Authorization: Bearer …`). It goes through the same guarded transport as the
REST adapter. See [metrics.md](metrics.md#4-answer-evaluation-subjective-model-based) for when it runs and how its
scores are kept apart.
