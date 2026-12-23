'use strict';

// Client for the receiver's XML API. Must stay free of Homebridge imports so it can be
// tested on its own.

const http = require('node:http');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function tag(xml, name) {
  const match = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return match ? unescape(match[1]) : undefined;
}

function parseStatus(xml) {
  const power = tag(xml, 'Power');
  const value = Number.parseInt(tag(xml, 'Val'), 10);
  const input = tag(xml, 'Input_Sel');
  if (power === undefined || Number.isNaN(value) || input === undefined) {
    throw new Error('Unexpected status reply from the receiver');
  }
  return { on: power === 'On', volume: value / 10, muted: tag(xml, 'Mute') !== 'Off', input };
}

// Inputs with real playback control, and the XML element that reports their state.
const PLAYERS = { AirPlay: 'AirPlay', Spotify: 'Spotify', SERVER: 'SERVER', USB: 'USB' };

/** The receiver understood the request but refused it (e.g. it is still waking up). */
class ReceiverRefused extends Error {}

class Receiver {
  constructor({ host, port = 80, minVolume, maxVolume, timeout = 4000, retryDelay = 500, retries = 16 }) {
    Object.assign(this, { host, port, minVolume, maxVolume, timeout, retryDelay, retries });
    this.queue = Promise.resolve();
  }

  /** Run jobs strictly one at a time: read-then-write volume steps must not overlap. */
  enqueue(job) {
    const result = this.queue.then(job);
    this.queue = result.catch(() => {});
    return result;
  }

  send(cmd, body) {
    const payload = `<?xml version="1.0" encoding="utf-8"?><YAMAHA_AV cmd="${cmd}">${body}</YAMAHA_AV>`;
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: this.host,
        port: this.port,
        path: '/YamahaRemoteControl/ctrl',
        method: 'POST',
        agent: false,
        headers: { 'Content-Type': 'text/xml; charset=UTF-8', 'Content-Length': Buffer.byteLength(payload) },
        signal: AbortSignal.timeout(this.timeout),
      }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { data += chunk; });
        res.on('error', reject);
        res.on('end', () => {
          const code = /<YAMAHA_AV[^>]*\bRC="(\d+)"/.exec(data)?.[1];
          if (res.statusCode === 200 && code === '0') {
            resolve(data);
          } else {
            reject(new ReceiverRefused(`Receiver refused the command (HTTP ${res.statusCode}, RC ${code ?? 'none'})`));
          }
        });
      });
      req.on('error', reject);
      req.end(payload);
    });
  }

  put(body) {
    return this.send('PUT', `<Main_Zone>${body}</Main_Zone>`);
  }

  async readStatus() {
    return parseStatus(await this.send('GET', '<Main_Zone><Basic_Status>GetParam</Basic_Status></Main_Zone>'));
  }

  /** Retry while the receiver refuses, which it may do for a few seconds after power-on. */
  async putWhenReady(body) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.put(body);
      } catch (error) {
        if (!(error instanceof ReceiverRefused) || attempt >= this.retries) {
          throw error;
        }
        await delay(this.retryDelay);
      }
    }
  }

  // The only place that writes a level, so the limit cannot be bypassed.
  putVolume(db) {
    const limited = Math.min(this.maxVolume, Math.max(this.minVolume, db));
    // Round down to the receiver's 0.5 dB steps so rounding never exceeds the limit.
    const value = Math.floor(limited * 2 + 1e-6) * 5;
    return this.put(`<Volume><Lvl><Val>${value}</Val><Exp>1</Exp><Unit>dB</Unit></Lvl></Volume>`);
  }

  putMute(muted) {
    return this.put(`<Volume><Mute>${muted ? 'On' : 'Off'}</Mute></Volume>`);
  }

  putPower(on) {
    return this.put(`<Power_Control><Power>${on ? 'On' : 'Standby'}</Power></Power_Control>`);
  }

  status() {
    return this.enqueue(() => this.readStatus());
  }

  setPower(on) {
    return this.enqueue(() => this.putPower(on));
  }

  selectInput(input) {
    return this.enqueue(async () => {
      if (!(await this.readStatus()).on) {
        await this.putPower(true);
      }
      await this.putWhenReady(`<Input><Input_Sel>${input}</Input_Sel></Input>`);
    });
  }

  /** Volume and mute never wake the receiver. Returns false if it was off. */
  whenOn(job) {
    return this.enqueue(async () => {
      const status = await this.readStatus();
      if (!status.on) {
        return false;
      }
      await job(status);
      return true;
    });
  }

  setMuted(muted) {
    return this.whenOn(async (status) => {
      if (status.muted !== muted) {
        await this.putMute(muted);
      }
    });
  }

  /** 0% mutes and keeps the level, so unmuting returns to where it was. */
  setVolumePercent(percent) {
    return this.whenOn(async (status) => {
      if (percent <= 0) {
        await this.putMute(true);
        return;
      }
      await this.putVolume(this.minVolume + (Math.min(100, percent) / 100) * (this.maxVolume - this.minVolume));
      if (status.muted) {
        await this.putMute(false);
      }
    });
  }

  stepVolume(db) {
    return this.whenOn(async (status) => {
      const target = status.volume + db;
      // If the knob is already outside the range, "up" must not jump the level down,
      // and "down" must not jump it up.
      const blocked = db > 0 ? status.volume >= this.maxVolume : status.volume <= this.minVolume;
      if (!blocked) {
        await this.putVolume(target);
      }
      if (status.muted && db > 0) {
        await this.putMute(false);
      }
    });
  }

  percentFor(db) {
    const percent = ((db - this.minVolume) / (this.maxVolume - this.minVolume)) * 100;
    return Math.round(Math.min(100, Math.max(0, percent)));
  }

  /** Pause/resume where the source supports it; otherwise (phono, radio, line...) toggle mute. */
  playPause() {
    return this.whenOn(async (status) => {
      const player = PLAYERS[status.input];
      if (!player) {
        await this.putMute(!status.muted);
        return;
      }
      const info = await this.send('GET', `<${player}><Play_Info>GetParam</Play_Info></${player}>`);
      await this.playback(tag(info, 'Playback_Info') === 'Play' ? 'Pause' : 'Play');
    });
  }

  playback(command) {
    return this.put(`<Play_Control><Playback>${command}</Playback></Play_Control>`);
  }

  skip(forward) {
    return this.whenOn(async (status) => {
      if (PLAYERS[status.input]) {
        await this.playback(forward ? 'Skip Fwd' : 'Skip Rev');
      }
    });
  }
}

module.exports = { Receiver, parseStatus };
