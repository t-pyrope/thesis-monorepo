import type { PageData, PdfCheckResult } from "../types.js";
import { getTextLines, isPageNumber, normalizeHeading } from "./textLayout.js";

export const checkAbstractLength = (
  pages: PageData[],
  maxLines: number,
): PdfCheckResult => {
  const lines = pages.flatMap((page) =>
    getTextLines(page)
      .filter((line) => !isPageNumber(page, line))
      .map((line) => ({ ...line, page: page.page })),
  );

  const abstracts: { language: string; page: number; lines: number }[] = [];
  const missing: string[] = [];

  for (const [language, heading, stop] of [
    ["cs", /^(abstrakt|souhrn)$/, /^klicova slova\b/],
    ["en", /^(abstract|summary)$/, /^key\s*words\b/],
  ] as const) {
    const start = lines.findIndex((line) =>
      heading.test(normalizeHeading(line.text)),
    );
    if (start < 0) {
      missing.push(language);
      continue;
    }
    const end = lines.findIndex(
      (line, i) => i > start && stop.test(normalizeHeading(line.text)),
    );
    // Do not count the rest of the document if a boundary cannot be identified.
    if (end < 0 || lines[end].page - lines[start].page > 1) {
      missing.push(language);
      continue;
    }
    abstracts.push({
      language,
      page: lines[start].page,
      lines: end - start - 1,
    });
  }

  const violations = abstracts.filter((abstract) => abstract.lines > maxLines);

  return {
    valid: violations.length ? false : missing.length ? undefined : true,
    message: violations.length
      ? `Abstrakt překračuje ${maxLines} řádků: ${violations.map((a) => `${a.language}: ${a.lines}`).join(", ")}.`
      : missing.length
        ? "Nebylo možné určit hranice obou abstraktů."
        : "OK",
    details: { abstracts, missing, maxLines },
  };
};
