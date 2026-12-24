export function validateVersion(value) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) {
    throw new Error('Use a stable version such as 1.0.1 (three numbers, no prefix).');
  }
  return value;
}
export function nextPatch(version) {
  validateVersion(version);
  const [major, minor, patch] = version.split('.').map(BigInt);
  return `${major}.${minor}.${patch + 1n}`;
}
export function validateRepository(repo) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error('Set repository in release.json to your public GitHub owner/repository.');
  }
  return repo;
}
export function newerThan(version, previous) {
  validateVersion(version); validateVersion(previous);
  const a = version.split('.').map(BigInt), b = previous.split('.').map(BigInt);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
export function parseArgs(args) {
  const result = { local: false, ci: false, dryRun: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--local') result.local = true;
    else if (arg === '--ci') result.ci = true;
    else if (arg === '--dry-run') result.dryRun = true;
    else if (['--version', '--repo', '--ref'].includes(arg)) {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing value for ${arg}`);
      result[arg.slice(2)] = args[++i];
    } else if (!arg.startsWith('-') && !result.version) result.version = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (result.ci && !result.local) throw new Error('--ci requires --local.');
  return result;
}
