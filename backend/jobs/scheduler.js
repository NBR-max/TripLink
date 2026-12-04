// jobs/scheduler.js
// Runs every 60 seconds with node-cron.
//
// Why a scheduler is needed:
//   Some rules are time-based, not request-based. If nobody opens the app,
//   a reconfirmation still has to expire and a last-minute ride still has to
//   disappear at pickup time. A request handler cannot do that.
//
// Every job is idempotent: running it twice is safe.

const cron = require('node-cron');
const cancellationService = require('../services/cancellation.service');

let running = false;

const runOnce = async () => {
    if (running) {
        console.log('[scheduler] previous tick still running; skipping');
        return;
    }
    running = true;

    try {
        const expiredReconfirmations =
            await cancellationService.expireOverdueReconfirmations();
        const expiredRides = await cancellationService.expireStaleOpenRides();
        const movedToProgress = await cancellationService.markPickupsInProgress();
        const recovered = await cancellationService.recoverOrphanedAssignments();

        const changed =
            expiredReconfirmations + expiredRides + movedToProgress + recovered;

        if (changed > 0) {
            console.log(
                `[scheduler] reconfirmations=${expiredReconfirmations} ` +
                `expired_rides=${expiredRides} in_progress=${movedToProgress} ` +
                `recovered=${recovered}`
            );
        }
    } catch (error) {
        console.error('[scheduler] tick failed:', error.message);
    } finally {
        running = false;
    }
};

const startScheduler = () => {
    // Every minute, on the minute.
    cron.schedule('* * * * *', runOnce, { name: 'triplink-maintenance' });
    console.log('[scheduler] started (every 60 seconds)');

    // One immediate pass after startup, so a restart repairs stale state.
    setTimeout(runOnce, 3000);
};

module.exports = { startScheduler, runOnce };
