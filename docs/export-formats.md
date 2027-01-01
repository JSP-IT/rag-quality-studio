# Export and import formats

Every JSON document the studio writes has the versioned envelope of the JSP-IT interoperability standard: `format`
(a fixed name), `formatVersion` (an integer), `app` (`rag-quality-studio`) and `appVersion`. Readers refuse unknown
formats and newer format versions with `unsupported_format`, and check every field before writing anything.

| Format | `formatVersion` | Written by | Read by |
|---|---|---|---|
| `rag-quality-studio-dataset` | 1 | Dataset → Export JSON (`GET /api/v1/datasets/{id}/export`) | Datasets → Import JSON (`POST /api/v1/datasets/import`) |
| Question CSV | – | Dataset → Export CSV (`?format=csv`) | Dataset → Import CSV (`POST /api/v1/datasets/{id}/questions/import`) |
| `rag-quality-studio-fixture` | 1 | You, or a system under test | Fixture endpoints (see [adapters.md](adapters.md#fixture-adapter)) |
| `rag-quality-studio-export` | 1 | Settings → Export everything (`GET /api/v1/export`) | Settings → Import backup (`POST /api/v1/import`) |
| `rag-quality-studio-run-report` | 1 | Run → Download report → JSON | – |
| `rag-quality-studio-comparison-report` | 1 | Compare → Download report → JSON | – |

The files in [samples/](../samples) are examples of the dataset, CSV and fixture formats in English and Finnish; a
test checks that they match the built-in demo.

## Dataset (`rag-quality-studio-dataset`)

```json
{
  "format": "rag-quality-studio-dataset",
  "formatVersion": 1,
  "app": "rag-quality-studio",
  "appVersion": "0.1.0",
  "exportedAt": "2026-12-18T09:00:00.000Z",
  "dataset": {
    "name": "Northbay staff handbook assistant",
    "description": "…",
    "language": "en",
    "sourceIdPattern": "[A-Za-z0-9][A-Za-z0-9_.:/#@+-]{0,199}"
  },
  "questions": [
    {
      "ref": "q-001",
      "text": "How many days in advance must business travel be approved?",
      "kind": "answerable",
      "expectedSources": [{ "id": "travel-policy#approval", "grade": 3 }, { "id": "travel-policy#overview", "grade": 1 }],
      "referenceAnswer": "At least 14 days before departure, by your manager.",
      "tags": ["travel"],
      "notes": "",
      "critical": false
    }
  ]
}
```

- `kind` is `answerable` (at least one expected source) or `abstain` (no expected sources).
- `grade` is 1–3 (3 = most relevant); it may be left out (1).
- `critical` marks a question that the [acceptance criteria](metrics.md#acceptance-criteria-and-the-verdict) can protect; it may be
  left out (`false`), as in files of version 0.2.
- `ref` is optional, unique within the dataset, letters, digits and `_ . : -`, at most 80 characters.
- An import always creates a **new** dataset with new ids. The model-evaluation authorisation is never imported: it
  must be given again in the receiving installation.
- At most 5 000 questions.

## Question CSV

UTF-8 with a byte order mark. English files use commas and decimal points; Finnish files use semicolons and decimal
commas. On import the separator is detected and either language's column names are accepted:

| English | Finnish | Content |
|---|---|---|
| `ref` | `viite` | Optional question ref |
| `question` | `kysymys` | The question (required column) |
| `kind` | `tyyppi` | `answerable` / `vastattava` or `abstain` / `kieltäytyminen`; when empty, a row with expected sources is answerable and one without is an abstention question |
| `expected_sources` | `odotetut_lähteet` | Source ids separated by `\|` |
| `grades` | `arvosanat` | Grades in the same order, separated by `\|`; empty means 1 |
| `reference_answer` | `viitevastaus` | Optional |
| `tags` | `avainsanat` | Separated by `\|` |
| `notes` | `muistiinpanot` | Optional |
| `critical` | `kriittinen` | `yes` / `kyllä` or `no` / `ei`; empty or no column means no |

Imported questions are added after the existing ones; a ref that already exists is refused. Cells that a spreadsheet
would run as a formula (starting with `=`, `+`, `-`, `@`, tab or carriage return, unless the cell is a plain number)
are written with a leading `'`. Every row is checked before anything is added.

## Installation export (`rag-quality-studio-export`)

```json
{
  "format": "rag-quality-studio-export",
  "formatVersion": 1,
  "app": "rag-quality-studio",
  "appVersion": "0.1.0",
  "exportedAt": "…",
  "users": [],
  "data": { "datasets": [ … with "questions" ], "endpoints": [ … ], "judges": [ … ], "runs": [ … with "results" ], "criteria": [ … ], "baselines": [ … ] },
  "counts": { "datasets": 1, "questions": 12, "endpoints": 2, "judges": 0, "runs": 2, "results": 24, "criteria": 1, "baselines": 1 }
}
```

- Contains every dataset (with its questions), endpoint, configured language model and run (with its results), with
  their ids, versions and times.
- Contains the acceptance criteria, the approvals of baselines (also the ended ones), and the verdict and the acceptance of each
  run, with the names of the people who decided. Exports of version 0.2 have none of these and can be imported.
- **Never contains credentials.** Store them again after an import.
- Leaves out the demo, and the runs of the demo dataset.
- `users` is always empty: people, their passwords and the audit log are not exported. Copy the data volume to back them up.
- An import keeps no maker of the datasets and runs (`createdBy` is `null`), so only administrators can delete them.
- An import is accepted only into an **empty** installation (no datasets, endpoints, language models or runs, the
  demo included: remove it first; otherwise `409 not_empty`), is checked completely first and is written all or nothing. It keeps the
  ids, versions and times, so exporting again gives the same document apart from `exportedAt`.

## Run report (`rag-quality-studio-run-report`)

`GET /api/v1/runs/{id}/report?format=json|csv|html&lang=en|fi`

The JSON report has `run` (label, dataset, the endpoint settings used, k values, times), `counts`, and the separate
sections `retrieval`, `citations`, `abstention`, `operations` and `answerEvaluation` (`null` unless the run used a
language model; then marked `"method": "subjective_model_based"`), the `verdict` with its reasons and what it is based on, the
`acceptance` (`null` when nobody has accepted the run in spite of the verdict), followed by `questions` with the retrieved ids,
the metrics, the citation check, the abstention check, the answer and any model verdict of each question. Every
report carries the `notice` that the figures do not prove factual accuracy.

The CSV report has one row per question: `ref`, `question`, `kind`, `status`, `error`, `latency_ms`,
`expected_sources`, `retrieved`, `first_relevant_rank`, `reciprocal_rank`, `recall@k`, `precision@k` and `ndcg@k` for
each k, `cited_ids`, `malformed`, `not_retrieved`, `not_expected`, `missing_expected`, `no_citations`,
`citation_issues`, `declined`, `abstention_reasons`, `abstention_outcome`, `model_score_subjective`, `critical`, `run_verdict`
and `run_accepted` (the two last are the same on every row).

The HTML report is one self-contained, light, printable page without scripts, external files or images, served with
`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none';
sandbox` and the same policy in a `<meta>` element, so it stays inert when it is opened from disk. Everything from
the dataset and the endpoint is escaped.

## Comparison report (`rag-quality-studio-comparison-report`)

`GET /api/v1/comparisons/report?baseline={id}&candidate={id}&format=json|csv|html&lang=en|fi`

The JSON report contains the comparison as `GET /api/v1/comparisons` returns it: both runs, the common k values,
the `aggregate` list (each metric with its group, baseline, candidate, change and `improved` / `regressed` /
`unchanged` / `not_comparable`), the `questions` with their status and reasons, the `counts`, and the `verdict` and the
`acceptance` of the candidate. The CSV report has one row per question, with `critical`, `candidate_verdict` and
`candidate_accepted` as the last columns; the HTML report lists the regressions first.
