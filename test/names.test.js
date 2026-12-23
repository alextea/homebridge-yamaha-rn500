'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NameStore } = require('../src/names');

const tempFile = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rn500-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  return path.join(dir, 'names.json');
};

test('names survive a restart, until the config name changes', (t) => {
  const file = tempFile(t);
  assert.equal(new NameStore(file).set('input:PHONO', 'Phono', 'Turntable'), 'Turntable');
  assert.equal(new NameStore(file).get('input:PHONO', 'Phono'), 'Turntable');
  assert.equal(new NameStore(file).get('input:PHONO', 'Records'), 'Records');
});

test('an empty or original name goes back to the config, and unchanged names write nothing', (t) => {
  const file = tempFile(t);
  const names = new NameStore(file);
  names.set('receiver', 'Receiver', 'Receiver');
  assert.equal(fs.existsSync(file), false);
  names.set('receiver', 'Receiver', 'Hi-Fi');
  assert.equal(names.set('receiver', 'Receiver', ' '), 'Receiver');
  assert.equal(new NameStore(file).get('receiver', 'Receiver'), 'Receiver');
});

test('a damaged or unwritable file only warns', (t) => {
  const file = tempFile(t);
  const warnings = [];
  fs.writeFileSync(file, '{broken');
  assert.equal(new NameStore(file, (m) => warnings.push(m)).get('receiver', 'Receiver'), 'Receiver');
  const missing = new NameStore(path.join(file, 'nope', 'x.json'), (m) => warnings.push(m));
  assert.equal(missing.set('receiver', 'Receiver', 'Hi-Fi'), 'Hi-Fi');
  assert.ok(warnings.length >= 2);
});
