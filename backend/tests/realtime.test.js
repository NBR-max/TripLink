// The realtime hub must be safe before it is initialised and when no client
// is connected. These tests do not open a server or a database connection.

const test = require('node:test');
const assert = require('node:assert/strict');

const hub = require('../realtime/hub');

test('hub: stats are zero before init', () => {
    assert.deepEqual(hub.stats(), { connections: 0, users: 0 });
});

test('hub: sending to a user with no socket is a no-op', () => {
    assert.equal(hub.sendToUser(999, 'notification', { refresh: true }), 0);
    assert.equal(hub.sendToUser(null, 'notification', {}), 0);
});

test('hub: broadcasting to a role with no sockets is a no-op', () => {
    assert.equal(hub.broadcastRole('agency', 'ride:update', { rideId: 1 }), 0);
});

test('hub: a notification hint never throws without a socket', () => {
    assert.doesNotThrow(() => hub.emitNotification(999, { refresh: true }));
});
