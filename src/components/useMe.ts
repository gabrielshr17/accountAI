"use client";

import { useEffect, useState } from "react";
import { ApiClient } from "@/lib/apiClient";
import type { SessionUser } from "@/lib/types";

export function useMe(): SessionUser | null {
  const [me, setMe] = useState<SessionUser | null>(null);
  useEffect(() => {
    ApiClient.me()
      .then(setMe)
      .catch((error) => console.error("session lookup failed", error));
  }, []);
  return me;
}
