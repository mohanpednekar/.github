"""Verify a locally exported internal IPA before the independent Xcode upload.

Do not display entire profiles, entitlements, signing keys or certificate data.
The local export is verification of distribution signing, not proof of upload.
"""
import argparse
import datetime
import pathlib
import plistlib
import subprocess
import tempfile

CONTAINERS = "com.apple.developer.icloud-container-identifiers"
SERVICES = "com.apple.developer.icloud-services"
ENVIRONMENT = "com.apple.developer.icloud-container-environment"
GAME_CENTER = "com.apple.developer.game-center"
TEAM = "com.apple.developer.team-identifier"
APP_ID = "application-identifier"
EXTRA_CLOUD = (
    "com.apple.developer.ubiquity-container-identifiers",
    "com.apple.developer.ubiquity-kvstore-identifier",
)


class ProofError(ValueError):
    """A controlled, safe validation label."""


def require(condition, label):
    if not condition:
        raise ProofError(label)


def identity(entitlements, bundle, team):
    require(isinstance(entitlements, dict), "entitlements must be a dictionary")
    require(entitlements.get(APP_ID) == f"{team}.{bundle}", "application identifier mismatch")
    require(entitlements.get(TEAM) == team, "team identifier mismatch")
    require(entitlements.get("get-task-allow", False) is False, "development entitlement on distribution export")


def check_phone(signed, profile, bundle, team, container):
    identity(signed, bundle, team)
    identity(profile, bundle, team)
    require(signed.get(GAME_CENTER) is True and profile.get(GAME_CENTER) is True,
            "Game Center entitlement not authorized")
    require(signed.get(CONTAINERS) == [container] and profile.get(CONTAINERS) == [container],
            "exact isolated container missing or unexpected container authorized")
    require(signed.get(SERVICES) == ["CloudKit"], "signed services are not CloudKit-only")
    # Apple's App Store profiles grant iCloud services as the wildcard string "*" (whatever the
    # App ID enables); the signed app above must still claim exactly CloudKit.
    permitted_services = profile.get(SERVICES)
    require(permitted_services == "*" or (isinstance(permitted_services, list) and
            ("CloudKit" in permitted_services or "*" in permitted_services)),
            "profile does not authorize CloudKit")
    require(signed.get(ENVIRONMENT) == "Production", "signed environment is not Production")
    allowed = profile.get(ENVIRONMENT)
    require(allowed == "Production" or (isinstance(allowed, list) and "Production" in allowed),
            "profile does not authorize Production")
    require(not any(signed.get(key) for key in EXTRA_CLOUD), "signed app has unrelated iCloud services")


def check_watch(signed, profile, bundle, team):
    identity(signed, bundle, team)
    identity(profile, bundle, team)
    require(not any(signed.get(key) or profile.get(key) for key in
                    (CONTAINERS, SERVICES, ENVIRONMENT, GAME_CENTER, *EXTRA_CLOUD)),
            "watch has unexpected cloud or Game Center entitlement")


def plist(path):
    return plistlib.loads(path.read_bytes())


def distribution_entitlements(profile, now=None):
    """App Store profiles have no device list/enterprise flag (Apple TN3125).

    The beta-reports-active entitlement identifies App Store/TestFlight profiles
    (Apple QA1830). A local export alone must not be mistaken for a signed upload.
    """
    require(isinstance(profile, dict), "profile must be a dictionary")
    require("ProvisionedDevices" not in profile and "ProvisionsAllDevices" not in profile,
            "profile is not App Store distribution")
    expiration = profile.get("ExpirationDate")
    require(isinstance(expiration, datetime.datetime), "profile expiration unavailable")
    expiration = expiration if expiration.tzinfo else expiration.replace(tzinfo=datetime.timezone.utc)
    now = now or datetime.datetime.now(datetime.timezone.utc)
    require(expiration > now, "distribution profile expired")
    entitlements = profile.get("Entitlements")
    require(isinstance(entitlements, dict), "profile entitlements unavailable")
    require(entitlements.get("beta-reports-active") is True, "profile is not TestFlight-eligible")
    return entitlements


def signed_metadata(app):
    subprocess.run(["/usr/bin/codesign", "--verify", "--strict", str(app)],
                   check=True, capture_output=True)
    signed = plistlib.loads(subprocess.run(
        ["/usr/bin/codesign", "-d", "--entitlements", ":-", str(app)], check=True,
        capture_output=True).stdout)
    profile = plistlib.loads(subprocess.run(
        ["/usr/bin/security", "cms", "-D", "-i", str(app / "embedded.mobileprovision")],
        check=True, capture_output=True).stdout)
    require(isinstance(signed, dict), "signed entitlements unavailable")
    return signed, distribution_entitlements(profile)


def single(paths, label):
    paths = list(paths)
    require(len(paths) == 1, label)
    return paths[0]


def verify(export_path, bundle, team, container, verify_watch):
    require(bool(bundle and team and container.startswith("iCloud.")), "invalid verification inputs")
    ipa = single(export_path.glob("*.ipa"), "expected exactly one signed IPA")
    with tempfile.TemporaryDirectory(prefix="verify-ios-") as temp:
        root = pathlib.Path(temp)
        subprocess.run(["/usr/bin/ditto", "-x", "-k", str(ipa), str(root)],
                       check=True, capture_output=True)
        phone = single((root / "Payload").glob("*.app"), "expected one exported iOS app")
        info = plist(phone / "Info.plist")
        require(info.get("CFBundleIdentifier") == bundle, "phone bundle identifier mismatch")
        signed, profile = signed_metadata(phone)
        check_phone(signed, profile, bundle, team, container)
        if verify_watch:
            watch = single((phone / "Watch").glob("*.app"), "expected one signed Watch app")
            watch_info = plist(watch / "Info.plist")
            require(watch_info.get("CFBundleIdentifier") == bundle + ".watchkitapp", "watch bundle mismatch")
            require(watch_info.get("WKCompanionAppBundleIdentifier") == bundle, "watch companion mismatch")
            require(watch_info.get("CFBundleVersion") == info.get("CFBundleVersion"), "watch version mismatch")
            watch_signed, watch_profile = signed_metadata(watch)
            check_watch(watch_signed, watch_profile, bundle + ".watchkitapp", team)
    print("Signed local distribution export: exact phone CloudKit + Game Center profile and expected companion verified.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--export-path", required=True, type=pathlib.Path)
    parser.add_argument("--bundle-id", required=True)
    parser.add_argument("--team-id", required=True)
    parser.add_argument("--container", required=True)
    parser.add_argument("--verify-watch", required=True, choices=("true", "false"))
    args = parser.parse_args()
    try:
        verify(args.export_path, args.bundle_id, args.team_id, args.container, args.verify_watch == "true")
    except Exception as exc:
        # Only controlled validation labels; never dump signed profile data or tool stdout.
        reason = str(exc) if isinstance(exc, ProofError) else "missing/unreadable profile, IPA, or signature"
        raise SystemExit("Signed export proof failed: " + reason) from None


if __name__ == "__main__":
    main()
