import { z } from "zod";
import type {
  PdfCheckResult,
  PdfRuleDefinition,
  PdfRuleResult,
} from "../types.js";
import type {
  Bounds,
  PdfFacts,
  PdfLine,
  PdfObject,
  PdfPageFacts,
} from "./facts.js";
import { normalizeHeading } from "./textLayout.js";
import { checkPageNumberingStart } from "./checkPageNumberingStart.js";

import { scopeSchema } from "./ruleScope.js";
const positive = z.number().finite().positive();
const nonnegative = z.number().finite().nonnegative();
const kind = z.enum(["table", "image", "equation", "graph"]);
const objects = { objectKinds: z.array(kind).min(1) };
const captions = {
  ...objects,
  labels: z.array(z.string().min(1)).min(1),
  maxDistancePt: positive.default(72),
};
const source = {
  sourceLabels: z.array(z.string().min(1)).min(1),
  inlineSourcePhrases: z.array(z.string().min(1)).optional(),
};
const schemas = {
  page_size: z
    .object({
      sizesMm: z
        .array(z.object({ width: positive, height: positive }).strict())
        .min(1),
      allowRotation: z.boolean().default(true),
      toleranceMm: nonnegative.default(1),
    })
    .strict(),
  margins: z
    .object({
      side: z.enum(["left", "right", "top", "bottom"]),
      valueMm: nonnegative,
      relation: z.enum(["equal", "minimum"]).default("equal"),
      toleranceMm: nonnegative.default(1),
    })
    .strict(),
  font_family: z
    .object({
      allowed: z.array(z.string().min(1)).min(1),
      mode: z.enum(["all", "dominant"]).default("dominant"),
    })
    .strict(),
  font_size: z
    .object({
      valuePt: positive,
      tolerancePt: nonnegative.default(0.5),
      mode: z.enum(["all", "dominant"]).default("dominant"),
    })
    .strict(),
  line_spacing: z
    .object({
      ratio: positive,
      tolerance: nonnegative.default(0.15),
      baselineFactor: positive.default(1),
      minSamples: z.number().int().positive().default(3),
    })
    .strict(),
  file_size: z.object({ maxMiB: positive }).strict(),
  page_numbering_start: z
    .object({
      startHeadings: z.array(z.string().min(1)).min(1),
      expected: z.union([z.number().int().positive(), z.literal("physical")]),
    })
    .strict(),
  object_alignment: z
    .object({
      ...objects,
      alignment: z.enum(["left", "center", "right"]),
      tolerancePt: nonnegative.default(5),
      container: z
        .object({ leftMm: nonnegative, rightMm: nonnegative })
        .strict()
        .optional(),
    })
    .strict(),
  cell_alignment: z
    .object({
      firstColumn: z.enum(["left", "center", "right"]),
      otherColumns: z.enum(["left", "center", "right"]),
      tolerancePt: nonnegative.default(5),
      skipRows: z.number().int().nonnegative().default(0),
    })
    .strict(),
  caption_position: z
    .object({ ...captions, position: z.enum(["above", "below", "either"]) })
    .strict(),
  caption_font_size: z
    .object({
      ...captions,
      reduction: z
        .object({ min: nonnegative, max: nonnegative })
        .strict()
        .refine((r) => r.min <= r.max),
      tolerancePt: nonnegative.default(0.1),
    })
    .strict(),
  source_position: z
    .object({
      ...captions,
      ...source,
      position: z.enum(["above", "below", "either"]),
    })
    .strict(),
  object_same_page: z.object({ ...captions, ...source }).strict(),
};
export const PDF_ENGINES = Object.keys(schemas);
const ptToMm = (value: number) => (value * 25.4) / 72;
const mmToPt = (value: number) => (value * 72) / 25.4;
const inside = (a: Bounds, b: Bounds) =>
  a.left >= b.left &&
  a.right <= b.right &&
  a.top >= b.top &&
  a.bottom <= b.bottom;
const overlap = (a: Bounds, b: Bounds) =>
  Math.min(a.right, b.right) > Math.max(a.left, b.left) &&
  Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
const unknown = (message: string, details?: unknown): PdfCheckResult => ({
  valid: undefined,
  message,
  details,
});
function verdict(
  violations: unknown[],
  missing: unknown[] = [],
  details: Record<string, unknown> = {},
): PdfCheckResult {
  const pages = [
    ...new Set(
      violations.flatMap((item) =>
        typeof item === "object" &&
        item !== null &&
        "page" in item &&
        typeof item.page === "number"
          ? [item.page]
          : [],
      ),
    ),
  ];
  const reasons = [
    ...new Set(
      missing.flatMap((item) =>
        typeof item === "object" &&
        item !== null &&
        "reason" in item &&
        typeof item.reason === "string"
          ? [item.reason]
          : [],
      ),
    ),
  ];
  return {
    valid: violations.length ? false : missing.length ? undefined : true,
    message: violations.length
      ? `Nalezeno porušení: ${violations.length}.${pages.length ? ` Strany: ${pages.join(", ")}.` : ""}`
      : missing.length
        ? `Nebylo možné spolehlivě ověřit celý zvolený rozsah. ${reasons.join(" ")}`.trim()
        : "OK",
    details: { ...details, violations, indeterminate: missing },
  };
}
function dominant(values: number[]): number | undefined {
  const counts = new Map<number, number>();
  for (const v of values) {
    const rounded = Math.round(v * 10) / 10;
    counts.set(rounded, (counts.get(rounded) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}
const normalizeFont = (font: string) =>
  font
    .replace(/^[A-Z]{6}\+/, "")
    .replace(/(?:PS)?[-,]?(?:BoldItalic|Bold|Italic|Oblique)?MT$/i, "")
    .replace(/[-,](?:BoldItalic|Bold|Italic|Oblique)$/i, "")
    .replace(/[\s_-]/g, "")
    .toLowerCase();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const labelMatch = (line: PdfLine, labels: string[], numbered: boolean) =>
  new RegExp(
    `^(?:${labels.map(escape).join("|")})\\s*${numbered ? "\\d" : "[:：]"}`,
    "iu",
  ).test(line.text.trim()) && !/\.{3,}\s*\d+\s*$/.test(line.text);
// Text bounds estimated from PDF baselines can overlap an adjacent image edge by
// a fraction of a point. Allow a small overlap, not labels inside the object.
function labelPosition(a: Bounds, b: Bounds): "above" | "below" | undefined {
  const tolerance = 2;
  const middle = (b.top + b.bottom) / 2;
  if (middle < a.top && b.bottom <= a.top + tolerance) return "above";
  if (middle > a.bottom && b.top >= a.bottom - tolerance) return "below";
}
function distance(a: Bounds, b: Bounds): number {
  if (Math.min(a.right, b.right) <= Math.max(a.left, b.left)) return Infinity;
  const position = labelPosition(a, b);
  return position === "above"
    ? Math.max(0, a.top - b.bottom)
    : position === "below"
      ? Math.max(0, b.top - a.bottom)
      : Infinity;
}
// A source can be an explicit parenthesized attribution in the caption.
// A wrapped parenthesis is followed only across adjacent, overlapping lines.
function inlineSource(
  page: PdfPageFacts,
  caption: PdfLine,
  phrases: string[] = [],
): PdfLine | undefined {
  if (!phrases.length) return;
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/\( +/g, "(")
      .replace(/ +\)/g, ")");
  const matches = (value: string) =>
    phrases.some((phrase) =>
      normalize(value).includes(`(${normalize(phrase)})`),
    );
  let value = caption.text;
  if (matches(value)) return caption;
  const following = page.lines
    .filter((line) => line.bounds.top >= caption.bounds.bottom - 2)
    .sort((a, b) => a.bounds.top - b.bounds.top);
  let previous = caption;
  for (const line of following.slice(0, 2)) {
    if (
      line.bounds.top - previous.bounds.bottom > 8 ||
      Math.min(line.bounds.right, previous.bounds.right) <=
        Math.max(line.bounds.left, previous.bounds.left)
    )
      break;
    const open = value.lastIndexOf("(") > value.lastIndexOf(")");
    const sameAlignment =
      Math.abs(line.bounds.left - previous.bounds.left) <= 5 ||
      Math.abs(
        (line.bounds.left +
          line.bounds.right -
          previous.bounds.left -
          previous.bounds.right) /
          2,
      ) <= 5;
    if (
      !open &&
      (!sameAlignment ||
        Math.abs(
          (dominant(line.fontSizes) ?? 0) - (dominant(previous.fontSizes) ?? 0),
        ) > 0.5)
    )
      break;
    value += ` ${line.text}`;
    if (matches(value)) return line;
    if (value.lastIndexOf("(") <= value.lastIndexOf(")")) break;
    previous = line;
  }
}

function associate(
  page: PdfPageFacts,
  object: PdfObject,
  labels: string[],
  maxDistance: number,
  numbered: boolean,
): PdfLine | undefined {
  const candidates = page.lines
    .filter(
      (line) =>
        labelMatch(line, labels, numbered) &&
        distance(object.bounds, line.bounds) <= maxDistance,
    )
    .map((line) => ({ line, distance: distance(object.bounds, line.bounds) }))
    .sort((a, b) => a.distance - b.distance);
  if (
    !candidates.length ||
    (candidates[1] &&
      Math.abs(candidates[1].distance - candidates[0].distance) <= 2)
  )
    return;
  const best = candidates[0].line;
  // One label cannot silently serve two adjacent objects.
  const rivals = page.objects.filter(
    (other) =>
      other !== object &&
      distance(other.bounds, best.bounds) <= candidates[0].distance + 2,
  );
  return rivals.length ? undefined : best;
}
function selected(facts: PdfFacts, scope: PdfRuleDefinition["scope"]) {
  let start: { page: number; top: number } | undefined;
  let end: { page: number; top: number } | undefined;
  if (scope?.section) {
    const section = scope.section;
    for (const page of facts.pages)
      for (const line of [...page.lines].sort(
        (a, b) => a.bounds.top - b.bounds.top,
      )) {
        const heading = normalizeHeading(line.text);
        if (
          !start &&
          section.startHeadings.some((h) => normalizeHeading(h) === heading)
        )
          start = { page: page.page, top: line.bounds.top };
        else if (
          start &&
          !end &&
          section.endHeadings?.some((h) => normalizeHeading(h) === heading)
        )
          end = { page: page.page, top: line.bounds.top };
      }
    if (!start || (section.endHeadings && !end)) return [];
  }
  return (
    facts.pages
      .filter(
        (p) =>
          p.page >= Math.max(scope?.pages?.from ?? 1, start?.page ?? 1) &&
          p.page <=
            Math.min(scope?.pages?.to ?? Infinity, end?.page ?? Infinity),
      )
      .map((page) => {
        const region = scope?.region;
        const bounds = region
          ? {
              left: region.left * page.width,
              right: region.right * page.width,
              top: region.top * page.height,
              bottom: region.bottom * page.height,
            }
          : undefined;
        const inSection = (box: Bounds) =>
          (!start || page.page !== start.page || box.top >= start.top) &&
          (!end || page.page !== end.page || box.bottom < end.top);
        return {
          ...page,
          objects: page.objects.filter(
            (object) =>
              inSection(object.bounds) &&
              (!bounds || inside(object.bounds, bounds)),
          ),
          lines: page.lines.filter(
            (line) =>
              inSection(line.bounds) &&
              (!bounds || inside(line.bounds, bounds)) &&
              (!scope?.fontSizePt ||
                line.fontSizes.every(
                  (size) =>
                    Math.abs(size - scope.fontSizePt!.value) <=
                    (scope.fontSizePt!.tolerance ?? 0.5),
                )) &&
              (!scope?.excludeObjectText ||
                !page.objects.some((object) =>
                  overlap(line.bounds, object.bounds),
                )),
          ),
        };
      })
      // An empty prefix before the bibliography is outside the body section.
      // Preserve empty interior pages so missing evidence remains indeterminate.
      .filter(
        (page) =>
          page.page !== end?.page ||
          page.lines.length > 0 ||
          page.objects.length > 0,
      )
  );
}
function evaluate<K extends keyof typeof schemas>(
  engine: K,
  input: unknown,
  facts: PdfFacts,
  scope: PdfRuleDefinition["scope"],
): PdfCheckResult {
  // Parsing at dispatch keeps malformed/new faculty profiles from silently passing.
  const parsed = schemas[engine].safeParse(input);
  if (!parsed.success)
    return unknown("Neplatné parametry PDF pravidla.", {
      issues: parsed.error.issues.map((i) => ({
        path: i.path,
        message: i.message,
      })),
    });
  const pages = selected(facts, scope);
  if (engine !== "file_size" && !pages.length)
    return unknown("Nebylo možné určit zvolený rozsah dokumentu.");
  const lines = pages
    .filter((p) => p.geometrySupported)
    .flatMap((p) => p.lines.map((line) => ({ ...line, page: p.page })));
  const unsupported = pages
    .filter((p) => !p.geometrySupported)
    .map((p) => ({
      page: p.page,
      reason: "Rotovaný text nebo stránka: geometrie není podporována.",
    }));
  switch (engine) {
    case "page_numbering_start": {
      const p = schemas.page_numbering_start.parse(input);
      const included = new Set(pages.map((page) => page.page));
      return checkPageNumberingStart(
        facts.legacyPages.filter((page) => included.has(page.page)),
        p.expected,
        p.startHeadings,
      );
    }
    case "file_size": {
      const p = schemas.file_size.parse(input);
      return verdict(
        facts.sizeBytes > p.maxMiB * 1024 ** 2
          ? [{ actualMiB: facts.sizeBytes / 1024 ** 2, maxMiB: p.maxMiB }]
          : [],
      );
    }
    case "page_size": {
      const p = schemas.page_size.parse(input);
      return verdict(
        pages
          .filter(
            (page) =>
              !p.sizesMm.some(
                (size) =>
                  (Math.abs(ptToMm(page.width) - size.width) <= p.toleranceMm &&
                    Math.abs(ptToMm(page.height) - size.height) <=
                      p.toleranceMm) ||
                  (p.allowRotation &&
                    Math.abs(ptToMm(page.width) - size.height) <=
                      p.toleranceMm &&
                    Math.abs(ptToMm(page.height) - size.width) <=
                      p.toleranceMm),
              ),
          )
          .map((page) => ({
            page: page.page,
            widthMm: ptToMm(page.width),
            heightMm: ptToMm(page.height),
          })),
      );
    }
    case "margins": {
      const p = schemas.margins.parse(input),
        violations: unknown[] = [],
        missing: unknown[] = [...unsupported],
        measurements: unknown[] = [];
      for (const page of pages.filter((p) => p.geometrySupported)) {
        if (!page.lines.length) {
          missing.push({
            page: page.page,
            reason: "Chybí text v požadovaném rozsahu.",
          });
          continue;
        }
        const box = {
          left: Math.min(...page.lines.map((l) => l.bounds.left)),
          right: Math.max(...page.lines.map((l) => l.bounds.right)),
          top: Math.min(...page.lines.map((l) => l.bounds.top)),
          bottom: Math.max(...page.lines.map((l) => l.bounds.bottom)),
        };
        const value = ptToMm(
          p.side === "right"
            ? page.width - box.right
            : p.side === "bottom"
              ? page.height - box.bottom
              : box[p.side],
        );
        const evidence = {
          page: page.page,
          side: p.side,
          detectedMm: value,
          expectedMm: p.valueMm,
        };
        measurements.push(evidence);
        if (
          p.relation === "minimum"
            ? value < p.valueMm - p.toleranceMm
            : Math.abs(value - p.valueMm) > p.toleranceMm
        )
          violations.push(evidence);
      }
      return verdict(violations, missing, {
        measurements,
        method: "text_bounds_in_scope",
      });
    }
    case "font_size": {
      const p = schemas.font_size.parse(input);
      const samples = lines.flatMap((line) =>
        line.fontSizes.map((size, index) => ({
          size,
          weight: line.fontWeights?.[index] ?? 1,
        })),
      );
      if (!samples.length)
        return unknown("Chybí velikosti písma ve zvoleném rozsahu.");
      const counts = new Map<number, number>();
      for (const { size, weight } of samples) {
        const rounded = Math.round(size * 10) / 10;
        counts.set(rounded, (counts.get(rounded) ?? 0) + weight);
      }
      const ranked = [...counts].sort((a, b) => b[1] - a[1]);
      if (p.mode === "dominant" && ranked[1]?.[1] === ranked[0][1])
        return unknown("Převládající velikost písma není jednoznačná.", {
          sizes: Object.fromEntries(counts),
        });
      const measured =
        p.mode === "dominant"
          ? [ranked[0][0]]
          : samples.map((sample) => sample.size);
      return verdict(
        measured
          .filter((v) => Math.abs(v - p.valuePt) > p.tolerancePt)
          .map((detectedPt) => ({ detectedPt, expectedPt: p.valuePt })),
        unsupported,
        {
          method: p.mode,
          samples: samples.length,
          characterCounts: Object.fromEntries(counts),
        },
      );
    }
    case "font_family": {
      const p = schemas.font_family.parse(input);
      const counts = new Map<string, number>();
      let unknownWeight = 0;
      for (const line of lines)
        for (const [index, font] of line.fontFamilies.entries()) {
          const weight = line.fontWeights?.[index] ?? 1;
          if (!font || font.includes("CIDFont")) {
            unknownWeight += weight;
            continue;
          }
          const normalized = normalizeFont(font);
          counts.set(normalized, (counts.get(normalized) ?? 0) + weight);
        }
      if (!counts.size) return unknown("Nebylo možné zjistit názvy písem.");
      const ranked = [...counts].sort((a, b) => b[1] - a[1]);
      const details = {
        method: p.mode,
        fonts: Object.fromEntries(counts),
        unknownWeight,
      };
      // Unknown fragments could change the winner; do not report a definite violation or pass then.
      if (
        p.mode === "dominant" &&
        ranked[0][1] <= (ranked[1]?.[1] ?? 0) + unknownWeight
      )
        return unknown("Převládající písmo není jednoznačné.", details);
      const measured =
        p.mode === "dominant" ? [ranked[0][0]] : [...counts.keys()];
      const missing: unknown[] = [...unsupported];
      if (p.mode === "all" && unknownWeight > 0)
        missing.push({ reason: "Část metadat písem není dostupná." });
      return verdict(
        measured
          .filter((font) => !p.allowed.map(normalizeFont).includes(font))
          .map((font) => ({ font, allowed: p.allowed })),
        missing,
        details,
      );
    }
    case "line_spacing": {
      const p = schemas.line_spacing.parse(input),
        samples: number[] = [];
      for (const page of pages.filter((p) => p.geometrySupported)) {
        const sorted = [...page.lines].sort(
          (a, b) => a.bounds.top - b.bounds.top,
        );
        for (let i = 1; i < sorted.length; i++) {
          const a = sorted[i - 1],
            b = sorted[i],
            font = dominant(a.fontSizes);
          if (
            !font ||
            Math.abs(a.bounds.left - b.bounds.left) > 5 ||
            Math.abs(font - (dominant(b.fontSizes) ?? 0)) > 0.5
          )
            continue;
          const ratio =
            (b.bounds.bottom - a.bounds.bottom) / (font * p.baselineFactor);
          if (ratio > 0.8 && ratio < 3) samples.push(ratio);
        }
      }
      if (samples.length < p.minSamples)
        return unknown("Nedostatek srovnatelných řádků pro měření řádkování.", {
          samples: samples.length,
        });
      const detected = dominant(samples)!;
      return verdict(
        Math.abs(detected - p.ratio) > p.tolerance
          ? [{ detected, expected: p.ratio }]
          : [],
        unsupported,
        {
          method: "dominant_baseline_ratio",
          samples: samples.length,
          baselineFactor: p.baselineFactor,
        },
      );
    }
    case "cell_alignment": {
      const p = schemas.cell_alignment.parse(input),
        violations: unknown[] = [],
        missing: unknown[] = [...unsupported];
      let count = 0;
      for (const page of pages.filter((p) => p.geometrySupported))
        for (const table of page.objects.filter((o) => o.kind === "table")) {
          if (!table.cells) {
            missing.push({ objectId: table.id });
            continue;
          }
          for (const [rowIndex, row] of table.cells.entries()) {
            if (rowIndex < p.skipRows) continue;
            for (const [column, cell] of row.entries()) {
              if (!cell) continue;
              const spans = (
                facts.legacyPages.find((p) => p.page === page.page)
                  ?.textItems ?? []
              ).filter((i) =>
                inside(
                  {
                    left: i.x,
                    right: i.x + i.width,
                    top: page.height - i.y - i.height,
                    bottom: page.height - i.y,
                  },
                  cell,
                ),
              );
              if (!spans.length) continue;
              const textLines: (typeof spans)[] = [];
              for (const span of spans) {
                const row = textLines.find(
                  (items) => Math.abs(items[0].y - span.y) <= 2,
                );
                if (row) row.push(span);
                else textLines.push([span]);
              }
              count++;
              for (const [lineIndex, items] of textLines.entries()) {
                const left = Math.min(...items.map((i) => i.x));
                const right = Math.max(...items.map((i) => i.x + i.width));
                const offsets = {
                  left: left - cell.left,
                  center: (left + right - cell.left - cell.right) / 2,
                  right: cell.right - right,
                };
                const alignment = column === 0 ? p.firstColumn : p.otherColumns;
                const evidence = {
                  objectId: table.id,
                  page: page.page,
                  row: rowIndex + 1,
                  column: column + 1,
                  line: lineIndex + 1,
                  alignment,
                  offsetPt: offsets[alignment],
                };
                if (Math.abs(offsets[alignment]) > p.tolerancePt)
                  violations.push(evidence);
                else if (
                  Object.values(offsets).filter(
                    (v) => Math.abs(v) <= p.tolerancePt,
                  ).length > 1
                )
                  missing.push(evidence);
              }
            }
          }
        }
      if (!count)
        return unknown("Nebyly rozpoznány buňky s měřitelným textem.");
      const result = verdict(violations, missing, {
        evaluatedCells: count,
        coverage: "detected_tables_only",
        tableDetection: facts.tableDetection,
      });
      if (result.valid === true)
        result.message =
          "OK pro rozpoznané buňky tabulek (úplnost detekce není zaručena).";
      return result;
    }
    default: {
      const p = parsed.data as z.infer<typeof schemas.object_same_page> & {
        alignment?: "left" | "center" | "right";
        tolerancePt?: number;
        container?: { leftMm: number; rightMm: number };
        position?: "above" | "below" | "either";
        reduction?: { min: number; max: number };
      };
      const violations: unknown[] = [],
        missing: unknown[] = [...unsupported];
      let evaluated = 0;
      let verified = 0;
      const kinds = p.objectKinds;
      if (kinds.some((k) => k === "graph" || k === "equation"))
        missing.push({
          reason:
            "Samostatné vektorové grafy a rovnice nejsou spolehlivě rozpoznávány.",
        });
      if (kinds.includes("table") && facts.tableDetection !== "partial")
        missing.push({ reason: "Detekce tabulek není dostupná." });
      const fontSize =
        engine === "caption_font_size"
          ? dominant(
              lines
                .filter(
                  (line) =>
                    !labelMatch(line, p.labels, true) &&
                    !pages
                      .find((page) => page.page === line.page)
                      ?.objects.some((object) =>
                        overlap(line.bounds, object.bounds),
                      ),
                )
                .flatMap((line) => line.fontSizes),
            )
          : undefined;
      for (const page of pages.filter((p) => p.geometrySupported))
        for (const object of page.objects.filter((o) =>
          kinds.includes(o.kind),
        )) {
          const region = scope?.region;
          if (
            region &&
            !inside(object.bounds, {
              left: region.left * page.width,
              right: region.right * page.width,
              top: region.top * page.height,
              bottom: region.bottom * page.height,
            })
          )
            continue;
          evaluated++;
          const evidence = {
            objectId: object.id,
            kind: object.kind,
            page: page.page,
          };
          if (engine === "object_alignment") {
            const container = {
              left: mmToPt(p.container?.leftMm ?? 0),
              right: page.width - mmToPt(p.container?.rightMm ?? 0),
            };
            if (container.right <= container.left) {
              missing.push(evidence);
              continue;
            }
            const offset =
              p.alignment === "left"
                ? object.bounds.left - container.left
                : p.alignment === "right"
                  ? container.right - object.bounds.right
                  : (object.bounds.left +
                      object.bounds.right -
                      container.left -
                      container.right) /
                    2;
            verified++;
            if (Math.abs(offset) > p.tolerancePt!)
              violations.push({ ...evidence, offsetPt: offset });
            continue;
          }
          const caption = associate(
            page,
            object,
            p.labels,
            p.maxDistancePt,
            true,
          );
          if (!caption) {
            missing.push({
              ...evidence,
              reason: "Popisek nelze jednoznačně přiřadit.",
            });
            continue;
          }
          if (engine === "caption_font_size") {
            if (!fontSize) {
              missing.push(evidence);
              continue;
            }
            verified++;
            const invalid = caption.fontSizes.some(
              (size) =>
                fontSize - size < p.reduction!.min - p.tolerancePt! ||
                fontSize - size > p.reduction!.max + p.tolerancePt!,
            );
            if (invalid)
              violations.push({
                ...evidence,
                mainFontSizePt: fontSize,
                captionFontSizesPt: caption.fontSizes,
              });
            continue;
          }
          const label =
            engine === "caption_position"
              ? caption
              : (associate(
                  page,
                  object,
                  p.sourceLabels,
                  p.maxDistancePt,
                  false,
                ) ?? inlineSource(page, caption, p.inlineSourcePhrases));
          if (!label) {
            missing.push({
              ...evidence,
              reason: "Zdroj nelze jednoznačně přiřadit na stejné stránce.",
            });
            continue;
          }
          if (p.position && p.position !== "either") {
            const actual = labelPosition(object.bounds, label.bounds);
            if (!actual) {
              missing.push({
                ...evidence,
                reason: "Polohu popisku nebo zdroje nelze jednoznačně určit.",
              });
              continue;
            }
            if (actual !== p.position)
              violations.push({ ...evidence, actual, expected: p.position });
          }
          verified++;
        }
      if (!evaluated)
        return unknown(
          "Ve zvoleném rozsahu nebyly rozpoznány požadované objekty.",
          {
            coverage: "detected_objects_only",
            tableDetection: facts.tableDetection,
          },
        );
      const result = verdict(violations, missing, {
        evaluatedObjects: evaluated,
        verifiedObjects: verified,
        coverage: "detected_objects_only",
        tableDetection: facts.tableDetection,
      });
      if (result.valid === true)
        result.message =
          "OK pro rozpoznané objekty (úplnost detekce není zaručena).";
      else if (result.valid === undefined && verified > 0)
        result.message = `Ověřeno bez porušení: ${verified} z ${evaluated} rozpoznaných objektů. ${result.message}`;
      return result;
    }
  }
}

export function runPdfRules(
  facts: PdfFacts,
  rules: readonly PdfRuleDefinition[],
): PdfRuleResult[] {
  const counts = new Map<string, number>();
  for (const rule of rules) counts.set(rule.id, (counts.get(rule.id) ?? 0) + 1);
  return rules.map((rule) => {
    let result: PdfCheckResult;
    try {
      if (!rule.id || counts.get(rule.id)! > 1)
        result = unknown("Chybějící nebo duplicitní ID PDF pravidla.");
      else if (!Object.hasOwn(schemas, rule.engine))
        result = unknown(`Nepodporovaný PDF engine: ${rule.engine}.`);
      else {
        const scope = scopeSchema.safeParse(rule.scope ?? {});
        result = scope.success
          ? evaluate(
              rule.engine as keyof typeof schemas,
              rule.parameters,
              facts,
              scope.data,
            )
          : unknown("Neplatný rozsah PDF pravidla.");
      }
    } catch {
      result = unknown("PDF pravidlo se nepodařilo spolehlivě vyhodnotit.");
    }
    return {
      ...result,
      ruleId: rule.id,
      engine: rule.engine,
      description: rule.description,
      severity: rule.severity,
      source: rule.source,
      legacyKey: rule.legacyKey,
      status:
        result.valid === true
          ? "passed"
          : result.valid === false
            ? "violated"
            : "indeterminate",
    };
  });
}
