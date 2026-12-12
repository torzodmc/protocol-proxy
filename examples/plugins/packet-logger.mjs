export default {
  name: 'packet-logger',
  setup(api) {
    api.onPacket((context) => {
      if (context.packet.name === 'custom_payload') {
        api.logger.info({ direction: context.direction, packet: context.packet.name }, 'custom payload observed');
      }
      // Return { action: 'drop' } to drop or { action: 'replace', data } to rewrite.
    });
  },
};
