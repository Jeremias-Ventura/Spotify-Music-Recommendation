"use client";

import { useCallback, useEffect, useState } from "react";
import type { TopSongs } from "@/lib/types";

/** Songs for the home screen. null while loading. If they can't be loaded there are none, and search still works. */
export function useTopSongs() {
  const [top, setTop] = useState<TopSongs | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/songs/top");
      if (!response.ok) throw new Error();
      setTop((await response.json()) as TopSongs);
    } catch {
      setTop({ source: "starter", songs: [], needsSignIn: false });
    }
  }, []);
  useEffect(() => void load(), [load]);
  return { top, reload: load };
}
