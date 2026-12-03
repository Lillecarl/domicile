"""The `browser_profiles` a guard's stand-in compositor sends after its
`welcome`, as the real compositor does at every handshake.

A desk's engine holds its pages' requests until the first one arrives
(AdBlocking in domicile_ad_blocking.cc), so a stand-in that never sends it
leaves every page loading. `DEFAULT` is what a desk with no `[browser]`
sends, without filter lists.
"""

# What `domicile-config` gives a profile whose config names no protections:
# every one on, and ads blocked on standard, or strict in a private profile.
PROTECTIONS = {
    "block_third_party_cookies": True,
    "global_privacy_control": True,
    "hide_local_ip_address": True,
    "remove_tracking_from_links": True,
    "hide_device_details": True,
    "hide_cookie_banners": True,
    "block_popups": True,
}

# Unlike a desk's, no filter lists unless the guard names some, so a guard
# that is not about blocking fetches none.
BLOCKING = {
    "block_lists": [],
    "block_rules": [],
    "cookie_banner_lists": [],
    "scriptlet_resources": None,
    "block_in_electron_apps": False,
}


def completed(profiles):
    """`profiles`, the message's JSON without its type, with what a guard
    left out filled in as `domicile-config` fills it."""
    profiles = dict(BLOCKING, **profiles)
    for profile in profiles["profiles"]:
        ads = "strict" if profile.get("private") else "standard"
        # A literal, not `dict(..., **given)`: a guard that names
        # `block_ads_and_trackers` itself would pass it twice.
        profile["protections"] = {
            **PROTECTIONS,
            "block_ads_and_trackers": ads,
            **profile.get("protections", {}),
        }
    return profiles


DEFAULT = completed(
    {
        "profiles": [
            {
                "id": "default",
                "name": "Default",
                "color": "#0d9488",
                "private": False,
                "extensions": None,
            },
            {
                "id": "private",
                "name": "Private",
                "color": "#a78bfa",
                "private": True,
                "extensions": None,
            },
        ],
        "default_profile": "default",
        "default_private_profile": "private",
        "sites": {},
    }
)


def message(profiles=None):
    """The `browser_profiles` line's JSON for `profiles`, or `DEFAULT`."""
    return dict({"type": "browser_profiles"}, **(DEFAULT if profiles is None else profiles))
