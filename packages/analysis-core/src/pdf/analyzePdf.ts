import type {
  CheckResult,
  DocumentRules,
  PageData,
  PdfRuleDefinition,
} from "../types.js";
import { getPdfFacts } from "./facts.js";
import { runPdfRules } from "./ruleEngine.js";
import { checkChapterStartsNewPage } from "./checkChapterStartsNewPage.js";
import { checkMarginLeft } from "./checkMarginLeft.js";
import { checkFont } from "./checkFont.js";
import { checkLineSpacing } from "./checkLineSpacing.js";
import { checkFileSize } from "./checkFileSize.js";
import { checkFontSize } from "./checkFontSize.js";
import { checkPageSize } from "./checkPageSize.js";
import { checkMainTextLength } from "./checkMainTextLength.js";
import { checkAbstractLength } from "./checkAbstractLength.js";
import { checkTableCaptionSize } from "./checkTableCaptionSize.js";
import { checkPageNumberingStart } from "./checkPageNumberingStart.js";

const getMainFontSize = (pages: PageData[]): number | undefined => {
  const fontSizes = pages
    .flatMap((page) => page.textItems)
    .map((item) => item.fontSize)
    .filter((size) => size > 5 && size < 30);

  if (fontSizes.length === 0) {
    return undefined;
  }

  const groups = new Map<number, number>();

  for (const size of fontSizes) {
    const normalized = Math.round(size * 100) / 100;

    groups.set(normalized, (groups.get(normalized) ?? 0) + 1);
  }

  return [...groups.entries()].sort((a, b) => b[1] - a[1])[0][0];
};

export const analyzePdf = async (
  file: File,
  documentRules: DocumentRules | undefined,
  pdfRules?: readonly PdfRuleDefinition[],
): Promise<CheckResult["pdf"]> => {
  const facts = await getPdfFacts(file, { tables: true });
  const pages = facts.legacyPages;

  const mainFontSize = getMainFontSize(pages);

  const result: CheckResult["pdf"] = documentRules
    ? {
        pageSize: checkPageSize(pages, documentRules.pageSize),
        marginLeftMm: checkMarginLeft(
          pages,
          documentRules.marginLeftMm,
          documentRules.fontSize,
        ),
        fontFamily: checkFont(pages, documentRules.fontFamily),
        fontSize: checkFontSize(mainFontSize, documentRules.fontSize),
        lineSpacing: checkLineSpacing(
          pages,
          documentRules.lineSpacing,
          mainFontSize,
        ),
        maxFileSizeInMb: checkFileSize(file, documentRules.maxFileSizeInMb),
      }
    : {};

  if (documentRules?.chapterStartsNewPage) {
    result.chapterStartsNewPage = checkChapterStartsNewPage(pages);
  }

  if (documentRules?.mainTextMinPages !== undefined) {
    result.mainTextMinPages = checkMainTextLength(
      pages,
      documentRules.mainTextMinPages,
    );
  }

  if (documentRules?.abstractMaxLines !== undefined) {
    result.abstractMaxLines = checkAbstractLength(
      pages,
      documentRules.abstractMaxLines,
    );
  }

  if (documentRules?.tableCaptionFontSizeReduction !== undefined) {
    result.tableCaptionFontSizeReduction = checkTableCaptionSize(
      pages,
      mainFontSize,
      documentRules.tableCaptionFontSizeReduction,
    );
  }

  if (documentRules?.pageNumberingStart !== undefined) {
    result.pageNumberingStart = checkPageNumberingStart(
      pages,
      documentRules.pageNumberingStart,
    );
  }

  if (pdfRules) {
    result.checks = runPdfRules(facts, pdfRules);
    for (const check of result.checks) {
      if (check.legacyKey) result[check.legacyKey] = check;
    }
  }

  return result;
};
