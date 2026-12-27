"use client";

import { useState } from "react";
import type { Scene } from "@/lib/background/scene";
import styles from "./AlbumBackground.module.css";

const rgba = (hex: string, strength: number) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ")} / ${strength})`;

/** Slowly moving light in the colours of an album cover. Each new scene fades in over the last one. */
export function AlbumBackground({ scene }: { scene: Scene }) {
  const [layers, setLayers] = useState([scene]);
  // Coming back to a scene that is still fading out needs its own layer, so it starts again on top.
  if (layers[layers.length - 1].key !== scene.key) {
    setLayers([...layers.filter((layer) => layer.key !== scene.key), scene]);
  }

  return (
    <div className={styles.background} aria-hidden="true">
      {layers.map((layer) => (
        <div
          key={layer.key}
          className={styles.layer}
          style={{ background: layer.base }}
          onAnimationEnd={(e) => {
            // This layer now covers everything below it.
            if (e.target === e.currentTarget) setLayers((now) => now.slice(Math.max(0, now.findIndex((l) => l.key === layer.key))));
          }}
        >
          {layer.glows.map(({ color, strength, box: [left, top, width, height] }, i) => (
            <div
              key={i}
              className={styles.glow}
              style={{
                left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%`,
                background: `radial-gradient(closest-side, ${rgba(color, strength)}, ${rgba(color, strength * 0.62)} 45%, ${rgba(color, 0)})`,
              }}
            />
          ))}
        </div>
      ))}
      <div className={styles.grain} />
    </div>
  );
}
