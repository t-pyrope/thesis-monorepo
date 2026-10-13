"use client";

import { ReactNode, useEffect, useState } from "react";
import { Alert } from "@mui/material";
import { usePathname, useRouter } from "next/navigation";
import {
  browserRequest,
  traditionalBrowserOrigin,
} from "@/lib/backend/browser";

export function TraditionalSession({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const protectedPage =
    traditionalBrowserOrigin() !== null && pathname !== "/login";
  const [verifiedPath, setVerifiedPath] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!protectedPage) return;
    const controller = new AbortController();
    browserRequest("/analyze", { signal: controller.signal })
      .then((response) => {
        if (response.status === 401) router.replace("/login");
        else if (response.ok) {
          setError(false);
          setVerifiedPath(pathname);
        } else setError(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [pathname, protectedPage, router]);

  if (protectedPage && verifiedPath !== pathname) {
    return error ? (
      <Alert severity="error">
        Backend není dostupný. Zkuste obnovit stránku.
      </Alert>
    ) : null;
  }

  return children;
}
