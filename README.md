# homebridge-yamaha-rn500

[Homebridge](https://homebridge.io) plugin for the Yamaha R-N500 network receiver. It talks to
the receiver directly over your local network, with no cloud service or account.

## What it adds to HomeKit

- **Receiver tile**: power, input picker, and the Control Centre remote (volume buttons,
  play/pause, skip).
- **Input switches**: turn the receiver on and select that input, by Siri or in scenes.
  Switching one off does nothing.
- **Volume fan**: lets Siri set the volume. 0-100% maps to `minVolume`-`maxVolume` in dB; off or
  0% mutes.

Volume and mute are ignored while the receiver is off. HomeKit never sets a level above
`maxVolume`, but the knob, the remote control and AirPlay still can.

## Supported receivers

Only the **R-N500** has been tested. The input list and volume range are specific to it. Other
Yamaha receivers of that era may use the same XML API, but don't expect them to work without
changes. MusicCast models use a different API and are not supported.

## Install

1. Search for `homebridge-yamaha-rn500` on the Plugins page of the Homebridge UI, or run
   `npm install -g homebridge-yamaha-rn500`.
2. Set the receiver's IP address in the plugin settings. Reserve that address in your router so
   it doesn't change.
3. Restart Homebridge.
4. Add the receiver tile in the Home app: **+ > Add Accessory > More options**, choose the
   receiver and enter your Homebridge PIN. It is separate from the bridge because iOS needs that
   for the Control Centre remote.

If you run the plugin as a child bridge, add that bridge in the Home app as well.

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

| Option | Default | Meaning |
|---|---|---|
| `host` | (required) | The receiver's IP address |
| `name` | `Receiver` | Name of the receiver tile |
| `maxVolume` | `-10` | Highest level HomeKit can set, in dB (100%) |
| `minVolume` | `-60` | Bottom of the percentage scale, in dB |
| `volumeStep` | `1` | dB per press of the volume buttons |
| `volumeFan` | `true` | Add the volume fan |
| `volumeName` | `Stereo` | Name of the volume fan |
| `pollInterval` | `5` | Seconds between status checks |
| `inputs` | the three above | Inputs to show; `switch: false` leaves out the switch |

Valid inputs: `Spotify`, `NET RADIO`, `SERVER`, `AirPlay`, `USB`, `TUNER`, `PHONO`, `CD`,
`OPTICAL1`, `OPTICAL2`, `COAXIAL1`, `COAXIAL2`, `LINE1`, `LINE2`, `LINE3`.

You can rename the tile and its inputs in the Home app. Changing a name in the config replaces
the Home app's name for it.

## Siri

- "Turn on Phono"
- "Set the Stereo fan speed to 60%", or just "Set Stereo to 60%"

The fan's name matters. With "volume" in the name, Siri didn't send the command to the fan, and
with "Amp" it chose the lights instead. If your fan has a name like that, rename it in the Home app.

## Development

Plain JavaScript, with no dependencies and no build step.

- `src/receiver.js`: XML client and volume logic, with no Homebridge imports
- `src/platform.js`: HomeKit mapping
- `src/names.js`: remembers names set in the Home app
- `npm test`: runs against `test/mockReceiver.js`, never a real receiver

## Licence

MIT. Not affiliated with Yamaha.
