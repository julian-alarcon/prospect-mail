#!/usr/bin/env node
// Adds contributor info to a GitHub release, like GitHub's generated notes:
// "by @author" on each changelog line, a Contributors list, GitHub's
// "New Contributors" section and a Full Changelog link. Idempotent.
//
// Usage: node scripts/release-contributors.mjs <tag> [--apply]
//   Without --apply it prints the new body (dry run).
// Needs the gh CLI (GH_TOKEN in CI). Repo: $GITHUB_REPOSITORY or the current one.
import { execFileSync } from "node:child_process";

const MARKER = "<!-- contributors -->";
const [tag, flag] = process.argv.slice(2);
if (!tag) {
  console.error("usage: release-contributors.mjs <tag> [--apply]");
  process.exit(2);
}

const gh = (...args) =>
  execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const repo =
  process.env.GITHUB_REPOSITORY || gh("repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner").trim();
const server = process.env.GITHUB_SERVER_URL || "https://github.com";

const body = gh("release", "view", tag, "-R", repo, "--json", "body", "-q", ".body").replace(/\s+$/, "");
if (body.includes(MARKER)) {
  console.error(`${tag}: already has contributors, skipping`);
  process.exit(0);
}

// No previous tag (first release, or it links to a tag that never existed):
// take every commit up to the tag.
let prev = previousTag(body);
if (prev && !tagExists(prev)) prev = undefined;

// Commits in prev...tag. A merge commit is credited to its PR's author (the
// second parent), not to whoever clicked merge.
const pages = JSON.parse(
  prev
    ? gh("api", `repos/${repo}/compare/${prev}...${tag}?per_page=100`, "--paginate", "--slurp")
    : gh("api", `repos/${repo}/commits?sha=${tag}&per_page=100`, "--paginate", "--slurp")
);
const all = pages
  .flatMap((page) => (prev ? page.commits : page))
  .map((c) => ({
    sha: c.sha,
    login: c.author?.login,
    bot: c.author?.type === "Bot",
    prHead: c.parents.length > 1 ? c.parents[1].sha : undefined,
  }));
const commits = all.map((c) => {
  const head = c.prHead && all.find((p) => p.sha === c.prHead);
  return head ? { ...c, login: head.login, bot: head.bot } : c;
});

// "([abc1234](…/commit/<sha>))" at the end of a changelog line.
const COMMIT_LINK = /\/commit\/([0-9a-f]{7,40})\)\)\s*$/;
const lines = body.split("\n").map((line) => {
  const match = line.match(COMMIT_LINK);
  if (!match || / by @[\w-]/.test(line)) return line;
  const login = commits.find((c) => c.sha.startsWith(match[1]))?.login;
  return login ? `${line} by @${login}` : line;
});

const fullChangelogAt = lines.findIndex((l) => l.startsWith("**Full Changelog**"));
const fullChangelog =
  fullChangelogAt >= 0
    ? lines.splice(fullChangelogAt, 1)[0]
    : `**Full Changelog**: ${server}/${repo}/${prev ? `compare/${prev}...${tag}` : `commits/${tag}`}`;

const humans = [...new Set(commits.filter((c) => c.login && !c.bot && !c.prHead).map((c) => c.login))];
const extra = [MARKER];
if (humans.length) extra.push("### 👥 Contributors", "", humans.map((l) => `@${l}`).join(", "), "");
const firstTimers = newContributors();
if (firstTimers) extra.push("### 🎉 New Contributors", "", firstTimers, "");
extra.push(fullChangelog);

const result = `${lines.join("\n").replace(/\s+$/, "")}\n\n${extra.join("\n")}\n`;

if (flag === "--apply") {
  execFileSync("gh", ["release", "edit", tag, "-R", repo, "--notes-file", "-"], { input: result });
  console.error(`${tag}: updated (${humans.length} contributors, since ${prev ?? "the first commit"})`);
} else {
  process.stdout.write(result);
}

// The compare link release-please and the old scripts both write, else the
// previous stable release.
function previousTag(text) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const link = text.match(new RegExp(`/compare/([^\\s)]+?)\\.\\.\\.${escaped}(?![\\w.-])`));
  if (link) return link[1];
  const stable = JSON.parse(
    gh("release", "list", "-R", repo, "--exclude-pre-releases", "--limit", "200", "--json", "tagName")
  ).map((r) => r.tagName);
  const at = stable.indexOf(tag);
  return at >= 0 ? stable[at + 1] : undefined;
}

function tagExists(name) {
  try {
    gh("api", `repos/${repo}/git/ref/tags/${name}`);
    return true;
  } catch {
    return false;
  }
}

// GitHub's own "first contribution" detection, from its generate-notes API.
function newContributors() {
  const range = prev ? ["-f", `previous_tag_name=${prev}`] : [];
  const notes = JSON.parse(
    gh("api", "-X", "POST", `repos/${repo}/releases/generate-notes`, "-f", `tag_name=${tag}`, ...range)
  ).body;
  const section = notes.split("## New Contributors")[1];
  if (!section) return "";
  return section
    .split("\n")
    .filter((l) => l.startsWith("* @"))
    .join("\n");
}
