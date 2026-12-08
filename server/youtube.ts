// Block Y1. A YouTube link pasted on an item, reduced to its video id. Pure.
// Three kinds of link are accepted, with or without https and www (or m.):
//   youtube.com/watch?v=<id>   youtu.be/<id>   youtube.com/shorts/<id>
// Anything else is refused with a sentence staff can act on. Only the id is
// kept, so nothing a person pasted (tracking, a playlist, a start time) is
// ever stored or sent to the store.

export const YOUTUBE_LINK_MESSAGE = "That is not a YouTube video link. Paste a link like youtube.com/watch?v=..., youtu.be/... or youtube.com/shorts/...";
const ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const SHORT_HOSTS = new Set(["youtu.be", "www.youtu.be"]);

export type YouTubeLink = { ok: true; videoId: string | null } | { ok: false; error: string };

// Blank, null and absent clear the video. Text must be one of the three links.
export function parseYouTubeLink(value: unknown): YouTubeLink {
  if (value === null || value === undefined) return { ok: true, videoId: null };
  if (typeof value !== "string" || value.length > 500) return { ok: false, error: YOUTUBE_LINK_MESSAGE };
  const text = value.trim();
  if (text === "") return { ok: true, videoId: null };
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, error: YOUTUBE_LINK_MESSAGE };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: YOUTUBE_LINK_MESSAGE };
  if (url.username || url.password || url.port) return { ok: false, error: YOUTUBE_LINK_MESSAGE };
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null = null;
  if (SHORT_HOSTS.has(host) && parts.length === 1) id = parts[0];
  else if (YOUTUBE_HOSTS.has(host) && parts.length === 1 && parts[0] === "watch") id = url.searchParams.get("v");
  else if (YOUTUBE_HOSTS.has(host) && parts.length === 2 && parts[0] === "shorts") id = parts[1];
  return id && ID.test(id) ? { ok: true, videoId: id } : { ok: false, error: YOUTUBE_LINK_MESSAGE };
}

// The link staff see for a stored id.
export const youTubeWatchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;
