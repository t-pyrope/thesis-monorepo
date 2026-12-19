import { test } from "node:test";
import assert from "node:assert/strict";
import { defineProfile } from "../src/profile.js";
import { analyzePdf } from "../src/pdf/analyzePdf.js";
import { pdfFile } from "./fixtures/pdf.mjs";
import definitions from "../src/docs/rule-definitions.json" with { type: "json" };
import fappzBp from "../src/docs/02-czu-fappz-bakalarka.json" with { type: "json" };
import fappzDp from "../src/docs/03-czu-fappz-diplomka.json" with { type: "json" };
import tf from "../src/docs/04-czu-tf-dp-bp.json" with { type: "json" };
import fld from "../src/docs/05-czu-fld-zp.json" with { type: "json" };
import ivp from "../src/docs/07-czu-ivp-kp.json" with { type: "json" };

const ids = new Set(definitions.rule_definitions.map((rule) => rule.id));
for (const raw of [fappzBp, fappzDp, tf, fld, ivp]) {
  test(
    raw.profile_id + " has valid sourced rules and executes PDF checks",
    async () => {
      const profile = defineProfile(raw);
      assert.ok(profile.rules.length);
      assert.ok(profile.pdfRules?.length);
      for (const rule of profile.rules) {
        assert.ok(ids.has(rule.definition), rule.definition);
        assert.match(rule.source?.document ?? "", /^https:\/\//);
      }
      const result = await analyzePdf(
        pdfFile(),
        profile.documentRules,
        profile.pdfRules,
      );
      assert.equal(result.checks?.length, profile.pdfRules?.length);
      for (const check of result.checks ?? []) {
        assert.doesNotMatch(
          check.message,
          /Neplatn|Nepodporovaný PDF engine|pravidlo se nepodařilo/,
        );
      }
    },
  );
}
