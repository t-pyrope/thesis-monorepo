"use client";

import { LogoutOutlined } from "@mui/icons-material";
import { Box, Button } from "@mui/material";
import { useState } from "react";
import { Alert } from "@mui/material";
import {
  browserRequest,
  traditionalBrowserOrigin,
} from "@/lib/backend/browser";
import {
  LOCAL_STORAGE_DOCUMENT_ID_KEY,
  LOCAL_STORAGE_RESULTS_KEY,
} from "@/app/constants";
import { usePathname, useRouter } from "next/navigation";

export function LogoutButton() {
  const pathname = usePathname();
  const router = useRouter();
  const [error, setError] = useState(false);

  if (pathname === "/login") return null;

  if (traditionalBrowserOrigin())
    return (
      <Box>
        {error && (
          <Alert severity="error">Odhlášení selhalo. Zkuste to znovu.</Alert>
        )}
        <Button
          variant="outlined"
          size="small"
          endIcon={<LogoutOutlined />}
          onClick={async () => {
            try {
              const response = await browserRequest("/logout", {
                method: "POST",
              });
              if (!response.ok) {
                setError(true);
                return;
              }
              localStorage.removeItem(LOCAL_STORAGE_RESULTS_KEY);
              localStorage.removeItem(LOCAL_STORAGE_DOCUMENT_ID_KEY);
              router.replace("/login");
            } catch {
              setError(true);
            }
          }}
        >
          Odhlásit se
        </Button>
      </Box>
    );

  return (
    <Box component="form" action="/api/logout" method="post">
      <Button
        type="submit"
        variant="outlined"
        size="small"
        endIcon={<LogoutOutlined />}
      >
        Odhlásit se
      </Button>
    </Box>
  );
}
