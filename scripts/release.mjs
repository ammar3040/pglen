import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
import { parseArgs, validateVersion, nextPatch, newerThan, validateRepository } from './release-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const run = (command, args, capture = false) => {
  const result = spawnSync(command, args, { cwd: root, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8', shell: false });
  if (result.error) throw new Error(`Cannot run ${command}: ${result.error.message}. Install Bun, Node.js and (for all-platform builds) GitHub CLI.`);
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}). ${capture ? result.stderr : ''}`);
  return result.stdout?.trim();
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let lock;
try {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(fs.readFileSync('release.json', 'utf8'));
  let version = args.version;
  if (!version) {
    if (!process.stdin.isTTY) throw new Error('Supply a version: bun run app 1.0.1');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try { version = (await prompt.question(`Release version [${nextPatch(config.version)}]: `)).trim() || nextPatch(config.version); }
    finally { prompt.close(); }
  }
  validateVersion(version);
  if (!args.ci && !newerThan(version, config.version)) throw new Error(`Version must be newer than ${config.version}.`);
  const repository = validateRepository(args.repo || process.env.PGLENS_RELEASE_REPOSITORY || config.repository);
  const ref = args.ref || config.ref || 'main';
  if (args.dryRun) {
    console.log(JSON.stringify({ version, repository, ref, mode: args.local ? process.platform : 'Windows + Linux + macOS CI', output: `release/${version}` }, null, 2));
    process.exit(0);
  }
  lock = fs.openSync('.release.lock', 'wx');
  if (args.local) {
    if (!['win32', 'linux', 'darwin'].includes(process.platform)) throw new Error('Unsupported build OS.');
    const hasNotarizeAuth = Boolean(
      (process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID) ||
      (process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER),
    );
    const hasMacSigning = Boolean(process.env.CSC_LINK && hasNotarizeAuth);
    const hasWinSigning = Boolean(process.env.CSC_LINK);
    if (process.platform === 'darwin' && args.ci && !hasMacSigning) {
      throw new Error(
        'macOS production releases require Apple Developer ID signing and notarization to pass Gatekeeper without malware warnings. Add MAC_CSC_LINK, MAC_CSC_KEY_PASSWORD, APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, and APPLE_TEAM_ID in GitHub Actions Secrets (see RELEASING.md).',
      );
    }
    if (process.platform === 'darwin' && !hasMacSigning) {
      console.log('Local dev macOS build without Apple secrets — NOT suitable for public distribution (Gatekeeper will warn).');
      process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
    }
    if (process.platform === 'win32' && !hasWinSigning) {
      console.log('No Windows signing certificate set — skipping signing while keeping icon and metadata embedded.');
    }
    run('bun', ['install']);
    run('bun', ['run', 'typecheck']);
    run('bun', ['run', 'test:release']);
    run('bun', ['run', 'build']);
    run('bun', ['run', 'build:electron']);
    const { build, Platform, Arch } = await import('electron-builder');
    const [owner, repo] = repository.split('/');
    const platform = process.platform === 'win32' ? Platform.WINDOWS : process.platform === 'darwin' ? Platform.MAC : Platform.LINUX;
    const targets =
      process.platform === 'win32'
        ? ['nsis', 'portable']
        : process.platform === 'darwin'
          ? ['dmg', 'zip']
          : ['deb', 'AppImage'];
    await build({
      targets: platform.createTarget(targets, process.platform === 'darwin' ? Arch.universal : Arch.x64),
      publish: 'never',
      config: {
        extraMetadata: { version },
        directories: { output: `release/${version}` },
        publish: [{ provider: 'github', owner, repo, releaseType: 'release' }],
        ...(process.platform === 'win32' && !hasWinSigning ? { win: { signExecutable: false } } : {}),
        ...(process.platform === 'darwin'
          ? hasMacSigning
            ? {
                mac: {
                  forceCodeSigning: true,
                  hardenedRuntime: true,
                  gatekeeperAssess: true,
                  entitlements: 'electron/entitlements.mac.plist',
                  entitlementsInherit: 'electron/entitlements.mac.plist',
                  notarize: true,
                },
              }
            : { mac: { identity: null, hardenedRuntime: false, notarize: false, gatekeeperAssess: false } }
          : {}),
      },
    });
  } else {
    run('gh', ['auth', 'status']);
    if (run('gh', ['api', `repos/${repository}`, '--jq', '.private'], true) !== 'false') {
      throw new Error('Use a public release repository so installed apps can download updates without embedding credentials.');
    }
    const published = JSON.parse(run('gh', ['release', 'list', '--repo', repository, '--limit', '100', '--json', 'tagName'], true));
    for (const release of published) {
      const previous = release.tagName.replace(/^v/, '');
      if (/^\d+\.\d+\.\d+$/.test(previous) && !newerThan(version, previous)) {
        throw new Error(`Version must be newer than existing release ${release.tagName}.`);
      }
    }
    const requestId = randomUUID();
    run('gh', ['workflow', 'run', 'release.yml', '--repo', repository, '--ref', ref, '-f', `version=${version}`, '-f', `request_id=${requestId}`]);
    console.log(`Building ${version} from committed ${repository}@${ref}. Local uncommitted edits are not uploaded.`);
    let runId;
    for (let attempt = 0; attempt < 30 && !runId; attempt++) {
      const runs = JSON.parse(run('gh', ['run', 'list', '--repo', repository, '--workflow', 'release.yml', '--event', 'workflow_dispatch', '--limit', '50', '--json', 'databaseId,displayTitle'], true));
      runId = runs.find((entry) => entry.displayTitle === `PgLens ${version} ${requestId}`)?.databaseId;
      if (!runId) await sleep(2000);
    }
    if (!runId) throw new Error('Workflow started, but its run ID was not found. Check GitHub Actions before retrying.');
    run('gh', ['run', 'watch', String(runId), '--repo', repository, '--exit-status']);
    run('gh', ['run', 'download', String(runId), '--repo', repository, '--dir', `release/${version}`]);
    console.log(`All installers downloaded. Review the draft v${version} release on GitHub, then Publish to deliver updates.`);
  }
  if (!args.ci) fs.writeFileSync('release.json', JSON.stringify({ ...config, version, repository, ref }, null, 2) + '\n');
  console.log(`Completed PgLens ${version}: ${path.join(root, 'release', version)}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (lock !== undefined) { fs.closeSync(lock); fs.unlinkSync('.release.lock'); }
}
