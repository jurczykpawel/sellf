/**
 * Shared path resolution for the self-upgrade lock/log/progress files
 * (L16). These previously lived directly under the world-writable /tmp
 * with a predictable name (/tmp/sellf-upgrade-<token>.json,
 * /tmp/sellf-upgrade-<instance>.lock) — any local user on a shared box
 * could pre-create one of those exact paths ahead of time (classic /tmp
 * race), causing a permanent conflict for the real process.
 *
 * As root: /run/sellf (mode 0700; only root can create anything under /run),
 * or /tmp when /run is not writable. Any other user: ~/.sellf-upgrade (0700),
 * with the home directory of the account database, so no other account can
 * prepare these paths.
 *
 * scripts/upgrade.sh mirrors this exact same resolution independently in
 * bash (its RUNTIME_DIR block) — both sides agree without passing the
 * chosen directory between processes, since it's a deterministic
 * function of the user and the machine.
 */
import { chmodSync, lstatSync, mkdirSync } from 'fs';
import { userInfo } from 'os';
import { join } from 'path';

const PREFERRED_DIR = '/run/sellf';

let cachedDir: string | null = null;

export function getUpgradeRuntimeDir(): string {
  if (cachedDir) return cachedDir;

  // Root only: `mkdirSync(..., { recursive: true })` succeeds on an existing
  // directory whoever owns it, so another user would "succeed" against the
  // root-owned /run/sellf and fail on every file inside it.
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (uid === 0 || uid === null) {
    cachedDir = '/tmp';
    if (uid === 0) {
      try {
        mkdirSync(PREFERRED_DIR, { recursive: true, mode: 0o700 });
        cachedDir = PREFERRED_DIR;
      } catch {
        // /run is not writable: keep /tmp.
      }
    }
    return cachedDir;
  }

  const privateDir = join(userInfo().homedir, '.sellf-upgrade');
  mkdirSync(privateDir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(privateDir);
  if (!stat.isDirectory() || stat.uid !== uid) throw new Error('The updater directory is not a private directory of this user');
  chmodSync(privateDir, 0o700);
  cachedDir = privateDir;
  return cachedDir;
}

/** Filename prefix — kept identical to the legacy /tmp layout so ops tooling grepping for it still finds these. */
const FILE_PREFIX = 'sellf-upgrade-';

export function getUpgradeProgressFilePath(token: string): string {
  return `${getUpgradeRuntimeDir()}/${FILE_PREFIX}${token}.json`;
}

export function getUpgradeLogFilePath(token: string): string {
  return `${getUpgradeRuntimeDir()}/${FILE_PREFIX}${token}.log`;
}

export function getUpgradeLockFilePath(instanceName: string): string {
  return `${getUpgradeRuntimeDir()}/${FILE_PREFIX}${instanceName}.lock`;
}

/** For tests only — clears the memoized directory choice between cases. */
export function _resetUpgradeRuntimeDirCacheForTests(): void {
  cachedDir = null;
}
