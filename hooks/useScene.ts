"use client";

import { useEffect, useState } from "react";
import { coverColors } from "@/lib/background/cover-colors";
import { homeScene, songScene, type Scene } from "@/lib/background/scene";

/**
 * The background for what is on screen: the chosen song's cover, or the covers on the home
 * screen. The last one stays until the next is ready, and only the newest request counts.
 */
export function useScene(picked: { cover: string | null } | null, shown: { cover: string | null }[]): Scene {
  const [scene, setScene] = useState<Scene>(() => homeScene("start"));
  const song = picked !== null;
  const wanted = JSON.stringify(picked ? [picked.cover] : shown.map((item) => item.cover));

  useEffect(() => {
    const covers = JSON.parse(wanted) as (string | null)[];
    if (covers.length === 0) return;
    let current = true;
    void Promise.all(covers.map(coverColors)).then((palettes) => {
      if (!current) return;
      const key = `${song ? "song" : "home"} ${wanted}`;
      setScene(song ? songScene(key, palettes[0]) : homeScene(key, palettes.map((p) => p.primary)));
    });
    return () => {
      current = false;
    };
  }, [song, wanted]);

  return scene;
}
