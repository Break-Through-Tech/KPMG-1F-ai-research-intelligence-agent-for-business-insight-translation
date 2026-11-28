# Proofline team handoff

This guide follows a question from the Research Desk to a saved answer. It also explains how the paper library was built, how the three research architectures differ, and what the evaluations actually showed.

## 1. Start here

The hosted release runs **Standard S2 for research**. **Google Gemini Flash-Lite** reads the selected evidence and writes a draft. A separate call to Google Gemini Flash-Lite reviews that draft. **Python** checks the claims against the supplied sources before publishing them. For an eligible business question, **Google Gemini Hydrogen** can then suggest what the accepted findings might mean for a decision. **Meta Muse Wonder 1.0** is a fallback for eligible failures in that business step. The **human reviewer** checks the saved brief and records a decision in Workspace.

| Responsibility | Who does it | What it hands off |
| --- | --- | --- |
| Research answer | Standard S2 with Google Gemini Flash-Lite | A cited answer, accepted evidence and any coverage gaps |
| Business interpretation | Google Gemini Hydrogen, with Meta Muse Wonder 1.0 as eligible fallback | Implications, suggested actions, assumptions and risks linked to accepted evidence |
| Code validation | Python rules and schema checks | Accepted or withheld items and a record of the checks |
| Human review | A teammate in Workspace | A saved approval, change request or rejection for a specific version |

The deployed release pin is **`8ab58a89a9fc747295b04d85d8824043b4776b20`** on `deploy/azure-vm`, also recorded on `khoi/proofline-conversations`. The older implementation on `main` and the local operating-mode work have different behavior. See [hosting and release status](#8-hosting-configuration-and-operations) for the differences.

## 2. What happens when someone asks a question

```mermaid
flowchart TB
    subgraph A["1 · Understand the question"]
        direction LR
        Q["Ask in Research Desk"] --> C["Resolve follow-up or clarify"]
        C --> I["Check business intent"]
    end
    subgraph R["2 · Build and publish research"]
        direction LR
        F["Find and rank evidence"] --> D["Draft findings"]
        D --> V["Review draft"] --> P["Run code checks and save"]
    end
    subgraph B["3 · Use the saved result"]
        direction LR
        S["Show the research answer"] --> T["Add business insights when eligible"]
        S --> H["Inspect sources and review"]
        T --> H
    end
    A -->|"Resolved question"| R
    R -->|"Accepted findings and sources"| B
```

| Stage | What goes in | What comes out |
| --- | --- | --- |
| Submit | Question text and, for a follow-up, the conversation ID | The browser sends a research request to `POST /api/research`. The UI tracks the request and shows progress. |
| Understand a follow-up | The latest question and relevant previous-turn context | A standalone search question, a decision to keep the question as written, or a clarification. Past turns help identify the subject. New research receives its own evidence. |
| Recognize business intent | Resolved question and grounded text spans | A business or research-only decision, plus industry, workflow and decision when identifiable. This classifier can run alongside research. A tightly scoped code fallback covers some failures. |
| Retrieve and select | Standalone question and the local paper index | A bounded packet of ranked passages, table rows, source identifiers and notices about incomplete evidence. |
| Draft | Question, selected evidence and the Standard S2 synthesis instructions | Structured findings with source IDs and support quotes, plus the draft's coverage and limitations. |
| Review | The draft, question and source packet | Per-finding decisions about which claims are supported, which need narrower wording, and what is missing. |
| Validate and publish | Draft, review decisions and original source text | Python validates each item. The accepted answer and evidence are saved as a brief version and linked to the conversation. The UI can display it immediately. |
| Translate, if eligible | Saved version, accepted findings with supporting evidence, and usable business context | The separate `POST /api/business` path can add a business interpretation. The Answer tab has its own loading state for this step. |
| Inspect and approve | The saved version, original sources and the user's review decision | Workspace records approval, a change request or rejection. A saved approval belongs to that version. |

A follow-up such as “What about the risks?” can refer to the preceding insurance claims discussion. Research Desk shows the resolved wording under **Interpreted as** so the user can see what the system searched for. If “that one” could refer to multiple items, the app can ask which item the user means before starting research. A new topic is searched independently. The current service stores pending clarifications in memory, so a restart can clear them.

Research and business work are saved independently enough that a slow or failed business call leaves the cited research available. Duplicate automatic requests for the same saved version are guarded. Users can still deliberately customize the context and save a new interpretation. See [the hosted request handler](../experiments/render-staging/server.py), [conversation tests](../tests/test_conversations.py) and [the deployment handoff](../docs/proofline-conversations-deploy-handoff.md).

## 3. How the research library works

### Offline preparation

The hosted demo library is a curated snapshot of **100 public arXiv papers**. The source manifest records exactly which paper versions and upstream snapshots were approved. The supported setup verifies source and output hashes before treating the rebuilt bundle as equivalent. If arXiv changes the rendering, or an exact supplemental source is unavailable, use the approved bundle or have the library owner review the difference.

1. **Read the source.** Prefer versioned arXiv HTML. HTML preserves section headings, links and structured tables. Beautiful Soup parses the document. PyMuPDF is used in the PDF extraction path when the workflow has a PDF source. PDF text can retain page references, while complex visual layouts are harder to reconstruct.
2. **Clean and preserve structure.** Normalize text while keeping paper ID, version, title, section and the available page or HTML anchor. Table records retain headers, row labels, values and attribution. A row stays tied to its paper and table instead of becoming an unlabeled string of numbers.
3. **Split and index.** The hosted `token224_parent` configuration build creates search views of up to 224 MiniLM tokens with 32 tokens of overlap. Each view maps to a complete parent record, so search can match a precise phrase while the answer model can read enough surrounding text. Parent records can be longer than the search views. Table rows are also indexed.
4. **Embed and save.** `sentence-transformers/all-MiniLM-L6-v2` converts each search view into a 384-dimensional vector. The artifact stores a NumPy vector array, search-view metadata and parent source records. The application loads approved artifacts at startup.

```mermaid
flowchart TB
    subgraph O["Offline · Prepare the library"]
        direction LR
        A["Versioned arXiv papers"] --> B["Extract text and tables"]
        B --> C["Create passages and search views"] --> D["Save vectors and source metadata"]
    end
    subgraph L["Live · Select evidence for a question"]
        direction LR
        E["Embed the question"] --> F["Find matches by words and meaning"]
        F --> G["Rerank matches"] --> H["Pack cited evidence"]
    end
    O -->|"Approved bundles and local models"| L
```

### Live retrieval

The same embedding model encodes the question. The retriever combines semantic similarity with lexical matches to find candidate papers and passages. Semantic search helps match paraphrases. Lexical search helps preserve exact method names, dataset names and other distinctive terms. The search index compares vectors using squared Euclidean distance. With normalized vectors, nearer vectors also have higher cosine similarity.

The local `cross-encoder/ms-marco-MiniLM-L6-v2` reranker reads the question and candidate text together and assigns a relevance score. It runs over a shortlist because that joint scoring is more expensive than a vector lookup. Standard S2 can derive up to two deterministic search facets from a compound question, then mixes relevant candidates across facets and source anchors.

Evidence selection is a separate step. The packer tries to cover the question within the base 6,000-MiniLM-token budget. It can skip a record that does not fit and consider the next one, preserve useful table groups, and add a bounded allowance for relevant conclusions. The output is the exact packet the research model can cite. Finding a passage in the index does not guarantee it reaches that packet or that the model uses it.

| Verified statistic | What it measures |
| --- | --- |
| 100 paper IDs and 7,667 parent records | The approved demo-100 parent bundle. These records include prose and table evidence. |
| Median 54 parent records per paper, range 10 to 506 | Counts from the same bundle. They vary with length, document structure and the number of indexed table rows. |
| 4,005 records have a table ID | The bundle has substantial table coverage. This is a record count, not a count of unique tables. |
| 693 pages across 25 PDFs, median 23 pages | An earlier exploratory PDF sample. It does not describe the whole hosted corpus. |
| Standard S2 retrieval coverage 36/50 | The fresh-v4 evidence-only test. It counts requested facts present in the retrieved evidence, independently of the generated answer. Two comparison-heavy cases were only 1/5 each. |

The approved `parents.jsonl` SHA-256 is `78d8efd7c9df075be09ffa5f3a9c7ca79c54efa2d7caf75c8f0329ea72ff41aa`. For the recipe, see [onboarding](../onboarding/README.md), [source manifest](../onboarding/demo-100-sources.json), [search index](../src/experimental/search_index.py), [hybrid retriever](../src/experimental/balanced_retriever.py), [evidence selection](../experiments/consolidated-v2/evidence.py), [EDA](../docs/eda-replay.md) and [retrieval readiness results](../experiments/retrieval-v3/READINESS-fresh-v4.md).

## 4. The three research architectures

### Historical Baseline RAG

The baseline was already a retrieval-augmented research workflow. The comparison harness uses the application's B2 hybrid retriever and, in the standard baseline configuration, a fixed top eight results. The first model call writes an answer from those results. The second is the historical answer-quality check. There is no model-generated search plan on this path. The comparison harness also offered fixed-16 and token-budget variants so the team could test whether evidence selection explained part of the difference. In the paired Codex harness the configured model was `gpt-6.1-sol` at low reasoning effort. That is historical benchmark configuration.

```mermaid
flowchart LR
    Q["Question"] --> R["B2 hybrid retrieval"]
    R --> E["Top eight results"] --> D["Draft answer"]
    D --> V["Answer-quality check"] --> A["Return answer"]
```

The baseline has a short and useful comparison path with its own quality check. Its fixed selection can miss one side of a complex comparison. The older path lacks the current Standard S2 requirement tying individual claims to exact attached quotes. See [baseline comparison harness](../experiments/agentic-handoff/codex_baseline.py), [model configuration](../experiments/agentic-handoff/codex_paired.py) and [baseline synthesis](../src/research_chat.py).

### Experimental Multi-Agent

The project tested an explicit planner-and-feedback loop in Python. The “agents” are roles that exchange structured data inside the same program. The harness supplies model calls to the roles that need them. A separate deployed service for each agent was unnecessary.

| Role | Receives | Produces |
| --- | --- | --- |
| Orchestrator | Original question, configured workflow and available budget | Search subqueries, purpose and business eligibility. It controls rounds and chooses the strongest supported result. |
| Research agent | Planned searches and, on a later round, targeted gaps and previously accepted evidence | A deduplicated, mixed evidence packet from B2 searches and a model-written draft. The searches themselves are local. |
| Verification agent | Question, draft and actual source passages | A claim-by-claim support report, coverage gaps and suggested queries when another retrieval could help. |
| Optional business insight agent | Accepted claims, verified evidence and sufficient business context | A separate business interpretation in the experiment. The deployed translator uses the later validated business contract. |

```mermaid
flowchart LR
    Q["Question"] --> P["Plan searches"]
    P --> R["Search and draft"]
    R --> V["Verify claims"] --> A["Return best supported result"]
    V -->|"Evidence gap and budget remain"| R
```

The loop can find a missing side of a comparison when the next search adds useful evidence. The runner stops when the budget is exhausted or the search turns up no meaningful new evidence. It keeps track of accepted material and can select the best round by support and coverage. Extra searches and calls make latency less predictable. The frozen Multi-Agent regression batch reported **206/206** passing under both checker configurations. The live experiment still exposed a quote-grounding error on G03, described below. See [agent implementation](../experiments/agentic/agents.py), [consolidated regression record](../experiments/consolidated-v2/FINAL-REPORT.md) and [live failure write-up](../experiments/consolidated/IMPLEMENTATION-REPORT.md).

### Deployed Standard S2

Standard S2 uses a deterministic research search and selection path, followed by two distinct language-model tasks. Google Gemini Flash-Lite writes individual findings with evidence references, then a separate Google Gemini Flash-Lite call checks the draft against the question and source packet. Sharing the same model simplifies the provider configuration. Different inputs and instructions give the second call a chance to detect errors, though correlated blind spots remain. Python validates the returned claims before saving. Standard S2 does not run the experimental Multi-Agent model-planning loop.

```mermaid
flowchart LR
    Q["Resolved question"] --> F["Find and rank evidence"]
    F --> E["Pack passages and tables"] --> D["Draft cited findings"]
    D --> V["Review each finding"] --> P["Check, save and publish"]
```

| | Historical Baseline RAG | Experimental Multi-Agent | Deployed Standard S2 |
| --- | --- | --- | --- |
| Retrieval | B2 with a fixed top eight in the main comparison | Model plans searches, B2 retrieves, verifier can request another round | Faceted B2, cross-encoder and bounded, table-aware evidence selection |
| Generation | Draft plus historical quality review | Planner, draft and verifier, with budgeted repeat work and optional business role | Separate research draft and review, then a separate optional business route |
| Evidence at publication | Earlier quality and citation checks | Experimental verifier and coverage loop | Attached excerpts, deterministic checks and per-claim filtering |
| Role today | Historical comparison and hosted fixture compatibility | Preserved experiment | Selected research engine for Azure |

Standard S2 was selected because the benchmarks showed better completeness than the historical baseline, good first-pass availability, stricter source grounding and a bounded normal research path. The scope still depends on the evidence retrieved. See [S2 engine](../experiments/consolidated-v2/engine.py), [fresh-v3 report](../experiments/consolidated-v2/FRESH-V3-FINAL-REPORT.md) and [fresh-v4 report](../experiments/retrieval-v3/FINAL-REPORT-fresh-v4.md).


## 5. Models and evidence checks

| Model or component | Provider and reason for using it | What it reads and returns | If it fails |
| --- | --- | --- | --- |
| **Google Gemini Flash-Lite** (`gemini-3.1-flash-lite`) | Google Gemini Developer API. Selected for everyday Standard S2 and context work with the existing Gemini configuration. | Drafting reads the question and selected sources and returns cited findings. Reviewing reads the draft plus the question and sources and returns support decisions and gaps. Context calls read the question and relevant conversation context and return a rewrite, clarification, or grounded business fields. | Eligible temporary research errors can be retried within the research budget. The research path has no Meta fallback. Business intent can use a deterministic fallback, and unclear follow-ups can ask for clarification. |
| **Google Gemini Hydrogen** (`gemini-4-hydrogen`) | Google Gemini Developer API. Selected after the blind business qualification and the UI smoke tests. High thinking, temperature 0, JSON output and a dedicated key. | Reads the frozen v1.2 instructions, accepted findings and evidence, the question, and business context. Returns implications, actions, assumptions, risks and citations. | Some provider failures allow one retry or eligible Meta fallback. The cited research remains visible if the business step fails. |
| **Meta Muse Wonder 1.0** (`muse-wonder-1.0`) | Meta Model API. Qualified for business reasoning and chosen for independent provider fallback. High reasoning is configured for this role. | Receives the business translation task and accepted evidence. Returns the same business output shape, checked by the same publication rules. | The service can leave business insights unavailable. The Meta branch also stops if it cannot safely reserve spending. It does not generate or review hosted research. |
| **MiniLM embedding model** (`sentence-transformers/all-MiniLM-L6-v2`) | Sentence Transformers model distributed through Hugging Face. A small local encoder suitable for the approved CPU index. | Converts short texts and questions into vectors. It does not generate prose. | An absent or incompatible model or bundle can prevent live retrieval. Restore the approved assets rather than silently changing the model. |
| **MiniLM cross-encoder** (`cross-encoder/ms-marco-MiniLM-L6-v2`) | Sentence Transformers reranker distributed through Hugging Face. Used after the cheaper first search to refine ordering. | Reads the question and each candidate together, returning a relevance score. It does not judge whether a generated answer is true. | Check model availability and retrieval diagnostics. Do not treat the resulting evidence as equivalent to a verified run if the approved reranking setup could not load. |
| **Deterministic Python checks** | Repository code, with no language-model call. Used to enforce rules consistently on every request. | Reads exact source IDs, quoted spans, claim text, values, units, table metadata and review decisions. Returns accepted or withheld findings and validation records. | A failed check can narrow or withhold a claim. A valid partial answer can still be published. |

### What a citation tells you

A citation ID identifies a particular record in the evidence packet, often a paragraph or table row. The attached quotation should exist in that record. The reviewer also asks a harder question: **Does this quote support this claim as written?** A sentence may occur in a paper and still be the wrong evidence for a claim about a different model, condition, hardware setup, metric or population.

For example, in historical case **G03**, the table-enabled baseline reported 3-shot and 4-shot figures but cited a 2-shot row. The experimental Multi-Agent verifier also let through a claim after looking at the wider passage instead of the attached quote. Standard S2's attached-quote rule and numeric and table checks address that failure mode. They check the value in context, including its attribution where the evidence supports this, instead of accepting a number merely because it appears somewhere in the same paper.

In the Meta Muse Wonder 1.0 research qualification, an adversarial draft placed a **3.7× CPU result on an RTX GPU**. The review rejected that attribution. There were also genuine misses: the model sometimes accepted claims whose attached quotes did not support them, and a valid PGuard figure of **0.741** was withheld by deterministic screening. Both errors matter. A system can be stricter about unsupported statements and still leave out a useful finding.

The app can publish a **partial answer** if the evidence supports only part of the question. Missing evidence means the selected material did not establish the point. It is not a finding about everything in the literature. Research notes can show coverage, withheld claims and limitations. For consequential figures, inspect the source excerpt and its table headers or open the original paper. AI review, code checks and human judgment each cover different failure modes. See [G03 analysis](../experiments/consolidated/IMPLEMENTATION-REPORT.md), [Standard S2 implementation](../experiments/consolidated-v2/engine.py) and [qualification records](#7-what-the-evaluations-showed).

## 6. From evidence to a business decision

The app first asks whether the question requests a business implication, a decision or action in a workflow. The classifier records industry, workflow and decision only when it can ground them in the question or an eligible, confirmed follow-up. If context is thin, the app can keep the research-only result and let the user supply missing details in Workspace. The current code can inherit business context from the immediately relevant earlier turn under guarded conditions. A topic change does not inherit it. The inheritance change was verified with scripted providers.

The translator receives a saved research version, accepted findings and supporting quotes or source records. It can see the evidence that survived research review. It does not receive rejected draft claims as evidence. **Google Gemini Hydrogen** uses the exact `downstream-v1.2.txt` prompt to explain a finding's relevance, describe a proportionate action and identify the assumption or evidence gap that matters to the decision. The research result and the business application are stored with provenance and version checks.

The server validates the shape and length, checks citation membership and verifies that the output belongs to the expected research version and context. It preserves applicable accepted limitations. The former heuristic semantic filter is no longer a publication gate on this path. The structural checks cannot decide whether a prediction is persuasive or whether a recommendation fits an organization's real operations. Suggested actions are hypotheses or decisions to consider. They are not measured business outcomes, legal conclusions or authorizations.

**Risk in the hosted UI** appears in the research findings, research limitations and business assumptions or risk fields. The codebase includes regulatory-review components, but the current hosted research request handler does not expose a standalone `risk_assessment` workflow. No separate compliance agent certifies the output. See [business handoff](../src/business_handoff.py), [generation](../src/business_generation.py), [fallback](../src/business_fallback.py), [prompt](../prompts/business_translation/downstream-v1.2.txt) and [regulatory validation code](../src/regulatory_validation.py).

### Walkthrough · insurance claims processing

The archived conversation checks use **“How can AI agents improve insurance claims processing?”** followed by **“What about the risks?”**. The local live check recorded a successful resolution to insurance claims risks and persistence of the conversation. The exact fixture rewrite is **“What are the risks of using AI agents in insurance claims processing?”**. That second turn retrieves its own evidence. The development record also notes that the business classifier timed out during the live risks turn, before the context-inheritance correction. The scripted follow-up test verifies the later inheritance path.

The complete saved production research and business wording for that insurance case was not available for this handoff. Use the following example to interpret a saved result of this type. The action is illustrative and is not a transcript of model output.

| Layer | How to read it in the insurance scenario |
| --- | --- |
| What research establishes | Read the finding and open its citation. A benchmark can establish a failure mode in the tested task, for example a model attaching a real number to the wrong comparison. |
| What research leaves open | A benchmark does not tell the insurer how often that failure will occur in its claims process, what controls it already has, or what its financial effect would be. |
| Business interpretation | If the insurer plans to use an assistant to draft a claim summary, misattributed evidence matters because the summary sits next to source documents and may influence a handler's decision. |
| Proportionate action | Ask claims QA to compare existing summaries with the underlying case documents and categorize attribution errors before deciding where a source-link check belongs. Use the insurer's own review data to estimate frequency. |
| Human judgment | The claims owner decides what counts as a material error. The relevant governance or compliance owner determines the applicable controls before anything touches a customer workflow. |

See [conversation fixtures](../tests/test_conversations.py) and [recorded live and scripted verification](../docs/proofline-conversations-deploy-handoff.md#3-tests-completed).

### What users see in Research Desk

| Interface | What it does behind the scenes |
| --- | --- |
| **New research** and **question input** | Start a new thread and submit a research request. The browser loads the service capabilities before offering optional features. |
| **Conversation history** and **follow-up input** | Reopen saved turns or send a new question linked to the same conversation. **Interpreted as** shows a resolved follow-up. A clarification can stop the search until the user identifies the subject. |
| **Answer** | Shows accepted findings and clickable research citations. A **Partial answer** notice explains gaps. Eligible **Business insights** load independently below the findings, with suggested actions and expandable assumptions or risks where available. |
| **Sources** | Groups relevant papers and supporting statements. Opening a citation can show its excerpt in the source viewer. Original paper links point to the source outside Proofline. |
| **Evidence** | Groups evidence cards and supporting statements by paper. Extracted tables display the rows used in the answer and retain the source link. Open the original paper to see the complete table or confirm a chart the app did not extract. |
| **Workspace** | Opens business context customization and saved versions. **Research notes** surfaces review and evidence detail. **Human review** records approval, request changes with notes, or rejection for the selected version. |
| **Library** | Reopens saved briefs and their versions. Archiving hides a conversation from active history while its answers stay accessible in Library. |
| **History menu** | Rename changes the conversation label. Archive removes it from the active list. Delete is a soft delete that removes it from user-facing history, with retained database rows and backups. No archive restore screen is currently provided. |

The annotated screenshots are recorded Research Desk examples from the earlier visual verification, before the deployed conversation controls. The four tabs and evidence concepts shown here carry over. The table above documents the later conversation controls.

![Recorded Answer tab with direct arrows to the tabs, research citation, source drawer and partial-answer notice](screenshots/research-desk-answer.png)

![Recorded Evidence tab with direct arrows to a source excerpt, selected table rows and original-paper link](screenshots/research-desk-evidence.png)


## 7. What the evaluations showed

**Availability** asks whether the system returned a valid result. **Completeness** counts how much of the question it answered. **Grounding** checks whether the attached evidence actually supports each published claim. **Numerical fidelity** checks values, units and what they describe. A response can be valid but partial, and a true statement can fail grounding if its attached excerpt supports a different statement. **Usefulness** asks whether the business interpretation could inform a real decision. Reviewers also score fidelity to the paper and whether important limitations are visible.

| Evaluation | What was tested | Verified result |
| --- | --- | --- |
| Historical research benchmark, fresh-v3 | Same eight frozen questions, blind AI-assisted scoring, Codex harness | Baseline B0 **17.5/38**. Standard S2 **25/38**. One baseline execution failed. S2 completed all eight on first pass, but none was fully answered and the 80% target was missed. That report correctly recommended keeping the then-baseline at the time. |
| Experimental Multi-Agent | Frozen code and simulated workflow tests plus live comparisons | **206/206** regression tests under each of the two checkers. The archived combined-v1 M1 run eventually completed **10/10** cases using **38** Codex calls, including resumed work. Completion does not measure answer quality. The live G03 example showed a reviewer could accept a claim on the strength of a wider passage without the right quote attached. |
| Standard S2, fresh-v4 | Ten frozen questions, later S2 research track, archived Codex model results | **37/50** completeness, **10/10** first-pass results, zero audited safety flags in that report, **93 seconds median / 141 seconds p90**. The overall score was below the 80% target. S3 tied completeness and had grounding and latency weaknesses. Standard S2 was selected for the bounded hosted release. |
| Evidence-only retrieval, fresh-v4 | Could the retrieved packet answer the requested subclaims? | Standard S2 **36/50**, experimental S3 **39/50**. This was an evidence inspection rather than a generated answer score. Do not subtract these scores from answer completeness. |
| Earlier Flash-Lite business trials | Historical translator and screening experiments, separate from current Google Gemini Hydrogen qualification | Availability was **6/11** for v1.1 and **3/11 known / 1/5 fresh** for v1.2 under the earlier Flash-Lite configuration. Saved-response review found both generation problems and inappropriate withholding. The hosted path retains structural validation and uses a different provider model and publication policy. |
| Google Gemini Hydrogen business qualification | Blind AI-assisted review of development and fresh public-paper cases | **5/5 development and 4/4 fresh** passed. On the four fresh cases, mean usefulness **4.75/5**, fidelity **5.00/5**, limitations **5.00/5**, with no critical unsupported claims recorded. The nine archived outputs were replayed offline and three separate live UI smokes passed. These were engineering results. |
| Meta Muse Wonder 1.0 business qualification | Separate business reasoning role and shared business contract | Accepted as an eligible business fallback. The hosted fallback uses the same prompt and structural output contract. A separate reproducible business score sheet was unavailable for this handoff, so no business score is assigned here. |
| Meta Muse Wonder 1.0 research qualification | Complete research chains, cross-provider review, adversarial drafts, frozen benchmark and context controls | **37.5/50**, **10/10** validated outcomes, **4/4** adversarial rejections and **4/4** intent or follow-up controls. Six published quote-grounding failures blocked both research roles. The primary completeness floor was **40/50**, while the fallback floor was **37/50**. Neither role was accepted. |
| Conversation release checks | Offline tests, browser checks with a real index and scripted providers, plus budgeted live verification | **186 tests and 262 subtests** reported before release. Scripted checks covered history, clarification, saved citations, context inheritance and persistence after restart. A local **15-call** Flash-Lite check on `1426b7e` verified follow-up resolution, clarification and a topic change. Hosted release verification was a deployment smoke on migrated state rather than a quality benchmark. |
| Operating-mode branch | Offline ledger and dispatch regression | **116 targeted tests** passed with both S2 seals verified. The branch has no role in the current Azure configuration. |

The Meta Muse Wonder 1.0 research qualification used **25 attempts, zero retries**, **204,264 input tokens** and **68,349 output tokens**, including **28,681 reasoning tokens**. Reported cost at the run's rates was **$2.17694**. The eight fresh end-to-end local runs took **89.0 seconds median** and **116.8 seconds p90**. The two reused drafts were evaluated separately. The historical archived S2 score was **37/50**. Rescoring archived S2 outputs beside Meta Muse Wonder 1.0 yielded **36.5/50** for the old outputs and **37.5/50** for Meta Muse Wonder 1.0. This does not establish a head-to-head quality result against the deployed Flash-Lite configuration. The reviewer explicitly rejected all four planted adversarial claims, while deterministic screening separately withheld draft items, including some valid figures. The six published grounding errors are distinct from items the app blocked.

Research and business qualify against different tasks. Research must attach the right quote to each claim, preserve the metric and condition, and cover the question. Business reasoning starts from accepted findings and asks what conditional action might matter. Passing that second role does not clear a research grounding failure. AI-assisted adjudication and offline tests are engineering evidence. Human stakeholder acceptance remains a separate decision.

**Find the records.** Start with the [fresh-v3 report](../experiments/consolidated-v2/FRESH-V3-FINAL-REPORT.md), [fresh-v4 report](../experiments/retrieval-v3/FINAL-REPORT-fresh-v4.md), [frozen fresh-v4 questions](../experiments/retrieval-v3/fresh-v4/questions.json), [answer key](../experiments/retrieval-v3/fresh-v4/answer-key.md), [audit](../experiments/retrieval-v3/fresh4-audit.json), [Google Gemini Hydrogen qualification and replay summary](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/928bdd3f364ef5f8ac4c3f0afdbf024f33f9773b/docs/business-translation-hydrogen.md) and [deployment verification](../docs/proofline-conversations-deploy-handoff.md#3-tests-completed).

For the raw engineering assessments, ask the evaluation archive owner for approved read access. The Google Gemini Hydrogen sheets are filed under `evaluation/business-translation-capability-diagnostic/`, the earlier business runs under `data/processed/business-translation-archive/`, the M1 run receipt in `combined-v1-multiagent-skipfit6k-v2/run.json`, and the research fallback qualification under `muse-research-comparison-8ab58a8/wonder-qualification/review/`. That last archive's `execution-receipt.json` SHA-256 is `7221b17de42fb45b001fcade17383584b8dd88aa3353b97589d7539207b92131`. This guide includes the results without requiring the raw archives to understand them.

## 8. Hosting, configuration and operations

### What is live

| | Hosted configuration |
| --- | --- |
| Release | `deploy/azure-vm` at `8ab58a89a9fc747295b04d85d8824043b4776b20`. `khoi/proofline-conversations` records the same release. It includes the conversation code through `1125a99`. `main` was checked at `ce226375b27b6ade2496699edec308f17fec3e07` and does not contain this release. |
| Server | Azure Linux VM, Caddy HTTPS reverse proxy, systemd `kpmg-preview` service and a Python HTTP server. The frontend and API share an origin. The approved staged frontend and index are verified. |
| Authentication | Shared reviewer login with same-origin request checks. Ask the Azure or team access owner for credentials through the approved channel. On the VM, private configuration lives in `/etc/kpmg/preview.env`. |
| Research | `RESEARCH_ENGINE=s2`, `S2_PAPER_BALANCE=0`. Google Gemini Flash-Lite for drafting and reviewing, plus intent recognition and follow-up resolution. Temporary research 5xx errors can trigger two bounded retries after about 2 and 6 seconds. |
| Research budgets | The research ledger and the separate shared intent and resolution ledger each enforce 6 provider attempts per minute, 60 per rolling day and 160,000 reserved tokens per minute on the dedicated configuration. Context requests do not retry. Google project quotas are an additional shared limit. |
| Business | Google Gemini Hydrogen on its own key and official Gemini endpoint. Per attempt timeout 75 seconds. One bounded retry for eligible temporary errors, ordinarily after 5 seconds, or a qualifying rate limit with a short `Retry-After`. Exhausted project quota does not receive the same Gemini retry. |
| Business fallback | Meta Muse Wonder 1.0 only for an eligible provider failure, such as repeated temporary failure or exhausted Google quota, and only if there is time and the shared ledger accepts the reservation. It does not repair output that fails validation. The business wrapper allows 160 seconds in total, with up to 75 seconds for Meta and at least 35 seconds needed to start it. The proxy and browser allow the business route more time than the wrapper. |
| Paid budget | Hosted legacy `MUSE_DAILY_CAP_USD=5` per UTC day, tracked in `muse-spend.sqlite3`. Research and intent track attempts separately in `provider-usage.sqlite3` and `intent-usage.sqlite3`. |
| Saved data | Persistent state under `/var/lib/kpmg`. `briefs.sqlite3` saves briefs, versions, reviews, conversations and ordered turns. The migration creates one-turn conversations for older briefs and leaves their versions and reviews intact. |

If Google research remains unavailable, explain the provider or local quota problem and let teammates use previously saved briefs. Business can still have a different outcome because its dedicated key and fallback are separate. If only business generation fails, the research answer, citations and search history stay usable.

### What is local, experimental or no longer proposed

| Status | Work |
| --- | --- |
| Implemented locally, undeployed | `codex/proofline-operating-modes` at `6f4d88e9ac49b317e33d58c112a83164c1a14e3a`. `free_only` blocks Meta, `standard` has a $2/day limit, `demo` has a $10/day limit. All three keep Google Gemini Flash-Lite for research and context. The two paid profiles keep Google Gemini Hydrogen primary with Meta Muse Wonder 1.0 as the qualified business fallback. |
| Experimental and preserved | Multi-Agent, S3 and R2 research paths, coverage prototypes, historical business screening and prior benchmark artifacts. |
| Rejected for this release | Meta Muse Wonder 1.0 as research synthesis or review primary or fallback. Its promising context tests do not authorize enabling it for intent or follow-ups. |

An administrator controls local profiles through `PROOFLINE_OPERATING_MODE` and may lower the profile cap with `PROOFLINE_MUSE_DAILY_CAP_USD`. Restart to reload configuration. Invalid modes or limits and an unusable ledger block paid dispatch. The shared SQLite ledger reserves the estimated input and full output allowance, including reasoning, in an atomic transaction before it sends a Meta request. Known usage settles the reservation. Unknown usage after a timeout remains reserved, including across UTC rollover. Use one persistent ledger for all deployment workers. Regular users cannot bypass or change the budget from a browser request. The hosted release still uses its existing $5 cap.

### Run it locally or take over operations

1. **Check out the pinned release.** From a clone with repo access, run `git fetch origin deploy/azure-vm` and `git switch --detach 8ab58a89a9fc747295b04d85d8824043b4776b20`. Use a new branch from the pin if you plan to change files.
2. **Start with the offline fixture.** With Python 3.11 and Docker, run `py -3.11 onboarding/setup.py --fixture`, then `py -3.11 onboarding/setup.py start --fixture` from the repo root. Follow the URL and sample question it prints. This exercises staging and the UI with synthetic data and no model calls. It cannot measure scientific or business quality.
3. **Get the real assets.** Ask the index owner for the approved private asset release or exact demo-100 cache. It includes the parent records, the search views and vector array, the source metadata and the pinned retrieval model assets. See the manifest and onboarding instructions for filenames and hashes. Do not copy the production database into a developer environment.
4. **Run the approved real local test.** Stage with `py -3.11 onboarding/setup.py setup --runtime native`. Use the private asset location as documented. Follow the [full PowerShell launcher](../docs/proofline-business-hydrogen-local.md#launch-the-full-app-for-an-authorized-local-smoke-test) with a separate scratch state dir and a secret store or masked prompts. Use separate research and business keys. For zero Meta use on this release, leave the Meta key unset and set `BUSINESS_FALLBACK_ENABLED=0` in that local session. For a live test, agree on a call budget and use public or otherwise authorized content.
5. **Operate Azure from the release runbook.** For a permitted restart, run `sudo systemctl restart kpmg-preview`. Check `sudo systemctl status kpmg-preview`, `sudo journalctl -u kpmg-preview -n 100 --no-pager`, the [health endpoint](https://kpmg-proofline.mexicocentral.cloudapp.azure.com/healthz), and the authenticated app. Treat raw logs and config as private. Verify the pin, data mount, staged hashes, authentication and saved briefs. Before a release or migration, back up config and live SQLite databases using SQLite's online `.backup` and verify integrity and row counts. Use the documented data device. The installer can format an unrecognized empty device.
6. **Roll back carefully.** Follow the documented path to `25b53af` if authorized. It can read saved briefs while ignoring the newer conversation tables. This can make briefs from soft-deleted conversations visible again. Preserve new backups, and get data-owner approval before restoring an older database that would lose newer work.

| Symptom | First check |
| --- | --- |
| Site opens, then gets 401 or 403 | Use the approved reviewer login and canonical HTTPS host. A healthy status endpoint does not prove browser authentication. |
| Startup or local staging fails | Verify the asset pin, model/cache availability, runtime choice and working path. On Windows a shorter checkout path can help. |
| Research times out or is partial | Check the failed stage, local attempt budget and upstream status. Inspect Research notes for missing evidence. Avoid repeated live submissions during an outage. |
| Research succeeds but no business card appears | Check intent, context, eligible accepted evidence, server flags and provider or local spend status. Try Workspace customization if context was missing. |
| A follow-up seems to answer the wrong question | Read **Interpreted as**. Rephrase the reference or start new research if the subject changed. |

The historical v3 report's “baseline stays default,” the standalone Google Gemini Hydrogen note “off by default,” and the local operating-mode document each describe their own release or test environment. For the current Azure application, use the [conversation release handoff](../docs/proofline-conversations-deploy-handoff.md), [Azure configuration guide](../deploy/azure/README.md) and [onboarding instructions](../onboarding/README.md).

### Ownership and remaining work

| Suggested owner | Next responsibility | What done looks like |
| --- | --- | --- |
| Release and Azure owner | Maintain the pinned release, access, private backups and tested rollback path. | A teammate can verify the running commit and reopen a migrated brief. A rollback checklist covers soft-deleted data before any restore. |
| Research library owner | Keep the approved 100-paper bundle, model revisions and hash receipts accessible to teammates. | A new Windows or Linux setup starts from the approved assets and reports the expected index hash and record count. |
| Research quality owner | Maintain benchmark custody and explain gaps to users. | Coverage, source attribution and review findings remain separately traceable. No experimental research route is enabled without separate evidence and approval. |
| Workflow and stakeholder owner | Verify business relevance and sensitive-data rules. | A human reviewer checks citations and assumptions for a saved business recommendation and records a version decision in Workspace. |
| Runtime owner | Review the local operating-mode implementation independently if deployment is proposed. | Verify no paid calls in `free_only`, concurrent reservation limits, restart persistence and timeout accounting before changing the hosted cap. |

Remaining product limits include curated-library coverage, occasional conservative withholding and review misses, upstream 503/504 availability, the shared reviewer login, soft deletion, no archive restore UI, and clarifications that disappear on restart. The saved business result is advice to review against the organization's facts, costs, controls and decision criteria.

## 9. Technology stack

| Category | Technology | Purpose |
| --- | --- | --- |
| Frontend | HTML, CSS and vanilla JavaScript; SVG and vendored KaTeX | Research Desk, tabs, citation/source viewer, evidence tables, supported charts and math, Workspace and conversation history. |
| Backend | Python 3.11, `http.server.ThreadingHTTPServer`, JSON REST endpoints | Orchestrates context, research and business tasks, serves the staged UI and enforces API validation. |
| Data sources | Versioned public arXiv HTML/PDF and approved supplemental snapshots | Supplies the 100-paper library and original-paper links. Source versions and hashes are tracked. |
| Data ingestion and preprocessing | Beautiful Soup, PyMuPDF, Python onboarding and table extraction | Extracts structured text and tables, normalizes records and preserves source metadata. |
| Chunking | `token224_parent`, token overlap and linked search views | Keeps searchable passages small while preserving enough context and reference information for answers. |
| Embeddings | Hugging Face, Sentence Transformers, CPU PyTorch, `sentence-transformers/all-MiniLM-L6-v2` | Local encoding of queries and passages into 384-dimensional vectors. |
| Retrieval and reranking | B2 hybrid retrieval, NumPy, `cross-encoder/ms-marco-MiniLM-L6-v2`, bounded evidence packing | Finds candidates using lexical and vector signals, scores relevance jointly, then packs source-aware evidence. The approved build uses local artifact files. |
| AI generation | Google Gemini Developer API `gemini-3.1-flash-lite` and `gemini-4-hydrogen`; Meta Model API `muse-wonder-1.0` | Context and research, primary business reasoning, and eligible business fallback respectively. Codex benchmark runs and experimental research providers are separate. |
| Evidence validation | Standard S2 JSON contracts and Python citation, quote, numeric, table and provenance checks | Accepts supported claims, withholds failed items, marks gaps and keeps traceable evidence. A model reviews the draft before these code checks. |
| Database and persistence | SQLite, persistent Azure data volume | Saves conversation turns, brief versions and human reviews, plus research and business spending ledgers. |
| Hosting and security | Azure Linux VM, Caddy, HTTPS, HTTP Basic auth, same-origin checks, systemd, dedicated provider credentials | Hosts the app, controls preview access and keeps secrets server-side. Docker is used for the fixture setup. |
| Testing and development | Git and GitHub, GitHub Actions, Python unittest and pytest, Playwright, fixture and benchmark runners | Validates code, staged assets, browser workflows and frozen evaluations. Browser checks with scripted providers and live evaluation runs answer different questions. |
