import copy
import datetime
import unittest
from verify import (
    APP_ID, TEAM, GAME_CENTER, CONTAINERS, SERVICES, ENVIRONMENT,
    EXTRA_CLOUD, check_phone, check_watch, distribution_entitlements,
)


class VerifyTests(unittest.TestCase):
    bundle = "com.example.game"
    team = "ABCDE12345"
    container = "iCloud.com.example.game.internal"

    def identity(self, bundle=None):
        return {APP_ID: self.team + "." + (bundle or self.bundle), TEAM: self.team,
                "get-task-allow": False}

    def phone(self):
        return {**self.identity(), GAME_CENTER: True, CONTAINERS: [self.container],
                SERVICES: ["CloudKit"], ENVIRONMENT: "Production"}

    def check(self, signed, profile):
        check_phone(signed, profile, self.bundle, self.team, self.container)

    def test_exact(self):
        self.check(self.phone(), self.phone())

    def test_profile_environment_list(self):
        profile = {**self.phone(), ENVIRONMENT: ["Development", "Production"]}
        self.check(self.phone(), profile)

    def test_profile_services_wildcard(self):
        # App Store profiles list icloud-services as the string "*".
        for value in ("*", ["*"], ["CloudKit", "CloudDocuments"]):
            with self.subTest(value=value):
                self.check(self.phone(), {**self.phone(), SERVICES: value})
        with self.assertRaises(ValueError):
            self.check({**self.phone(), SERVICES: "*"}, self.phone())

    def test_reject_signed_or_profile_mismatch(self):
        variants = [
            (APP_ID, "wrong"), (TEAM, "wrong"), ("get-task-allow", True),
            (GAME_CENTER, False), (CONTAINERS, ["iCloud.other"]),
            (CONTAINERS, [self.container, "iCloud.other"]),
            (CONTAINERS, ["*"]), (SERVICES, ["CloudDocuments"]),
            (ENVIRONMENT, "Development"), (SERVICES, "NotCloudKit"), (SERVICES, None),
        ]
        for key, value in variants:
            for side in (0, 1):
                with self.subTest(key=key, value=value, side=side):
                    pairs = [self.phone(), self.phone()]
                    pairs[side][key] = value
                    with self.assertRaises(ValueError):
                        self.check(*pairs)

    def test_reject_missing_required_entitlement(self):
        for key in (APP_ID, TEAM, GAME_CENTER, CONTAINERS, SERVICES, ENVIRONMENT):
            with self.subTest(key=key):
                value = self.phone()
                value.pop(key)
                with self.assertRaises(ValueError):
                    self.check(value, self.phone())

    def test_reject_signed_unrelated_cloud(self):
        for key in EXTRA_CLOUD:
            with self.assertRaises(ValueError):
                self.check({**self.phone(), key: ["something"]}, self.phone())

    def test_non_dictionary_is_rejected(self):
        for malformed in (None, [], "wrong", True):
            with self.assertRaises(ValueError):
                self.check(malformed, self.phone())
            with self.assertRaises(ValueError):
                self.check(self.phone(), malformed)
            with self.assertRaises(ValueError):
                distribution_entitlements(malformed)

    def test_app_store_distribution_profile(self):
        now = datetime.datetime(2026, 12, 24, tzinfo=datetime.timezone.utc)
        valid = {"ExpirationDate": now + datetime.timedelta(days=1),
                 "Entitlements": {**self.phone(), "beta-reports-active": True}}
        self.assertTrue(distribution_entitlements(valid, now)["beta-reports-active"])
        malformed = (
            {**valid, "ProvisionedDevices": []},
            {**valid, "ProvisionsAllDevices": True},
            {**valid, "ExpirationDate": now},
            {**valid, "ExpirationDate": "tomorrow"},
            {**valid, "Entitlements": {}},
            {**valid, "Entitlements": {**self.phone(), "beta-reports-active": False}},
            {**valid, "Entitlements": "bad"},
        )
        for profile in malformed:
            with self.assertRaises(ValueError):
                distribution_entitlements(profile, now)

    def test_watch_isolation(self):
        watch = self.identity(self.bundle + ".watchkitapp")
        check_watch(watch, watch, self.bundle + ".watchkitapp", self.team)
        for key in (CONTAINERS, SERVICES, ENVIRONMENT, GAME_CENTER, *EXTRA_CLOUD):
            for side in (0, 1):
                with self.subTest(key=key, side=side):
                    pairs = [copy.deepcopy(watch), copy.deepcopy(watch)]
                    pairs[side][key] = True
                    with self.assertRaises(ValueError):
                        check_watch(*pairs, self.bundle + ".watchkitapp", self.team)
        with self.assertRaises(ValueError):
            check_watch(self.phone(), watch, self.bundle + ".watchkitapp", self.team)


if __name__ == "__main__":
    unittest.main()
