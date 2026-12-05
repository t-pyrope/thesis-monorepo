import { z } from "zod";
const positive = z.number().finite().positive();
const nonnegative = z.number().finite().nonnegative();
export const scopeSchema = z
  .object({
    pages: z
      .object({
        from: z.number().int().positive().optional(),
        to: z.number().int().positive().optional(),
      })
      .strict()
      .refine((p) => !p.from || !p.to || p.from <= p.to)
      .optional(),
    region: z
      .object({
        left: z.number().min(0).max(1),
        top: z.number().min(0).max(1),
        right: z.number().min(0).max(1),
        bottom: z.number().min(0).max(1),
      })
      .strict()
      .refine((b) => b.left < b.right && b.top < b.bottom)
      .optional(),
    fontSizePt: z
      .object({ value: positive, tolerance: nonnegative.optional() })
      .strict()
      .optional(),
    excludeObjectText: z.boolean().optional(),
    section: z
      .object({
        startHeadings: z.array(z.string().min(1)).min(1),
        endHeadings: z.array(z.string().min(1)).min(1).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
