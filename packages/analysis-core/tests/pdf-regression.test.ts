import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzePdf } from "../src/pdf/analyzePdf.js";
import { getPdfFacts } from "../src/pdf/facts.js";
import pef from "../src/docs/01-czu-pef-bakalarka.json" with { type: "json" };

// The original private evaluation PDF is supplied by its owner, never committed.
const filename = process.env.PEF_REGRESSION_PDF;
test(
  "PEF real-document regression (52-page evaluation fixture, no LLM)",
  { skip: !filename, timeout: 30000 },
  async () => {
    const file = new File([await readFile(filename!)], "evaluation.pdf", {
      type: "application/pdf",
    });
    const facts = await getPdfFacts(file, { tables: true });
    assert.equal(facts.pages.length, 52);
    const result = await analyzePdf(file, pef.documentRules, pef.pdfRules);
    for (const key of [
      "chapterStartsNewPage",
      "mainTextMinPages",
      "abstractMaxLines",
      "pageNumberingStart",
      "pageSize",
      "marginLeftMm",
      "fontFamily",
      "fontSize",
      "lineSpacing",
      "maxFileSizeInMb",
    ] as const)
      assert.equal(result[key]?.valid, true, key);
    const checks = new Map(result.checks!.map((c) => [c.ruleId, c]));
    for (const id of ["tables.caption_size", "tables.alignment"])
      assert.equal(checks.get(id)?.status, "indeterminate", id);
    const alignment = checks.get("visuals.alignment")!;
    assert.equal(alignment.status, "violated");
    assert.deepEqual(
      (alignment.details as { violations: { page: number }[] }).violations.map(
        (v) => v.page,
      ),
      [17, 18, 18, 19, 19, 36, 42],
    );
    for (const id of [
      "visuals.caption",
      "visuals.source_position",
      "visuals.one_page",
    ]) {
      const check = checks.get(id)!;
      assert.equal(check.status, "indeterminate"); // vector equations/graphs remain unsupported
      assert.equal(
        (check.details as { verifiedObjects: number }).verifiedObjects,
        20,
        id,
      );
      assert.equal(
        (check.details as { violations: unknown[] }).violations.length,
        0,
        id,
      );
    }
    const image = facts.pages[1].objects.find((o) => o.kind === "image")!;
    assert.ok(
      image.bounds.left >= 0 && image.bounds.right <= facts.pages[1].width,
    );
    assert.ok(
      image.bounds.top >= 0 && image.bounds.bottom <= facts.pages[1].height,
    );
  },
);
