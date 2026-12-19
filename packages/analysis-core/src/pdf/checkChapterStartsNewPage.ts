import type { PageData, PdfCheckResult } from "../types.js";
import { getTextLines, isPageNumber, normalizeHeading } from "./textLayout.js";

// Read only top-level numbered entries, including a TOC that spans several pages.
const tocEntry = /^(\d+)\.?\s+(.+?)\s*(?:\.\s*){3,}\d+\s*$/;
const chapterHeading = /^(\d+)\.?\s+(.+)$/;
const key = (number: string, title: string) =>
  `${number} ${normalizeHeading(title)}`;

export const checkChapterStartsNewPage = (
  pages: PageData[],
): PdfCheckResult => {
  const layout = pages.map((page) => ({
    page: page.page,
    lines: getTextLines(page).filter((line) => !isPageNumber(page, line)),
  }));
  const start = layout.findIndex((page) =>
    page.lines.some((line) => normalizeHeading(line.text) === "uvod"),
  );
  if (start < 0)
    return {
      valid: undefined,
      message: "Nebylo možné určit začátek hlavní textové části.",
    };

  const entries = new Map<string, string>();
  for (const page of layout.slice(0, start)) {
    for (const line of page.lines) {
      const match = tocEntry.exec(line.text);
      if (match)
        entries.set(key(match[1], match[2]), `${match[1]} ${match[2]}`.trim());
    }
  }
  if (!entries.size)
    return {
      valid: undefined,
      message: "Nebyly jednoznačně rozpoznány hlavní kapitoly v obsahu.",
    };

  const chapters: { chapter: string; page: number; startsPage: boolean }[] = [];
  for (const page of layout.slice(start)) {
    for (const [index, line] of page.lines.entries()) {
      const match = chapterHeading.exec(line.text);
      if (!match) continue;
      const id = key(match[1], match[2]);
      if (!entries.has(id)) continue;
      // A repeated chapter title is ambiguous rather than independent evidence.
      chapters.push({ chapter: id, page: page.page, startsPage: index === 0 });
    }
  }
  const missing: string[] = [],
    violations: typeof chapters = [];
  for (const [id, label] of entries) {
    const matches = chapters.filter((chapter) => chapter.chapter === id);
    if (matches.length !== 1) missing.push(label);
    else if (!matches[0].startsPage)
      violations.push({ ...matches[0], chapter: label });
  }
  return {
    valid: violations.length ? false : missing.length ? undefined : true,
    message: violations.length
      ? `${violations.length} hlavních kapitol nezačíná na nové stránce (${violations.map((chapter) => chapter.chapter).join(", ")}).`
      : missing.length
        ? "Nebylo možné jednoznačně nalézt všechny hlavní kapitoly z obsahu."
        : "OK",
    details: { chapters, violations, missing },
  };
};
