# Google Play Data Safety Form — Ate Anne

Use these answers when completing the **Data safety** section in Google Play Console:

| Question | Answer |
| --- | --- |
| Does your app collect or share any of the required user data types? | **No** |
| Is all of the user data collected by your app encrypted in transit? | Not applicable (no data collected or transmitted) |
| Do you provide a way for users to request that their data is deleted? | Not applicable (all data stays locally on the user's device; uninstalling removes it) |
| Does your app request the `INTERNET` permission? | **No** |
| Are third-party analytics, ads, or crash-reporting SDKs included? | **No** |

## Verification notes

- Confirm with `aapt2 dump badging <apk>` that `android.permission.INTERNET` is absent.
- Link to the published copy of `PRIVACY_POLICY.md` as the Privacy Policy URL in Play Console.
