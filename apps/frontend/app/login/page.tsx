import { Box, Button, TextField, Typography } from "@mui/material";

import { getBackend } from "@/lib/backend/config";
import { TraditionalLogin } from "./TraditionalLogin";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <Box component="main" className="login-panel">
      <Typography variant="h1" sx={{ mb: 4 }}>
        Přihlášení
      </Typography>
      {getBackend().mode === "traditional" ? (
        <TraditionalLogin />
      ) : (
        <Box
          component="form"
          action="/api/login"
          method="post"
          sx={{ display: "grid", gap: 3 }}
        >
          <TextField
            name="password"
            label="Heslo"
            type="password"
            autoComplete="current-password"
            required
            autoFocus
            error={!!error}
            helperText={error ? "Nesprávné heslo." : undefined}
          />
          <Box>
            <Button type="submit" variant="contained" fullWidth>
              Přihlásit se
            </Button>
          </Box>
        </Box>
      )}
    </Box>
  );
}
