import { z } from "zod";

export const analysisResultSchema = z.strictObject({
  violations: z.array(
    z.strictObject({
      ruleId: z.string(),
      description: z.string(),
      location: z.string(),
      explanation: z.string(),
    }),
  ),
  impossibleToDetermine: z.array(
    z.strictObject({ ruleId: z.string(), reason: z.string() }),
  ),
  summary: z.string(),
  questions: z.array(z.string()),
});

export const analysisJsonSchema = z.toJSONSchema(analysisResultSchema);
