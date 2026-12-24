export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  allowPrerelease: boolean;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(silent?: boolean, runAfter?: boolean): void;
  on(event: string, listener: (...args: any[]) => void): unknown;
}
export interface UpdateUI {
  message(text: string): Promise<void>;
  confirm(text: string, action: string): Promise<boolean>;
  prepareToRestart(): Promise<void>;
}

export interface ReleaseNotice {
  version: string;
  platform: 'windows' | 'macos' | 'linux';
  downloadUrl: string;
  fileName: string | null;
  releaseNotes: string | null;
}

export interface ReleaseNotifierOptions {
  currentVersion: string;
  platform: 'windows' | 'macos' | 'linux';
  repository: string;
  updateApiUrl?: string;
  fetchImpl?: typeof fetch;
  onNotify: (notice: ReleaseNotice) => void;
  onUpToDate?: (currentVersion: string) => void;
  onError?: (message: string) => void;
}

function isNewerSemver(candidate: string, current: string): boolean {
  const parse = (raw: string) => {
    const clean = raw.trim().replace(/^v/i, '');
    const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(clean);
    if (!m || !m[1] || !m[2] || !m[3]) return null;
    return [BigInt(m[1]), BigInt(m[2]), BigInt(m[3])] as const;
  };
  const a = parse(candidate);
  const b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i]! !== b[i]!) return a[i]! > b[i]!;
  }
  return false;
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch {
    return false;
  }
}

function pickPreferredAsset(
  platform: 'windows' | 'macos' | 'linux',
  assets: Array<{ name?: string; browser_download_url?: string }>,
  allowedPrefix: string,
): { name: string; url: string } | null {
  const matches: Array<{ name: string; url: string; priority: number }> = [];
  for (const asset of assets) {
    const name = asset.name?.trim() ?? '';
    const url = asset.browser_download_url?.trim() ?? '';
    if (!name || !url || !url.startsWith(allowedPrefix)) continue;
    const lower = name.toLowerCase();
    if (lower.endsWith('.blockmap') || lower.endsWith('.yml')) continue;
    if (platform === 'windows' && lower.endsWith('.exe')) {
      matches.push({ name, url, priority: lower.includes('setup') ? 0 : lower.includes('portable') ? 1 : 2 });
    } else if (platform === 'macos' && (lower.endsWith('.dmg') || lower.endsWith('.zip'))) {
      matches.push({ name, url, priority: lower.endsWith('.dmg') ? 0 : 1 });
    } else if (platform === 'linux' && (lower.endsWith('.deb') || lower.endsWith('.appimage'))) {
      matches.push({ name, url, priority: lower.endsWith('.deb') ? 0 : 1 });
    }
  }
  matches.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  const best = matches[0];
  return best ? { name: best.name, url: best.url } : null;
}

export function createReleaseNotifier(opts: ReleaseNotifierOptions) {
  const fetchFn = opts.fetchImpl ?? fetch;
  let busy = false;
  let notifiedVersion: string | null = null;
  let latestNotice: ReleaseNotice | null = null;

  async function fetchFromCustomApi(apiUrl: string): Promise<ReleaseNotice | null> {
    const endpoint = new URL(apiUrl);
    endpoint.searchParams.set('platform', opts.platform);
    const res = await fetchFn(endpoint.toString(), {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`Update API returned HTTP ${res.status}`);
    const data = (await res.json()) as {
      available?: boolean;
      version?: string | null;
      downloadUrl?: string | null;
      fileName?: string | null;
      releaseNotes?: string | null;
    };
    if (!data.available || !data.version || !data.downloadUrl) return null;
    const resolvedUrl = new URL(data.downloadUrl, endpoint.origin).toString();
    if (!isSafeExternalUrl(resolvedUrl)) return null;
    return {
      version: data.version.trim().replace(/^v/i, ''),
      platform: opts.platform,
      downloadUrl: resolvedUrl,
      fileName: data.fileName ?? null,
      releaseNotes: data.releaseNotes ?? null,
    };
  }

  async function fetchFromGitHub(): Promise<ReleaseNotice | null> {
    const res = await fetchFn(`https://api.github.com/repos/${opts.repository}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'PgLens-Desktop' },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`Release check returned HTTP ${res.status}`);
    const data = (await res.json()) as {
      tag_name?: string;
      body?: string | null;
      draft?: boolean;
      prerelease?: boolean;
      html_url?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    if (data.draft || data.prerelease || !data.tag_name) return null;
    const version = data.tag_name.trim().replace(/^v/i, '');
    const prefix = `https://github.com/${opts.repository}/releases/download/`;
    const asset = Array.isArray(data.assets) ? pickPreferredAsset(opts.platform, data.assets, prefix) : null;
    const fallbackUrl =
      data.html_url && data.html_url.startsWith(`https://github.com/${opts.repository}/releases/`)
        ? data.html_url
        : `https://github.com/${opts.repository}/releases/latest`;
    const downloadUrl = asset?.url ?? fallbackUrl;
    if (!isSafeExternalUrl(downloadUrl)) return null;
    const firstNote = data.body
      ?.split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !/^sha[- ]?256:/i.test(line));
    return {
      version,
      platform: opts.platform,
      downloadUrl,
      fileName: asset?.name ?? null,
      releaseNotes: firstNote ?? null,
    };
  }

  return {
    getLatestNotice: () => latestNotice,
    async check(userInitiated = false): Promise<ReleaseNotice | null> {
      if (busy) return latestNotice;
      busy = true;
      try {
        const notice = opts.updateApiUrl?.trim()
          ? await fetchFromCustomApi(opts.updateApiUrl.trim())
          : await fetchFromGitHub();
        if (notice && isNewerSemver(notice.version, opts.currentVersion)) {
          latestNotice = notice;
          if (userInitiated || notifiedVersion !== notice.version) {
            notifiedVersion = notice.version;
            opts.onNotify(notice);
          }
          return notice;
        }
        latestNotice = null;
        if (userInitiated) opts.onUpToDate?.(opts.currentVersion);
        return null;
      } catch (err) {
        if (userInitiated) {
          opts.onError?.(err instanceof Error ? err.message : String(err));
        }
        return null;
      } finally {
        busy = false;
      }
    },
  };
}

export function createUpdateController(updater: Updater, ui: UpdateUI) {
  let busy = false;
  let manual = false;
  let downloaded = false;
  let availableVersion: string | null = null;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  const install = async () => {
    if (await ui.confirm('The update is ready. Restart PgLens to install it? Your saved connections will be kept.', 'Restart and install')) {
      await ui.prepareToRestart();
      updater.quitAndInstall(false, true);
    }
  };
  updater.on('error', (error: Error) => { console.warn('PgLens update failed:', error.message); });
  updater.on('update-not-available', () => {
    if (manual) void ui.message('You are using the latest published version.');
  });
  updater.on('update-downloaded', () => { downloaded = true; });
  updater.on('update-available', (info: { version: string }) => { availableVersion = info.version; });
  return {
    async check(userInitiated = false) {
      if (busy) { if (userInitiated) await ui.message('An update check or download is already running.'); return; }
      busy = true;
      manual = userInitiated;
      try {
        if (downloaded) { await install(); return; }
        availableVersion = null;
        await updater.checkForUpdates();
        if (availableVersion && await ui.confirm(`PgLens ${availableVersion} is available. Download the update?`, 'Download')) {
          manual = true;
          await updater.downloadUpdate();
          if (downloaded) await install();
        }
      } catch (error) {
        if (manual) await ui.message(`Could not update PgLens. Your current version is unchanged. ${error instanceof Error ? error.message : String(error)}`);
      } finally { busy = false; manual = false; }
    },
  };
}
