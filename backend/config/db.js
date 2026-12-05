const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

// TripLink stores ride wall-clock times in India Standard Time. The matching
// window, deadlines, and scheduler all compare those values with NOW(), so the
// MySQL session must use the same zone as the app. Without this, a 19:45
// pickup is compared against UTC and stays claimable for 5.5 extra hours.
const DB_TIME_ZONE = process.env.DB_TIME_ZONE || '+05:30';

const poolConfig = {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    dateStrings: true,
    timezone: DB_TIME_ZONE
};

// Cloud databases (like TiDB, Aiven) require SSL encryption
if (process.env.DB_SSL === 'true') {
    poolConfig.ssl = {
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true
    };
}

const pool = mysql.createPool(poolConfig);

// Apply the session time zone to every new pooled connection. The connection
// event is emitted before the connection is handed to a caller, so NOW(),
// CURRENT_TIMESTAMP, and the ride comparison queries all use IST.
pool.on('connection', (connection) => {
    connection.query(`SET time_zone = '${DB_TIME_ZONE}'`, (error) => {
        if (error) {
            console.error('Failed to set MySQL session time zone:', error.message);
        }
    });
});

module.exports = pool;
