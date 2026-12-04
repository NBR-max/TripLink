// realtime/hub.js
// A small WebSocket fan-out layer on top of the existing REST API.
//
// Design rules:
//   - REST remains the source of truth. WebSocket messages are only hints
//     that tell a page to refetch, plus lightweight live payloads (chat,
//     GPS). If the socket dies, polling still works.
//   - A connection is authenticated with the same JWT as the REST API.
//   - The server decides who receives an event. A client cannot subscribe
//     itself to another user's ride.

const { WebSocketServer } = require('ws');
const jwt = require('jsonwebtoken');
const db = require('../config/db');

let wss = null;
let heartbeat = null;

// ws -> { userId, role, profileId }
const clients = new Map();
// userId -> Set<ws>
const byUser = new Map();

const addToIndex = (map, key, ws) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(ws);
};

const removeFromIndex = (map, key, ws) => {
    const set = map.get(key);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) map.delete(key);
};

const send = (ws, type, data) => {
    if (ws.readyState !== ws.OPEN) return;
    try {
        ws.send(JSON.stringify({ type, data, at: new Date().toISOString() }));
    } catch {
        // A broken socket is removed by the close handler.
    }
};

const sendToUser = (userId, type, data) => {
    if (!userId) return 0;
    const sockets = byUser.get(Number(userId));
    if (!sockets) return 0;
    let sent = 0;
    for (const ws of sockets) {
        send(ws, type, data);
        sent += 1;
    }
    return sent;
};

const broadcastRole = (role, type, data) => {
    let sent = 0;
    for (const [ws, client] of clients.entries()) {
        if (client.role === role) {
            send(ws, type, data);
            sent += 1;
        }
    }
    return sent;
};

// Send an event to the agency that owns the ride and to every driver who
// currently holds a non-cancelled assignment on it.
const broadcastRide = async (rideId, type, data) => {
    try {
        const [rows] = await db.query(
            `SELECT a.user_id AS agency_user_id,
                    GROUP_CONCAT(DISTINCT d.user_id) AS driver_user_ids
             FROM rides r
             JOIN agencies a ON a.id = r.agency_id
             LEFT JOIN ride_assignments ra
                ON ra.ride_id = r.id AND ra.status <> 'cancelled'
             LEFT JOIN drivers d ON d.id = ra.driver_id
             WHERE r.id = ?
             GROUP BY r.id, a.user_id`,
            [rideId]
        );

        if (rows.length === 0) return 0;

        const userIds = new Set();
        if (rows[0].agency_user_id) userIds.add(Number(rows[0].agency_user_id));
        for (const id of String(rows[0].driver_user_ids || '').split(',')) {
            if (id) userIds.add(Number(id));
        }

        let sent = 0;
        for (const userId of userIds) sent += sendToUser(userId, type, data);
        return sent;
    } catch (error) {
        console.error('realtime broadcastRide error:', error.message);
        return 0;
    }
};

const emitRideUpdate = (rideId, reason = 'updated') =>
    broadcastRide(rideId, 'ride:update', { rideId: Number(rideId), reason });

const emitNotification = (userId, notification) => {
    sendToUser(userId, 'notification', notification);
};

const emitVerificationUpdate = async (driverId, reason) => {
    const [rows] = await db.query(
        `SELECT user_id FROM drivers WHERE id = ?`,
        [driverId]
    );
    if (rows.length > 0) {
        sendToUser(rows[0].user_id, 'verification:update', {
            driverId: Number(driverId),
            reason
        });
    }
    // Agencies keep their review queue live without polling.
    broadcastRole('agency', 'verification:update', {
        driverId: Number(driverId),
        reason
    });
};

const init = (server) => {
    wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request, socket, head) => {
        const url = new URL(request.url, 'http://localhost');

        if (url.pathname !== '/ws') {
            socket.destroy();
            return;
        }

        const token = url.searchParams.get('token');
        let payload;
        try {
            payload = jwt.verify(token, process.env.JWT_SECRET);
        } catch {
            socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
            socket.destroy();
            return;
        }

        wss.handleUpgrade(request, socket, head, (ws) => {
            wss.emit('connection', ws, payload);
        });
    });

    wss.on('connection', (ws, user) => {
        ws.isAlive = true;
        ws.on('pong', () => {
            ws.isAlive = true;
        });

        clients.set(ws, {
            userId: Number(user.id),
            role: user.role,
            profileId: Number(user.profileId)
        });
        addToIndex(byUser, Number(user.id), ws);

        send(ws, 'connected', {
            userId: Number(user.id),
            role: user.role
        });

        ws.on('message', (raw) => {
            try {
                const message = JSON.parse(String(raw));
                if (message.type === 'ping') send(ws, 'pong', {});
            } catch {
                // Ignore malformed client frames.
            }
        });

        ws.on('close', () => {
            const client = clients.get(ws);
            if (client) removeFromIndex(byUser, client.userId, ws);
            clients.delete(ws);
        });

        ws.on('error', () => {
            // The close handler cleans up.
        });
    });

    heartbeat = setInterval(() => {
        for (const ws of clients.keys()) {
            if (ws.isAlive === false) {
                ws.terminate();
                continue;
            }
            ws.isAlive = false;
            ws.ping();
        }
    }, 30000);
    heartbeat.unref?.();

    return wss;
};

const stats = () => ({
    connections: clients.size,
    users: byUser.size
});

const close = () => {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
    for (const ws of clients.keys()) ws.close(1001, 'Server shutting down');
    clients.clear();
    byUser.clear();
    if (wss) wss.close();
    wss = null;
};

module.exports = {
    init,
    close,
    stats,
    sendToUser,
    broadcastRole,
    broadcastRide,
    emitRideUpdate,
    emitNotification,
    emitVerificationUpdate
};
