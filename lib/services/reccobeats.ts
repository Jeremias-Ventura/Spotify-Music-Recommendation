import { requestJson } from "./http";
import type { Features } from "../matching/traits";
import type { Song } from "../types";

const API = "https://api.reccobeats.com/v1";
const options = { retries: 1, lane: "reccobeats", spacingMs: 200 };
type Resource = { id: string; href: string; isrc?: string };
type Track = Resource & { trackTitle: string; artists: { name: string; href?: string }[]; durationMs?: number };
type FeatureRow = Resource & Features;
export type Recording = {
  song: Song; artists: string[]; providerId: string; isrc?: string; duration?: number; artistId?: string;
};

function trackId(row: Resource) {
  return /^https:\/\/open\.spotify\.com\/track\/([a-zA-Z0-9]{22})(?:\?|$)/.exec(row.href)?.[1];
}

async function rows<T>(path: string, params: Record<string,string>): Promise<T[]> {
  const response = await requestJson<{ content: T[] }>(`${API}/${path}?${new URLSearchParams(params)}`, options);
  if (!response) return [];
  if (!Array.isArray(response.content)) throw new Error("Unexpected ReccoBeats response");
  return response.content;
}

function recordings(tracks: Track[]): Recording[] {
  return tracks.flatMap(t => {
    const id = trackId(t);
    const artists = t.artists?.map(a => a.name).filter(Boolean);
    if (!id || !t.id || !artists?.length || !t.trackTitle) return [];
    const song = { id, title: t.trackTitle, artist: artists.join(", "), album: "", cover: null, year: null, spotifyUrl: t.href };
    const artistId = /^https:\/\/open\.spotify\.com\/artist\/([a-zA-Z0-9]{22})$/.exec(t.artists[0]?.href ?? "")?.[1];
    return [{ song, artists, artistId, providerId: t.id, isrc: t.isrc, duration: t.durationMs }];
  });
}

export async function resolveTrack(id: string) {
  return recordings(await rows<Track>("track", { ids: id })).find(r => r.song.id === id);
}

export async function recommend(providerId: string) {
  return recordings(await rows<Track>("track/recommendation", { size: "50", seeds: providerId })).slice(0, 50);
}

/** Batch by public track ID. Responses are sparse and can arrive out of order. */
export async function getFeatures(ids: string[]) {
  const byId = new Map<string, FeatureRow>();
  const unique = [...new Set(ids)];
  const batches: Promise<FeatureRow[]>[] = [];
  for (let i = 0; i < unique.length; i += 20) {
    batches.push(rows<FeatureRow>("audio-features", { ids: unique.slice(i, i + 20).join(",") }));
  }
  const replies = await Promise.allSettled(batches);
  for (const reply of replies) {
    if (reply.status === "rejected") continue;
    for (const row of reply.value) {
      const id = trackId(row);
      if (id && unique.includes(id)) byId.set(id, row);
    }
  }
  return { byId, partial: replies.some(r => r.status === "rejected") };
}
