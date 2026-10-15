import type { DocumentRules, PageData, PdfCheckResult } from "../types.js";
import { getTextLines } from "./textLayout.js";

export const checkTableCaptionSize = (
  pages: PageData[],
  mainFontSize: number | undefined,
  reduction: NonNullable<DocumentRules["tableCaptionFontSizeReduction"]>,
): PdfCheckResult => {
  if (mainFontSize === undefined)
    return {
      valid: undefined,
      message: "Nebylo možné zjistit základní velikost písma.",
    };

  const captions = pages.flatMap((page) =>
    getTextLines(page)
      .filter(
        (line) =>
          /^(?:tabulka|tab\.)\s*\d+(?:[.\-]\d+)*\s*[:.\-–]?\s+\S/i.test(
            line.text,
          ) && !/\.{3,}\s*\d+\s*$/.test(line.text),
      )
      .map((line) => ({
        page: page.page,
        text: line.text,
        sizes: line.items.map((item) => item.fontSize),
      })),
  );

  if (!captions.length)
    return { valid: undefined, message: "Nebyly nalezeny titulky tabulek." };

  const violations = captions.filter((caption) =>
    caption.sizes.some((size) => {
      const difference = mainFontSize - size;
      return (
        difference < reduction.min - 0.1 || difference > reduction.max + 0.1
      );
    }),
  );

  return {
    valid: !violations.length,
    message: violations.length
      ? `${violations.length} titulků tabulek nemá požadovanou velikost písma.`
      : "OK",
    details: { mainFontSize, reduction, captions, violations },
  };
};
