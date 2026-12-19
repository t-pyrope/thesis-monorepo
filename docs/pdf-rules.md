# Shared PDF rule engine

The profile chooses **what** is required; extraction provides measured PDF facts;
shared engines decide **how** to check them. Engines contain no faculty names,
required chapter titles, university logos or faculty-specific numeric limits.
Textual structure, counts, bibliography, language and semantic requirements remain
in the profile's AI `rules`. AI still receives only extracted text and physical
page markers, not images, coordinates or PDF bytes.

## Profile format

All three backends and the UI load profiles through `defineProfile()` from
`@academic-analyzer/analysis-core/profile`. It validates the profile envelope,
scopes, executor metadata and unique IDs across AI, PDF and unsupported rules.
Engine names/parameters are also checked when running each PDF rule; an unknown
engine or invalid parameters produce an explicit indeterminate result.

New profiles can omit `documentRules`; no PEF defaults are added. Minimal example:

```json
{
  "schema_version": "2.0",
  "year": 2026,
  "profile_id": "example-university.faculty.thesis",
  "institution": {
    "university": "Example University",
    "faculty": "Example Faculty",
    "work_type": "thesis",
    "faculty_code": "EXAMPLE"
  },
  "rules": [
    {
      "id": "example.goal",
      "definition": "content.section_requirements",
      "executor": "ai",
      "severity": "error",
      "description": "The objective is clear and the conclusion addresses it."
    }
  ],
  "pdfRules": [
    {
      "id": "example.page-size",
      "description": "A4 pages, including landscape orientation.",
      "severity": "error",
      "engine": "page_size",
      "parameters": {
        "sizesMm": [{ "width": 210, "height": 297 }],
        "allowRotation": true,
        "toleranceMm": 1
      },
      "source": { "document": "Faculty guide, 2026", "locator": "Section 4.1" }
    }
  ]
}
```

Source metadata is provenance, not proof that the normative source was verified.
The migrated PEF source points to the existing 2019 profile; an original guideline
and page number have not been invented. Register a profile in each application's
`DOCUMENTS` list. A new combination of existing engines needs only profile data.
A previously unsupported property still requires a new engine or detector.

## Engines and parameters

Coordinates and distances use PDF points (72 pt = 25.4 mm), except named `Mm`
parameters. Geometry uses the displayed page's top-left origin.

| Engine | Parameters |
| --- | --- |
| `page_size` | `sizesMm: [{width,height}]`, `allowRotation`, `toleranceMm` |
| `margins` | `side: left/right/top/bottom`, `valueMm`, `relation: equal/minimum`, `toleranceMm` |
| `font_family` | `allowed: string[]`, `mode: dominant/all` |
| `font_size` | `valuePt`, `tolerancePt`, `mode: dominant/all` |
| `line_spacing` | `ratio`, `tolerance`, `baselineFactor`, `minSamples` |
| `file_size` | `maxMiB` (binary MiB) |
| `page_numbering_start` | `startHeadings: string[]`, `expected: positive integer / "physical"` (physical position of the heading page) |
| `object_alignment` | `objectKinds`, `alignment: left/center/right`, `tolerancePt`, optional `container: {leftMm,rightMm}` |
| `cell_alignment` | `firstColumn`, `otherColumns`, `tolerancePt`, `skipRows` |
| `caption_position` | `objectKinds`, `labels`, `maxDistancePt`, `position: above/below/either` |
| `caption_font_size` | caption parameters, `reduction: {min,max}`, `tolerancePt` |
| `source_position` | caption parameters, `sourceLabels`, optional `inlineSourcePhrases`, `position` |
| `object_same_page` | caption parameters, `sourceLabels`, optional `inlineSourcePhrases` |

Caption `labels` are literal prefixes such as `Tabulka`, `Tab.`, `Table` or `Figure`,
followed by an object number. `sourceLabels` are literal prefixes such as `Zdroj`
or `Source`, followed by a colon. Explicit parenthesized attributions such as
`(vlastní zpracování)` can be configured in `inlineSourcePhrases`; wrapped
caption lines are associated only with adjacent compatible lines. Regex code is
not accepted from profiles.

## Scope

Optional `scope` supports:

- `pages: {from,to}`: inclusive, 1-based physical pages;
- `region: {left,top,right,bottom}`: fractions of page dimensions in [0,1];
- `section: {startHeadings,endHeadings}`: exact normalized heading alternatives,
  with accents/case/leading chapter numbering normalized; all configured bounds
  must be found, otherwise the scope is indeterminate;
- `fontSizePt: {value,tolerance}`: restrict typography samples;
- `excludeObjectText: true`: exclude text intersecting detected table/image boxes.

These are observable scopes, not a universal semantic body-text classifier.
PEF configures Czech introduction/bibliography alternatives plus a central page
region for body typography. Visual/table rules begin at the introduction and
include later appendices, not front-matter logos or scanned assignments. The PEF
center container is the configured single-sided text area (35 mm left, 20 mm
right). Mirrored duplex margins are not currently inferred. A different university can supply other languages and
bounds. Avoid filtering font-size samples to the very value being tested: that
would hide violations. Rotated/cropped/non-horizontal text geometry is currently
indeterminate rather than evaluated using incorrect coordinates.

## Extraction and results

`getPdfFacts(file)` extracts text, lines, resolved font names and raster-image
bounds with PDF.js 6. Font names are requested via `fontExtraProperties`, and
dominant font/size counts are weighted by non-whitespace characters, not the
number of PDF text fragments. Image bounds include Form XObject transforms
and repeated/grouped raster images. Facts are reused only for the same in-memory File using a
WeakMap. PDF.js resources are destroyed after extraction; no live PDF handles or
cross-document result cache are retained. Table geometry is extracted lazily in
an isolated PDF.js 4/PDFExcavator worker and attached to the same facts.

`analyzePdf(file, documentRules, pdfRules)` returns the existing `pdf` object plus
`pdf.checks`. Each new result preserves `ruleId`, engine, description, severity,
source, evidence in `details`, and `status`:

- `passed` / `valid: true`;
- `violated` / `valid: false`;
- `indeterminate` / `valid` absent in serialized JSON.

Known violations take precedence over incomplete evidence, with indeterminate
items retained in details. Object successes explicitly apply only to detected
objects; they do not prove every object in the PDF was found. Object rules expose
`evaluatedObjects` and `verifiedObjects`, including the counts in indeterminate
messages when some objects were checked. Missing, ambiguous
or shared caption/source associations are indeterminate. In particular, a caption
not matched on the same page does not prove a specific object's caption is on
another page. No violation is fabricated in that case.

Legacy `documentRules` are a compatibility adapter. `legacyKey` mirrors a new
check into an existing result key; the UI displays it once. Existing reports
without `checks` still render. PEF retains its existing chapter-start, main-text
length and abstract-line checks. Their Czech heuristics are not advertised as
language-independent engines. Chapter starts consider all top-level entries
across TOC pages; unresolved entries are indeterminate. PEF now configures the
shared `page_numbering_start` rule using its in-repository guidelines (page 4,
footnote 3): the first printed page number occurs on the abstract page and
counts all earlier sheets. The old fixed number 3 was a footnote marker, not a
required literal page number. Older numeric `documentRules.pageNumberingStart`
remains supported.

## Limits and PEF migration

- Table detection is partial; borderless/complex tables can be missed.
- Raster images are detected, not semantically identified. Vector charts and
  equations are unsupported object kinds and contribute indeterminate evidence.
- Cell alignment estimates text placement within detected cells. Padding and
  ambiguous short/full-width text can prevent a reliable decision.
- Line spacing is a baseline-distance estimate, not recovery of a Word paragraph
  setting. PEF keeps the previous 1.1 baseline factor explicitly in profile data.
- A university logo requires image recognition/template matching or manual review.
  Uniform graphical table style and word-division recognition are not implemented.
- Missing/scanned text is not proof that a section or object does not exist.

PEF keeps textual title-page requisites in AI, separates logo recognition into
`unsupportedRules`, and separates textual source attribution from source
placement. Numbering, textual caption completeness and cross-references remain
AI checks. General aggregate coverage and repeated first-person checks were
removed; methodology tense and completeness are separate AI requirements.
Unsupported checks are displayed explicitly, never as passed.

## Rule-only regression

From `packages/analysis-core`, run `node --import tsx --test tests/pdf*.test.ts`.
The optional `PEF_REGRESSION_PDF` environment variable points to the owner-provided
52-page evaluation PDF (not stored in this repository). This exercises the rule
engine only, without invoking OpenAI or Ollama. On that document the font and
physical numbering now pass, the 20 figures have matched captions and sources,
and seven figure centers remain outside the configured tolerance. No measurable
tables were detected; independent vector graphics/equations remain indeterminate.

## Experiments

All three architectures use the same extraction/engine/profile code. Reusing the
extracted facts moves repeated PDF parsing out of the AI stage. The profile and
stage costs therefore differ from earlier experiments: record the source commit
and profile version, and start a fresh measurement series across all variants.
Do not combine earlier and new timings as if the implementations were identical.
