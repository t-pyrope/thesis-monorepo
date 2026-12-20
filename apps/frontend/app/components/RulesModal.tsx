import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { ExpandMore, DownloadOutlined } from "@mui/icons-material";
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
};

const categoryMap = new Map(
  definitionsDocument.categories.map((category) => [
    category.id,
    category.name,
  ]),
);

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

const RuleGroups = ({ rules }: { rules: GuidelineRule[] }) => {
  const severities = [...new Set(rules.map((rule) => rule.severity))].sort(
    (a, b) => (a === "error" ? -1 : b === "error" ? 1 : a.localeCompare(b)),
  );
  return (
    <Stack spacing={2}>
      {severities.map((severity) => (
        <Box key={severity}>
          <Chip
            label={severityLabel(severity)}
            color={
              severity === "error"
                ? "error"
                : severity === "recommendation"
                  ? "info"
                  : "default"
            }
            size="small"
            sx={{ mb: 1.5 }}
          />
          <Stack component="ul" spacing={1} sx={{ m: 0, pl: 2.5 }}>
            {rules
              .filter((rule) => rule.severity === severity)
              .map((rule, index) => (
                <Typography
                  component="li"
                  variant="body2"
                  key={`${index}-${rule.description}`}
                >
                  {rule.description}
                </Typography>
              ))}
          </Stack>
        </Box>
      ))}
    </Stack>
  );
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
        slotProps={{
          paper: { sx: { overflow: "hidden" } },
        }}
      >
        {selectedDocument && (
          <>
            <DialogTitle
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 2,
                flexWrap: "wrap",
                overflowWrap: "anywhere",
                justifyContent: "space-between",
              }}
            >
              <Box sx={{ minWidth: 0 }}>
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
                  download="czu-pef-bakalarka.pdf"
                  startIcon={<DownloadOutlined />}
                  sx={{ flexShrink: 0 }}
                >
                  Stáhnout PDF
                </Button>
              )}
            </DialogTitle>

            <DialogContent
              dividers
              sx={{
                overflowX: "hidden",
                overflowY: "auto",
                scrollbarWidth: "none",
                "&::-webkit-scrollbar": { display: "none" },
                overflowWrap: "anywhere",
                "& .MuiStack-root, & .MuiPaper-root": { minWidth: 0 },
              }}
            >
              <Stack spacing={1}>
                <Accordion defaultExpanded disableGutters>
                  <AccordionSummary expandIcon={<ExpandMore />}>
                    <Typography sx={{ fontWeight: 600 }}>
                      Kontroly vlastností PDF
                    </Typography>
                  </AccordionSummary>
                  <AccordionDetails>
                    <RuleGroups rules={selectedDocument.pdfRules ?? []} />
                  </AccordionDetails>
                </Accordion>
                <Accordion disableGutters>
                  <AccordionSummary expandIcon={<ExpandMore />}>
                    <Typography sx={{ fontWeight: 600 }}>
                      Textové kontroly AI
                    </Typography>
                  </AccordionSummary>
                  <AccordionDetails>
                    <Stack spacing={2}>
                      {Object.entries(rulesByCategory ?? {}).map(
                        ([category, rules]) => (
                          <Box key={category}>
                            <Stack
                              direction="row"
                              spacing={1}
                              sx={{ alignItems: "center", mb: 1 }}
                            >
                              <Typography sx={{ fontWeight: 700 }}>
                                {categoryMap.get(category) ??
                                  formatLabel(category)}
                              </Typography>
                              <Chip label={rules.length} size="small" />
                            </Stack>
                            <RuleGroups rules={rules} />
                          </Box>
                        ),
                      )}
                    </Stack>
                  </AccordionDetails>
                </Accordion>
                {!!selectedDocument.unsupportedRules?.length && (
                  <Accordion disableGutters>
                    <AccordionSummary expandIcon={<ExpandMore />}>
                      <Typography sx={{ fontWeight: 600 }}>
                        Neověřované požadavky
                      </Typography>
                    </AccordionSummary>
                    <AccordionDetails>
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
                    </AccordionDetails>
                  </Accordion>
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
