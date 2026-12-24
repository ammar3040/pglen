export {};

const apiProc = Bun.spawn(['bun', '--watch', 'server/index.ts'], {
  stdout: 'inherit',
  stderr: 'inherit',
});

const uiProc = Bun.spawn(['bun', 'run', 'dev:ui'], {
  stdout: 'inherit',
  stderr: 'inherit',
});

function shutdown() {
  apiProc.kill();
  uiProc.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await Promise.race([apiProc.exited, uiProc.exited]);
shutdown();
