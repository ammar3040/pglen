import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateVersion, nextPatch, newerThan, parseArgs, validateRepository } from './release-lib.mjs';
test('validates stable version and rejects unsafe/ambiguous input', () => {
  assert.equal(validateVersion('1.0.1'), '1.0.1');
  for (const value of ['v1.0.1', '1.0', '01.0.1', '1.0.1;echo', '1.0.1-beta', '../1.0.1']) assert.throws(() => validateVersion(value));
});
test('suggests next patch and compares numerically', () => {
  assert.equal(nextPatch('1.0.9'), '1.0.10');
  assert.equal(newerThan('1.0.10', '1.0.9'), true);
  assert.equal(newerThan('1.0.0', '1.0.0'), false);
  assert.equal(newerThan('1.9.9', '2.0.0'), false);
});
test('supports positional or flagged version and rejects unknown options', () => {
  assert.equal(parseArgs(['1.0.1']).version, '1.0.1');
  assert.equal(parseArgs(['--', '--local', '--version', '1.0.1']).local, true);
  assert.throws(() => parseArgs(['--version']));
  assert.throws(() => parseArgs(['--ci']));
  assert.throws(() => parseArgs(['--publish']));
});
test('requires an explicit repository without URL or command characters', () => {
  assert.equal(validateRepository('my-org/PgLens'), 'my-org/PgLens');
  for (const value of ['', 'https://github.com/a/b', 'a/b/c', 'a/b;rm']) assert.throws(() => validateRepository(value));
});
