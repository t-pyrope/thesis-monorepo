"use client";

import { FormEvent, useState } from "react";
import { Alert, Box, Button, TextField } from "@mui/material";
import { useRouter } from "next/navigation";
import { browserRequest } from "@/lib/backend/browser";

export function TraditionalLogin() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    setPending(true);
    setError("");
    try {
      const response = await browserRequest("/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!response.ok) {
        setError(
          response.status === 401 ? "Nesprávné heslo." : "Přihlášení selhalo.",
        );
        return;
      }
      const session = await browserRequest("/analyze");
      if (!session.ok) {
        setError(
          "Prohlížeč nepřijal cookie relace. Povolte cookies pro backend.",
        );
        return;
      }
      router.replace("/");
    } catch {
      setError("Backend není dostupný. Zkuste to prosím znovu.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Box component="form" onSubmit={submit} sx={{ display: "grid", gap: 3 }}>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField
        name="password"
        label="Heslo"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
      />
      <Box>
        <Button type="submit" variant="contained" fullWidth loading={pending}>
          Přihlásit se
        </Button>
      </Box>
    </Box>
  );
}
