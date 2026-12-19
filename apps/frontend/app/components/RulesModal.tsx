import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { DownloadOutlined } from "@mui/icons-material";
import definitionsDocument from "@academic-analyzer/analysis-core/docs/rule-definitions.json";
import { DOCUMENTS } from "@/app/components/constants";
import { formatLabel } from "./utils";

type GuidelineRule = {
  description: string;
  severity: string;
};

const definitionMap = new Map(
  definitionsDocument.rule_definitions.map((definition) => [
    definition.id,
    definition,
  ]),
);

const guidelineDownloads: Record<string, string> = {
  "czu.pef.bakalarka": "/guidelines/czu-pef-bakalarka.pdf",
  "czu.fappz.bakalarka": "https://www.af.czu.cz/dl/41205?lang=cs",
  "czu.fappz.diplomka": "https://www.af.czu.cz/dl/41206?lang=cs",
  "czu.tf.zaverecna_prace": "https://www.tf.czu.cz/dl/59222?lang=cs",
  "czu.fld.zaverecna_prace": "https://www.fld.czu.cz/dl/147210?lang=cs",
};

const categoryMap = new Map(
  definitionsDocument.categories.map((category) => [
    category.id,
    category.name,
  ]),
);

const severityColor = (severity: string) => {
  switch (severity) {
    case "error":
      return "error" as const;

    case "recommendation":
      return "info" as const;

    default:
      return "default" as const;
  }
};

const severityLabel = (severity: string) => {
  switch (severity) {
    case "error":
      return "Povinné";

    case "recommendation":
      return "Doporučení";

    default:
      return formatLabel(severity);
  }
};

export const RulesModal = ({
  selectedProfileId,
}: {
  selectedProfileId: string;
}) => {
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const selectedDocument = DOCUMENTS.find(
    (document) => document.profile_id === selectedProfileId,
  );

  const rulesByCategory = selectedDocument?.rules.reduce(
    (groups, rule) => {
      const definition = definitionMap.get(rule.definition);

      if (!definition) {
        return groups;
      }

      const category = definition.category;

      (groups[category] ??= []).push(rule);

      return groups;
    },
    {} as Record<string, GuidelineRule[]>,
  );

  return (
    <>
      <Dialog
        open={isDialogOpen && Boolean(selectedDocument)}
        onClose={() => setIsDialogOpen(false)}
        fullWidth
        maxWidth="md"
        scroll="paper"
      >
        {selectedDocument && (
          <>
            <DialogTitle
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 2,
                justifyContent: "space-between",
              }}
            >
              <Box>
                <Typography
                  component="div"
                  variant="h6"
                  sx={{ fontWeight: 700 }}
                >
                  {selectedDocument.institution.faculty}
                </Typography>

                <Typography variant="body2" color="text.secondary">
                  {formatLabel(selectedDocument.institution.work_type)} ·{" "}
                  {selectedDocument.year}
                </Typography>
              </Box>
              {guidelineDownloads[selectedDocument.profile_id] && (
                <Button
                  component="a"
                  href={guidelineDownloads[selectedDocument.profile_id]}
                  download={
                    selectedDocument.profile_id === "czu.pef.bakalarka"
                      ? "czu-pef-bakalarka.pdf"
                      : undefined
                  }
                  target={
                    selectedDocument.profile_id === "czu.pef.bakalarka"
                      ? undefined
                      : "_blank"
                  }
                  rel="noreferrer"
                  startIcon={<DownloadOutlined />}
                  sx={{ flexShrink: 0 }}
                >
                  {selectedDocument.profile_id === "czu.pef.bakalarka"
                    ? "Stáhnout PDF"
                    : "Otevřít metodiku"}
                </Button>
              )}
            </DialogTitle>

            <DialogContent dividers>
              <Stack>
                <Box sx={{ p: 2 }}>
                  <Typography variant="h6" sx={{ mb: 1 }}>
                    Kontroly vlastností PDF
                  </Typography>
                  <Stack spacing={2}>
                    {selectedDocument.pdfRules?.map((rule) => (
                      <Paper key={rule.id} variant="outlined" sx={{ p: 1 }}>
                        <Chip
                          label={severityLabel(rule.severity)}
                          color={severityColor(rule.severity)}
                          size="small"
                          sx={{ mb: 1 }}
                        />
                        <Typography variant="body2">
                          {rule.description}
                        </Typography>
                      </Paper>
                    ))}
                  </Stack>
                </Box>
                <Typography variant="h6" sx={{ px: 2 }}>
                  Textové kontroly AI
                </Typography>
                {Object.entries(rulesByCategory ?? {}).map(
                  ([category, rules]) => (
                    <Box
                      key={category}
                      sx={{
                        p: 2,
                        // border: "1px solid",
                        // borderColor: "divider",
                        // borderRadius: 1,
                        "&:before": {
                          display: "none",
                        },
                        "&:not(:last-child)": {
                          // marginBottom: 1,
                        },
                      }}
                    >
                      <Stack
                        direction="row"
                        spacing={1}
                        sx={{ alignItems: "center" }}
                      >
                        <Typography sx={{ fontWeight: 700 }}>
                          {categoryMap.get(category) ?? formatLabel(category)}
                        </Typography>

                        <Chip label={rules.length} size="small" />
                      </Stack>
                      <Stack spacing={2}>
                        {rules.map((rule) => (
                          <Paper
                            key={rule.description}
                            elevation={0}
                            variant="outlined"
                            sx={{
                              p: 1,
                              gap: 1,
                              // display: "flex",
                              // flexDirection: "column",
                              // alignItems: "flex-start",
                            }}
                          >
                            <Chip
                              label={severityLabel(rule.severity)}
                              size="small"
                              color={severityColor(rule.severity)}
                              sx={{ mb: 1 }}
                            />
                            <Typography variant="body2" color="text.secondary">
                              {rule.description}
                            </Typography>
                          </Paper>
                        ))}
                      </Stack>
                    </Box>
                  ),
                )}
                {!!selectedDocument.unsupportedRules?.length && (
                  <Box sx={{ p: 2 }}>
                    <Typography variant="h6" sx={{ mb: 1 }}>
                      Neověřované požadavky
                    </Typography>
                    <Stack spacing={2}>
                      {selectedDocument.unsupportedRules.map((rule) => (
                        <Box key={rule.id}>
                          <Typography variant="body2">
                            {rule.description}
                          </Typography>
                          <Typography variant="body2" color="text.secondary">
                            {rule.reason}
                          </Typography>
                        </Box>
                      ))}
                    </Stack>
                  </Box>
                )}
              </Stack>
            </DialogContent>
          </>
        )}

        <DialogActions>
          <Button type="button" onClick={() => setIsDialogOpen(false)}>
            Zavřít
          </Button>
        </DialogActions>
      </Dialog>{" "}
      {selectedDocument && (
        <Button
          type="button"
          variant="outlined"
          onClick={() => setIsDialogOpen(true)}
          sx={{
            flexShrink: 0,
            whiteSpace: "nowrap",
          }}
        >
          Zobrazit pravidla
        </Button>
      )}
    </>
  );
};
