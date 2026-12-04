// Tests for the small pure helpers behind live tracking.
// These do not need a database or the network.

const test = require('node:test');
const assert = require('node:assert/strict');

const { haversineKm, geocodeAddress } = require('../services/geocode.service');

test('haversine: zero distance for the same point', () => {
    const point = { lat: 12.9716, lng: 77.5946 };
    assert.equal(haversineKm(point, point), 0);
});

test('haversine: returns null when a point is missing', () => {
    assert.equal(haversineKm(null, { lat: 1, lng: 2 }), null);
    assert.equal(haversineKm({ lat: 1, lng: 2 }, undefined), null);
});

test('haversine: Bengaluru city centre to Whitefield is roughly 13-18 km', () => {
    const km = haversineKm(
        { lat: 12.9716, lng: 77.5946 },
        { lat: 12.9698, lng: 77.75 }
    );
    assert.ok(km > 13 && km < 18, `expected a realistic distance, got ${km}`);
});

test('haversine: one degree of latitude is about 111 km', () => {
    const km = haversineKm({ lat: 12, lng: 77 }, { lat: 13, lng: 77 });
    assert.ok(km > 110 && km < 112, `expected ~111 km, got ${km}`);
});

test('haversine: distance is symmetric', () => {
    const a = { lat: 12.9352, lng: 77.6245 };
    const b = { lat: 12.9698, lng: 77.75 };
    assert.equal(haversineKm(a, b), haversineKm(b, a));
});

test('demo geocoder: Bidadi, Wonderla and Bidadi Town are close but not identical', async () => {
    const wonderla = await geocodeAddress('Bidadi, Wonderla');
    const town = await geocodeAddress('Bidadi Town');

    assert.equal(wonderla.source, 'demo-table');
    assert.equal(town.source, 'demo-table');
    const km = haversineKm(wonderla, town);
    assert.ok(km > 3 && km < 9, `expected 3-9 km, got ${km}`);
});

test('demo geocoder: Kumbalagodu and Ramohalli Gate are a few km apart', async () => {
    const kumbalagodu = await geocodeAddress('Kumbalagodu');
    const ramohalli = await geocodeAddress('Ramohalli Gate, Kumbalagudu');

    assert.equal(kumbalagodu.source, 'demo-table');
    assert.equal(ramohalli.source, 'demo-table');
    const km = haversineKm(kumbalagodu, ramohalli);
    assert.ok(km > 1 && km < 8, `expected 1-8 km, got ${km}`);
});
