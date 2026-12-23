# homebridge-yamaha-rn500

Local Homebridge plugin for the Yamaha R-N500. Plain JavaScript: no dependencies, no build step.

It exists because the R-N500 has no MusicCast API (which rules out `homebridge-yamaha-avr`), and
its system config reply has no input-name list (which breaks `homebridge-yamaha-zone-tv` and
`homebridge-yamaha-receiver`).

## What it adds to HomeKit

- **Receiver tile**: power, input picker, and the Control Centre remote (volume buttons,
  play/pause, skip). Published separately, so add it by hand in the Home app: Add Accessory >
  More options, then the Homebridge PIN.
- **Input switches**: turn the receiver on and select that input. Switching one off does nothing.
- **Volume fan**, for Siri: 0-100% maps to `minVolume`-`maxVolume` in dB; off or 0% mutes.

Volume and mute are ignored while the receiver is off. HomeKit never sets a level above
`maxVolume`, but the knob, the remote control and AirPlay still can.

### Siri and the volume fan

Rename the fan in the Home app to something without "volume" in it. "Stereo" works. With
"Receiver Volume" the command never reached the plugin, and with "Amp" Siri chose the lights.

## Config

```json
{
  "platform": "YamahaRN500",
  "name": "Receiver",
  "host": "192.168.1.50",
  "maxVolume": -10,
  "minVolume": -60,
  "inputs": [
    { "input": "AirPlay", "name": "AirPlay", "switch": true },
    { "input": "PHONO", "name": "Phono", "switch": true },
    { "input": "NET RADIO", "name": "Net Radio", "switch": true }
  ]
}
```

Other options: `volumeStep` (dB, default 1), `volumeFan`, `volumeName`, `pollInterval` (seconds,
default 5). Valid inputs are listed in `src/settings.js`. Names of the tile and its inputs come
from the config, so renames made in the Home app may not survive a restart.

## Code

- `src/receiver.js`: XML client and volume logic, with no Homebridge imports
- `src/platform.js`: HomeKit mapping
- `npm test`: runs against `test/mockReceiver.js`, never the real receiver
