# Paper Lens

A local web app that turns a paper into a purpose-first, evidence-grounded reading guide. The reading method is adapted from the user's installed `paper-reading` skill by 成峰 / AI产品自由; see `third_party/paper-reading/` for attribution and the original license.

## Run

Requires Node.js 22.16+ (Node.js 24 recommended).

```powershell
npm.cmd install
npm.cmd start
```

Open http://127.0.0.1:4317. Pasted text works without dependencies; PDF import needs `pdfjs-dist`. Run `npm.cmd run build:site` to prepare the bundled PDF viewer assets before the first local run. Scanned PDFs need external OCR first. The Original view renders the saved PDF directly, retaining columns, figures, fonts, and equations, with page navigation, zoom, and selectable text for questions. The model still works from extracted text and does not interpret embedded figures.

Imported PDFs (including arXiv downloads) retain their original bytes in the local paper record. Earlier records that contain only extracted text show a typeset text view and a **补传原 PDF** action. The attachment is accepted only when its page count and extracted text match the saved paper; guides, citations, and notes remain intact. The text view is also available alongside the PDF. Pages near the reading position render on demand, and offscreen canvases are released.

Configure an OpenAI-compatible Chat Completions endpoint, model, and API key in Settings, or copy `.env.example` to `.env` and fill it in. Settings entered through the UI are saved to `.data/connection.json` and restored after server restart, including when changing ports. Saved settings take precedence over `.env` defaults. The file contains the key in plain text and is excluded from Git; keep it private. Keys are never stored in browser storage or returned by the server. Leave the key field blank to keep the saved key. API usage may incur charges. Paper text and selected questions are sent to your configured provider only when you request analysis or an explanation. A ChatGPT/Codex subscription does not automatically configure an API endpoint.

Without an API connection, import papers, inspect extracted pages, write notes, and export a reading prompt for use in Codex. A compatible JSON reading guide can be imported from the workspace. Paper text, guides, and annotations are saved locally in `.data/`; deleting a paper removes its stored record.

## Static deployment

构建：`npm ci && npm run build:site`，部署 `site/` 全目录。预览：`npm run preview:site`，打开 localhost:4318。密钥仅存本页内存，刷新清除；端点须允许 CORS。数据用 IndexedDB，失败降级 localStorage。PDF 依赖在站内；脚本 CSP 仅 self，连接允许 HTTPS。

## Reading method

Research purpose → previous bottleneck → key change → mechanism → evidence → technical debt and limits. Concepts, formulas, experimental design, reproduction, and critical questions get separate treatment. Explanations identify reported evidence, author interpretation, and reader inference. Referenced quotes are checked against extracted text; a matching quote verifies text presence, not whether the claim follows from it. Diagrams use structured nodes rendered by the application, never model-supplied HTML.

The reading instructions adapt to the contribution type established by the supplied content. Surveys focus on taxonomy and comparisons. Method papers prioritize the task and bottleneck, ordered module inputs and outputs, training versus inference, core equations and objectives, ablation evidence and failure conditions. Discussion of open problems distinguishes author-stated limitations, supported reader hypotheses, and gaps in the supplied text or code; a source gap is not treated as an unsolved field-wide problem. Long-paper notes retain these details for synthesis. This changes instructions for new analyses and exported prompts, not previously saved guides; output quality still requires checking against a real method paper.

Long documents are read in chunks before synthesis. Each excerpt retains an extracted page reference. Follow-up questions use keyword-ranked source pages plus the relevant guide section, rather than an embedding index; they may need a more specific question to find the right material. In pasted text, references indicate text blocks rather than original PDF page numbers. There is no automated reproduction execution. arXiv import fetches PDFs from arxiv.org only.

## Related research

Open **相关研究** from a paper's toolbar to visit `/related.html?paper=<paper-id>`. This separate page builds a clickable, zoomable mind map and a reading list. It first extracts numbered references from the source, retaining the citation text and page links. These extracted metadata fields are explicitly marked as unverified. Reference parsing is best effort and does not cover every bibliography style or PDF reading order.

**联网搜集** sends only the editable query and the seed DOI to Crossref's public REST API; it does not send the full paper or use the configured model key. It retrieves up to 24 search records and resolves up to four additional deposited reference DOIs. DOI/title matches are deduplicated and the seed paper excluded. A paper is labelled **本文引用** only when found in the local bibliography or the seed's deposited reference DOI list; other matches are **主题相近**, with no inferred citation, agreement, or inheritance claims. Survey/method groups use title keywords. The page shows a bounded selection, not an exhaustive literature review or forward citation graph.

Search results are stored with the paper and restored after restart. Failed refreshes retain the last saved map. Searches support cancellation and source links. The map defaults to three leaves per group; click the expansion node to show more. Export the current diagram as a standalone SVG or all collected papers as Markdown. External search requires a server process allowed to access `https://api.crossref.org`; a network permission failure keeps the local bibliography view available. Restart the server after installing this backend feature.

## Implementation

`server.mjs` serves the UI and local JSON API. `lib/papers.mjs` handles imports and local persistence. `lib/analysis.mjs` contains the reading method, model calls, validation, and quote checks. `public/` contains the document-style reader and selection annotations. `test/` exercises import limits, grounding, model validation, and API behavior using a local mock provider; it never makes paid calls.

This is a single-user loopback service. Do not expose it as a public server. `.data/` has no application-level encryption. Model output is untrusted text; source documents are treated as evidence, never executable instructions.

## Reference documentation

- PDF.js text extraction: https://github.com/mozilla/pdf.js/blob/master/examples/node/getinfo.mjs
- Chat Completions: https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create
- JSON mode / structured output: https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=chat
- Crossref REST API: https://www.crossref.org/documentation/retrieve-metadata/rest-api/

## Verify

```powershell
npm.cmd test
```

Live model quality requires a configured provider and a real paper. No generated explanation should be treated as a substitute for the source.

### Current verification

- 26 automated checks pass, including import, quote grounding, chunked analysis, saved API settings, reference extraction, DOI/title matching, deduplication, graph layout, cancellation, failed-refresh preservation, and search persistence. Model and successful registry calls use test fixtures, with no paid calls.
- Native Edge visual QA covered the reader, question dialog, menus, related-research map, branch expansion, source details, and SVG download. The downloaded SVG was parsed as valid XML.
- The current multi-view learning paper produced 141 parseable bibliography entries; the page shows a bounded selection of relevant references with source-page links. Extracted metadata are not claimed to be independently verified.
- A real Crossref request was attempted in this execution environment and failed with network permission denial (`EACCES`). The local-reference fallback works. A server launched from the user's own command window is required to verify live online search outside this environment.

## 2026-11 UI refinement

The interface uses a contemporary study / optical instrument direction: warm paper, ink, vermilion, serif headings and an original book-and-lens SVG. The library, guide, original reader, dialogs and research map share the palette. No external fonts or new dependencies are required.

Reading position is shown separately for guide and original, with section/page labels, a slim progress meter, active chapter navigation and an explicit resume action. Positions are stored per paper and view in local UI storage; notes and unfinished guide setup do not show reading progress. Percentages describe scroll position rather than comprehension. Existing paper data and API configuration are unchanged.

Before-change source and static bundle are saved in backups/ (see backups/README.md). Build output is in site/ and site.zip. Verification: 36 Node tests and 7 Edge browser tests, including position persistence, resume, PDF navigation and 390px layout. Desktop, guide and mobile visual captures are in test-output/study-*.png.
