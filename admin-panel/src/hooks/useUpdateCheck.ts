'use client';

/**
 * Hook for checking application updates.
 *
 * Auto-checks on mount with smart caching:
 * - Server-side: 1h cache (github.com release lookup)
 * - Deployment capabilities refreshed on every mount
 * - Dismissed version: 24h before re-showing
 *
 * @see /api/v1/system/update-check
 */

import type { UpgradeStart } from '@/lib/system/upgrade-response';
import { useState, useEffect, useCallback, useRef } from 'react';
import type { UpgradeCapability, UpdaterCompatibility } from '@/lib/system/upgrade-runtime';
import { PM2_SAVE_WARNING, type UpdateFailure, type UpdateFailureDetails } from '@/lib/system/update-failure';

const STORAGE_KEY = 'sellf_update_check';
const DISMISSED_KEY = 'sellf_update_dismissed';
const PENDING_TIMEOUT = 3 * 60 * 1000; // 3 minutes
const DISMISS_TTL = 24 * 60 * 60 * 1000; // 24 hours

export interface UpdateInfo {
  upgrade?: UpgradeCapability;
  updater?: UpdaterCompatibility;
  current_version: string;
  started_at?: string; // Older cached checks may not carry process identity.
  latest_version: string;
  update_available: boolean;
  release_notes: string | null;
  published_at: string | null;
  release_url: string | null;
  /** Why the latest release could not be checked; absent after a successful check. */
  check_error?: UpdateFailure;
}

export interface UpgradeProgress {
  step: string;
  progress: number;
  message: string;
  rollback?: boolean;
  timestamp?: string;
  /** Failure reason written by upgrade.sh or the upgrade API; see update-failure.ts. */
  code?: string;
  details?: UpdateFailureDetails;
}

const START_ERROR_CODES: Record<string, string> = {
  UPGRADE_STARTING: 'upgrade_starting',
  UPGRADE_RUNNING: 'upgrade_running',
};

interface DismissedVersion {
  version: string;
  current_version: string;
  timestamp: number;
}

export interface UseUpdateCheckResult {
  updateInfo: UpdateInfo | null;
  isChecking: boolean;
  showModal: boolean;
  upgradeInProgress: boolean;
  upgradeProgress: UpgradeProgress | null;
  checkNow: (force?: boolean) => Promise<void>;
  dismissUpdate: () => void;
  startUpgrade: () => Promise<void>;
}

export function useUpdateCheck(isAdmin: boolean): UseUpdateCheckResult {
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [isChecking, setIsChecking] = useState(isAdmin);
  const [showModal, setShowModal] = useState(false);
  const [upgradeInProgress, setUpgradeInProgress] = useState(false);
  const [upgradeProgress, setUpgradeProgress] = useState<UpgradeProgress | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const isDismissed = useCallback((version: string): boolean => {
    try {
      const raw = localStorage.getItem(DISMISSED_KEY);
      if (!raw) return false;
      const dismissed: DismissedVersion = JSON.parse(raw);
      if (dismissed.current_version !== process.env.NEXT_PUBLIC_APP_VERSION) {
        localStorage.removeItem(DISMISSED_KEY);
        return false;
      }
      if (dismissed.version !== version) return false;
      return Date.now() - dismissed.timestamp < DISMISS_TTL;
    } catch {
      return false;
    }
  }, []);

  const checkForUpdate = useCallback(async (force = false) => {
    if (!isAdmin) return;

    // Capabilities describe the live deployment and must be refreshed on mount.
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* Storage may be disabled. */ }
    try {
      const url = force
        ? '/api/v1/system/update-check?force=true'
        : '/api/v1/system/update-check';
      const response = await fetch(url);

      if (!response.ok) return;

      const json = await response.json();
      const data: UpdateInfo = json.data;
      setUpdateInfo(data);

      setShowModal(data.update_available && !isDismissed(data.latest_version));
    } catch {
      // Silent fail — don't bother user with update check errors
    } finally {
      setIsChecking(false);
    }
  }, [isAdmin, isDismissed]);

  const dismissUpdate = useCallback(() => {
    setShowModal(false);
    setUpgradeProgress(null);
    if (updateInfo?.latest_version) {
      const dismissed: DismissedVersion = {
        version: updateInfo.latest_version,
        current_version: updateInfo.current_version,
        timestamp: Date.now(),
      };
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed));
    }
  }, [updateInfo]);

  const pollUpgradeStatus = useCallback((token: string, targetVersion: string, previousVersion: string, previousStartedAt: string, logFile?: string) => {
    // Clear any existing poll
    if (pollRef.current) clearInterval(pollRef.current);

    let healthPollCount = 0;
    let switchedToHealthPoll = false;
    let consecutiveErrors = 0;
    let pendingSince: number | null = Date.now();
    let pollInFlight = false;

    pollRef.current = setInterval(async () => {
      if (pollInFlight) return;
      pollInFlight = true;
      try {
        if (!switchedToHealthPoll) {
          const response = await fetch(`/api/v1/system/upgrade-status?token=${token}`, {
            signal: AbortSignal.timeout(5000),
          });
          if (response.ok) {
            consecutiveErrors = 0;
            const json = await response.json();
            const progress: UpgradeProgress = json.data;
            if (progress.step === 'done') {
              // Even a terminal script status must agree with the live process.
              switchedToHealthPoll = true;
            } else {
              setUpgradeProgress(progress);
            }

            if (progress.step === 'failed') {
              if (pollRef.current) clearInterval(pollRef.current);
              setUpgradeInProgress(false);
              return;
            }

            if (progress.step === 'pending') {
              pendingSince ??= Date.now();
              if (Date.now() - pendingSince >= PENDING_TIMEOUT) {
                switchedToHealthPoll = true;
              }
            } else {
              pendingSince = null;
            }

            if (progress.step === 'restarting') {
              switchedToHealthPoll = true;
            }
          } else {
            consecutiveErrors++;
          }
        }

        // Switch to health polling when server is explicitly restarting,
        // OR when 3+ consecutive network errors (server went down during upgrade)
        if (!switchedToHealthPoll && consecutiveErrors >= 3) {
          switchedToHealthPoll = true;
          setUpgradeProgress({
            step: 'restarting',
            progress: 90,
            message: 'Server is restarting...',
          });
        }

        if (switchedToHealthPoll) {
          healthPollCount++;
          if (healthPollCount > 30) {
            if (pollRef.current) clearInterval(pollRef.current);
            setUpgradeProgress({
              step: 'failed',
              progress: -1,
              message: 'Could not confirm whether the upgrade finished.',
              code: 'upgrade_status_lost',
              details: logFile ? { log_file: logFile } : {},
            });
            setUpgradeInProgress(false);
            return;
          }
          try {
            const healthResp = await fetch('/api/health', { signal: AbortSignal.timeout(3000) });
            if (healthResp.ok) {
              // Only the script's own "done" counts as success; a running new
              // version can still carry migration errors. Without a readable
              // status keep polling until the attempt limit reports failure.
              let finalProgress: UpgradeProgress;
              try {
                const statusResp = await fetch(`/api/v1/system/upgrade-status?token=${token}`, {
                  signal: AbortSignal.timeout(5000), cache: 'no-store',
                });
                if (!statusResp.ok) return;
                finalProgress = (await statusResp.json()).data;
              } catch {
                return;
              }
              if (finalProgress.step === 'failed') {
                if (pollRef.current) clearInterval(pollRef.current);
                setUpgradeProgress(finalProgress);
                setUpgradeInProgress(false);
                return;
              }
              if (finalProgress.step !== 'done') return;
              if (pollRef.current) clearInterval(pollRef.current);
              let confirmed = false;
              try {
                const versionResp = await fetch('/api/v1/system/update-check?force=true', {
                  signal: AbortSignal.timeout(5000),
                  cache: 'no-store',
                });
                if (versionResp.ok) {
                  const json = await versionResp.json();
                  const live = json.data;
                  confirmed = live?.current_version === targetVersion && (
                    previousVersion !== targetVersion || (
                      typeof live.started_at === 'string' &&
                      Number.isFinite(Date.parse(live.started_at)) &&
                      live.started_at !== previousStartedAt
                    )
                  );
                }
              } catch {
                // A health response alone cannot establish upgrade completion.
              }
              // Anything the updater says after its success sentence must stay readable.
              const note = confirmed ? finalProgress.message?.match(/completed successfully! (.+)$/)?.[1] : undefined;
              const warning = confirmed && (finalProgress.code === PM2_SAVE_WARNING || finalProgress.code === 'database_backup_skipped');
              setUpgradeProgress({
                ...(warning ? { code: finalProgress.code, details: finalProgress.details } : {}),
                step: confirmed ? 'done' : 'failed',
                progress: confirmed ? 100 : -1,
                message: confirmed
                  ? `Upgrade to v${targetVersion} completed!${note ? ` ${note}` : ''}`
                  : 'Server did not restart into the requested version. Check the upgrade log.',
              });
              setUpgradeInProgress(false);
              if (confirmed) {
                localStorage.removeItem(STORAGE_KEY);
                localStorage.removeItem(DISMISSED_KEY);
                if (!warning && !note) setTimeout(() => window.location.reload(), 3000);
              }
              return;
            }
          } catch {
            // Server still restarting — expected
          }
        }
      } catch {
        consecutiveErrors++;
      } finally {
        pollInFlight = false;
      }
    }, 3000);
  }, []);

  const startUpgrade = useCallback(async () => {
    if (updateInfo?.upgrade?.mode !== 'in-place') return;
    setUpgradeInProgress(true);
    setUpgradeProgress({
      step: 'starting',
      progress: 0,
      message: 'Initiating upgrade...',
    });

    // Freeze the release the admin clicked, even if another release appears later.
    const targetVersion = updateInfo?.latest_version;
    try {
      if (!targetVersion) throw new Error('Missing upgrade target');
      // Refresh process identity: localStorage may describe an earlier boot of
      // this same version, which must not count as evidence of this restart.
      const baselineResponse = await fetch('/api/v1/system/update-check?force=true', {
        signal: AbortSignal.timeout(5000), cache: 'no-store',
      });
      if (!baselineResponse.ok) throw new Error('Could not check running process');
      const baseline = (await baselineResponse.json()).data;
      if (baseline?.upgrade?.mode !== 'in-place') {
        setUpdateInfo(baseline);
        setUpgradeInProgress(false);
        setUpgradeProgress(null);
        return;
      }
      if (typeof baseline?.current_version !== 'string' ||
          typeof baseline?.started_at !== 'string' ||
          !Number.isFinite(Date.parse(baseline.started_at))) {
        throw new Error('Could not establish running process identity');
      }
      const response = await fetch('/api/v1/system/upgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        const error = (await response.json()).error ?? {};
        const failure: UpdateFailure | undefined = error.failure
          ?? (START_ERROR_CODES[error.code] ? { code: START_ERROR_CODES[error.code], details: {} } : undefined);
        setUpgradeProgress({
          step: 'failed',
          progress: -1,
          message: error.message || 'Failed to start upgrade',
          ...(failure ? { code: failure.code, details: failure.details ?? {} } : {}),
        });
        setUpgradeInProgress(false);
        return;
      }

      const { data }: { data: { token: UpgradeStart['token']; log_file?: string } } = await response.json();
      pollUpgradeStatus(data.token, targetVersion, baseline.current_version, baseline.started_at, data.log_file);
    } catch {
      setUpgradeProgress({
        step: 'failed',
        progress: -1,
        message: 'Could not start upgrade or verify the running process. Check the upgrade log.',
      });
      setUpgradeInProgress(false);
    }
  }, [pollUpgradeStatus, updateInfo]);

  const [previousAdmin, setPreviousAdmin] = useState(isAdmin);
  if (previousAdmin !== isAdmin) {
    setPreviousAdmin(isAdmin);
    setIsChecking(isAdmin);
  }
  const checkNow = useCallback((force = false) => {
    setIsChecking(true);
    return checkForUpdate(force);
  }, [checkForUpdate]);

  // Auto-check on mount
  useEffect(() => {
    if (isAdmin) {
      checkForUpdate();
    }
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [isAdmin, checkForUpdate]);

  return {
    updateInfo,
    isChecking,
    showModal: showModal || upgradeProgress?.step === 'done' || upgradeProgress?.step === 'failed',
    upgradeInProgress,
    upgradeProgress,
    checkNow,
    dismissUpdate,
    startUpgrade,
  };
}
