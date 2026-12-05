"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";
import {
  CheckCircleOutlined,
  DeleteOutlineOutlined,
} from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { Toaster, toast } from "sonner";
import { useForm } from "react-hook-form";
import { ReferenceSelect } from "@/app/components/ReferenceSelect";
import { DOCUMENTS } from "@/app/components/constants";
import { ResultItem } from "@/app/results/ResultItem";
import { FormValues } from "@/types";
import { MAX_ASSIGNMENT_LENGTH } from "@/lib/constants";
import { browserRequest } from "@/lib/backend/browser";
import {
  runDocumentBatch,
  type DocumentRow,
} from "../public/measurements/document-pipeline.js";

const MAX_DOCUMENTS = 30;
const labels = {
  waiting: "Čeká",
  uploading: "Nahrává se",
  ready: "Připraven k analýze",
  analyzing: "Analyzuje se",
  completed: "Dokončeno",
  error: "Chyba",
  unknown: "Исход неизвестен",
};
export default function MainForm() {
  const [rows, setRows] = useState<DocumentRow[]>([]);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string>();
  const controller = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const retries = useRef(new Map<number, number>());
  const batch = useRef<{ runId: string; form: FormValues } | null>(null);
  const {
    register,
    watch,
    setValue,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: {
      rules: DOCUMENTS[0].profile_id,
      documents: [],
      assignment: "",
    },
  });
  const files = watch("documents");
  const rules = watch("rules");
  const assignment = watch("assignment");
  const hasUnknown = rows.some((row) => row.status === "unknown");
  const hasRemaining = rows.some(
    (row) => row.status === "waiting" || row.status === "ready",
  );
  const locked = active || isSubmitting || hasUnknown || hasRemaining;
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (busy.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const navigate = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (
        busy.current &&
        target.closest("a[href], header button") &&
        !window.confirm(
          "Opuštěním stránky přerušíte odesílání zbývajících dokumentů. Již spuštěná serverová práce může pokračovat.",
        )
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", leave);
    document.addEventListener("click", navigate, true);
    return () => {
      controller.current?.abort();
      window.removeEventListener("beforeunload", leave);
      document.removeEventListener("click", navigate, true);
    };
  }, []);
  const add = (event: ChangeEvent<HTMLInputElement>) => {
    setRows([]);
    setValue(
      "documents",
      [...files, ...Array.from(event.target.files ?? [])].slice(
        0,
        MAX_DOCUMENTS,
      ),
    );
    event.target.value = "";
  };
  const run = async (
    form: FormValues,
    retryIndex?: number,
    remainingOnly = false,
  ) => {
    if (busy.current || !form.documents.length) return;
    if (retryIndex === undefined && !remainingOnly && hasRemaining) return;
    if (
      hasUnknown &&
      (retryIndex === undefined || rows[retryIndex]?.status !== "unknown")
    )
      return;
    if (
      retryIndex !== undefined &&
      !window.confirm(
        "Повтор может запустить анализ заново и привести к дополнительным расходам. Предыдущая серверная обработка могла продолжиться. Повторить?",
      )
    )
      return;
    busy.current = true;
    setActive(true);
    setError(undefined);
    const abort = new AbortController();
    controller.current = abort;
    if (retryIndex === undefined && !remainingOnly) {
      retries.current.clear();
      batch.current = {
        runId: crypto.randomUUID(),
        form: { ...form, documents: [...form.documents] },
      };
      setRows(
        form.documents.map((file, index) => ({
          index,
          name: file.name,
          status: "waiting",
        })),
      );
    }
    const current = batch.current!;
    const retry =
      retryIndex === undefined ? 0 : (retries.current.get(retryIndex) ?? 0) + 1;
    if (retryIndex !== undefined) retries.current.set(retryIndex, retry);
    try {
      await runDocumentBatch({
        files: current.form.documents,
        rules: current.form.rules,
        assignment: current.form.assignment,
        runId: current.runId,
        retry,
        signal: abort.signal,
        request: browserRequest,
        indices: remainingOnly
          ? rows
              .filter(
                (row) => row.status === "waiting" || row.status === "ready",
              )
              .map((row) => row.index)
          : retryIndex === undefined
            ? undefined
            : [retryIndex],
        references:
          retryIndex === undefined && !remainingOnly
            ? []
            : rows.map((row) => row.reference),
        onChange: (index, row) => {
          if (row.status === "error" && !row.uploaded) {
            toast.error(`${row.name}: Nahrání selhalo`, {
              description: row.error,
              id: `${current.runId}:${index}:${retry}:upload`,
            });
          }
          setRows((previous) =>
            previous.map((item, i) => (i === index ? row : item)),
          );
        },
        emit: (record) => console.info(JSON.stringify(record)),
      });
    } catch {
      if (!abort.signal.aborted) setError("Zpracování se nepodařilo dokončit.");
    } finally {
      busy.current = false;
      if (!abort.signal.aborted) setActive(false);
    }
  };
  const profile = DOCUMENTS.find(
    (item) => item.profile_id === (batch.current?.form.rules ?? rules),
  )!;
  const counts = { completed: 0, error: 0, active: 0, waiting: 0, unknown: 0 };
  for (const row of rows) {
    if (row.status === "completed") counts.completed++;
    else if (row.status === "error") counts.error++;
    else if (row.status === "unknown") counts.unknown++;
    else if (row.status === "uploading" || row.status === "analyzing")
      counts.active++;
    else counts.waiting++;
  }
  return (
    <Box
      component="form"
      onSubmit={handleSubmit((form) => run(form))}
      noValidate
      sx={{ width: "100%" }}
    >
      <Toaster richColors closeButton position="top-right" />
      <Stack spacing={3}>
        {error && <Alert severity="error">{error}</Alert>}
        <Box
          component="fieldset"
          disabled={locked}
          sx={{ border: 0, p: 0, m: 0 }}
        >
          <Stack spacing={3}>
            <ReferenceSelect {...register("rules")} selectedProfileId={rules} />
            <Button
              component="label"
              variant="outlined"
              disabled={locked || files.length >= MAX_DOCUMENTS}
            >
              Vybrat PDF
              <input
                hidden
                type="file"
                multiple
                accept=".pdf,application/pdf"
                onChange={add}
              />
            </Button>
            <Typography variant="body2">
              Pouze PDF, nejvýše {MAX_DOCUMENTS} dokumentů.
            </Typography>
            <TextField
              {...register("assignment", { maxLength: MAX_ASSIGNMENT_LENGTH })}
              label="Zadání práce"
              multiline
              minRows={5}
              error={!!errors.assignment}
              helperText={`${assignment.length} / ${MAX_ASSIGNMENT_LENGTH}`}
              slotProps={{ htmlInput: { maxLength: MAX_ASSIGNMENT_LENGTH } }}
            />
          </Stack>
        </Box>
        {!!rows.length && (
          <Typography role="status" aria-live="polite">
            Dokončeno: {counts.completed} · Chyby: {counts.error} · Aktivní:{" "}
            {counts.active} · Čekající: {counts.waiting} · Исход неизвестен:{" "}
            {counts.unknown}
          </Typography>
        )}
        {active && (
          <Alert severity="info">
            Opuštěním stránky přerušíte odesílání zbývajících dokumentů. Již
            spuštěná serverová práce může pokračovat.
          </Alert>
        )}
        {files.map((file, index) => {
          const row = rows[index];
          const processing =
            active &&
            row &&
            ["waiting", "uploading", "ready", "analyzing"].includes(row.status);
          return (
            <Paper
              variant="outlined"
              key={`${index}-${file.name}`}
              sx={{ p: 2 }}
            >
              <Stack spacing={1}>
                <Stack direction="row" sx={{ alignItems: "center", gap: 1 }}>
                  <Typography sx={{ overflowWrap: "anywhere" }}>
                    {file.name}
                    {row &&
                    !processing &&
                    (row.status !== "error" || row.uploaded)
                      ? ` — ${labels[row.status]}`
                      : ""}
                  </Typography>
                  {row?.uploaded ? (
                    <Stack
                      direction="row"
                      spacing={0.5}
                      sx={{ alignItems: "center", color: "success.main" }}
                    >
                      <CheckCircleOutlined
                        fontSize="small"
                        titleAccess={`${file.name}: Nahráno do úložiště`}
                      />
                      <Typography variant="body2">
                        Nahráno do úložiště
                      </Typography>
                    </Stack>
                  ) : processing ? (
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{ alignItems: "center" }}
                    >
                      <CircularProgress
                        size={18}
                        thickness={4}
                        sx={{ flexShrink: 0 }}
                        aria-label={`${file.name}: ${row.status === "uploading" ? "Nahrávání do úložiště" : "Čeká na nahrání"}`}
                      />
                      <Typography variant="body2" color="text.secondary">
                        {row.status === "uploading"
                          ? "Nahrává se do úložiště"
                          : "Čeká na nahrání"}
                      </Typography>
                    </Stack>
                  ) : null}
                  {!rows.length && (
                    <IconButton
                      aria-label={`Odebrat ${file.name}`}
                      title="Odebrat"
                      disabled={active}
                      sx={{ marginLeft: "auto", flexShrink: 0 }}
                      onClick={() =>
                        setValue(
                          "documents",
                          files.filter((_, i) => i !== index),
                        )
                      }
                    >
                      <DeleteOutlineOutlined />
                    </IconButton>
                  )}
                </Stack>
                {row?.uploaded && processing && (
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: "center" }}
                  >
                    <CircularProgress
                      size={18}
                      thickness={4}
                      aria-label={`${file.name}: ${labels[row.status]}`}
                    />
                    <Typography variant="body2" color="text.secondary">
                      {labels[row.status]}
                    </Typography>
                  </Stack>
                )}
                {row?.error && (row.uploaded || row.status === "unknown") && (
                  <Alert severity="error">{row.error}</Alert>
                )}
                {(row?.status === "error" || row?.status === "unknown") && (
                  <Button
                    disabled={
                      active || (hasUnknown && row.status !== "unknown")
                    }
                    onClick={() => run(batch.current!.form, index)}
                  >
                    Zkusit znovu
                  </Button>
                )}
                {row?.result && (
                  <ResultItem
                    title={file.name}
                    result={row.result}
                    selectedDocument={profile}
                  />
                )}
              </Stack>
            </Paper>
          );
        })}
        {hasRemaining && !hasUnknown && !active && (
          <Button onClick={() => run(batch.current!.form, undefined, true)}>
            Pokračovat ve zbývajících dokumentech
          </Button>
        )}
        <Button
          type="submit"
          variant="contained"
          disabled={locked || !files.length}
          aria-busy={active || isSubmitting}
          sx={{
            alignSelf: "flex-start",
            "&.Mui-disabled": {
              backgroundColor: "action.disabledBackground",
              color: "action.disabled",
            },
          }}
        >
          Začít analýzu
        </Button>
      </Stack>
    </Box>
  );
}
