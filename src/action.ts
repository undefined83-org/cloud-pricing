import { execFile } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTION_ENV, USER_AGENT } from './api.ts';
import { escapeMarkdown, sanitizeTerminal } from './render-diff.ts';

export const COMMENT_MARKER = '<!-- cloud-pricing-diff -->';
const MAX_COMMENT_CHARS = 65_000;
const MAX_COMMENT_PAGES = 10;
const GITHUB_TIMEOUT_MS = 15_000;
const REPO_RE = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

export interface DiffExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface ActionDeps {
  runDiff?: (cliPath: string, planPath: string) => Promise<DiffExecResult>;
  stderr: (text: string) => void;
}

interface PrContext {
  number: number;
  isFork: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function defaultCliPath(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), 'bin/cloud-pricing.js');
}

function defaultRunDiff(cliPath: string, planPath: string): Promise<DiffExecResult> {
  const childEnv: Record<string, string | undefined> = { ...process.env };
  delete childEnv.GITHUB_TOKEN;
  childEnv[ACTION_ENV] = '1';
  return new Promise((done) => {
    execFile(
      process.execPath,
      [cliPath, 'diff', planPath, '--markdown'],
      { env: childEnv, maxBuffer: 10 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (!err) {
          done({ exitCode: 0, stdout, stderr });
          return;
        }
        const code = typeof err.code === 'number' ? err.code : 1;
        done({ exitCode: code, stdout: stdout ?? '', stderr: stderr || err.message });
      },
    );
  });
}

async function writeOutputs(
  outputPath: string | undefined,
  values: Readonly<Record<string, string>>,
): Promise<void> {
  if (!outputPath) return;
  const lines = Object.entries(values).map(([k, v]) => `${k}=${sanitizeTerminal(v)}\n`);
  await appendFile(outputPath, lines.join(''), 'utf8');
}

async function writeSummary(summaryPath: string | undefined, markdown: string): Promise<void> {
  if (!summaryPath) return;
  await appendFile(summaryPath, markdown.endsWith('\n') ? markdown : `${markdown}\n`, 'utf8');
}

async function readPrContext(
  eventName: string | undefined,
  eventPath: string | undefined,
): Promise<PrContext | null> {
  if (eventName !== 'pull_request' && eventName !== 'pull_request_target') return null;
  if (!eventPath) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(eventPath, 'utf8'));
  } catch {
    return null;
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.pull_request)) return null;
  const pr = parsed.pull_request;
  if (typeof pr.number !== 'number' || !Number.isInteger(pr.number) || pr.number <= 0) return null;

  const headRepo = isPlainObject(pr.head) && isPlainObject(pr.head.repo) ? pr.head.repo : null;
  const baseRepo = isPlainObject(pr.base) && isPlainObject(pr.base.repo) ? pr.base.repo : null;
  const headFull = typeof headRepo?.full_name === 'string' ? headRepo.full_name : null;
  const baseFull = typeof baseRepo?.full_name === 'string' ? baseRepo.full_name : null;
  const isFork =
    eventName === 'pull_request' &&
    (headRepo?.fork === true || !headFull || (baseFull !== null && headFull !== baseFull));

  return { number: pr.number, isFork };
}

function buildCommentBody(markdown: string): string {
  const full = `${COMMENT_MARKER}\n${markdown}`;
  if (full.length <= MAX_COMMENT_CHARS) return full;
  const suffix = '\n\n*(Output truncated to fit GitHub comment limit.)*\n';
  return `${full.slice(0, MAX_COMMENT_CHARS - suffix.length)}${suffix}`;
}

/** A bot's or a maintainer's comment: a visitor who starts a comment with the marker is never edited. */
function writtenByProject(comment: Record<string, unknown>): boolean {
  if (isPlainObject(comment.user) && comment.user.type === 'Bot') return true;
  return ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(String(comment.author_association));
}

function githubHeaders(token: string): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': USER_AGENT,
    'content-type': 'application/json',
  };
}

async function upsertPrComment(params: {
  apiUrl: string;
  owner: string;
  repo: string;
  prNumber: number;
  token: string;
  body: string;
}): Promise<'updated' | 'created' | 'forbidden'> {
  const { apiUrl, owner, repo, prNumber, token, body } = params;
  const headers = githubHeaders(token);
  const base = `${apiUrl.replace(/\/+$/, '')}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  let existingId: number | null = null;
  for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
    const listUrl = `${base}/issues/${prNumber}/comments?per_page=100&page=${page}`;
    const res = await fetch(listUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) return 'forbidden';
    if (!res.ok) throw new Error(`GitHub API list comments failed (HTTP ${res.status}).`);
    const items: unknown = await res.json();
    if (!Array.isArray(items)) break;
    for (const item of items) {
      if (
        isPlainObject(item) &&
        typeof item.id === 'number' &&
        Number.isInteger(item.id) &&
        typeof item.body === 'string' &&
        item.body.startsWith(COMMENT_MARKER) &&
        writtenByProject(item)
      ) {
        existingId = item.id;
        break;
      }
    }
    if (existingId !== null || items.length < 100) break;
  }

  const writeUrl =
    existingId !== null
      ? `${base}/issues/comments/${existingId}`
      : `${base}/issues/${prNumber}/comments`;
  const writeRes = await fetch(writeUrl, {
    method: existingId !== null ? 'PATCH' : 'POST',
    headers,
    body: JSON.stringify({ body }),
    signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
  });
  if (writeRes.status === 401 || writeRes.status === 403) return 'forbidden';
  if (!writeRes.ok) {
    throw new Error(`GitHub API write comment failed (HTTP ${writeRes.status}).`);
  }
  return existingId !== null ? 'updated' : 'created';
}

export async function runAction(
  env: Readonly<Record<string, string | undefined>>,
  deps: ActionDeps,
): Promise<number> {
  const { stderr } = deps;
  const runDiff = deps.runDiff ?? defaultRunDiff;
  const planPath = env.CLOUD_PRICING_PLAN?.trim() ?? '';
  const failOnError = env.CLOUD_PRICING_FAIL_ON_ERROR?.trim().toLowerCase() === 'true';
  const wantComment = env.CLOUD_PRICING_COMMENT?.trim().toLowerCase() !== 'false';
  const cliPath = env.CLOUD_PRICING_CLI?.trim() || defaultCliPath();

  if (!planPath) {
    stderr('Missing required input "plan".\n');
    await writeOutputs(env.GITHUB_OUTPUT, { 'exit-code': '2', commented: 'false' });
    return 2;
  }

  const result = await runDiff(cliPath, planPath);
  if (result.exitCode !== 0) {
    const reason = sanitizeTerminal(result.stderr) || 'Price lookup failed.';
    stderr(`cloud-pricing diff failed (exit ${result.exitCode}): ${reason}\n`);
    await writeSummary(
      env.GITHUB_STEP_SUMMARY,
      `### Monthly server cost diff\n\nPrice lookup did not complete: ${escapeMarkdown(reason)}\n`,
    );
    await writeOutputs(env.GITHUB_OUTPUT, {
      'exit-code': String(result.exitCode),
      commented: 'false',
    });
    return failOnError ? result.exitCode : 0;
  }

  await writeSummary(env.GITHUB_STEP_SUMMARY, result.stdout);

  let commented = false;
  if (wantComment) {
    const pr = await readPrContext(env.GITHUB_EVENT_NAME, env.GITHUB_EVENT_PATH);
    const repoMatch = env.GITHUB_REPOSITORY ? REPO_RE.exec(env.GITHUB_REPOSITORY.trim()) : null;
    const token = env.GITHUB_TOKEN?.trim() ?? '';

    if (pr && pr.isFork) {
      stderr('Pull request is from a fork; wrote job summary only.\n');
    } else if (pr && repoMatch && repoMatch[1] && repoMatch[2] && token) {
      try {
        const outcome = await upsertPrComment({
          apiUrl: env.GITHUB_API_URL?.trim() || 'https://api.github.com',
          owner: repoMatch[1],
          repo: repoMatch[2],
          prNumber: pr.number,
          token,
          body: buildCommentBody(result.stdout),
        });
        if (outcome === 'forbidden') {
          stderr('No permission to write pull request comments; wrote job summary only.\n');
        } else {
          commented = true;
        }
      } catch (err) {
        const reason = err instanceof Error ? sanitizeTerminal(err.message) : 'GitHub API error.';
        stderr(`Could not post pull request comment: ${reason}\n`);
        await writeOutputs(env.GITHUB_OUTPUT, { 'exit-code': '0', commented: 'false' });
        return failOnError ? 1 : 0;
      }
    }
  }

  await writeOutputs(env.GITHUB_OUTPUT, {
    'exit-code': '0',
    commented: commented ? 'true' : 'false',
  });
  return 0;
}
