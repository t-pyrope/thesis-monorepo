import type { PageData, PdfCheckResult } from "../types.js";
import { getTextLines, isBodyHeading, isPageNumber } from "./textLayout.js";

export const checkPageNumberingStart = (
  pages: PageData[],
  expected: number,
): PdfCheckResult => {
  const intro = pages.find((page) =>
    getTextLines(page).some((line) => isBodyHeading(line.text, "uvod")),
  );

  if (!intro)
    return {
      valid: undefined,
      message: "Nebylo možné určit začátek textové části.",
    };

  const numbers = pages.map((page) => ({
    page: page.page,
    candidates: getTextLines(page)
      .filter((line) => isPageNumber(page, line))
      .map((line) => Number(line.text)),
  }));

  const first = numbers.find((page) => page.candidates.length > 0);

  if (
    !first ||
    numbers.some(
      (page) => page.page <= intro.page && page.candidates.length > 1,
    )
  ) {
    return {
      valid: undefined,
      message: "Nebylo možné jednoznačně určit číslování stran.",
      details: { numbers },
    };
  }

  const valid = first.page === intro.page && first.candidates[0] === expected;

  return {
    valid,
    message: valid
      ? "OK"
      : `První viditelné číslo strany musí být ${expected} na začátku textové části.`,
    details: {
      expected,
      textStartPage: intro.page,
      firstNumberedPage: first.page,
      detected: first.candidates[0],
    },
  };
};
