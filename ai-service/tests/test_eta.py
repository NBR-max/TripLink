import unittest

from app.eta import estimate_trip_time


class TripEtaTests(unittest.TestCase):
    def test_positive_distance_produces_a_range(self):
        result = estimate_trip_time(20, "morning")
        self.assertGreater(result["estimated_minutes"], 0)
        low, high = result["range_minutes"]
        self.assertLessEqual(low, result["estimated_minutes"])
        self.assertGreaterEqual(high, result["estimated_minutes"])
        self.assertTrue(result["advisory_only"])

    def test_evening_traffic_is_slower_than_night(self):
        evening = estimate_trip_time(20, "evening")
        night = estimate_trip_time(20, "night")
        self.assertGreater(evening["estimated_minutes"], night["estimated_minutes"])
        self.assertLess(evening["average_speed_kmph"], night["average_speed_kmph"])

    def test_unknown_shift_falls_back_to_any(self):
        result = estimate_trip_time(10, "whenever")
        self.assertEqual(result["shift"], "whenever")
        self.assertEqual(result["average_speed_kmph"], 24.0)

    def test_history_is_used_when_enough_samples_exist(self):
        result = estimate_trip_time(20, "morning", [30, 32, 34])
        self.assertEqual(result["sample_size"], 3)
        self.assertAlmostEqual(result["estimated_minutes"], 32.0)
        self.assertIn("comparable completed trips", result["basis"])

    def test_history_is_ignored_with_too_few_samples(self):
        result = estimate_trip_time(20, "morning", [30])
        self.assertEqual(result["sample_size"], 1)
        self.assertIn("distance divided by", result["basis"])

    def test_zero_distance_is_rejected(self):
        with self.assertRaises(ValueError):
            estimate_trip_time(0)


if __name__ == "__main__":
    unittest.main()
