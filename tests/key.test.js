import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { loadServiceAccount } from '../src/auth.js';
import { toUserMessage } from '../src/errors.js';

// A throwaway key made for the test. It is not a real credential and is deleted afterwards.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-key-test-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const EMAIL = 'robot-account@example-project.iam.gserviceaccount.com';
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });
const goodKey = { type: 'service_account', client_email: EMAIL, private_key: PEM };

function keyFile(name, content) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
}

// Runs the check and returns its safe message, or null if the key was accepted.
function messageFor(file) {
  try {
    loadServiceAccount(file);
    return null;
  } catch (err) {
    return toUserMessage(err);
  }
}

test('accepts a valid key and returns the email and key', () => {
  assert.deepEqual(loadServiceAccount(keyFile('good.json', goodKey)), { email: EMAIL, key: PEM });
});

test('accepts a key saved with a byte order mark', () => {
  assert.equal(messageFor(keyFile('bom.json', '\uFEFF' + JSON.stringify(goodKey))), null);
});

test('rejects a file that is not JSON', () => {
  assert.match(messageFor(keyFile('text.json', 'this is not json')), /not valid JSON/);
});

test('rejects JSON that is not a service account key', () => {
  for (const [name, content] of Object.entries({
    'empty.json': {},
    'array.json': [],
    'null.json': 'null',
    'oauth-client.json': { installed: { client_id: 'x' } },
    'no-key.json': { type: 'service_account', client_email: EMAIL },
    'no-email.json': { type: 'service_account', private_key: PEM },
    'wrong-type.json': { ...goodKey, type: 'authorized_user' },
  })) {
    assert.match(messageFor(keyFile(name, content)), /not a service account key/, name);
  }
});

test('rejects a damaged private key', () => {
  // Half the key body is lost, as with a bad copy and paste.
  const lines = PEM.trim().split('\n');
  const half = [lines[0], ...lines.slice(1, -1).slice(0, 8), lines.at(-1)].join('\n');
  assert.notEqual(half, PEM.trim());
  assert.match(messageFor(keyFile('damaged.json', { ...goodKey, private_key: half })), /private key .* is damaged/);
  assert.match(messageFor(keyFile('not-pem.json', { ...goodKey, private_key: 'not a key' })), /is damaged/);
});

test('rejects a folder', () => {
  const folder = path.join(dir, 'folder.json');
  fs.mkdirSync(folder);
  assert.match(messageFor(folder), /could not be read/);
});

test('key errors never include the path, the email or the key', () => {
  const files = [
    keyFile('secret-name-1.json', 'nope'),
    keyFile('secret-name-2.json', { type: 'service_account', client_email: EMAIL }),
    keyFile('secret-name-3.json', { ...goodKey, private_key: 'BEGIN PRIVATE KEY garbage' }),
  ];
  for (const file of files) {
    const msg = messageFor(file);
    assert.doesNotMatch(msg, /secret-name|iam\.gserviceaccount\.com|PRIVATE KEY|garbage/, msg);
    assert.equal(msg.includes('\n'), false, 'one line only');
  }
});
