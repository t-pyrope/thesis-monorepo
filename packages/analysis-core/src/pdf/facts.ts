import path from "node:path";
import { getDocument, OPS, Util } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFTable } from "pdfexcavator";
import type { PageData } from "../types.js";
import { resolveModule } from "../runtime/resolveModule.js";
import { extractTables } from "./extractTables.js";
import { getTextLines } from "./textLayout.js";

/** PDF points; origin at the displayed page's top left. */
export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface PdfLine {
  text: string;
  bounds: Bounds;
  fontSizes: number[];
  fontFamilies: (string | undefined)[];
  /** Character counts for each corresponding text item (not PDF fragment counts). */
  fontWeights?: number[];
}
export interface PdfObject {
  id: string;
  kind: "table" | "image";
  page: number;
  bounds: Bounds;
  cells?: (Bounds | null)[][];
}
export interface PdfPageFacts {
  page: number;
  width: number;
  height: number;
  geometrySupported: boolean;
  lines: PdfLine[];
  objects: PdfObject[];
}
export interface PdfFacts {
  sizeBytes: number;
  text: string;
  hasText: boolean;
  pages: PdfPageFacts[];
  legacyPages: PageData[];
  tableDetection: "not_requested" | "partial" | "unavailable";
}

// Reuse extraction only for the same in-memory File, never between uploaded files.
const documents = new WeakMap<File, Promise<PdfFacts>>();
const tableExtractions = new WeakMap<File, Promise<void>>();

async function extractFacts(file: File): Promise<PdfFacts> {
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    // PDF.js omits the original PostScript font name by default.
    fontExtraProperties: true,
    standardFontDataUrl: path.join(
      path.dirname(resolveModule("pdfjs-dist/package.json")),
      "standard_fonts/",
    ),
  });
  try {
    const pdf = await task.promise;
    const pages: PdfPageFacts[] = [],
      legacyPages: PageData[] = [],
      texts: string[] = [];
    let hasText = false;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const operators = await page.getOperatorList();
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const fonts = new Map<string, { name: string } | undefined>();
      const fragments: string[] = [];
      let geometrySupported =
        page.rotate === 0 && page.view[0] === 0 && page.view[1] === 0;
      const textItems: PageData["textItems"] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        fragments.push(item.str, item.hasEOL ? "\n" : " ");
        if (!item.str.trim()) continue;
        hasText = true;
        if (
          Math.abs(item.transform[1]) > 0.01 ||
          Math.abs(item.transform[2]) > 0.01
        )
          geometrySupported = false;
        if (!fonts.has(item.fontName)) {
          try {
            const font = page.commonObjs.get(item.fontName);
            fonts.set(
              item.fontName,
              font?.name ? { name: font.name } : undefined,
            );
          } catch {
            fonts.set(item.fontName, undefined);
          }
        }
        textItems.push({
          text: item.str,
          x: item.transform[4],
          y: item.transform[5],
          width: item.width,
          height: item.height,
          fontName: item.fontName,
          fontSize: Math.abs(item.transform[0]),
        });
      }
      const legacy: PageData = {
        page: number,
        width: viewport.width,
        height: viewport.height,
        textItems,
        commonObjs: { get: (name: string) => fonts.get(name) },
      };
      legacyPages.push(legacy);
      const lines = getTextLines(legacy).map((line): PdfLine => ({
        text: line.text,
        bounds: {
          left: Math.min(...line.items.map((i) => i.x)),
          right: Math.max(...line.items.map((i) => i.x + i.width)),
          top:
            viewport.height -
            Math.max(...line.items.map((i) => i.y + i.height)),
          bottom: viewport.height - Math.min(...line.items.map((i) => i.y)),
        },
        fontSizes: line.items.map((i) => i.fontSize),
        fontFamilies: line.items.map((i) => fonts.get(i.fontName)?.name),
        fontWeights: line.items.map(
          (i) => Array.from(i.text.replace(/\s/g, "")).length,
        ),
      }));
      const objects: PdfObject[] = [];
      let matrix = [1, 0, 0, 1, 0, 0];
      const stack: number[][] = [];
      const addImage = (imageMatrix: number[]) => {
        const transform = Util.transform(viewport.transform, imageMatrix);
        const points = [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ].map((point) => {
          Util.applyTransform(point, transform);
          return point;
        });
        const xs = points.map((point) => point[0]);
        const ys = points.map((point) => point[1]);
        const bounds = {
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        };
        if (
          !Object.values(bounds).every(Number.isFinite) ||
          bounds.right <= bounds.left ||
          bounds.bottom <= bounds.top
        )
          return;
        objects.push({
          id: `p${number}-image-${objects.length + 1}`,
          kind: "image",
          page: number,
          bounds,
        });
      };
      for (let i = 0; i < operators.fnArray.length; i++) {
        const op = operators.fnArray[i],
          args = operators.argsArray[i];
        if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
          stack.push([...matrix]);
          // Form XObjects have their own coordinate system and implicit save/restore.
          if (op === OPS.paintFormXObjectBegin && args?.[0])
            matrix = Util.transform(matrix, args[0]);
        } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
          matrix = stack.pop() ?? [1, 0, 0, 1, 0, 0];
        } else if (op === OPS.transform) {
          matrix = Util.transform(matrix, args);
        } else if (
          op === OPS.paintImageXObject ||
          op === OPS.paintInlineImageXObject
        ) {
          addImage(matrix);
        } else if (op === OPS.paintImageXObjectRepeat) {
          const [, scaleX, scaleY, positions] = args;
          for (let j = 0; j + 1 < positions.length; j += 2)
            addImage(
              Util.transform(matrix, [
                scaleX,
                0,
                0,
                scaleY,
                positions[j],
                positions[j + 1],
              ]),
            );
        } else if (op === OPS.paintInlineImageXObjectGroup) {
          for (const entry of args[1])
            addImage(Util.transform(matrix, entry.transform));
        }
      }
      pages.push({
        page: number,
        width: viewport.width,
        height: viewport.height,
        geometrySupported,
        lines,
        objects,
      });
      texts.push(
        `[PDF page ${number}]\n${fragments.join("").trim() || "[No extractable text on this page]"}`,
      );
      page.cleanup();
    }
    return {
      sizeBytes: file.size,
      text: texts.join("\n\n"),
      hasText,
      pages,
      legacyPages,
      tableDetection: "not_requested",
    };
  } finally {
    await task.destroy();
  }
}

export async function getPdfFacts(
  file: File,
  options: { tables?: boolean } = {},
): Promise<PdfFacts> {
  let pending = documents.get(file);
  if (!pending) {
    pending = extractFacts(file);
    documents.set(file, pending);
    pending.catch(() => documents.delete(file));
  }
  const facts = await pending;
  if (options.tables) {
    let tables = tableExtractions.get(file);
    if (!tables) {
      tables = (async () => {
        try {
          const found: PDFTable[][] = await extractTables(
            new Uint8Array(await file.arrayBuffer()),
          );
          for (const page of facts.pages) {
            if (!page.geometrySupported) continue;
            for (const table of found[page.page - 1] ?? []) {
              const [left, top, right, bottom] = table.bbox;
              if (
                ![left, top, right, bottom].every(Number.isFinite) ||
                right <= left ||
                bottom <= top
              )
                continue;
              page.objects.push({
                id: `p${page.page}-table-${page.objects.filter((o) => o.kind === "table").length + 1}`,
                kind: "table",
                page: page.page,
                bounds: { left, top, right, bottom },
                cells: table.cells.map((row) =>
                  row.map((cell) =>
                    cell
                      ? {
                          left: cell.x0,
                          top: cell.top,
                          right: cell.x1,
                          bottom: cell.bottom,
                        }
                      : null,
                  ),
                ),
              });
            }
          }
          facts.tableDetection = "partial";
        } catch {
          facts.tableDetection = "unavailable";
        }
      })();
      tableExtractions.set(file, tables);
    }
    await tables;
  }
  return facts;
}
