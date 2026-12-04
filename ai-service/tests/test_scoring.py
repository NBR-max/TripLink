import unittest

from app.scoring import score_compatibility
from app.forecasting import forecast_demand


class CompatibilityScoringTests(unittest.TestCase):
    def setUp(self):
        self.ride = {
            "pickup_location": "Electronic City, Bengaluru",
            "destination": "Whitefield, Bengaluru",
            "trip_distance_km": 25,
            "vehicle_type_required": "sedan",
            "employee_count": 4,
            "shift": "morning",
        }
        self.driver = {"is_verified": True, "is_available": True}
        self.vehicle = {"vehicle_type": "sedan", "seating_capacity": 4}

    def test_perfect_preference_match_scores_100(self):
        result = score_compatibility(self.ride, self.driver, self.vehicle, [{
            "preferred_pickup_location": "Electronic City",
            "preferred_destination": "Whitefield",
            "preferred_shift": "morning",
            "max_distance_km": 30,
        }])
        self.assertEqual(result["compatibility_score"], 100)
        self.assertEqual(result["recommendation"], "excellent_match")

    def test_unavailable_driver_is_not_eligible(self):
        result = score_compatibility(
            self.ride, {"is_verified": True, "is_available": False}, self.vehicle, []
        )
        self.assertEqual(result["compatibility_score"], 0)
        self.assertEqual(result["recommendation"], "not_eligible")

    def test_agency_approval_replaces_global_verification(self):
        result = score_compatibility(
            self.ride,
            {"is_verified": False, "agency_approved": False, "is_available": True},
            self.vehicle,
            [],
        )
        self.assertEqual(result["compatibility_score"], 0)
        self.assertIn("This agency has not approved the driver", result["reasons"])

    def test_larger_vehicle_can_serve_smaller_requirement(self):
        suv = {"vehicle_type": "suv", "seating_capacity": 6}
        result = score_compatibility(
            self.ride,
            {"agency_approved": True, "is_available": True},
            suv,
            [{
                "preferred_pickup_location": "Electronic City",
                "preferred_destination": "Whitefield",
                "preferred_shift": "morning",
                "max_distance_km": 30,
            }],
        )
        self.assertEqual(result["compatibility_score"], 100)
        self.assertEqual(result["recommendation"], "excellent_match")

    def test_area_match_works_without_text_overlap(self):
        ride = {
            **self.ride,
            "pickup_location": "Bidadi, Wonderla",
            "destination": "Ramohalli Gate, Kumbalagudu",
            "pickup_lat": 12.834,
            "pickup_lng": 77.401,
            "destination_lat": 12.883,
            "destination_lng": 77.438,
            "trip_distance_km": 14,
            "shift": "morning",
        }
        result = score_compatibility(
            ride,
            {"agency_approved": True, "is_available": True},
            self.vehicle,
            [{
                "preferred_pickup_location": "Bidadi Town",
                "preferred_pickup_lat": 12.795,
                "preferred_pickup_lng": 77.380,
                "preferred_destination": "Kumbalagodu",
                "preferred_destination_lat": 12.899,
                "preferred_destination_lng": 77.461,
                "preferred_shift": "any",
                "max_distance_km": 30,
                "match_radius_km": 10,
            }],
        )
        self.assertEqual(result["compatibility_score"], 100)
        self.assertEqual(result["recommendation"], "excellent_match")
        self.assertTrue(
            any("km from the preferred" in reason for reason in result["reasons"])
        )

    def test_area_match_respects_the_radius(self):
        ride = {
            **self.ride,
            "pickup_location": "Bidadi, Wonderla",
            "destination": "Ramohalli Gate, Kumbalagudu",
            "pickup_lat": 12.834,
            "pickup_lng": 77.401,
            "destination_lat": 12.883,
            "destination_lng": 77.438,
            "trip_distance_km": 14,
        }
        result = score_compatibility(
            ride,
            {"agency_approved": True, "is_available": True},
            self.vehicle,
            [{
                "preferred_pickup_location": "Whitefield",
                "preferred_pickup_lat": 12.9698,
                "preferred_pickup_lng": 77.75,
                "preferred_destination": "Kumbalagodu",
                "preferred_destination_lat": 12.899,
                "preferred_destination_lng": 77.461,
                "preferred_shift": "any",
                "max_distance_km": 30,
                "match_radius_km": 5,
            }],
        )
        self.assertIn("Pickup preference does not match", result["reasons"])
        self.assertLess(result["compatibility_score"], 100)

class DemandForecastTests(unittest.TestCase):
    def setUp(self):
        self.target = {
            "pickup_date": "2026-11-23",  # Monday
            "pickup_time": "09:00:00",
            "pickup_location": "Koramangala",
            "destination": "Whitefield",
            "vehicle_type_required": "sedan",
        }

    def _history(self):
        return [
            {**self.target, "pickup_date": "2026-11-09"},  # matching Monday
            {**self.target, "pickup_date": "2026-11-16"},  # matching Monday
            {**self.target, "pickup_date": "2026-11-16"},  # two rides that day
            {**self.target, "pickup_date": "2026-11-17"},  # Tuesday, excluded
        ]

    def test_demand_forecast_zero_fills_comparable_weekdays(self):
        result = forecast_demand(self.target, self._history())

        # Six Mondays in the 42-day window, three matching rides.
        self.assertEqual(result["occurrences_used"], 6)
        self.assertEqual(result["forecasted_ride_count"], 0.5)
        self.assertEqual(result["historical_sample_days"], 2)
        self.assertEqual(result["historical_ride_count"], 3)
        self.assertEqual(
            result["basis"], "same weekday, route, vehicle type, and shift"
        )

    def test_weekday_profile_has_all_seven_days(self):
        result = forecast_demand(self.target, self._history())

        profile = result["weekday_profile"]
        self.assertEqual(len(profile), 7)
        self.assertEqual(profile[0]["label"], "Mon")
        self.assertEqual(profile[0]["ride_count"], 3)
        self.assertEqual(profile[0]["expected"], 0.5)
        self.assertEqual(profile[1]["ride_count"], 1)  # the Tuesday ride

    def test_shift_and_route_breakdowns(self):
        result = forecast_demand(self.target, self._history())

        morning = next(item for item in result["shift_profile"] if item["shift"] == "morning")
        self.assertEqual(morning["ride_count"], 4)
        self.assertEqual(morning["share"], 1.0)
        self.assertEqual(result["top_routes"][0]["pickup"], "Koramangala")
        self.assertEqual(result["top_routes"][0]["destination"], "Whitefield")
        self.assertEqual(result["top_routes"][0]["ride_count"], 4)

    def test_already_scheduled_reduces_the_remaining_forecast(self):
        context = {
            "scheduled_rides": [
                {**self.target, "pickup_time": "09:30:00"},  # same slot
                {**self.target, "pickup_time": "14:00:00"},  # same route, later shift
            ]
        }
        result = forecast_demand(self.target, self._history(), context)

        self.assertEqual(result["already_scheduled"]["total"], 2)
        self.assertEqual(result["already_scheduled"]["same_route"], 2)
        self.assertEqual(result["already_scheduled"]["same_slot"], 1)
        self.assertEqual(result["remaining_expected"], 0.0)

    def test_recommendation_flags_a_fleet_shortfall(self):
        history = [
            {**self.target, "pickup_date": f"2026-{month}-{day}"}
            for month, day in [
                ("10", "12"), ("10", "19"), ("10", "26"),
                ("11", "02"), ("11", "09"), ("11", "16"),
            ]
            for _ in range(3)
        ]
        context = {
            "fleet": {
                "approved_drivers": 4,
                "available_drivers": 2,
                "available_eligible_drivers": 1,
            }
        }
        result = forecast_demand(self.target, history, context)

        self.assertEqual(result["forecasted_ride_count"], 3.0)
        self.assertEqual(result["confidence"], "high")
        recommendation = result["recommendation"]
        self.assertEqual(recommendation["recommended_drivers"], 4)
        self.assertEqual(recommendation["shortfall"], 3)
        self.assertIn("plan for 3 more", recommendation["message"])

    def test_empty_history_is_honest(self):
        result = forecast_demand(self.target, [])

        self.assertEqual(result["forecasted_ride_count"], 0.0)
        self.assertEqual(result["forecast_range"], [0.0, 0.0])
        self.assertEqual(result["confidence"], "insufficient")
        self.assertEqual(result["historical_sample_days"], 0)
        self.assertEqual(result["weekday_profile"][0]["ride_count"], 0)
        self.assertIn("No comparable demand yet", result["recommendation"]["message"])

    def test_rides_older_than_the_lookback_window_are_ignored(self):
        history = [
            {**self.target, "pickup_date": "2026-08-03"},  # far older than 42 days
        ]
        result = forecast_demand(self.target, history)

        self.assertEqual(result["historical_ride_count"], 0)
        self.assertEqual(result["forecasted_ride_count"], 0.0)

    def test_different_route_falls_back_to_same_weekday(self):
        other = {
            **self.target,
            "pickup_location": "Jayanagar",
            "destination": "BTM Layout",
        }
        result = forecast_demand(other, self._history())

        self.assertEqual(result["basis"], "same weekday across this agency")
        self.assertEqual(result["forecasted_ride_count"], 0.5)


if __name__ == "__main__":
    unittest.main()
