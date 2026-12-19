import { test } from "node:test";
import assert from "node:assert/strict";
import type { PageData } from "../src/types.js";
import { checkChapterStartsNewPage } from "../src/pdf/checkChapterStartsNewPage.js";
import { checkMainTextLength } from "../src/pdf/checkMainTextLength.js";
import { checkAbstractLength } from "../src/pdf/checkAbstractLength.js";
import { checkTableCaptionSize } from "../src/pdf/checkTableCaptionSize.js";
import { checkPageNumberingStart } from "../src/pdf/checkPageNumberingStart.js";
import profile from "../src/docs/01-czu-pef-bakalarka.json" with { type: "json" };
import { analyzePdf } from "../src/pdf/analyzePdf.js";
import { pdfFile } from "./fixtures/pdf.mjs";

const page = (
  number: number,
  lines: [string, number, number?][],
): PageData => ({
  page: number,
  width: 595.28,
  height: 841.89,
  commonObjs: {} as PageData["commonObjs"],
  textItems: lines.map(([text, y, fontSize = 12]) => ({
    text,
    y,
    x: 100,
    width: text.length * 6,
    height: fontSize,
    fontSize,
    fontName: "TimesNewRoman",
  })),
});

test("main text counts physical pages through conclusion, excludes bibliography and TOC", () => {
  const pages = [
    page(1, [
      ["1 Úvod ........ 3", 700],
      ["6 Závěr ........ 32", 680],
    ]),
    page(3, [["1 Úvod", 700]]),
    page(32, [
      ["6 Závěr", 700],
      ["Text závěru", 680],
    ]),
    page(33, [["7 Seznam použitých zdrojů", 700]]),
  ];
  assert.equal(checkMainTextLength(pages, 30).valid, true);
  assert.equal(checkMainTextLength(pages, 31).valid, false);
  pages[3] = page(33, [["7 Seznam použité literatury", 700]]);
  assert.equal(checkMainTextLength(pages, 30).valid, true);
  assert.equal(checkMainTextLength(pages.slice(0, -1), 30).valid, undefined);
  assert.equal(checkMainTextLength([], 30).valid, undefined);
});

test("abstract length counts printed lines, merges fragments, and checks both languages", () => {
  const cs = page(1, [
    ["Abstrakt", 700],
    ...Array.from({ length: 15 }, (_, i): [string, number] => [
      "Text",
      680 - i * 18,
    ]),
    ["Klíčová slova: test", 390],
    ["1", 30],
  ]);
  cs.textItems.push({ ...cs.textItems[1], text: "continuation", x: 200 });
  const en = page(2, [
    ["Abstract", 700],
    ["Text", 680],
    ["Key words: test", 650],
  ]);
  assert.equal(checkAbstractLength([cs, en], 15).valid, true);
  assert.equal(checkAbstractLength([cs, en], 14).valid, false);
  assert.equal(checkAbstractLength([cs], 15).valid, undefined);
  assert.equal(
    checkAbstractLength(
      [
        page(1, [
          ["Abstract", 700],
          ["Text", 680],
        ]),
      ],
      15,
    ).valid,
    undefined,
  );
});

test("table captions allow both ends of the reduction range and ignore dotted list entries", () => {
  const reduction = { min: 1, max: 2 };
  const pages = [
    page(1, [
      ["Tabulka 1: Výsledky", 700, 10],
      ["Tab. 2 Další výsledky", 600, 11],
      ["Tabulka 3: Přehled ........ 20", 500, 12],
    ]),
  ];
  assert.equal(checkTableCaptionSize(pages, 12, reduction).valid, true);
  assert.equal(
    checkTableCaptionSize(
      [page(1, [["Tabulka 1: Výsledky", 700, 12]])],
      12,
      reduction,
    ).valid,
    false,
  );
  assert.equal(checkTableCaptionSize([], 12, reduction).valid, undefined);
  assert.equal(
    checkTableCaptionSize(pages, undefined, reduction).valid,
    undefined,
  );
});

test("numbering must start at introduction with 3 and remain hidden on preceding pages", () => {
  const intro = page(4, [
    ["1 Úvod", 700],
    ["3", 30],
  ]);
  assert.equal(
    checkPageNumberingStart([page(1, [["Title", 700]]), intro], 3).valid,
    true,
  );
  assert.equal(
    checkPageNumberingStart([page(1, [["1", 30]]), intro], 3).valid,
    false,
  );
  assert.equal(
    checkPageNumberingStart(
      [
        page(4, [
          ["1 Úvod", 700],
          ["4", 30],
        ]),
      ],
      3,
    ).valid,
    false,
  );
  assert.equal(
    checkPageNumberingStart([page(4, [["1 Úvod", 700]])], 3).valid,
    undefined,
  );
  assert.equal(
    checkPageNumberingStart(
      [
        page(4, [
          ["1 Úvod", 700],
          ["3", 30],
          ["9", 800],
        ]),
      ],
      3,
    ).valid,
    undefined,
  );
});

test("profile routes all four checks to PDF analysis, excluding duplicate AI rules", async () => {
  const ids = new Set([
    "length.main_text",
    "abstract.length",
    "tables.caption_size",
    "pagination.numbering_start",
  ]);
  assert.equal(
    profile.rules.some((rule) => ids.has(rule.id)),
    false,
  );
  assert.equal(
    profile.tableRules.some((rule) => ids.has(rule.id)),
    false,
  );
  const result = await analyzePdf(
    pdfFile(),
    profile.documentRules,
    profile.pdfRules,
  );
  for (const key of [
    "mainTextMinPages",
    "abstractMaxLines",
    "tableCaptionFontSizeReduction",
    "pageNumberingStart",
  ] as const) {
    assert.ok(result[key]);
    assert.equal(result[key]?.valid, undefined);
  }
});

test("physical numbering starts on the abstract, counting every preceding PDF page", () => {
  const pages = [
    page(1, [["Title", 700]]),
    page(2, []),
    page(3, []),
    page(4, [
      ["Abstrakt", 700],
      ["4", 30],
    ]),
    page(5, [
      ["1 Úvod", 700],
      ["5", 30],
    ]),
  ];
  const check = () =>
    checkPageNumberingStart(pages, "physical", ["Abstrakt", "Abstract"]);
  assert.equal(check().valid, true);
  pages[3].textItems[1].text = "3";
  assert.equal(check().valid, false);
  pages[3].textItems[1].text = "4";
  pages[1] = page(2, [["2", 30]]);
  assert.equal(check().valid, false);
});

test("chapter starts cover second TOC page, ignore page numbers, and reject preceding body text", () => {
  const pages = [
    page(1, [
      ["Obsah", 750],
      ["1 Úvod ........ 3", 700],
      ["1", 30],
    ]),
    page(2, [
      ["2 Metodika ........ 4", 700],
      ["3 Závěr ........ 5", 680],
      ["2", 30],
    ]),
    page(3, [
      ["1 Úvod", 700],
      ["Text", 680],
      ["3", 30],
    ]),
    page(4, [
      ["2 Metodika", 700],
      ["Text", 680],
      ["4", 30],
    ]),
    page(5, [
      ["3 Závěr", 700],
      ["5", 30],
    ]),
  ];
  assert.equal(checkChapterStartsNewPage(pages).valid, true);
  pages[4] = page(5, [
    ["Previous chapter content", 720],
    ["3 Závěr", 700],
    ["5", 30],
  ]);
  assert.equal(checkChapterStartsNewPage(pages).valid, false);
  pages[4] = page(5, [
    ["Unresolved heading", 700],
    ["5", 30],
  ]);
  assert.equal(checkChapterStartsNewPage(pages).valid, undefined);
});
