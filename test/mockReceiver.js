'use strict';

// Imitates the R-N500's XML API. Replies follow ones captured from the real receiver
// (2026-12-23); refusing commands while in standby or waking up is an assumption.
const http = require('node:http');

function createMock({ wakeRefusals = 2 } = {}) {
  const state = { on: false, volume: -200, muted: false, input: 'PHONO', playing: true, writes: [], refusals: 0, active: 0, overlap: false };
  const server = http.createServer((req, res) => {
    let body = '';
    state.active++;
    state.overlap ||= state.active > 1;
    req.on('data', (c) => { body += c; });
    req.on('end', () => setTimeout(() => {
      state.active--;
      let rc = 0;
      let reply = '';
      if (body.includes('cmd="GET"')) {
        if (body.includes('<Play_Info>')) {
          reply = `<Play_Info><Playback_Info>${state.playing ? 'Play' : 'Pause'}</Playback_Info></Play_Info>`;
        } else {
          reply = `<Main_Zone><Basic_Status><Power_Control><Power>${state.on ? 'On' : 'Standby'}</Power><Sleep>Off</Sleep></Power_Control><Volume><Lvl><Val>${state.volume}</Val><Exp>1</Exp><Unit>dB</Unit></Lvl><Mute>${state.muted ? 'On' : 'Off'}</Mute></Volume><Input><Input_Sel>${state.input}</Input_Sel><Input_Sel_Item_Info><Param>${state.input}</Param></Input_Sel_Item_Info></Input></Basic_Status></Main_Zone>`;
        }
      } else {
        const get = (t) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(body)?.[1];
        const power = get('Power');
        if (power) {
          if (power === 'On' && !state.on) state.refusals = wakeRefusals;
          state.on = power === 'On';
        } else if (!state.on || state.refusals > 0) {
          state.refusals = Math.max(0, state.refusals - 1);
          rc = 4;
        } else if (get('Input_Sel')) state.input = get('Input_Sel');
        else if (get('Val')) state.volume = Number(get('Val'));
        else if (get('Mute')) state.muted = get('Mute') === 'On';
        else if (get('Playback')) state.playing = get('Playback') === 'Play';
        if (rc === 0) state.writes.push(power || get('Input_Sel') || get('Val') || get('Mute') || get('Playback'));
      }
      res.end(`<YAMAHA_AV rsp="X" RC="${rc}">${reply}</YAMAHA_AV>`);
    }, 3));
  });
  return { state, server };
}

module.exports = { createMock };
