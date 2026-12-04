// Pure area-matching tests. No database and no network are used.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    textMatches,
    evaluatePreference,
    findBestMatch,
    toPublicMatch,
    clampRadius,
    DEFAULT_MATCH_RADIUS_KM
} = require('../services/preference-match.service');

const ride = {
    pickup_location: 'Bidadi, Wonderla',
    destination: 'Ramohalli Gate, Kumbalagudu',
    pickup_lat: 12.834,
    pickup_lng: 77.401,
    destination_lat: 12.883,
    destination_lng: 77.438,
    pickup_time: '09:00:00',
    trip_distance_km: 14,
    shift: 'morning'
};

const bidadiPreference = {
    id: 7,
    preferred_pickup_location: 'Bidadi Town',
    preferred_pickup_lat: 12.795,
    preferred_pickup_lng: 77.38,
    preferred_destination: 'Kumbalagodu',
    preferred_destination_lat: 12.899,
    preferred_destination_lng: 77.461,
    preferred_shift: 'any',
    max_distance_km: 30,
    match_radius_km: 10
};

test('text matching still works for an exact place name', () => {
    assert.equal(textMatches('Bidadi', 'Bidadi, Wonderla'), true);
    assert.equal(textMatches('Bidadi Town', 'Bidadi, Wonderla'), false);
    assert.equal(textMatches('', 'anything'), true);
});

test('area matching finds the Bidadi/Wonderla ride even when the words differ', () => {
    const result = evaluatePreference(bidadiPreference, ride);

    assert.equal(result.matched, true);
    assert.equal(result.pickup.method, 'area');
    assert.equal(result.destination.method, 'area');
    assert.ok(result.pickup.distance_km > 0);
    assert.ok(result.destination.distance_km > 0);
    assert.match(result.summary, /km from your preferred/i);
});

test('a location outside the radius does not match', () => {
    const farAway = {
        ...bidadiPreference,
        preferred_pickup_lat: 12.9698,
        preferred_pickup_lng: 77.75, // Whitefield, ~35 km away
        match_radius_km: 5
    };
    const result = evaluatePreference(farAway, ride);

    assert.equal(result.pickup.matched, false);
    assert.equal(result.matched, false);
});

test('shift and trip distance still filter a matching area', () => {
    const wrongShift = evaluatePreference(
        { ...bidadiPreference, preferred_shift: 'night' },
        ride
    );
    assert.equal(wrongShift.shift.matched, false);
    assert.equal(wrongShift.matched, false);

    const tooLong = evaluatePreference(
        { ...bidadiPreference, max_distance_km: 5 },
        ride
    );
    assert.equal(tooLong.max_distance.matched, false);
    assert.equal(tooLong.matched, false);
});

test('without coordinates the evaluator falls back to text only', () => {
    const noCoordinates = {
        ...bidadiPreference,
        preferred_pickup_lat: null,
        preferred_pickup_lng: null,
        preferred_destination_lat: null,
        preferred_destination_lng: null
    };
    const result = evaluatePreference(noCoordinates, ride);

    assert.equal(result.pickup.matched, false);
    assert.equal(result.matched, false);
});

test('an empty preference side means any location', () => {
    const result = evaluatePreference(
        {
            ...bidadiPreference,
            preferred_pickup_location: null,
            preferred_pickup_lat: null,
            preferred_pickup_lng: null
        },
        ride
    );

    assert.equal(result.pickup.method, 'any');
    assert.equal(result.matched, true);
});

test('findBestMatch returns the matching preference, not a rejected one', () => {
    const rejected = {
        ...bidadiPreference,
        id: 1,
        preferred_shift: 'night',
        preferred_pickup_location: 'Whitefield',
        preferred_pickup_lat: 12.9698,
        preferred_pickup_lng: 77.75
    };
    const result = findBestMatch([rejected, bidadiPreference], ride);

    assert.equal(result.matched, true);
    assert.equal(result.preference_id, 7);
});

test('findBestMatch explains when no preference exists', () => {
    const result = findBestMatch([], ride);

    assert.equal(result.matched, false);
    assert.equal(result.reason, 'no_preferences');
});

test('radius is clamped to a safe range', () => {
    assert.equal(clampRadius(0), 1);
    assert.equal(clampRadius(99), 50);
    assert.equal(clampRadius(null), DEFAULT_MATCH_RADIUS_KM);
});

test('toPublicMatch exposes the distance and summary to the browser', () => {
    const publicMatch = toPublicMatch(evaluatePreference(bidadiPreference, ride));

    assert.equal(publicMatch.matched, true);
    assert.equal(publicMatch.radius_km, 10);
    assert.equal(publicMatch.pickup.method, 'area');
    assert.ok(publicMatch.pickup.distance_km > 0);
    assert.match(publicMatch.summary, /Pickup is/i);
});
