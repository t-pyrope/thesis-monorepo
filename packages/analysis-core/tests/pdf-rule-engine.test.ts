import { test } from "node:test";
import assert from "node:assert/strict";
import type { PdfRuleDefinition } from "../src/types.js";
import type { PdfFacts, PdfLine, PdfObject } from "../src/pdf/facts.js";
import { getPdfFacts } from "../src/pdf/facts.js";
import { runPdfRules } from "../src/pdf/ruleEngine.js";
import { analyzePdf } from "../src/pdf/analyzePdf.js";
import { extractPdfText } from "../src/pdf/extractPdfText.js";
import { pdfFile } from "./fixtures/pdf.mjs";
import pef from "../src/docs/01-czu-pef-bakalarka.json" with { type: "json" };

const line = (
  text: string,
  top: number,
  left = 100,
  right = 400,
  size = 12,
): PdfLine => ({
  text,
  bounds: { left, right, top, bottom: top + size },
  fontSizes: [size],
  fontFamilies: ["ABCDEF+TimesNewRomanPSMT"],
});
function facts(lines: PdfLine[] = [], objects: PdfObject[] = []): PdfFacts {
  return {
    sizeBytes: 1024,
    text: "",
    hasText: !!lines.length,
    tableDetection: "partial",
    legacyPages: [],
    pages: [
      {
        page: 1,
        width: 600,
        height: 840,
        geometrySupported: true,
        lines,
        objects,
      },
    ],
  };
}
function rule(
  engine: string,
  parameters: Record<string, unknown>,
  extra: Partial<PdfRuleDefinition> = {},
): PdfRuleDefinition {
  return {
    id: "faculty.rule",
    engine,
    parameters,
    description: "Configured requirement",
    severity: "error",
    source: { document: "faculty-guide", locator: "2.1" },
    ...extra,
  };
}
const table: PdfObject = {
  id: "table1",
  kind: "table",
  page: 1,
  bounds: { left: 100, right: 500, top: 200, bottom: 400 },
};
const labelParams = {
  objectKinds: ["table"],
  labels: ["Table"],
  maxDistancePt: 60,
};

test("same page-size/font engines accept two unrelated faculty profiles and retain their IDs/sources", () => {
  const a4 = facts([line("Body", 120)]);
  a4.pages[0].width = (210 * 72) / 25.4;
  a4.pages[0].height = (297 * 72) / 25.4;
  const a5 = structuredClone(a4);
  a5.pages[0].width = (148 * 72) / 25.4;
  a5.pages[0].height = (210 * 72) / 25.4;
  const sizeA = rule(
    "page_size",
    { sizesMm: [{ width: 210, height: 297 }], toleranceMm: 0.1 },
    { id: "pef.size" },
  );
  const sizeB = rule(
    "page_size",
    { sizesMm: [{ width: 148, height: 210 }], toleranceMm: 0.1 },
    { id: "other-university.size" },
  );
  assert.equal(runPdfRules(a4, [sizeA])[0].status, "passed");
  assert.equal(runPdfRules(a4, [sizeB])[0].status, "violated");
  const result = runPdfRules(a5, [sizeB])[0];
  assert.equal(result.status, "passed");
  assert.equal(result.ruleId, "other-university.size");
  assert.equal(result.source?.locator, "2.1");
  assert.equal(
    runPdfRules(a4, [rule("font_family", { allowed: ["Times New Roman"] })])[0]
      .valid,
    true,
  );
  assert.equal(
    runPdfRules(a4, [rule("font_family", { allowed: ["Arial"] })])[0].valid,
    false,
  );
});

test("page/region/object scopes prevent title, footer and table fonts from contaminating body checks", () => {
  const doc = facts(
    [
      line("Title", 20, 100, 400, 24),
      line("Body", 120),
      line("Table text", 220, 110, 390, 10),
      line("Footer", 800, 100, 400, 8),
    ],
    [table],
  );
  const scoped = rule(
    "font_size",
    { valuePt: 12, mode: "all" },
    {
      scope: {
        pages: { from: 1, to: 1 },
        region: { left: 0, right: 1, top: 0.1, bottom: 0.9 },
        excludeObjectText: true,
      },
    },
  );
  assert.equal(runPdfRules(doc, [scoped])[0].valid, true);
  assert.equal(runPdfRules(doc, [{ ...scoped, scope: {} }])[0].valid, false);
  assert.equal(
    runPdfRules(doc, [{ ...scoped, scope: { pages: { from: 2 } } }])[0].valid,
    undefined,
  );
});

test("missing/rotated geometry, unknown engines, invalid parameters and duplicate IDs never pass", () => {
  const doc = facts();
  for (const r of [
    rule("font_size", { valuePt: 12 }),
    rule("margins", { side: "left", valueMm: 35 }),
    rule("new_engine", {}),
    rule("page_size", { sizesMm: [] }),
    rule("file_size", { maxMiB: -1 }),
  ]) {
    assert.equal(runPdfRules(doc, [r])[0].status, "indeterminate");
  }
  const duplicated = rule("file_size", { maxMiB: 50 });
  assert.ok(
    runPdfRules(doc, [duplicated, duplicated]).every(
      (r) => r.valid === undefined,
    ),
  );
  const rotated = facts([line("Body", 120)]);
  rotated.pages[0].geometrySupported = false;
  assert.equal(
    runPdfRules(rotated, [rule("font_size", { valuePt: 12 })])[0].valid,
    undefined,
  );
  assert.equal(
    runPdfRules(doc, [
      rule(
        "file_size",
        { maxMiB: 50 },
        { scope: { pages: { from: 3, to: 1 } } },
      ),
    ])[0].valid,
    undefined,
  );
});

test("margins and line spacing report measured values using configurable units and tolerances", () => {
  const doc = facts([
    line("One", 100),
    line("Two", 118),
    line("Three", 136),
    line("Four", 154),
  ]);
  assert.equal(
    runPdfRules(doc, [
      rule("margins", {
        side: "left",
        valueMm: (100 * 25.4) / 72,
        toleranceMm: 0.01,
      }),
    ])[0].valid,
    true,
  );
  assert.equal(
    runPdfRules(doc, [rule("margins", { side: "left", valueMm: 40 })])[0].valid,
    false,
  );
  assert.equal(
    runPdfRules(doc, [
      rule("line_spacing", { ratio: 1.5, baselineFactor: 1, tolerance: 0.05 }),
    ])[0].valid,
    true,
  );
  assert.equal(
    runPdfRules(doc, [
      rule("line_spacing", { ratio: 2, baselineFactor: 1, tolerance: 0.05 }),
    ])[0].valid,
    false,
  );
});

test("object alignment and labels use geometry; ambiguous/missing associations stay indeterminate", () => {
  const doc = facts(
    [
      line("Table 1: Results", 170, 100, 400, 10),
      line("Source: Own work", 420, 100, 400, 10),
      ...Array.from({ length: 5 }, (_, i) => line("Body", 500 + i * 18)),
    ],
    [table],
  );
  const rules = [
    rule("object_alignment", {
      objectKinds: ["table"],
      alignment: "center",
      tolerancePt: 1,
    }),
    rule(
      "caption_position",
      { ...labelParams, position: "above" },
      { id: "caption" },
    ),
    rule(
      "source_position",
      { ...labelParams, sourceLabels: ["Source"], position: "below" },
      { id: "source" },
    ),
    rule(
      "object_same_page",
      { ...labelParams, sourceLabels: ["Source"] },
      { id: "same-page" },
    ),
    rule(
      "caption_font_size",
      { ...labelParams, reduction: { min: 1, max: 2 } },
      { id: "caption-size" },
    ),
  ];
  assert.ok(runPdfRules(doc, rules).every((r) => r.valid === true));
  assert.equal(
    runPdfRules(doc, [
      rule("caption_position", { ...labelParams, position: "below" }),
    ])[0].valid,
    false,
  );
  assert.equal(
    runPdfRules(doc, [
      rule("object_alignment", {
        objectKinds: ["table"],
        alignment: "center",
        container: { leftMm: 35, rightMm: 15 },
        tolerancePt: 1,
      }),
    ])[0].valid,
    false,
  );
  assert.equal(runPdfRules(facts([], [table]), [rules[1]])[0].valid, undefined);
  const ambiguous = facts(
    [line("Table 1: Above", 170), line("Table 2: Below", 418)],
    [table],
  );
  assert.equal(runPdfRules(ambiguous, [rules[1]])[0].valid, undefined);
  assert.equal(
    runPdfRules(doc, [
      rule("object_alignment", {
        objectKinds: ["table", "equation"],
        alignment: "center",
      }),
    ])[0].valid,
    undefined,
  );
});

test("cell alignment checks detected cell content and distinguishes missing text", () => {
  const doc = facts(
    [],
    [
      {
        ...table,
        cells: [
          [
            { left: 100, right: 300, top: 200, bottom: 240 },
            { left: 300, right: 500, top: 200, bottom: 240 },
          ],
        ],
      },
    ],
  );
  doc.legacyPages = [
    {
      page: 1,
      width: 600,
      height: 840,
      commonObjs: { get: () => undefined },
      textItems: [
        {
          text: "A",
          x: 103,
          y: 612,
          width: 20,
          height: 12,
          fontName: "f",
          fontSize: 12,
        },
        {
          text: "B",
          x: 390,
          y: 612,
          width: 20,
          height: 12,
          fontName: "f",
          fontSize: 12,
        },
      ],
    },
  ];
  const r = rule("cell_alignment", {
    firstColumn: "left",
    otherColumns: "center",
    tolerancePt: 5,
  });
  assert.equal(runPdfRules(doc, [r])[0].valid, true);
  doc.legacyPages[0].textItems[1].x = 303;
  assert.equal(runPdfRules(doc, [r])[0].valid, false);
  doc.legacyPages = [];
  assert.equal(runPdfRules(doc, [r])[0].valid, undefined);
});

test("real PDF facts are detached, reused for AI text and algorithm results, and profile schema is valid", async () => {
  const file = pdfFile();
  const first = await getPdfFacts(file);
  const second = await getPdfFacts(file);
  assert.equal(first, second);
  assert.match(
    await extractPdfText(file),
    /\[PDF page 1\][\s\S]*Academic thesis analysis/,
  );
  const analyzed = await analyzePdf(file, pef.documentRules, pef.pdfRules);
  assert.equal(analyzed.checks?.length, pef.pdfRules.length);
  assert.ok(
    analyzed.checks?.every(
      (r) => r.message !== "Neplatné parametry PDF pravidla.",
    ),
  );
  assert.equal(
    analyzed.checks?.find((r) => r.ruleId === "format.page_size")?.valid,
    true,
  );
  assert.ok(pef.rules.every((r) => r.executor === "ai"));
  assert.ok(
    !pef.rules
      .find((r) => r.id === "frontmatter.title_page")
      ?.description.includes("logo"),
  );
  assert.ok(pef.unsupportedRules.some((r) => r.id === "frontmatter.logo"));
});

test("real ruled table bounds reach reusable object checks", async () => {
  const file = pdfFile(
    "0.5 w 100 500 m 300 500 l S 100 540 m 300 540 l S 100 580 m 300 580 l S 100 500 m 100 580 l S 200 500 m 200 580 l S 300 500 m 300 580 l S BT /F1 12 Tf 110 555 Td (A) Tj 100 0 Td (B) Tj -100 -40 Td (C) Tj 100 0 Td (D) Tj ET",
  );
  const doc = await getPdfFacts(file, { tables: true });
  assert.equal(doc.tableDetection, "partial");
  assert.ok(doc.pages[0].objects.some((o) => o.kind === "table"));
  assert.equal(
    runPdfRules(doc, [
      rule("object_alignment", {
        objectKinds: ["table"],
        alignment: "center",
        tolerancePt: 1,
      }),
    ])[0].valid,
    false,
  );
});

test("section scope is language-configurable and never falls back to the entire document", () => {
  const doc = facts([
    line("Title", 20, 100, 400, 24),
    line("1 Introduction", 100),
    line("Body", 130),
    line("References", 500),
    line("Reference entry", 530, 100, 400, 9),
  ]);
  const r = rule(
    "font_size",
    { valuePt: 12, mode: "all" },
    {
      scope: {
        section: {
          startHeadings: ["Introduction"],
          endHeadings: ["References"],
        },
      },
    },
  );
  assert.equal(runPdfRules(doc, [r])[0].valid, true);
  assert.equal(
    runPdfRules(doc, [
      {
        ...r,
        scope: {
          section: { startHeadings: ["Úvod"], endHeadings: ["References"] },
        },
      },
    ])[0].valid,
    undefined,
  );
  assert.equal(
    runPdfRules(doc, [
      {
        ...r,
        scope: {
          section: {
            startHeadings: ["Introduction"],
            endHeadings: ["Missing end"],
          },
        },
      },
    ])[0].valid,
    undefined,
  );
});

test("body margins exclude an empty bibliography prefix but retain missing interior pages", () => {
  const doc = facts();
  const left = (35 * 72) / 25.4;
  doc.pages = [
    {
      ...doc.pages[0],
      page: 1,
      lines: [line("1 Úvod", 100, left), line("Body", 130, left)],
    },
    { ...doc.pages[0], page: 2, lines: [line("Body", 130, left)] },
    {
      ...doc.pages[0],
      page: 3,
      lines: [
        line("7 Seznam použité literatury", 100, left),
        line("Reference", 130, 50),
      ],
    },
  ];
  const margin = pef.pdfRules.find(
    (r) => r.engine === "margins",
  )! as PdfRuleDefinition;
  const result = runPdfRules(doc, [margin])[0];
  assert.equal(result.status, "passed");
  assert.equal(
    (result.details as { measurements: unknown[] }).measurements.length,
    2,
  );
  // Independent layout checks must still run when the body size differs from 12 pt.
  for (const page of doc.pages)
    for (const text of page.lines) text.fontSizes = [11.258625];
  assert.equal(runPdfRules(doc, [margin])[0].status, "passed");
  const spacing = pef.pdfRules.find(
    (r) => r.engine === "line_spacing",
  )! as PdfRuleDefinition;
  doc.pages[1].lines = [0, 1, 2, 3, 4].map((i) =>
    line("Body", 130 + i * 11.258625 * 1.1 * 1.5, left, 400, 11.258625),
  );
  assert.equal(runPdfRules(doc, [spacing])[0].status, "passed");
  doc.pages[1].lines = [];
  assert.equal(runPdfRules(doc, [margin])[0].status, "indeterminate");
});

test("PEF A4 accepts both orientations and rejects Letter", () => {
  const doc = facts();
  const size = pef.pdfRules.find(
    (r) => r.engine === "page_size",
  )! as PdfRuleDefinition;
  for (const [width, height] of [
    [595.28, 841.89],
    [841.89, 595.28],
  ]) {
    Object.assign(doc.pages[0], { width, height });
    assert.equal(runPdfRules(doc, [size])[0].status, "passed");
  }
  Object.assign(doc.pages[0], { width: 612, height: 792 });
  assert.equal(runPdfRules(doc, [size])[0].status, "violated");
});

test("raster image extraction uses the PDF.js 6 transform contract", async () => {
  const file = pdfFile(
    "q 100 0 0 50 200 400 cm BI /W 1 /H 1 /CS /RGB /BPC 8 /F /AHx ID ff0000> EI Q BT /F1 12 Tf 70 750 Td (Body) Tj ET",
  );
  const doc = await getPdfFacts(file);
  const image = doc.pages[0].objects.find((o) => o.kind === "image");
  assert.ok(image);
  assert.equal(image.bounds.left, 200);
  assert.equal(image.bounds.right, 300);
  assert.ok(Math.abs(image.bounds.bottom - image.bounds.top - 50) < 0.01);
});

test("a new university needs no legacy documentRules or PEF-specific fields", async () => {
  const { defineProfile } = await import("../src/profile.js");
  const configured = defineProfile({
    schema_version: "2.0",
    year: 2026,
    profile_id: "other-university.thesis",
    institution: {
      university: "Other University",
      faculty: "Faculty",
      work_type: "thesis",
      faculty_code: "OTHER",
    },
    rules: [
      {
        id: "content.goal",
        definition: "content.section_requirements",
        description: "The objective is clear.",
        severity: "error",
        executor: "ai",
      },
    ],
    pdfRules: [
      rule(
        "page_size",
        { sizesMm: [{ width: 210, height: 297 }] },
        { id: "other.page" },
      ),
    ],
  });
  const result = await analyzePdf(
    pdfFile(),
    configured.documentRules,
    configured.pdfRules,
  );
  assert.deepEqual(Object.keys(result), ["checks"]);
  assert.equal(result.checks?.[0].valid, true);
  assert.throws(
    () =>
      defineProfile({
        ...configured,
        pdfRules: [configured.pdfRules![0], configured.pdfRules![0]],
      }),
    /Duplicate rule ID/,
  );
});

test("PDF.js exports real font names, not synthetic resource IDs", async () => {
  const doc = await getPdfFacts(pdfFile());
  const result = runPdfRules(doc, [
    rule("font_family", { allowed: ["Times-Roman"] }),
  ])[0];
  assert.equal(result.status, "passed");
  assert.equal(
    runPdfRules(doc, [rule("font_family", { allowed: ["Arial"] })])[0].status,
    "violated",
  );
});

test("caption edge overlap and a wrapped explicit source are measurable, not ambiguous", () => {
  const image = { ...table, kind: "image" as const };
  const doc = facts(
    [
      line("Figure 1: Results (own", 399, 110, 450, 10),
      line("work)", 411, 240, 280, 10),
    ],
    [image],
  );
  const parameters = {
    objectKinds: ["image"],
    labels: ["Figure"],
    sourceLabels: ["Source"],
    inlineSourcePhrases: ["own work"],
    maxDistancePt: 60,
  };
  const checks = [
    rule(
      "caption_position",
      {
        ...labelParams,
        objectKinds: ["image"],
        labels: ["Figure"],
        position: "below",
      },
      { id: "caption" },
    ),
    rule(
      "source_position",
      { ...parameters, position: "below" },
      { id: "source" },
    ),
    rule("object_same_page", parameters, { id: "same" }),
  ];
  assert.ok(runPdfRules(doc, checks).every((r) => r.valid === true));
  doc.pages[0].lines[1].text = "unrelated text";
  assert.equal(runPdfRules(doc, [checks[1]])[0].valid, undefined);
  doc.pages[0].lines[0].bounds.top = 380;
  doc.pages[0].lines[0].bounds.bottom = 390;
  assert.equal(runPdfRules(doc, [checks[0]])[0].valid, undefined);
});

test("PEF visual scope excludes front matter and centers objects within the text block", () => {
  const d = facts();
  const w = d.pages[0].width;
  const center = (w + (35 * 72) / 25.4 - (20 * 72) / 25.4) / 2;
  d.pages = [
    {
      ...d.pages[0],
      page: 1,
      objects: [
        { ...table, bounds: { left: 10, right: 100, top: 200, bottom: 400 } },
      ],
    },
    {
      ...d.pages[0],
      page: 2,
      lines: [line("1 Úvod", 90)],
      objects: [
        {
          ...table,
          page: 2,
          bounds: {
            left: center - 100,
            right: center + 100,
            top: 200,
            bottom: 400,
          },
        },
      ],
    },
  ];
  const r = pef.pdfRules.find((r) => r.id === "visuals.alignment")!;
  const result = runPdfRules(d, [r])[0];
  assert.equal(result.status, "indeterminate"); // equations not detected; known objects do not violate
  assert.equal(
    (result.details as { evaluatedObjects: number }).evaluatedObjects,
    1,
  );
  assert.deepEqual(
    (result.details as { violations: unknown[] }).violations,
    [],
  );
  d.pages[1].objects[0].bounds.left -= 30;
  assert.equal(runPdfRules(d, [r])[0].valid, false);
});

test("raster images in scaled Form XObjects use the form's transform", async () => {
  const file = pdfFile(
    "q 2 0 0 2 100 200 cm /Fm1 Do Q",
    "q 100 0 0 50 20 40 cm BI /W 1 /H 1 /CS /RGB /BPC 8 /F /AHx ID ff0000> EI Q",
  );
  const doc = await getPdfFacts(file);
  assert.equal(doc.pages[0].objects.length, 1);
  const b = doc.pages[0].objects[0].bounds;
  assert.equal(b.left, 120);
  assert.equal(b.right, 220);
  assert.ok(Math.abs(b.bottom - (doc.pages[0].height - 240)) < 0.01);
  assert.ok(Math.abs(b.bottom - b.top - 50) < 0.01);
});

test("inline source on a second centered caption line is associated with its image", () => {
  const d = facts(
    [
      line("Figure 1: A longer title", 410, 110, 490),
      line("continued (own work)", 424, 230, 370),
    ],
    [{ ...table, kind: "image" }],
  );
  const r = rule("source_position", {
    objectKinds: ["image"],
    labels: ["Figure"],
    sourceLabels: ["Source"],
    inlineSourcePhrases: ["own work"],
    position: "below",
  });
  assert.equal(runPdfRules(d, [r])[0].valid, true);
  d.pages[0].lines[1].bounds.left = 150;
  d.pages[0].lines[1].bounds.right = 300;
  assert.equal(runPdfRules(d, [r])[0].valid, undefined);
});

test("dominant typography is weighted by text length rather than PDF fragments", () => {
  const l = line(
    "A long paragraph with three short differently formatted fragments",
    100,
  );
  l.fontSizes = [12, 9, 9, 9];
  l.fontFamilies = ["TimesNewRomanPSMT", "Arial", "Arial", "Arial"];
  l.fontWeights = [40, 2, 1, 1];
  const d = facts([l]);
  const family = rule("font_family", { allowed: ["Times New Roman"] });
  assert.equal(runPdfRules(d, [family])[0].valid, true);
  assert.equal(
    runPdfRules(d, [rule("font_size", { valuePt: 12 })])[0].valid,
    true,
  );
  l.fontFamilies[0] = undefined;
  assert.equal(runPdfRules(d, [family])[0].valid, undefined);
});
