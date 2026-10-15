import type { PageData } from "../types.js";

export interface TextLine {
  text: string;
  y: number;
  items: PageData["textItems"];
}

// PDF text items can split one printed line into many fragments.
export const getTextLines = (page: PageData): TextLine[] => {
  const lines: TextLine[] = [];

  for (const item of [...page.textItems].sort((a, b) => b.y - a.y)) {
    let line = lines.find((line) => Math.abs(line.y - item.y) <= 2);
    if (!line) {
      line = { text: "", y: item.y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = line.items
      .map((item) => item.text.trim())
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }

  return lines;
};

export const normalizeHeading = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/^\d+(?:\.\d+)*\.?\s+/, "")
    .trim();

export const isBodyHeading = (text: string, name: string): boolean =>
  normalizeHeading(text) === name;

export const isPageNumber = (page: PageData, line: TextLine): boolean =>
  /^\d+$/.test(line.text) &&
  (line.y < page.height * 0.1 || line.y > page.height * 0.9);
