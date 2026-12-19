import { defineProfile } from "@academic-analyzer/analysis-core/profile";
import pefBp from "@academic-analyzer/analysis-core/docs/01-czu-pef-bakalarka.json";

import fappzBp from "@academic-analyzer/analysis-core/docs/02-czu-fappz-bakalarka.json";
import fappzDp from "@academic-analyzer/analysis-core/docs/03-czu-fappz-diplomka.json";
import tf from "@academic-analyzer/analysis-core/docs/04-czu-tf-dp-bp.json";
import fld from "@academic-analyzer/analysis-core/docs/05-czu-fld-zp.json";

// IVP: public 2022 guide verified; the previously referenced 2024 edition remains unverified.
export const DOCUMENTS = [
  defineProfile(pefBp),
  defineProfile(fappzBp),
  defineProfile(fappzDp),
  defineProfile(tf),
  defineProfile(fld),
];
