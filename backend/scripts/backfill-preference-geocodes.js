// scripts/backfill-preference-geocodes.js
// One-off setup helper for migration 004.
//
// Existing preferences created before area matching have no coordinates. Run:
//
//   node backend/scripts/backfill-preference-geocodes.js
//   node backend/scripts/backfill-preference-geocodes.js --force
//
// The demo location table resolves common Bengaluru places instantly. Unknown
// addresses use Nominatim and are throttled to one request per second.

const db = require('../config/db');
const { geocodePreferencesForDriver } = require('../services/geocode.service');

const force = process.argv.includes('--force');

(async () => {
    const [drivers] = await db.query(
        `SELECT DISTINCT driver_id
         FROM driver_preferences
         WHERE is_active = TRUE
         ORDER BY driver_id ASC`
    );

    if (drivers.length === 0) {
        console.log('No active preferences found.');
        await db.end();
        return;
    }

    let total = 0;
    let geocoded = 0;

    for (const row of drivers) {
        const result = await geocodePreferencesForDriver(row.driver_id, { force });
        total += result.total;
        geocoded += result.geocoded;
        console.log(
            `driver ${row.driver_id}: ${result.geocoded}/${result.total} preference(s) geocoded`
        );
    }

    console.log(`Done. ${geocoded}/${total} preference(s) now have coordinates.`);
    await db.end();
})().catch(async (error) => {
    console.error('Backfill failed:', error);
    await db.end();
    process.exit(1);
});
