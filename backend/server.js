// Ride times are entered and displayed as IST wall-clock values. Keep the
// Node process in the same zone so date parsing, reconfirmation deadlines, and
// Date values sent to MySQL agree with the database session (see config/db.js).
process.env.TZ = process.env.TZ || 'Asia/Kolkata';

const path = require('path');
const http = require('http');
const express = require('express');
const cors = require('cors');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const app = express();
const PORT = process.env.PORT || 5000;

// CORS: the Vite dev server proxies /api, so local development is same-origin.
// In a deployment the frontend usually lives on another domain. List every
// allowed origin (comma-separated) in CORS_ORIGINS. Leaving it empty keeps the
// permissive demo behaviour.
const corsOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
app.use(cors(corsOrigins.length ? { origin: corsOrigins } : {}));
app.use(express.json({ limit: '12mb' }));

// NOTE: /uploads is intentionally NOT served as a public static folder.
// Driver documents are private evidence. They are streamed by
// GET /api/drivers/documents/:id/file after authentication and an
// ownership/role check.

app.get('/api/health', (req, res) => {
    const realtime = require('./realtime/hub');
    res.json({
        status: 'ok',
        message: 'TripLink: An Intelligent AI Platform for Travel Agencies',
        realtime: realtime.stats()
    });
});

// Routes
app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/drivers', require('./routes/driver.routes'));
app.use('/api/rides', require('./routes/ride.routes'));
app.use('/api/payments', require('./routes/payment.routes'));
app.use('/api/ai', require('./routes/ai.routes'));
app.use('/api/notifications', require('./routes/notification.routes'));
app.use('/api/messages', require('./routes/message.routes'));

// 404 for unknown API routes (JSON, not an HTML page).
app.use('/api', (req, res) => {
    res.status(404).json({ success: false, message: 'API route not found' });
});

// Central error handler. Controllers should handle their own errors, but this
// guarantees the server never leaks a stack trace to the client.
app.use((error, req, res, next) => {
    console.error('Unhandled error:', error);
    if (res.headersSent) return next(error);
    res.status(500).json({ success: false, message: 'Internal server error' });
});

// The HTTP server is created explicitly because the WebSocket hub attaches to
// its 'upgrade' event. Both REST and /ws share the same port.
const server = http.createServer(app);
const realtime = require('./realtime/hub');
realtime.init(server);

server.listen(PORT, () => {
    console.log(`TripLink server running on port ${PORT}`);
    console.log('Realtime WebSocket available at /ws');

    if (process.env.DISABLE_SCHEDULER !== 'true') {
        require('./jobs/scheduler').startScheduler();
    }
});

const shutdown = () => {
    console.log('Shutting down…');
    realtime.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
