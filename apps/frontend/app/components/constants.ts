import { defineProfile } from "@academic-analyzer/analysis-core/profile";
import pefBp from "@academic-analyzer/analysis-core/docs/01-czu-pef-bakalarka.json";
import fappzBp from "@academic-analyzer/analysis-core/docs/02-czu-fappz-bakalarka.json";
import fappzDp from "@academic-analyzer/analysis-core/docs/03-czu-fappz-diplomka.json";
import tfZp from "@academic-analyzer/analysis-core/docs/04-czu-tf-dp-bp.json";
import fldZp from "@academic-analyzer/analysis-core/docs/05-czu-fld-zp.json";
import ivpKp from "@academic-analyzer/analysis-core/docs/07-czu-ivp-kp.json";

export const DOCUMENTS = [
  defineProfile(pefBp),
  // fappzBp, fappzDp, tfZp, fldZp, ivpKp
];
