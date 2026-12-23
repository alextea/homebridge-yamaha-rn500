'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createMock } = require('./mockReceiver');
const { Receiver, parseStatus } = require('../src/receiver');
const { parseConfig } = require('../src/settings');

let mock, state, rx;
beforeEach(async () => {
  mock = createMock();
  state = mock.state;
  await new Promise((r) => mock.server.listen(0, '127.0.0.1', r));
  rx = new Receiver({ host: '127.0.0.1', port: mock.server.address().port, minVolume: -60, maxVolume: -10, retryDelay: 5, retries: 4 });
});
afterEach(() => mock.server.close());

test('reads status', async () => {
  assert.deepEqual(await rx.status(), { on: false, volume: -20, muted: false, input: 'PHONO' });
  assert.throws(() => parseStatus('<YAMAHA_AV RC="0"></YAMAHA_AV>'));
});

test('selecting an input wakes the receiver and waits until it accepts', async () => {
  await rx.selectInput('NET RADIO');
  assert.deepEqual([state.on, state.input], [true, 'NET RADIO']);
});

test('gives up if the receiver keeps refusing, and later commands still run', async () => {
  state.on = true;
  state.refusals = 99;
  await assert.rejects(rx.selectInput('CD'), /refused/);
  state.refusals = 0;
  await rx.selectInput('CD');
  assert.equal(state.input, 'CD');
});

test('volume and mute do nothing while off', async () => {
  assert.equal(await rx.setVolumePercent(50), false);
  assert.equal(await rx.setMuted(true), false);
  assert.equal(await rx.stepVolume(1), false);
  assert.deepEqual(state.writes, []);
});

test('percentages map onto the configured range and never exceed it', async () => {
  state.on = true;
  await rx.setVolumePercent(30);
  assert.equal(state.volume, -450);
  await rx.setVolumePercent(100);
  assert.equal(state.volume, -100);
  await rx.setVolumePercent(500);
  assert.equal(state.volume, -100);
  assert.equal(rx.percentFor(-45), 30);
  assert.equal(rx.percentFor(5), 100);
  rx.maxVolume = -10.3; // not a multiple of 0.5: must round down
  await rx.setVolumePercent(100);
  assert.equal(state.volume, -105);
});

test('0% mutes but keeps the level; a higher value unmutes', async () => {
  state.on = true;
  await rx.setVolumePercent(0);
  assert.deepEqual([state.muted, state.volume], [true, -200]);
  await rx.setVolumePercent(40);
  assert.deepEqual([state.muted, state.volume], [false, -400]);
});

test('rapid volume presses all count, one request at a time, and stop at the limit', async () => {
  state.on = true;
  await Promise.all(Array.from({ length: 5 }, () => rx.stepVolume(1)));
  assert.equal(state.volume, -150);
  await Promise.all(Array.from({ length: 10 }, () => rx.stepVolume(1)));
  assert.equal(state.volume, -100);
  assert.equal(state.overlap, false);
});

test('volume up leaves a knob-set level above the limit alone', async () => {
  state.on = true;
  state.volume = -50;
  await rx.stepVolume(1);
  assert.equal(state.volume, -50);
});

test('play/pause controls players, and mutes other inputs', async () => {
  state.on = true;
  await rx.playPause();
  assert.equal(state.muted, true);
  state.input = 'AirPlay';
  await rx.playPause();
  assert.equal(state.playing, false);
  await rx.playPause();
  assert.equal(state.playing, true);
});

test('config: defaults, bad values and unknown inputs', () => {
  const warnings = [];
  const c = parseConfig({ host: 'x', maxVolume: 20, inputs: [{ input: 'PHONO' }, { input: 'HDMI1' }, { input: 'PHONO' }] }, (m) => warnings.push(m));
  assert.equal(c.maxVolume, 16.5);
  assert.deepEqual(c.inputs.map((i) => i.input), ['PHONO']);
  assert.equal(warnings.length, 2);
  const d = parseConfig({});
  assert.equal(d.maxVolume, -10);
  assert.deepEqual(d.inputs.map((i) => i.name), ['AirPlay', 'Phono', 'Net Radio']);
  assert.ok(parseConfig({ minVolume: 0 }).minVolume < -10);
});
