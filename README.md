![KPMG AI Studio, AI Research Intelligence. From cited research to business decisions.](docs/readme-assets/research-intelligence-hero.svg)

# KPMG AI Studio | AI Research Intelligence

Before advising a client on an AI technique, consultants need to find the relevant studies, check what they measured, and decide whether the findings apply to the client's work. For KPMG's Break Through Tech AI Studio challenge, we built a workspace that brings cited findings, supporting evidence, and suggested business actions into a brief a teammate can review. [Challenge brief](Challenge-Project-Overview.md)

[Run the fixture](#try-the-fixture) · [Architecture](#architecture) · [Results](#evaluation-and-results) · [Fine-tuning](#qwen-fine-tuning-experiment) · [Team](#team)

**100 research papers** · **7,667 citable records** · **11,030 search windows**

[![Research Desk Answer view with cited findings, a partial-answer notice and the source drawer](handoff/screenshots/research-desk-answer.png)](handoff/screenshots/research-desk-answer.png)

*Research Desk, recorded from a saved TravelPlanner answer. The open citation shows the supporting passage beside the finding.*

## Project highlights

- **Evidence you can inspect.** Passages and table rows link back to their papers. Table values keep the labels that explain what they measure. [Research corpus](#the-research-corpus)
- **More complete research answers.** Standard S2 earned **25/38** points against **17.5/38** for the original baseline on the same set of questions. [Evaluation results](#evaluation-and-results)
- **Business recommendations for review.** The business insights met the evaluation criteria in **4/4** fresh cases in a blind AI-assisted assessment. [Business evaluation](#evaluation-and-results)
- **A working Azure preview.** Research Desk brings cited answers, source inspection, business insights, and human review into the same workspace. [Run locally](#run-locally)

## What a consultant can do

The TravelPlanner example above shows that agents can satisfy individual requirements and still miss others in the same plan. A dispatch team could use that finding to decide what to measure on its own routes. One useful check is the share of routes that meet **every** delivery window, staffing limit, and vehicle requirement. The paper evaluated travel planning, so the dispatch team would need its own results before relying on the assistant.

In **Answer**, readers can follow a citation to its source. **Sources** lists the papers, and **Evidence** shows the passages and table rows behind the findings. In **Workspace**, a teammate can refine the business context and record a review decision for the saved brief.

<details>
<summary>See a chart built from a source table</summary>

[![Recorded Evidence view with a paper-derived before-and-after chart and the source table's conflicting model count](docs/readme-assets/research-desk-chart.png)](docs/readme-assets/research-desk-chart.png)

This chart plots comparable results from CU-DPO Table 2. The notice flags a difference between the number of models described in the paper and the number listed in the table.

</details>

## Architecture

![System architecture. The offline arXiv extraction and indexing pipeline supplies the live question, retrieval and Research Desk workflow.](docs/readme-assets/system-architecture.svg)

We build the paper index ahead of time. For each question, the app searches for relevant passages and table rows, reviews a draft against those sources, and shows the findings that pass its checks. A separate step can use those findings to suggest a business action for a teammate to review.

<details>
<summary>How retrieval and review work</summary>

![Standard S2 workflow. Evidence goes to separate draft and review calls, then Python validation records gaps and saves accepted findings.](docs/readme-assets/research-workflow.svg)

**Prepare and search.** We extract from versioned HTML or PDFs, normalize text, and retain section or page references, table labels, values, and units. BM25 finds exact terms, MiniLM embeddings match paraphrases, and reciprocal rank fusion combines the rankings with paper and phrase signals. A MiniLM cross-encoder reads each shortlisted passage together with the question. Screening only the shortlist keeps the number of those comparisons manageable.

**Select and check evidence.** Each follow-up retrieves its own evidence after resolving any references to earlier turns. Standard S2 can search for multiple parts of a comparison and prioritize related rows within its context budget. A separate model call reviews the draft. Python then checks response structure, source IDs, exact quotes, numerical values, and available table attribution. The result records gaps alongside the accepted findings.

[System handoff](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/1e2e8c6eadfb614879cee49212ce7af618a2633a/handoff/TEAM-HANDOFF.md) · [Research contracts](docs/research-contracts.md) · [Research review](docs/research-review.md)

</details>

### Models in the hosted workspace

These are the roles in the authenticated Azure preview. The local review fixture uses scripted responses.

| Model | Role |
| --- | --- |
| MiniLM encoder `sentence-transformers/all-MiniLM-L6-v2` and cross-encoder `cross-encoder/ms-marco-MiniLM-L6-v2` | Search the library for related passages, then rerank a shortlist using the question and each passage together. |
| Google Gemini Flash-Lite `gemini-3.1-flash-lite` | Interpret questions and follow-ups, draft cited research answers, and review drafts in a separate call. |
| Google Gemini Hydrogen `gemini-4-hydrogen` | Draft a business interpretation, possible action, and relevant assumptions from the accepted findings. |
| Meta Muse Wonder 1.0 `muse-wonder-1.0` | Provide a fallback for eligible business-generation failures within a spending cap. |

The hosted release uses the evaluated Standard S2 configuration for research. The team selected Google Gemini Hydrogen for business insights after a separate evaluation and live interface checks. [Evaluation results](#evaluation-and-results)

## The research corpus

The library is a curated snapshot of public arXiv preprints on AI. The index keeps the full source records for citation and uses shorter extracts for search. Each table row can be cited individually. The search extracts use up to 224 MiniLM tokens with 32 tokens of overlap. The source manifest records paper versions and input hashes to identify the exact inputs behind the evaluated index. [Source manifest](onboarding/demo-100-sources.json) · [Data preparation](docs/data-preparation.md) · [Index build](src/experimental/README.md)

![EDA figure showing 3,662 text passages and 4,005 structured table rows in the approved corpus](docs/readme-assets/eda-record-types.svg)

Table rows make up just over half the citable records. Indexing the rows alongside their headers and method labels helps readers interpret numerical comparisons.

![EDA figure showing 35 papers first submitted to arXiv in 2024, 37 in 2025, and 28 in 2026](docs/readme-assets/eda-paper-years.svg)

The collection spans submissions from 2024 through part of 2026. Since the 2026 count covers only part of the year, use the chart to see which years the library covers when assessing how recent the evidence is.

Both figures use the approved demo-100 parent index. [Visual sources and reproduction](docs/readme-assets/DESIGN.md) · [Earlier EDA notebook](notebooks/KPMG_Arxiv_EDA.ipynb) · [Notebook replay scope](docs/eda-replay.md)

## Evaluation and results

We measured whether the search found the evidence, whether answers covered the requested findings, and whether business recommendations were useful and faithful to the sources. Completeness measures coverage. Citation support asks whether the cited material supports the claim.

![Fresh-v3 completeness comparison. Baseline B0 17.5 of 38 and Standard S2 25 of 38 on the same eight questions](docs/readme-assets/benchmark-fresh-v3.svg)

- **Paired research benchmark (fresh-v3).** On the same eight questions, the baseline scored **17.5/38** and Standard S2 scored **25/38**. The baseline had one failed run and S2 was below the **80%** completeness target. [Report](experiments/consolidated-v2/FRESH-V3-FINAL-REPORT.md)
- **Held-out research benchmark (fresh-v4).** Standard S2 earned **37/50** for completeness, returned **10/10** answers on the first pass, and had **0** recorded safety flags. Research-run latency was **93 s median** and **141 s p90**, including drafting and review, measured with a different model provider from the hosted app. [Report](experiments/retrieval-v3/FINAL-REPORT-fresh-v4.md)
- **Evidence retrieval (fresh-v4).** Before drafting, Standard S2 retrieved evidence for **36/50** requested findings and S3 retrieved evidence for **39/50**. Both had difficulty with questions spanning several papers. [Retrieval report](experiments/retrieval-v3/READINESS-fresh-v4.md)
- **Business insights.** Google Gemini Hydrogen met the criteria on **5/5** development cases and **4/4** fresh cases. On the fresh cases, average scores were **4.75/5** for usefulness, **5.00/5** for fidelity, and **5.00/5** for communicating limitations. Reviewers recorded **0** critical unsupported claims. [Evaluation](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/928bdd3f364ef5f8ac4c3f0afdbf024f33f9773b/docs/business-translation-hydrogen.md)

<details>
<summary>Evaluation methods and additional comparisons</summary>

- **Scoring.** The research and business evaluations used blind AI-assisted scoring. Fresh-v4 also used an independently reviewed reference key. The business sample was small, and we checked integration separately with response replay and live interface tests.
- **Other research configurations.** S3 matched S2 on answer completeness in fresh-v4. The report flagged a possible citation-support issue and a provider stall for S3. In a separate blind AI-assisted evaluation on eight questions, the unreleased S2-R2 configuration scored **29.5/36** against **25/36** for S2. [Fresh-v4 report](experiments/retrieval-v3/FINAL-REPORT-fresh-v4.md) · [S2-R2 evaluation](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/1d0e0ae09b65218b9648af4d8abdad14cf3fe88d/experiments/retrieval-v3/unseen-r2/RESULTS.md)
- **Model evaluation.** A separate research evaluation of Meta Muse Wonder 1.0 identified citation-support problems. Its hosted role is in business generation. [Model evaluation notes](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/1e2e8c6eadfb614879cee49212ce7af618a2633a/handoff/TEAM-HANDOFF.md#7-what-the-evaluations-showed)
- **Hosted checks.** Smoke tests and scripted browser checks covered cited research, follow-ups, saved versions, and review. [Deployment handoff](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/1e2e8c6eadfb614879cee49212ce7af618a2633a/docs/conversations-deploy-handoff.md)

</details>

### Qwen fine-tuning experiment

Jacqueline Henriksen studied whether fine-tuning a local model could improve its citations and how it handles missing evidence. She built an extraction pilot that checked quotations against PDF pages, then trained a small set of additional weights, called a LoRA adapter, for a pinned 4-bit Qwen3.5-9B model. [Original experiment](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/tree/0d0e03fc8bfafa416eb0a4ac0a1ebf90870cde41/experiments/qwen-extraction) · [Adapter PR #179](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/pull/179)

On the same development cases, passes rose from **4/48 to 33/48**. The largest gains were in answering from supplied evidence (**1/16 to 16/16**) and extracting information (**0/8 to 8/8**). When the evidence supported only part of the answer, passes fell from **1/10 to 0/10**. The study showed why partially supported questions need their own evaluation measure alongside the overall score.

![Jacqueline’s original Qwen development evaluation. Untuned versus LoRA pass counts were 4/48 versus 33/48 overall, 8/8 versus 8/8 with no evidence, 13/16 versus 16/16 on numeric probes, and 1/10 versus 0/10 on partial evidence.](docs/readme-assets/qwen-model-comparison.svg)

<details>
<summary>Corpus preparation, training settings and evaluation protocol</summary>

- **Extraction pilot.** Jacqueline curated 17 training and 3 development targets. The preparation script verified source hashes, kept source families separate, and matched evidence and quotations to the cited text. The rank-4 pilot trained query and value adapters in the final full-attention block for three optimizer updates to check training and reload. [Preparation script](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/a341cbca11669bc752d5de23ed43103782d289ee/experiments/qwen-extraction/prepare.py) · [Training script](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/a341cbca11669bc752d5de23ed43103782d289ee/experiments/qwen-extraction/smoke_lora.py) · [Pilot results](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/a341cbca11669bc752d5de23ed43103782d289ee/experiments/qwen-extraction/results.json)
- **Research-QA training.** The frozen adapter provenance records hashes for the training and development JSONL files. The later training-set count is unavailable in the release artifacts. The retained rank-16 adapter targets attention and MLP projections in one layer, with assistant-only cross-entropy, learning rate `2e-5`, batch size 1 and a maximum sequence length of 2,048. The epoch-2 checkpoint was selected by development target loss. Training used Apple Silicon with MLX 0.32.0, MLX-LM 0.31.3 and Transformers 5.15.0. [Pinned public base](https://huggingface.co/mlx-community/Qwen3.5-9B-4bit/tree/8b2b98c00a6b4d291155e4890773ca8f769aee53) · [Private adapter and provenance](https://huggingface.co/jjjhenriksen/Qwen3.5-9B-MLX-research-qa-lora-experimental/tree/e674eed689f6b3f86b88059ba16b6f8dad47d951)
- **Original evaluation.** The untuned and tuned models saw the same questions and evidence. Each attempted 48 development items from eight source families and 24 probes. All 144 saved answers received two blinded AI reviews. Reviewers checked source support, qualifiers, citations, and acknowledgment of evidence gaps. The partial-evidence result fell below the study's answerability criterion. Outputs sometimes dropped qualifications or citations or drew categorical conclusions from incomplete evidence. The final test remained sealed. [Evaluation JSON, access required](https://huggingface.co/jjjhenriksen/Qwen3.5-9B-MLX-research-qa-lora-experimental/blob/e674eed689f6b3f86b88059ba16b6f8dad47d951/evaluation.json) · [Evaluation and access guide](experiments/qwen-extraction/HUGGING-FACE-ADAPTER.md)

| Qwen development checks | Untuned | LoRA adapter |
| --- | ---: | ---: |
| Development pass count | 4/48 | 33/48 |
| No-evidence probes | 8/8 | 8/8 |
| Numeric probes | 13/16 | 16/16 |
| Partial-evidence development slice | 1/10 | 0/10 |

</details>

The Qwen chart shows results from the original adapter study. The Standard S2 benchmarks used different questions, evidence packets, and scoring rules.

### Retrieval benchmark in progress

The plan covers **500 questions** across **100 papers** and tests **six retrieval configurations** on **two indexes**, for **6,000 planned offline evaluations**. The main measure is how much of the reference evidence each search finds. The AI-assisted reference labels await independent review, and results are pending.

<details>
<summary>Configurations and reporting plan</summary>

The six configurations cover keyword-only, dense-only, hybrid, a comparison that varies cross-encoder reranking, the hosted retriever, and an unreleased candidate. The report is planned to include evidence recall and completeness, ranking metrics, retrieval latency, uncertainty intervals, failures, and the status of label review.

</details>

## Limitations and next steps

Missing evidence was the largest source of lost completeness in the fresh-v3 test. The audit attributed **8.5 of the 13 points** Standard S2 lost to missing evidence and **4.5** to findings it missed despite having evidence. That gives us two checks for future work. First, test whether the retriever finds the needed passage from each paper in a comparison. Then check whether the answer actually uses it. [Completeness audit](experiments/consolidated-v2/FRESH-V3-FINAL-REPORT.md#4-why-completeness-failed-retrieval-coverage-not-synthesis)

- **Research coverage.** Comparisons can miss a relevant paper or table row. A quote match can also miss a qualifier or an attribution error. Source inspection and version-specific review give teammates a way to check the answer.
- **Service availability.** Hosted generation depends on provider quotas and service health. Research findings stay available if business generation fails.
- **Consultant workflow study.** A proposed study compares this workspace with manual research and a general AI assistant on comparable memo tasks. It would vary task order, time drafting and review, and use blind scoring for citation fidelity and usefulness. An ROI estimate would also account for adoption, API, infrastructure, implementation, and maintenance costs. Consultant time savings, ROI, and KPMG adoption have yet to be measured.
- **Recent public research.** A separate local experiment uses `last30days` to discover public material and build briefs from dated excerpts.

## Run locally

### Try the fixture

Use Python 3.11 and Git. If you already have the repository, start at `python --version` from its root. For a pull request, check out the proposed branch before running setup. On Windows, use a short checkout path such as `C:/dev/kpmg-ai`. A deeply nested checkout can exceed the path limit when staging frontend assets. The first setup downloads pinned public model files and Python dependencies. You can run the fixture with no API keys or access to the project corpus.

```bash
git clone https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation.git kpmg-ai
cd kpmg-ai
python --version
python onboarding/setup.py setup --fixture --runtime native
python onboarding/setup.py start --fixture --runtime native --engine s2
```

Use `python3.11` if that is your Python 3.11 command. If you prefer Docker, start its Linux container engine and remove `--runtime native` from both setup and start.

1. Open [localhost:8821](http://127.0.0.1:8821). Sign in as `reviewer` with the temporary password printed by the app.
2. Ask **What does the test fixture contain?** Expect a cited answer about one blue box.
3. Open the numbered citation and confirm that the source passage describes the same blue box. Check **Evidence** for the supporting statement. Use **Ctrl+C** in the terminal to stop the preview.

The fixture exercises the app with synthetic evidence and scripted responses. Use the linked [evaluation reports](#evaluation-and-results) to review research and business quality.

Run the onboarding regression checks from the repository root.

```bash
python -m unittest discover -s onboarding -p "test_*.py"
```

### Run against the approved paper library

Use a separate checkout at [Azure release `2db080d`](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/commit/2db080dd36ad6582bcb2e791d583c2a7465da6af) for the full hosted workflow described above. Fetch `deploy/azure-vm` and check out the pinned commit in that checkout.

1. Ask the project data owner for the approved demo-100 bundle. It contains `parents.jsonl`, `views.json`, and `vectors.npy`. Follow the [asset access and hash-check instructions](onboarding/README.md#download-of-the-exact-approved-index).
2. Follow the [local launcher](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/1e2e8c6eadfb614879cee49212ce7af618a2633a/docs/business-hydrogen-local.md#launch-the-full-app-for-an-authorized-local-smoke-test) to stage the assets and run the native app with a scratch SQLite directory. Research uses `GOOGLE_API_KEY`. Business generation requires a separate `BUSINESS_TRANSLATION_API_KEY` and `BUSINESS_TRANSLATION_ENABLED=1`. Keep provider keys local and out of Git.
3. Ask a research question and inspect a citation. For an eligible applied question with enough context and accepted evidence, business insights can appear below the answer. Use **Workspace** to add context when needed.

For Azure configuration and operations, see the [Azure runbook](deploy/azure/README.md).

## Repository map and stack

- **Ingestion and onboarding** extract HTML and PDF evidence, pin source versions, and stage the approved index. [Ingestion code](src/data_ingestion/) · [Onboarding](onboarding/)
- **Retrieval** starts at `open_b2()`, which opens the local index and configures hybrid search and reranking. [B2 implementation](src/experimental/b2.py)
- **Standard S2** uses `ConsolidatedResearch` to draft, review and validate findings. `evidence.py` builds the bounded packet. [Engine](experiments/consolidated-v2/engine.py) · [Evidence selection](experiments/consolidated-v2/evidence.py)
- **Business reasoning** uses `accepted_research()` for the evidence handoff, `create_business_generate()` for Gemini, and `with_fallback()` for eligible Meta fallback. [Handoff](src/business_handoff.py) · [Generation](src/business_generation.py) · [Hosted fallback](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/2db080dd36ad6582bcb2e791d583c2a7465da6af/src/business_fallback.py)
- **Research Desk and storage** present the answer and save brief versions and review decisions. The hosted release also stores conversations. [Frontend](ui-consult/) · [Brief store](src/brief_store.py) · [Hosted conversation store](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/blob/2db080dd36ad6582bcb2e791d583c2a7465da6af/src/conversation_store.py)
- **Hosting** serves the staged web interface, enforces access and routes requests. [Server](experiments/render-staging/server.py) · [Azure deployment](deploy/azure/)
- **Evaluation and tests** hold benchmark questions, archived experiments and regression coverage. [Evaluation](evaluation/) · [Research experiments](experiments/retrieval-v3/) · [Tests](tests/)

**Stack** · Python, Beautiful Soup, PyMuPDF, NumPy, PyTorch, Sentence Transformers, Google Gemini, Meta Model API, HTML/CSS/JavaScript, SVG, SQLite, Docker, Azure VM, Caddy, GitHub Actions, pytest/unittest and Playwright.

## Team

| Team member | Contributions |
| --- | --- |
| **Alesha Rafi** · [@ralesh10](https://github.com/ralesh10) | Baseline retrieval, evaluation framework and scorecards, and integration of the optional risk and compliance step. |
| **Jacqueline Henriksen** · [@jjjhenriksen](https://github.com/jjjhenriksen) | Research interface with test fixtures, Qwen extraction and LoRA training, and the paired development evaluation. |
| **Jooheon Lee** · [@leejooheonn](https://github.com/leejooheonn) | Early paper ingestion, source-based summaries, and review of prompts and generated answers. |
| **Khoi Nguyen** · [@ngkhoi111](https://github.com/ngkhoi111) | Corpus exploration, retrieval and citation checks, business insight integration and evaluation, Research Desk improvements, and Azure deployment. |
| **Latifa Abdraimova** · [@latiifkaa](https://github.com/latiifkaa) | Workflow from question to evidence, demo guidance, and tests for replay and partial failures. |
| **Teegawende Segrado** · [@Teegawende12](https://github.com/Teegawende12) | Human review step, validation of handoffs and review materials, and semantic chunking tests. |

Thanks to AI Studio Coach Jenna Hunte, KPMG Challenge Advisor Agnieszka (AJ) Jeter, and the KPMG project team. [Team workstream records](docs/parallel-task-plan-weeks-7-12.md) · [Git history](https://github.com/Break-Through-Tech/KPMG-1F-ai-research-intelligence-agent-for-business-insight-translation/commits/main/)

## Licensing

The repository does not yet declare a project-wide software license. The paper snapshots and derived corpus assets have source-specific terms, and public arXiv access alone does not authorize redistribution of the exact bundle. The repository keeps the paper-by-paper inventory and third-party notices with the relevant assets. [Corpus license inventory](onboarding/demo-100-licenses.json) · [Asset access and clearance](onboarding/PUBLISHING.md)

[AI Studio grading checklist](docs/readme-rubric-checklist.md)
