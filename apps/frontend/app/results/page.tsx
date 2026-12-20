"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  LOCAL_STORAGE_DOCUMENT_ID_KEY,
  LOCAL_STORAGE_RESULTS_KEY,
} from "@/app/constants";
import { useRouter } from "next/navigation";
import { CheckResult } from "@/types";
import { DOCUMENTS } from "@/app/components/constants";
import { Box, Button, Typography } from "@mui/material";

import styles from "../page.module.css";
import { ResultItem } from "@/app/results/ResultItem";

const subscribe = (notify: () => void) => {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
};
const storageSnapshot = () => {
  try {
    return JSON.stringify([
      localStorage.getItem(LOCAL_STORAGE_RESULTS_KEY),
      localStorage.getItem(LOCAL_STORAGE_DOCUMENT_ID_KEY),
    ]);
  } catch {
    return "[]";
  }
};
const serverSnapshot = () => null;

export default function ResultsPage() {
  // Read browser storage only after hydration, not during the server render.
  const snapshot = useSyncExternalStore(
    subscribe,
    storageSnapshot,
    serverSnapshot,
  );
  const { results, documentId } = useMemo(() => {
    try {
      const [rawResults, rawId] = JSON.parse(snapshot ?? "[]");
      return {
        results: JSON.parse(rawResults ?? "null") as Record<
          string,
          CheckResult
        > | null,
        documentId: JSON.parse(rawId ?? "null"),
      };
    } catch {
      return { results: null, documentId: null };
    }
  }, [snapshot]);

  const router = useRouter();

  useEffect(() => {
    if (snapshot !== null && (!results || !documentId)) {
      router.replace("/");
    }
  }, [documentId, results, router, snapshot]);

  const resultsArray = Object.entries(results ?? {});
  const selectedDocument = DOCUMENTS.find(
    (document) => document.profile_id === documentId,
  );

  const onStartAgainClick = () => {
    localStorage.removeItem(LOCAL_STORAGE_DOCUMENT_ID_KEY);
    localStorage.removeItem(LOCAL_STORAGE_RESULTS_KEY);
    router.replace("/");
  };

  if (!selectedDocument) {
    return null;
  }

  return resultsArray.length > 0 ? (
    <div className={styles.page}>
      <main className={styles.main}>
        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            width: "100%",
            alignItems: "center",
            gap: 2,
            flexWrap: "wrap",
            mb: 3,
          }}
        >
          <Typography variant="h1" component="h1">
            Výsledky
          </Typography>

          <Button onClick={onStartAgainClick} variant="contained">
            Nová analýza
          </Button>
        </Box>

        {resultsArray.map(([documentName, result]) => (
          <ResultItem
            title={documentName}
            result={result}
            selectedDocument={selectedDocument}
            key={documentName}
          />
        ))}
      </main>
    </div>
  ) : null;
}
