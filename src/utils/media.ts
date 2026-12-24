import os from "node:os";
import path from "node:path";

import type { MediaKind } from "../types.js";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"]);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);
const VOICE_EXTS = new Set([".mp3", ".wav", ".silk", ".amr", ".ogg", ".m4a", ".flac"]);

/**
 * Strip query string and hash fragment and return lowercase extension.
 */
export function getCleanExtension(source: string): string {
  const withoutHash = source.split("#")[0] ?? source;
  const withoutQuery = withoutHash.split("?")[0] ?? withoutHash;
  return path.extname(withoutQuery).toLowerCase();
}

/**
 * Automatically infer media kind from file path or URL extension.
 * Defaults to "file" for documents like .md, .txt, .pdf, .zip, .json, etc.
 */
export function detectMediaKind(source: string): MediaKind {
  const ext = getCleanExtension(source.trim());
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (VOICE_EXTS.has(ext)) return "voice";
  return "file";
}

/**
 * Normalize file:// URIs (including Windows /C:/... form) and ~/ home paths to local paths.
 */
export function normalizeLocalPath(source: string): string {
  const trimmed = source.trim();
  if (trimmed.startsWith("file://")) {
    let p = trimmed.slice("file://".length);
    if (/^\/[a-zA-Z]:[\\/]/.test(p)) {
      p = p.slice(1);
    }
    try {
      p = decodeURIComponent(p);
    } catch {
      // keep raw path if URI decoding fails
    }
    return p;
  }
  if (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return trimmed.replace(/^~/, os.homedir());
  }
  return trimmed;
}
