'use strict';

const { PLUGIN_NAME, PLATFORM_NAME } = require('./settings');
const { YamahaPlatform } = require('./platform');

module.exports = (api) => api.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, YamahaPlatform);
