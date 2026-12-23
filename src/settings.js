'use strict';

const PLUGIN_NAME = 'homebridge-yamaha-rn500';
const PLATFORM_NAME = 'YamahaRN500';

// Every selectable input the R-N500 reports (Main_Zone > Input > Input_Sel_Item).
// A position here is the input's HomeKit Identifier (plus 1), so only ever append.
const RECEIVER_INPUTS = [
  'Spotify', 'NET RADIO', 'SERVER', 'AirPlay', 'USB', 'TUNER', 'PHONO', 'CD',
  'OPTICAL1', 'OPTICAL2', 'COAXIAL1', 'COAXIAL2', 'LINE1', 'LINE2', 'LINE3',
];

// Limits of the receiver itself, in dB (from its desc.xml).
const RECEIVER_MIN_DB = -80.5;
const RECEIVER_MAX_DB = 16.5;

const DEFAULT_INPUTS = [
  { input: 'AirPlay', name: 'AirPlay', switch: true },
  { input: 'PHONO', name: 'Phono', switch: true },
  { input: 'NET RADIO', name: 'Net Radio', switch: true },
];

function number(value, fallback, min, max) {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

/** Turn the raw Homebridge config into safe values. Problems are passed to `warn`. */
function parseConfig(config, warn = () => {}) {
  const maxVolume = number(config.maxVolume, -10, RECEIVER_MIN_DB + 1, RECEIVER_MAX_DB);
  let minVolume = number(config.minVolume, -60, RECEIVER_MIN_DB, RECEIVER_MAX_DB);
  if (minVolume >= maxVolume) {
    warn(`minVolume (${minVolume}) must be below maxVolume (${maxVolume}); using ${RECEIVER_MIN_DB}.`);
    minVolume = RECEIVER_MIN_DB;
  }

  const inputs = [];
  const configured = Array.isArray(config.inputs) && config.inputs.length ? config.inputs : DEFAULT_INPUTS;
  for (const entry of configured) {
    const index = RECEIVER_INPUTS.indexOf(entry?.input);
    if (index < 0) {
      warn(`Ignoring unknown input "${entry?.input}". Valid: ${RECEIVER_INPUTS.join(', ')}.`);
    } else if (inputs.some((i) => i.input === entry.input)) {
      warn(`Ignoring duplicate input "${entry.input}".`);
    } else {
      inputs.push({
        input: entry.input,
        name: String(entry.name || entry.input).trim(),
        switch: entry.switch !== false,
        identifier: index + 1,
      });
    }
  }

  return {
    host: String(config.host || '').trim(),
    name: config.name || 'Receiver',
    volumeName: config.volumeName || 'Receiver Volume',
    volumeFan: config.volumeFan !== false,
    minVolume,
    maxVolume,
    volumeStep: number(config.volumeStep, 1, 0.5, 5),
    pollInterval: number(config.pollInterval, 5, 2, 300),
    inputs,
  };
}

module.exports = { PLUGIN_NAME, PLATFORM_NAME, RECEIVER_INPUTS, parseConfig };
