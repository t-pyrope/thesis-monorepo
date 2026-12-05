import { z } from "zod";
import type { SelectedDocument } from "./types.js";
import { scopeSchema } from "./pdf/ruleScope.js";

const source = z.object({
  document: z.string().min(1),
  locator: z.string().optional(),
});
const documentRules = z.object({
  pageSize: z.string(),
  marginLeftMm: z.number(),
  fontFamily: z.string(),
  fontSize: z.number(),
  lineSpacing: z.number(),
  maxFileSizeInMb: z.number(),
  chapterStartsNewPage: z.boolean().optional(),
  mainTextMinPages: z.number().optional(),
  abstractMaxLines: z.number().optional(),
  tableCaptionFontSizeReduction: z
    .object({ min: z.number(), max: z.number() })
    .optional(),
  pageNumberingStart: z.number().optional(),
});
const rule = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  severity: z.string().min(1),
  source: source.optional(),
});
const profileSchema = z
  .object({
    schema_version: z.string(),
    year: z.number().int(),
    profile_id: z.string().min(1),
    institution: z.object({
      university: z.string(),
      faculty: z.string(),
      work_type: z.string(),
      faculty_code: z.string(),
    }),
    documentRules: documentRules.optional(),
    rules: z.array(
      rule.extend({
        definition: z.string(),
        executor: z.literal("ai").optional(),
      }),
    ),
    pdfRules: z
      .array(
        rule.extend({
          engine: z.string().min(1),
          parameters: z.record(z.string(), z.unknown()),
          scope: scopeSchema.optional(),
          legacyKey: documentRules.keyof().optional(),
        }),
      )
      .optional(),
    unsupportedRules: z
      .array(
        z.object({
          id: z.string().min(1),
          description: z.string(),
          reason: z.string(),
        }),
      )
      .optional(),
  })
  .superRefine((profile, ctx) => {
    const ids = new Set<string>();
    for (const entry of [
      ...profile.rules,
      ...(profile.pdfRules ?? []),
      ...(profile.unsupportedRules ?? []),
    ]) {
      if (ids.has(entry.id))
        ctx.addIssue({
          code: "custom",
          message: `Duplicate rule ID: ${entry.id}`,
        });
      ids.add(entry.id);
    }
  });

/** Validate JSON data once, shared by browser, serverless, both APIs and worker. */
export function defineProfile(input: unknown): SelectedDocument {
  return profileSchema.parse(input);
}
