// Boost X entry: validates the POSTS.json manifest that names the public
// X posts entered for this bounty, then writes a small deterministic report.
//
// The manifest lives beside this file (never resolved through the caller's
// working directory). An empty list is the staged state before the posts
// exist; the site's own entry-link check reads the same file at submission
// time and requires 1-4 real posts there.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const MAX_POSTS = 4;
const HOSTS = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
]);
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const POST_ID = /^[1-9][0-9]{4,24}$/;
// X route words that can never be an account handle in a post address.
const RESERVED = new Set([
  "home",
  "search",
  "explore",
  "notifications",
  "messages",
  "settings",
  "i",
  "intent",
  "share",
  "login",
  "signup",
]);

type PostRef = {
  id: string;
  handle: string | null;
  canonical: string;
};

function fail(message: string): never {
  console.error(`boost-x manifest: ${message}`);
  process.exit(1);
}

function parsePost(raw: unknown, index: number): PostRef {
  if (typeof raw !== "string" || raw.trim() !== raw || raw.length === 0) {
    fail(`posts[${index}] must be a non-empty address with no padding`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail(`posts[${index}] is not a valid address: ${raw}`);
  }
  if (url.protocol !== "https:") fail(`posts[${index}] must use https`);
  if (url.username || url.password || url.port) {
    fail(`posts[${index}] must not carry credentials or a port`);
  }
  if (!HOSTS.has(url.hostname.toLowerCase())) {
    fail(`posts[${index}] host is not x.com or twitter.com: ${url.hostname}`);
  }
  const parts = url.pathname.split("/").filter((part) => part.length > 0);
  let handle: string | null = null;
  let id = "";
  if (parts.length === 3 && parts[1] === "status") {
    handle = parts[0];
    id = parts[2];
  } else if (
    parts.length === 4 &&
    parts[0] === "i" &&
    parts[1] === "web" &&
    parts[2] === "status"
  ) {
    id = parts[3];
  } else {
    fail(`posts[${index}] path is not a post address: ${url.pathname}`);
  }
  if (!POST_ID.test(id)) fail(`posts[${index}] has a malformed post id: ${id}`);
  if (handle !== null) {
    if (!HANDLE.test(handle)) fail(`posts[${index}] has a malformed handle`);
    handle = handle.toLowerCase();
    if (RESERVED.has(handle)) {
      fail(`posts[${index}] handle is an X route word, not an account`);
    }
    if (handle === "makefunai") {
      fail(`posts[${index}] is the pool author's own post, not an entry post`);
    }
  }
  const canonical = handle
    ? `https://x.com/${handle}/status/${id}`
    : `https://x.com/i/web/status/${id}`;
  return { id, handle, canonical };
}

function loadManifest(): PostRef[] {
  const path = join(HERE, "POSTS.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`cannot read POSTS.json beside main.ts: ${String(error)}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail("POSTS.json must be an object like {\"posts\": [...]}");
  }
  const keys = Object.keys(parsed as Record<string, unknown>);
  if (keys.length !== 1 || keys[0] !== "posts") {
    fail(`POSTS.json must hold only the "posts" key, found: ${keys.join(", ")}`);
  }
  const list = (parsed as { posts: unknown }).posts;
  if (!Array.isArray(list)) fail('"posts" must be a list of addresses');
  if (list.length > MAX_POSTS) {
    fail(`at most ${MAX_POSTS} posts may be entered, found ${list.length}`);
  }
  const refs = list.map((raw, index) => parsePost(raw, index));

  // One X account for the whole entry: every handle-bearing address must
  // name the same account (compared case-insensitively, already lowered).
  const handles = new Set(
    refs.map((ref) => ref.handle).filter((h): h is string => h !== null),
  );
  if (handles.size > 1) {
    fail(`posts span more than one X account: ${[...handles].join(", ")}`);
  }

  // Collapse repeats of the same post, keeping the first spelling that
  // carries a handle so the canonical address stays informative.
  const byId = new Map<string, PostRef>();
  for (const ref of refs) {
    const kept = byId.get(ref.id);
    if (!kept || (kept.handle === null && ref.handle !== null)) {
      byId.set(ref.id, ref);
    }
  }
  const seen = new Set<string>();
  const ordered: PostRef[] = [];
  for (const ref of refs) {
    if (seen.has(ref.id)) continue;
    seen.add(ref.id);
    ordered.push(byId.get(ref.id) as PostRef);
  }
  return ordered;
}

function outputDir(): string {
  const named = process.env.MAKEFUN_OUTPUT_DIR || process.env.OUTPUT_DIR;
  if (named) return named;
  try {
    mkdirSync("/output", { recursive: true });
    return "/output";
  } catch {
    return join(HERE, "output");
  }
}

function main(): void {
  const posts = loadManifest();
  const account =
    posts.find((post) => post.handle !== null)?.handle ?? null;
  const report = {
    bounty: "boost-x-daily-20261213-2000",
    staged: posts.length === 0,
    account,
    count: posts.length,
    posts: posts.map((post) => post.canonical),
  };
  const dir = outputDir();
  mkdirSync(dir, { recursive: true });
  const files: Record<string, string> = {
    "report.json": `${JSON.stringify(report, null, 2)}\n`,
    "posts.txt": posts.map((post) => post.canonical).join("\n") +
      (posts.length ? "\n" : ""),
    "summary.txt":
      `boost-x-daily-20261213-2000: ${posts.length} post(s)` +
      `${account ? ` from @${account}` : ""}` +
      `${posts.length === 0 ? " (staged, links not filled in yet)" : ""}\n`,
  };
  for (const [name, body] of Object.entries(files)) {
    const target = join(dir, name);
    writeFileSync(target, body);
    if (readFileSync(target, "utf8") !== body) {
      fail(`read-back mismatch writing ${name}`);
    }
  }
  console.log(files["summary.txt"].trim());
}

main();
