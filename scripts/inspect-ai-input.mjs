// Offline inspection through the same extraction/prompt pipeline as live analysis.
// No provider is created and no AI/network request is made.
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAnalyzeDocuments } from "../packages/analysis-core/dist/ai.js";
import { analysisJsonSchema } from "../packages/analysis-core/dist/ai/result.js";

const [pdfPath, profilePath, assignmentPath] = process.argv.slice(2);
if (!pdfPath || !profilePath) {
  console.error(
    "Usage: node scripts/inspect-ai-input.mjs document.pdf profile.json [assignment.txt]",
  );
  process.exit(1);
}

const profile = JSON.parse(await readFile(profilePath, "utf8"));
if (!Array.isArray(profile.rules))
  throw new Error("Profile must contain rules");
const assignment = assignmentPath ? await readFile(assignmentPath, "utf8") : "";
const pdf = new File([await readFile(pdfPath)], path.basename(pdfPath), {
  type: "application/pdf",
});
const directory = await mkdtemp(path.join(tmpdir(), "thesis-ai-input-"));
await createAnalyzeDocuments(() => ({
  async generate({ instructions, input }) {
    const payload = JSON.parse(input);
    await writeFile(
      path.join(directory, "extracted.txt"),
      payload.documents[0].text,
    );
    await writeFile(path.join(directory, "input.json"), input);
    await writeFile(path.join(directory, "instructions.txt"), instructions);
    await writeFile(
      path.join(directory, "schema.json"),
      JSON.stringify(analysisJsonSchema, null, 2),
    );
    return JSON.stringify({
      violations: [],
      impossibleToDetermine: [],
      summary: "Offline inspection only",
      questions: [],
    });
  },
}))([pdf], profile, assignment);

console.log(`Offline inspection saved to: ${directory}`);
console.log(
  "Open extracted.txt and compare all pages with the PDF, especially the last page and tables. No AI request was made.",
);
