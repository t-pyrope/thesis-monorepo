"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";
import {
  Box,
  Alert,
  Button,
  CircularProgress,
  Modal,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useForm } from "react-hook-form";
import { ReferenceSelect } from "@/app/components/ReferenceSelect";
import pefBp from "@academic-analyzer/analysis-core/docs/01-czu-pef-bakalarka.json";
import { FormValues } from "@/types";
import {
  LOCAL_STORAGE_DOCUMENT_ID_KEY,
  LOCAL_STORAGE_RESULTS_KEY,
} from "@/app/constants";
import { useRouter } from "next/navigation";
import { setStateFromLocalStorage } from "@/app/utils";
import { MAX_ASSIGNMENT_LENGTH } from "@/lib/constants";

import { pollAnalysis, AnalysisHttpError } from "@/lib/backend/poll-analysis";

import { browserRequest } from "@/lib/backend/browser";
import {
  readMeasuredResponse,
  emitClientMeasurement,
} from "../public/measurements/client.js";

const MAX_DOCUMENTS = 30;
const ACCEPTED_DOCUMENT_TYPES =
  ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export default function MainForm() {
  const [analysisStatus, setAnalysisStatus] = useState<string | null>(null);
  const [isNavigatingToResults, setIsNavigatingToResults] = useState(false);
  const analysisController = useRef<AbortController | null>(null);
  useEffect(() => () => analysisController.current?.abort(), []);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const {
    register,
    setValue,
    watch,
    handleSubmit,
    formState: { isSubmitting, errors },
  } = useForm<FormValues>({
    defaultValues: {
      rules: pefBp.profile_id,
      documents: [],
      assignment: "",
    },
  });
  const router = useRouter();

  const documents = watch("documents");
  const assignment = watch("assignment");
  const selectedProfileId = watch("rules");

  useEffect(() => {
    const results = setStateFromLocalStorage(LOCAL_STORAGE_RESULTS_KEY);
    const documentId = setStateFromLocalStorage(LOCAL_STORAGE_DOCUMENT_ID_KEY);

    if (results && documentId) {
      router.replace("/results");
    }
  }, [router]);

  const saveAndOpenResults = (results: unknown, profileId: string) => {
    if (
      !results ||
      typeof results !== "object" ||
      Array.isArray(results) ||
      !Object.keys(results).length ||
      !Object.values(results).every(
        (value) =>
          value && typeof value === "object" && "pdf" in value && "ai" in value,
      )
    )
      throw new Error("Invalid analysis response");
    localStorage.setItem(LOCAL_STORAGE_RESULTS_KEY, JSON.stringify(results));
    localStorage.setItem(
      LOCAL_STORAGE_DOCUMENT_ID_KEY,
      JSON.stringify(profileId),
    );
    console.info(
      JSON.stringify({
        event: "analysis.client.saved",
        documents: Object.keys(results).length,
      }),
    );
    setIsNavigatingToResults(true);
    router.push("/results");
  };

  const addDocuments = (event: ChangeEvent<HTMLInputElement>) => {
    const selectedDocuments = Array.from(event.target.files ?? []);
    const remainingSlots = MAX_DOCUMENTS - documents.length;

    setValue(
      "documents",
      [...documents, ...selectedDocuments.slice(0, remainingSlots)],
      {
        shouldDirty: true,
      },
    );

    event.target.value = "";
  };

  const removeDocument = (indexToRemove: number) => {
    setValue(
      "documents",
      documents.filter((_, index) => index !== indexToRemove),
      { shouldDirty: true },
    );
  };

  const onSubmit = async (form: FormValues) => {
    setSubmitError(null);
    setAnalysisStatus(null);
    analysisController.current?.abort();
    const controller = new AbortController();
    analysisController.current = controller;
    if (form.documents.length === 0 || !form.rules) {
      return;
    }

    const body = new FormData();

    body.append("rules", form.rules);
    body.append("assignment", form.assignment);

    form.documents.forEach((file) => {
      body.append("documents", file);
    });

    try {
      const { response, text } = await readMeasuredResponse(
        () =>
          browserRequest("/analyze", {
            method: "POST",
            body,
            signal: controller.signal,
          }),
        { mode: process.env.NEXT_PUBLIC_BACKEND_MODE },
        emitClientMeasurement,
      );

      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        setSubmitError(
          `Analýza selhala (HTTP ${response.status}). Zkuste to prosím znovu.`,
        );
        return;
      }
      let resBody = JSON.parse(text);
      // Only event-driven responds with 202; synchronous modes keep their path.
      if (response.status === 202) {
        if (typeof resBody.jobId !== "string")
          throw new Error("Missing job ID");
        setAnalysisStatus("queued");
        resBody = await pollAnalysis(
          resBody.jobId,
          controller.signal,
          setAnalysisStatus,
        );
      }
      if (controller.signal.aborted) return;

      saveAndOpenResults(resBody, form.rules);
    } catch (error) {
      if (controller.signal.aborted) return;
      setIsNavigatingToResults(false);
      if (error instanceof AnalysisHttpError && error.status === 401) {
        router.replace("/login");
        return;
      }
      setAnalysisStatus(null);
      console.error(
        JSON.stringify({
          event: "analysis.client.failed",
          errorName: error instanceof Error ? error.name : "UnknownError",
        }),
      );
      setSubmitError(
        "Výsledek se nepodařilo přijmout nebo uložit. Zkuste to prosím znovu.",
      );
    }
  };

  return (
    <Box
      component="form"
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      sx={{ width: "100%" }}
    >
      <Modal
        open={isSubmitting || isNavigatingToResults}
        aria-labelledby="analysis-progress-title"
        aria-describedby="analysis-progress-description"
        sx={{ display: "flex", alignItems: "center", justifyContent: "center" }}
        slotProps={{
          backdrop: {
            sx: {
              bgcolor: "rgba(245, 245, 245, 0.7)",
              backdropFilter: "blur(8px)",
              WebkitBackdropFilter: "blur(8px)",
            },
          },
        }}
      >
        <Stack
          role="dialog"
          aria-modal="true"
          aria-labelledby="analysis-progress-title"
          aria-describedby="analysis-progress-description"
          tabIndex={-1}
          spacing={2.5}
          sx={{
            alignItems: "center",
            textAlign: "center",
            color: "grey.900",
            p: 4,
            maxWidth: 480,
            outline: "none",
          }}
        >
          <CircularProgress color="inherit" aria-label="Probíhá analýza" />
          <Typography id="analysis-progress-title" component="h2" variant="h6">
            Probíhá analýza dokumentů
          </Typography>
          <Typography
            id="analysis-progress-description"
            role="status"
            aria-live="polite"
          >
            {isNavigatingToResults || analysisStatus === "completed"
              ? "Analýza dokončena. Načítání výsledků…"
              : analysisStatus === "queued"
                ? "Analýza čeká ve frontě. Prosím, vyčkejte."
                : "Zpracováváme vaše dokumenty. Prosím, vyčkejte a nezavírejte tuto stránku."}
          </Typography>
        </Stack>
      </Modal>
      <Stack spacing={4}>
        {submitError && <Alert severity="error">{submitError}</Alert>}
        <ReferenceSelect
          {...register("rules")}
          selectedProfileId={selectedProfileId}
        />

        <Stack spacing={1.25}>
          <Typography
            component="h2"
            variant="subtitle1"
            sx={{ fontWeight: 600 }}
          >
            Akademické práce*
          </Typography>
          <Paper
            variant="outlined"
            sx={{
              borderStyle: "solid",
              borderColor: "divider",
              p: 4,
              textAlign: "center",
            }}
          >
            <Stack spacing={1} sx={{ alignItems: "center" }}>
              <Button
                component="label"
                variant="outlined"
                disabled={documents.length >= MAX_DOCUMENTS}
              >
                Nahrát soubor
                <input
                  hidden
                  type="file"
                  multiple
                  accept={ACCEPTED_DOCUMENT_TYPES}
                  onChange={addDocuments}
                />
              </Button>
              <Typography variant="body2" color="text.secondary">
                Pouze PDF soubory, maximálně {MAX_DOCUMENTS} souborů
              </Typography>
            </Stack>
          </Paper>

          {documents.length > 0 && (
            <Stack spacing={1}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                Nahrané dokumenty ({documents.length}/{MAX_DOCUMENTS}):
              </Typography>
              {documents.map((document, index) => (
                <Paper
                  key={`${document.name}-${document.lastModified}-${index}`}
                  variant="outlined"
                  sx={{
                    px: 1.5,
                    py: 1,
                    display: "flex",
                    alignItems: "center",
                    gap: 1,
                  }}
                >
                  <Typography
                    variant="body2"
                    sx={{ flexGrow: 1, overflowWrap: "anywhere" }}
                  >
                    {document.name}
                  </Typography>
                  <Button
                    type="button"
                    size="small"
                    color="inherit"
                    onClick={() => removeDocument(index)}
                  >
                    Odebrat
                  </Button>
                </Paper>
              ))}
            </Stack>
          )}
        </Stack>

        <TextField
          {...register("assignment", {
            maxLength: {
              value: MAX_ASSIGNMENT_LENGTH,
              message: `Zadání může obsahovat maximálně ${MAX_ASSIGNMENT_LENGTH} znaků.`,
            },
          })}
          slotProps={{ htmlInput: { maxLength: MAX_ASSIGNMENT_LENGTH } }}
          error={!!errors.assignment}
          helperText={
            errors.assignment?.message ??
            `${assignment.length} / ${MAX_ASSIGNMENT_LENGTH} znaků`
          }
          fullWidth
          multiline
          minRows={5}
          label="Zadání práce"
          placeholder="Cílem semestrální práce je navrhnout a implementovat webovou aplikaci..."
        />

        <Button
          type="submit"
          variant="contained"
          size="large"
          sx={{ alignSelf: "flex-start" }}
          loading={isSubmitting}
        >
          Analyzovat
        </Button>
      </Stack>
    </Box>
  );
}
