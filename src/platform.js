'use strict';

const path = require('node:path');

const { NameStore } = require('./names');
const { PLUGIN_NAME, PLATFORM_NAME, parseConfig } = require('./settings');
const { Receiver } = require('./receiver');
const { version } = require('../package.json');

class YamahaPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.api = api;
    this.cached = new Map();
    this.updaters = [];
    this.status = undefined;
    this.failures = 0;
    this.config = parseConfig(config || {}, (message) => log.warn(message));

    if (!this.config.host) {
      log.error('No receiver address set ("host"); the plugin will not start.');
      return;
    }
    this.receiver = new Receiver({ ...this.config, port: config.port });
    this.names = new NameStore(path.join(api.user.storagePath(), `${PLUGIN_NAME}.json`), (message) => log.warn(message));
    api.on('didFinishLaunching', () => this.start());
    api.on('shutdown', () => clearInterval(this.timer));
  }

  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
  }

  start() {
    this.addReceiverTile();
    if (this.config.volumeFan) {
      this.addVolumeFan();
    }
    this.config.inputs.filter((i) => i.switch).forEach((i) => this.addInputSwitch(i));

    // Whatever is left was removed from the config.
    if (this.cached.size) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [...this.cached.values()]);
      this.cached.clear();
    }
    this.refresh();
    this.timer = setInterval(() => this.refresh(), this.config.pollInterval * 1000);
  }

  // --- state -----------------------------------------------------------------------

  async refresh() {
    if (this.refreshing) {
      return;
    }
    this.refreshing = true;
    try {
      this.status = await this.receiver.status();
      if (this.failures >= 3) {
        this.log.info('Receiver is responding again.');
      }
      this.failures = 0;
      this.updaters.forEach((update) => update(this.status));
    } catch (error) {
      this.failures++;
      this.log.debug('Status check failed:', error.message);
      if (this.failures === 3) {
        this.status = undefined;
        this.log.warn(`Receiver at ${this.config.host} is not responding: ${error.message}`);
      }
    } finally {
      this.refreshing = false;
    }
  }

  failure() {
    const { HapStatusError, HAPStatus } = this.api.hap;
    return new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  /** Reads answer from the last poll, so HomeKit never waits on the receiver. */
  bindGet(characteristic, read) {
    characteristic.onGet(() => {
      if (!this.status) {
        throw this.failure();
      }
      return read(this.status);
    });
    this.updaters.push((status) => characteristic.updateValue(read(status)));
  }

  /** Run a command, then show HomeKit what the receiver actually did. */
  async run(description, command) {
    this.log.info(description);
    try {
      if ((await command()) === false) {
        this.log.info(`Ignored "${description}": the receiver is off.`);
      }
    } catch (error) {
      this.log.warn(`${description} failed: ${error.message}`);
      throw this.failure();
    } finally {
      // Delayed so HomeKit has finished its write before a differing value is pushed.
      setTimeout(() => this.refresh(), 700);
    }
  }

  // --- accessories -----------------------------------------------------------------

  describe(accessory, serial) {
    const { Service, Characteristic } = this.api.hap;
    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Yamaha')
      .setCharacteristic(Characteristic.Model, 'R-N500')
      .setCharacteristic(Characteristic.SerialNumber, `RN500-${serial}`)
      .setCharacteristic(Characteristic.FirmwareRevision, version);
  }

  uuid(id) {
    return this.api.hap.uuid.generate(`${PLUGIN_NAME}:${id}`);
  }

  /** Get or create a bridged accessory. */
  bridged(id, name) {
    const uuid = this.uuid(id);
    let accessory = this.cached.get(uuid);
    if (accessory) {
      this.cached.delete(uuid);
    } else {
      accessory = new this.api.platformAccessory(name, uuid);
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    }
    this.describe(accessory, id.replace(/\W/g, '-'));
    return accessory;
  }

  /** Show a name in HomeKit and remember it if it is changed there. */
  bindName(service, key, configName) {
    const characteristic = service.getCharacteristic(this.api.hap.Characteristic.ConfiguredName);
    characteristic.updateValue(this.names.get(key, configName));
    characteristic.onSet((value) => {
      const name = this.names.set(key, configName, value);
      if (name !== value) {
        setTimeout(() => characteristic.updateValue(name), 700);
      }
    });
  }

  addInputSwitch({ input, name }) {
    const { Service, Characteristic } = this.api.hap;
    const accessory = this.bridged(`input:${input}`, name);
    const service = accessory.getService(Service.Switch) || accessory.addService(Service.Switch, name);
    const on = service.getCharacteristic(Characteristic.On);
    this.bindGet(on, (status) => status.on && status.input === input);
    on.onSet(async (value) => {
      if (value) {
        await this.run(`Select input ${name}`, () => this.receiver.selectInput(input));
      } else {
        // "Off" has no meaning for an input; put the switch back to the real state.
        setTimeout(() => this.refresh(), 700);
      }
    });
  }

  addVolumeFan() {
    const { Service, Characteristic } = this.api.hap;
    const name = this.config.volumeName;
    const accessory = this.bridged('volume', name);
    const service = accessory.getService(Service.Fan) || accessory.addService(Service.Fan, name);

    const on = service.getCharacteristic(Characteristic.On);
    this.bindGet(on, (status) => status.on && !status.muted);
    on.onSet((value) => this.run(value ? 'Unmute' : 'Mute', () => this.receiver.setMuted(!value)));

    const speed = service.getCharacteristic(Characteristic.RotationSpeed);
    this.bindGet(speed, (status) => this.receiver.percentFor(status.volume));
    speed.onSet((value) => this.run(`Set volume to ${value}%`, () => this.receiver.setVolumePercent(value)));
  }

  addReceiverTile() {
    const { Service, Characteristic, Categories } = this.api.hap;
    const { name, inputs, volumeStep } = this.config;
    const accessory = new this.api.platformAccessory(name, this.uuid('receiver'), Categories.AUDIO_RECEIVER);
    this.describe(accessory, 'receiver');

    const tv = accessory.addService(Service.Television, name, 'receiver');
    this.bindName(tv, 'receiver', name);
    tv.setCharacteristic(Characteristic.SleepDiscoveryMode, Characteristic.SleepDiscoveryMode.ALWAYS_DISCOVERABLE);

    const active = tv.getCharacteristic(Characteristic.Active);
    this.bindGet(active, (status) => (status.on ? 1 : 0));
    active.onSet((value) => this.run(value ? 'Power on' : 'Power off', () => this.receiver.setPower(Boolean(value))));

    // 0 matches no input: the receiver is on a source that isn't in the config.
    const selected = tv.getCharacteristic(Characteristic.ActiveIdentifier);
    this.bindGet(selected, (status) => inputs.find((i) => i.input === status.input)?.identifier ?? 0);
    selected.onSet(async (identifier) => {
      const choice = inputs.find((i) => i.identifier === identifier);
      if (choice) {
        await this.run(`Select input ${choice.name}`, () => this.receiver.selectInput(choice.input));
      }
    });

    const { RemoteKey } = Characteristic;
    tv.getCharacteristic(RemoteKey).onSet(async (key) => {
      if (key === RemoteKey.PLAY_PAUSE || key === RemoteKey.SELECT) {
        await this.run('Remote: play/pause', () => this.receiver.playPause());
      } else if (key === RemoteKey.ARROW_RIGHT || key === RemoteKey.NEXT_TRACK) {
        await this.run('Remote: next track', () => this.receiver.skip(true));
      } else if (key === RemoteKey.ARROW_LEFT || key === RemoteKey.PREVIOUS_TRACK) {
        await this.run('Remote: previous track', () => this.receiver.skip(false));
      }
    });

    for (const { input, name: inputName, identifier } of inputs) {
      const source = accessory.addService(Service.InputSource, inputName, input);
      source.setCharacteristic(Characteristic.Identifier, identifier)
        .setCharacteristic(Characteristic.IsConfigured, Characteristic.IsConfigured.CONFIGURED)
        .setCharacteristic(Characteristic.InputSourceType, Characteristic.InputSourceType.OTHER)
        .setCharacteristic(Characteristic.CurrentVisibilityState, Characteristic.CurrentVisibilityState.SHOWN);
      this.bindName(source, `input:${input}`, inputName);
      tv.addLinkedService(source);
    }

    const speaker = accessory.addService(Service.TelevisionSpeaker, `${name} Speaker`, 'speaker');
    speaker.setCharacteristic(Characteristic.Active, Characteristic.Active.ACTIVE)
      .setCharacteristic(Characteristic.VolumeControlType, Characteristic.VolumeControlType.ABSOLUTE);
    const mute = speaker.getCharacteristic(Characteristic.Mute);
    this.bindGet(mute, (status) => status.muted);
    mute.onSet((value) => this.run(value ? 'Mute' : 'Unmute', () => this.receiver.setMuted(Boolean(value))));
    const volume = speaker.getCharacteristic(Characteristic.Volume);
    this.bindGet(volume, (status) => this.receiver.percentFor(status.volume));
    volume.onSet((value) => this.run(`Set volume to ${value}%`, () => this.receiver.setVolumePercent(value)));
    speaker.getCharacteristic(Characteristic.VolumeSelector).onSet((direction) => {
      const up = direction === Characteristic.VolumeSelector.INCREMENT;
      return this.run(up ? 'Volume up' : 'Volume down', () => this.receiver.stepVolume(up ? volumeStep : -volumeStep));
    });
    tv.addLinkedService(speaker);

    // Not bridged: iOS only shows a television-type accessory's remote when it is paired separately.
    this.api.publishExternalAccessories(PLUGIN_NAME, [accessory]);
  }
}

module.exports = { YamahaPlatform };
