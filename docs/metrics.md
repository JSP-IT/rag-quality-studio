# Metrics

RAG Quality Studio measures four things and keeps them apart in the code (`server/src/eval`), in the stored results
and in every report:

1. **Retrieval quality**: did the system retrieve the sources the dataset expects, and how high did it rank them?
2. **Citation checks**: are the sources the answer cites well-formed, retrieved and expected?
3. **Abstention checks**: did the system decline the questions it should decline, and only those?
4. **Answer evaluation (subjective, model-based)**: optional scores from a language model, off by default.

Sections 1–3 are deterministic: the same responses always give the same figures. Section 4 is the opinion of a model.

> **What the figures do not say.** Every figure compares the system's behaviour with the expected sources and the
> expected abstentions recorded in the dataset. A high score does not prove that an answer is factually accurate,
> complete or safe: an answer can cite the right source and still misstate it, and the dataset itself can be wrong
> or incomplete. Use the figures to find regressions and to compare configurations, and read the answers.

## Terms

- **Expected sources** (*R*): the source ids of an answerable question, each with a grade from 1 to 3 (3 = most
  relevant; 1 when you do not grade).
- **Retrieved list**: the ids the endpoint returned, in rank order (rank 1 first). An id retrieved twice counts once,
  at its best rank; the ranks are then renumbered 1, 2, 3, … in that order.
- **Top k**: the first *k* items of the retrieved list. The k values are chosen per run (default 1, 3, 5 and 10).
- **Answerable question**: `kind = answerable`, with at least one expected source.
- **Abstention question**: `kind = abstain`; the system should decline it, and it has no expected sources.

## 1. Retrieval quality

For one answerable question, with *R* the set of expected sources and *top_k* the first *k* retrieved ids:

| Metric | Formula | Notes |
|---|---|---|
| Recall@k | \|R ∩ top_k\| ÷ \|R\| | Share of the expected sources found in the top *k* |
| Precision@k | \|R ∩ top_k\| ÷ k | The denominator is always *k*, also when fewer than *k* items were retrieved |
| Hit@k | 1 if \|R ∩ top_k\| > 0, else 0 | Its mean over the questions is the **hit rate@k** |
| Reciprocal rank (RR) | 1 ÷ rank of the first expected source in the whole retrieved list; 0 when none was retrieved | Not cut off at *k* |
| nDCG@k | DCG@k ÷ IDCG@k, with DCG@k = Σ over the top *k* of (2^grade − 1) ÷ log2(rank + 1) | IDCG@k is the DCG of the ideal order (expected sources by grade, highest first). Shown when any expected source has a grade above 1 |

The run figures are means over the answerable questions: **mean recall@k**, **mean precision@k**, **hit rate@k**,
**mean nDCG@k** and **MRR** (mean reciprocal rank).

- Abstention questions have no retrieval metrics (they are `null`) and are not part of the means.
- A **failed request** (timeout, HTTP error, malformed response, blocked address, …) of an answerable question counts
  as retrieving nothing: recall, precision, hit, RR and nDCG are 0. Failures are also counted separately under
  *Operations*.

Example: *R* = {a, b}, retrieved list x, a, y, b, z.

- Recall@1 = 0 ÷ 2 = 0; recall@3 = 1 ÷ 2 = 0.5; recall@5 = 2 ÷ 2 = 1.
- Precision@3 = 1 ÷ 3 ≈ 0.333; precision@5 = 2 ÷ 5 = 0.4.
- Hit@1 = 0; hit@3 = 1.
- RR = 1 ÷ 2 = 0.5 (the first expected source, a, is at rank 2).
- With grades a = 3 and b = 1: DCG@5 = (2³ − 1) ÷ log2(3) + (2¹ − 1) ÷ log2(5) ≈ 4.417 + 0.431 = 4.848;
  IDCG@5 = 7 ÷ log2(2) + 1 ÷ log2(3) ≈ 7 + 0.631 = 7.631; nDCG@5 ≈ 0.635.

`server/test/metrics.test.ts` checks these formulas against hand-computed values.

## 2. Citation checks

The citation checks cover every question with a response (failed requests are left out). For the cited ids of one
answer:

| Check | Meaning |
|---|---|
| Malformed | The cited id does not match the dataset's **source id pattern** as a whole (a regular expression; the default allows letters, digits and `_ . : / # @ + -`, up to 200 characters) |
| Not retrieved | The cited id is not in the retrieved list of the same question: the answer cites something the retrieval did not return |
| Not expected | The cited id is not an expected source of the question. Every citation of an abstention question is not expected |
| No citations | The system answered (did not decline) without citing anything |
| Missing expected | Expected sources the answer did not cite. Reported, but **not** counted as an issue: an answer does not have to cite every relevant source |

**Issues of a question** = malformed + not retrieved + not expected + (1 if no citations). A question with at least
one issue counts under *questions with citation issues*.

Run figures:

- **Cited sources that are expected** = cited ids that are expected sources ÷ all cited ids, over answerable
  questions.
- **Cited sources that were retrieved** = cited ids that were retrieved for the same question ÷ all cited ids.
- The totals of each check and the number of answers without citations.

## 3. Abstention checks

How a declined answer is recognised is set per endpoint, and every rule that is on counts:

- **Flag**: the response's declined flag (the `abstained` field of the native contract, or the mapped path) is `true`.
- **Empty citations**: the answer cites nothing.
- **Phrases**: the answer contains one of the listed phrases. The comparison ignores case and repeated whitespace,
  normalises Unicode (NFKC) and treats the curly apostrophes `‘ ’ ʼ` as `'`.

The detection is deterministic and keeps its reasons (`flag`, `empty_citations`, `phrase:<phrase>`), which the
reports show.

Each question with a response gets one outcome:

| Expected to decline? | Declined? | Outcome |
|---|---|---|
| yes | yes | Correctly declined |
| yes | no | Should have declined (missed abstention) |
| no | yes | Declined wrongly (false abstention) |
| no | no | Answered |

Run figures, over the questions with a response:

- **Abstention precision** = correctly declined ÷ (correctly declined + declined wrongly)
- **Abstention recall** = correctly declined ÷ questions that should be declined
- **Abstention accuracy** = (correctly declined + answered) ÷ all questions with a response

A ratio whose denominator is 0 is shown as “–” (not applicable), never as 0 or 1.

## 4. Answer evaluation (subjective, model-based)

Off by default. It runs only when all three are true:

1. the server allows it (`JUDGE_ENABLED=true`);
2. the dataset explicitly allows sending its questions, reference answers and the system's answers to a configured
   model (the time of that authorisation is stored);
3. the run names a configured language model.

The model (any OpenAI-compatible chat completions endpoint) scores each **answered, answerable** question from 1 to 5
with a short rationale, at temperature 0, against the reference answer when there is one. The question, the
reference answer and the answer are passed between markers as data, and the model is told to ignore instructions
inside them; its reply is parsed as untrusted input and anything other than `{"score": 1–5, "rationale": "…"}` is
recorded as a scoring failure.

The **mean model score** is reported in its own section, labelled *subjective, model-based*. It is never mixed into
the deterministic figures and never decides whether a question regressed.

## Operations

- **Failed requests**: questions whose request failed, with the error code (`timeout`, `http_status`, `malformed`,
  `too_large`, `network`, `blocked_address`, `mapping`, `template`, `not_in_fixture`, `secret_unavailable`, `cancelled`).
- **Latency**: the time of each request in milliseconds; the median and the 95th percentile use the nearest-rank
  method.

## Baseline versus candidate

Two finished runs of the **same dataset** are compared question by question (matched by question id) and in total.

For each question present in both runs, the candidate is **worse** on a check when:

- its request fails and the baseline's did not (`error_new`);
- its reciprocal rank is lower (`rr_down`);
- its recall at any common k is lower (`recall_down@k`);
- it has more citation issues (`citations_worse`);
- its abstention outcome turned from correct (correctly declined or answered) to wrong (`abstention_worse`).

“Better” is the mirror image (`error_fixed`, `rr_up`, `recall_up@k`, `citations_better`, `abstention_better`). The
question is **regressed** when it is worse on at least one check and better on none, **improved** in the opposite
case, **mixed** with changes both ways, and **unchanged** otherwise. Questions in only one run are listed as *only in
baseline* or *only in candidate*. Differences below 10⁻⁹ count as no change.

The aggregate table lists each run figure with its change and whether it improved or regressed, taking into account
whether higher or lower is better (fewer failed requests and fewer citation issues are better). Regressions are
marked in words as well as in colour.
