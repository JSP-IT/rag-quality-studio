# Native integration contract `rag-evaluation/1`

RAG Quality Studio can evaluate any JSON API through the REST adapter's request template and response mapping (see
[adapters.md](adapters.md)). This document describes a small **native contract**: if a RAG system offers an
evaluation endpoint in this shape, it works with the default settings and nothing needs to be mapped.

The contract is generic. It assumes nothing about how the system retrieves (vector, keyword, hybrid, graph), which
model writes the answers or how sources are stored; it only fixes the shape of one request and one response. Any
system, existing or future, can implement it. Version 1 is stable: later changes will use a new contract name such as
`rag-evaluation/2`, and the studio will keep accepting version 1.

## Request

`POST` to the endpoint URL with `Content-Type: application/json`:

```json
{
  "contract": "rag-evaluation/1",
  "question": "How many days in advance must business travel be approved?",
  "questionId": "6f1b3c1e-4b5d-4a52-9a8e-2f7c1d9e0a11",
  "topK": 10,
  "language": "en"
}
```

| Field | Type | Meaning |
|---|---|---|
| `contract` | string | Always `rag-evaluation/1` |
| `question` | string | The question, up to 4 000 characters |
| `questionId` | string | Stable id of the question in the studio (a UUID). Useful for logging and caching; the system must not depend on it |
| `topK` | integer | How many sources the studio wants in `retrieved` (1–100) |
| `language` | string | `en` or `fi`, the language of the dataset |

The studio sends the stored credential in the configured header (by default `Authorization: Bearer <credential>`),
`Accept: application/json` and `User-Agent: rag-quality-studio`. It does not follow redirects.

## Response

`200 OK` with a JSON object:

```json
{
  "retrieved": [
    { "id": "travel-policy#approval", "rank": 1, "score": 0.91 },
    { "id": "travel-policy#overview", "rank": 2, "score": 0.84 }
  ],
  "answer": "Your manager must approve business travel at least 14 days before departure.",
  "citations": [{ "id": "travel-policy#approval" }],
  "abstained": false
}
```

| Field | Type | Required | Meaning |
|---|---|---|---|
| `retrieved` | list | yes | The sources the system retrieved for the question, best first. An empty list means nothing was retrieved |
| `retrieved[].id` | string | yes | The source id, in the same form as the expected sources in the dataset (for example a document id, a section anchor or a chunk id) |
| `retrieved[].rank` | integer | no | 1 = first. Without it the order of the list is the rank |
| `retrieved[].score` | number | no | The system's own score; shown in reports, never used by the metrics |
| `answer` | string or null | no | The generated answer. `null` or missing for a retrieval-only system |
| `citations` | list | no | The sources the answer cites |
| `citations[].id` | string | yes | A source id; it should be one of the retrieved ids |
| `abstained` | boolean | no | `true` when the system declined to answer (for example because the question is out of scope or the sources do not cover it) |

Rules:

- Return what the system would really do for a user. Do not filter `retrieved` down to cited sources: the studio
  measures retrieval and citation separately.
- Ids must be stable between runs and between versions of the system you want to compare, otherwise comparisons
  measure the renaming.
- When the system declines, set `abstained: true` and cite nothing. The studio can also recognise declined answers by
  phrases or by empty citations (configured per endpoint), but the flag is the most reliable signal.
- Errors: answer with a non-2xx status. The studio records the status (`http_status`) and counts the question as
  retrieving nothing. Do not return `200` with an error message in `answer`.
- Keep responses small: the studio reads at most `maxResponseBytes` (2 MiB by default), 1 000 retrieved items and
  500 citations.

## Security expectations

- The endpoint receives the dataset's questions. Treat them as test data, but run the evaluation against a system
  that is allowed to see them.
- Use a credential that only allows calling the evaluation endpoint, and rotate it like any other API key. The studio
  stores it encrypted and never shows it again.
- The studio refuses private, local and cloud metadata addresses unless its administrator allows private networks or
  lists the host. See [security.md](security.md#outgoing-requests-ssrf).

## Recorded responses

The [fixture adapter](adapters.md#fixture-adapter) reads the same response format from a file
(`rag-quality-studio-fixture` version 1). A system that cannot be called from the studio can write its responses to
such a file instead, and the evaluation is identical.

## Checking an implementation

1. Create an endpoint with the REST adapter, the endpoint URL and the default template and mapping.
2. Store the credential.
3. Use **Test the endpoint** with a question from your dataset. The page shows the retrieved ids, the answer, the
   cited ids and whether the answer counts as declined, or the error code.
