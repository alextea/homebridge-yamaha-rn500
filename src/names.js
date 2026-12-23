'use strict';

// Remembers names given in the Home app. The receiver tile is an external accessory, which
// Homebridge does not cache, so without this its names would reset on every restart.

const fs = require('node:fs');

class NameStore {
  constructor(file, warn = () => {}) {
    this.file = file;
    this.warn = warn;
    this.names = {};
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        this.names = saved;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        warn(`Could not read saved names: ${error.message}`);
      }
    }
  }

  /** The Home app name, unless the name in the config has changed since it was set. */
  get(key, configName) {
    const saved = this.names[key];
    return saved?.from === configName && typeof saved.name === 'string' ? saved.name : configName;
  }

  /** Save a name and return the one now in effect. An empty name goes back to the config's. */
  set(key, configName, value) {
    const name = String(value ?? '').trim() || configName;
    if (name !== this.get(key, configName)) {
      if (name === configName) {
        delete this.names[key];
      } else {
        this.names[key] = { from: configName, name };
      }
      this.save();
    }
    return name;
  }

  save() {
    try {
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.names, null, 2));
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (error) {
      this.warn(`Could not save names: ${error.message}`);
    }
  }
}

module.exports = { NameStore };
