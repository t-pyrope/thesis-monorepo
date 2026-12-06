import type { PageData, PdfCheckResult } from "../types.js";
import { getTextLines, isBodyHeading, normalizeHeading } from "./textLayout.js";

export const checkMainTextLength = (
  pages: PageData[],
  minPages: number,
): PdfCheckResult => {
  const lines = pages.flatMap((page) =>
    getTextLines(page).map((line) => ({ ...line, page: page.page })),
  );

  const start = lines.findIndex((line) => isBodyHeading(line.text, "uvod"));
  const conclusion = lines.findIndex(
    (line, i) => i > start && isBodyHeading(line.text, "zaver"),
  );

  if (start < 0 || conclusion < 0) {
    return {
      valid: undefined,
      message: "Nebylo možné určit začátek Úvodu a Závěru.",
    };
  }

  const end = lines.findIndex(
    (line, i) =>
      i > conclusion &&
      /^(?:seznam (?:(?:pouzitych|pouzite) )?(?:zdroju|literatury)|literatura|bibliografie)$/.test(
        normalizeHeading(line.text),
      ),
  );

  if (end < 0) {
    return {
      valid: undefined,
      message: "Nebylo možné určit konec hlavní textové části.",
    };
  }

  // Count through the last content line before the bibliography, including a shared page.
  const content = lines
    .slice(conclusion, end)
    .filter((line) => !/^\d+$/.test(line.text));
  const endPage = content.at(-1)!.page;
  const detected = endPage - lines[start].page + 1;

  return {
    valid: detected >= minPages,
    message:
      detected >= minPages
        ? "OK"
        : `Hlavní text obsahuje pouze ${detected} stran (minimum ${minPages}).`,
    details: {
      startPage: lines[start].page,
      endPage,
      detected,
      expected: minPages,
    },
  };
};
