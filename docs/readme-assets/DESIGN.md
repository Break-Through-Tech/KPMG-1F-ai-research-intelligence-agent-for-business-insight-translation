# AI Research Intelligence README visual sources

The cover uses a paper-to-finding motif. The diagrams use blue connectors and grouped stages to distinguish offline indexing, live retrieval, and review. The charts share type sizes, direct labels, and an embedded light/dark palette. The README carries the numerical values and descriptions in searchable text as well as in the figures.

## Rebuild the assets

From the repository root, with Python 3.11 or newer:

```bash
python docs/readme-assets/build_figures.py
```

The script reads the checked-in [aggregate data](figure-data.json) and writes the seven SVGs locally. It uses the Python standard library and has no network or model dependencies. To cross-check the EDA against the approved index, pass its local `parents.jsonl` path as the argument. The source hash, record counts, and first submission year counts must match before it writes any figures. Aggregate sources and cohort boundaries are recorded in the [verification checklist](../readme-verification.md).

| Screenshot | Provenance |
| --- | --- |
| [Saved TravelPlanner answer](../../handoff/screenshots/research-desk-answer.png) | Original recorded Research Desk capture with the source drawer, annotated in the team handoff. |
| [CU-DPO evidence chart](research-desk-chart.png) | Original 1440 × 960 saved-run screenshot from the Research Desk UI review archive. SHA-256 `f2f7021da9189e8cb64ba7c080cdf6dbd154ecec57efad5ab87fdfe3fb07f844`. The chart and count warning show the application reading a research paper. |

## Design references and dependencies

The design applies the project-specific hero, early product proof, and editable Markdown guidance from [beautify-github-readme](https://github.com/oil-oil/beautify-github-readme/tree/main/skills/beautify-github-readme) and its [showcase](https://github.com/oil-oil/beautify-github-readme/blob/main/SHOWCASE.md). The architecture and flow use the grouping and connector guidance from [diagram-design](https://github.com/cathrynlavery/diagram-design/tree/main/skills/diagram-design). Both repositories use MIT licenses. Their instructions and renderer requirements were reviewed as design references.

| Considered | Fit for this README |
| --- | --- |
| [README Design Skill](https://github.com/Just-Agent/README-Design-Skill), [SvaraNova](https://github.com/SvaraNova/skills/tree/main/docs/github-readme), [Markdown Viewer](https://github.com/markdown-viewer/skills) | Informed the short opening and emphasis on real screenshots. The Markdown Viewer renderer and export CLI require their own runtime. |
| [Beautiful Mermaid](https://github.com/lukilabs/beautiful-mermaid), [AntV Infographic](https://github.com/antvis/Infographic), [SciencePlots](https://github.com/garrettj403/SciencePlots), [D2](https://github.com/d2lang/d2) | Reviewed their SVG, layout, and scientific styling options. Their respective npm, Matplotlib, or Go/CLI dependencies add little for this small set of static figures. |
| [Awesome README](https://github.com/matiassingers/awesome-readme), [RAGFlow](https://github.com/infiniflow/ragflow), [LightRAG](https://github.com/HKUDS/LightRAG), [uv](https://github.com/astral-sh/uv) | Useful examples of evidence-first ordering, diagrams grounded in actual architecture, or a prominent quickstart. |

The generator and figures are original to this documentation. The repo contains no third-party skill scripts, templates, or runtime additions from these references.
