"use client";
import { ExpandMore } from "@mui/icons-material";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Stack,
  Typography,
} from "@mui/material";
import { useId } from "react";
import {
  CheckResult,
  DocumentRules,
  PdfCheckResult,
  SelectedDocument,
} from "@/types";

const DocumentCheckResultItem = ({
  title,
  result,
  recommendation = false,
}: {
  title: string;
  result: PdfCheckResult;
  recommendation?: boolean;
}) => {
  return (
    <Box>
      {recommendation ? "Doporučení: " : ""}
      {title}:{" "}
      <Typography
        component="span"
        sx={{
          color: result.valid
            ? "success.main"
            : result.valid === false
              ? recommendation
                ? "warning.main"
                : "error.main"
              : "warning.main",
        }}
      >
        {result.message}
      </Typography>
    </Box>
  );
};

export const ResultItem = ({
  title,
  result,
  selectedDocument,
}: {
  title: string;
  result: CheckResult;
  selectedDocument: SelectedDocument;
}) => {
  const id = useId();

  const rules: Partial<DocumentRules> = selectedDocument.documentRules ?? {};
  const pdfCheckLabels: Record<keyof DocumentRules, string> = {
    fontFamily: `Písmo (${rules.fontFamily})`,
    marginLeftMm: `Okraje stránky (kontroluje se pouze levý okraj ${rules.marginLeftMm}mm)`,
    fontSize: `Velikost písma (${rules.fontSize})`,
    lineSpacing: `Řádkování (${rules.lineSpacing})`,
    pageSize: `Rozměr stránek (${rules.pageSize})`,
    maxFileSizeInMb: `Velikost souboru (maximum ${rules.maxFileSizeInMb} MB)`,
    chapterStartsNewPage: "Všechny hlavní kapitoly začínají na nové stránce",
    mainTextMinPages: `Rozsah hlavního textu (minimum ${rules.mainTextMinPages} stran)`,
    pageNumberingStart:
      rules.pageNumberingStart === undefined
        ? "Začátek číslování stran"
        : `Začátek číslování stran (od ${rules.pageNumberingStart})`,
    abstractMaxLines: `Délka abstraktů (maximum ${rules.abstractMaxLines} řádků)`,
    tableCaptionFontSizeReduction: rules.tableCaptionFontSizeReduction
      ? `Zmenšení písma popisků tabulek (${rules.tableCaptionFontSizeReduction.min}–${rules.tableCaptionFontSizeReduction.max} body)`
      : "Zmenšení písma popisků tabulek",
  };

  return (
    <Accordion
      defaultExpanded={true}
      elevation={0}
      sx={{ border: `1px solid`, borderColor: "divider", width: "100%" }}
    >
      <AccordionSummary
        expandIcon={<ExpandMore />}
        aria-controls={`${id}-panel1-content`}
        id={`${id}-panel1-header`}
        sx={{ "& .MuiAccordionSummary-content": { maxWidth: "stretch" } }}
      >
        <Typography
          component="h2"
          variant="h3"
          sx={{ textOverflow: "ellipsis", overflow: "hidden" }}
        >
          {title}
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        <Stack spacing={3}>
          <Stack spacing={1}>
            <Typography component="h3" variant="h4">
              Vlastnosti souboru
            </Typography>

            {(Object.keys(pdfCheckLabels) as (keyof DocumentRules)[]).map(
              (key) => {
                const check = result.pdf[key];
                return check &&
                  !result.pdf.checks?.some((item) => item.legacyKey === key) ? (
                  <DocumentCheckResultItem
                    key={key}
                    title={pdfCheckLabels[key]}
                    result={check}
                  />
                ) : null;
              },
            )}

            {result.pdf.checks?.map((check) => (
              <DocumentCheckResultItem
                key={check.ruleId}
                title={check.description}
                recommendation={check.severity === "recommendation"}
                result={check}
              />
            ))}

            {!!selectedDocument.unsupportedRules?.length && (
              <Accordion elevation={0} variant="outlined">
                <AccordionSummary
                  expandIcon={<ExpandMore />}
                  aria-controls={`${id}-unsupported-content`}
                  id={`${id}-unsupported-header`}
                >
                  <Typography>
                    Neověřované požadavky (
                    {selectedDocument.unsupportedRules.length})
                  </Typography>
                </AccordionSummary>
                <AccordionDetails>
                  <Stack spacing={1}>
                    {selectedDocument.unsupportedRules.map((rule) => (
                      <Box key={rule.id}>
                        <Typography>{rule.description}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {rule.reason}
                        </Typography>
                      </Box>
                    ))}
                  </Stack>
                </AccordionDetails>
              </Accordion>
            )}

            {result.ai && (
              <>
                <Typography component="h3" variant="h4">
                  Výsledek analýzy AI
                </Typography>

                <Typography>{result.ai.summary}</Typography>

                <Stack spacing={2}>
                  {result.ai.violations.map((violation) => (
                    <Stack spacing={1} key={violation.ruleId}>
                      <Typography sx={{ fontWeight: "bold" }}>
                        {violation.description} ({violation.location})
                      </Typography>
                      <Typography>
                        {violation.explanation} ({violation.ruleId})
                      </Typography>
                    </Stack>
                  ))}
                </Stack>

                <Typography component="h4" variant="h5">
                  Impossible to determine
                </Typography>

                {result.ai.impossibleToDetermine.map((point) => (
                  <Stack key={point.ruleId}>
                    {point.reason} ({point.ruleId})
                  </Stack>
                ))}

                {result.ai.questions?.length > 0 && (
                  <Stack spacing={1}>
                    <Typography component="h4" variant="h5">
                      Otázky k obhajobě
                    </Typography>
                    <Box component="ol" sx={{ m: 0, pl: 3 }}>
                      {result.ai.questions.map((question, index) => (
                        <Typography component="li" key={index} sx={{ mb: 1 }}>
                          {question}
                        </Typography>
                      ))}
                    </Box>
                  </Stack>
                )}
              </>
            )}
          </Stack>
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
};
