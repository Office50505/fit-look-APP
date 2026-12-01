# Lookmefy iOS Launch Crash Fix Report

Date: 2026-12-01. App version: 1.0.1 (38). Bundle identifier: `com.kratikdhote.lookmefy`.

## Outcome

The two App Review crash reports identify UIKit terminating build 34 because it did not adopt the scene lifecycle. Build 38 explicitly registers the Expo scene delegate and includes release checks for scene configuration, startup dependencies, signing, and matching crash symbols. The Release build passed launch and resume tests on a physical iPhone and two simulator device models. The App Store IPA has been exported locally; it has not been uploaded or submitted for review.

## Crash diagnosis

Apple reviewed version 1.0.1 (34) on an iPhone 17 Pro Max running iOS 27.2. Both supplied reports contain `EXC_BREAKPOINT / SIGTRAP` on the main thread, with the same first frame:

```text
___UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption_block_invoke
```

The following UIKit frame is `-[UIApplication workspace:didCreateScene:withTransitionContext:completion:]`. Together these identify the failure during scene creation at launch.

Reports analyzed:

- `crashlog-4612EE2C-A325-4A04-9302-3D1565CEE101.ips`
- `crashlog-928A20C3-A6D9-4546-9371-F559E2CA468D.ips`

The supplied UIKit frames are symbolicated. The original build 34 dSYM was unavailable, so its unresolved application frame could not be fully symbolicated. Build 38 retains a matching dSYM for future crash analysis.

## Changes included

| Area | Change and purpose |
| --- | --- |
| Scene startup | [AppDelegate.swift](ios/FitLook/AppDelegate.swift) now implements `application(_:configurationForConnecting:options:)` and explicitly selects `ExpoAppSceneDelegate` for the default scene. Expo continues to own window creation and React Native startup. |
| Scene configuration | The existing native and Expo manifests already configured `EXExpoAppSceneDelegate`, and Expo scene support was enabled. New regression checks verify that both configurations remain consistent. |
| Release validation | [verify_ios_release.py](scripts/verify_ios_release.py) checks the scene manifest, the delegate's runtime class metadata in the stripped binary, the embedded JavaScript bundle, required frameworks, and matching archive/IPA/dSYM identifiers. It also verifies code signatures, IPA integrity, and the Release Hermes binary. |
| Hermes verification | [prepare_ios_hermes.cjs](scripts/prepare_ios_hermes.cjs) now uses the installed Hermes pod version and supports both `hermes` and `hermesvm` framework layouts. Device and simulator binaries and key public headers must match the pinned artifact. |
| Build failure handling | [Podfile](ios/Podfile) stops the Hermes build phase when verification fails, preventing a later command from masking that failure. |
| Release identity | The iOS build number is 38 in Expo and Xcode. App Store Connect already had build 37. [ExportOptions-AppStore.plist](ios/ExportOptions-AppStore.plist) disables automatic version/build rewriting so the exported IPA retains the archive's identity. |

## Validation results

The app under test used the Release configuration with an embedded JavaScript bundle. Screenshot assertions and visual inspection confirmed that application content rendered.

| Environment or check | Coverage | Result |
| --- | --- | --- |
| iPhone 12 Pro Max, iOS 27.0.1 | Installed build 38; 3 cold launches and 3 background/resume cycles | Passed |
| iPad Pro 11-inch M5 simulator, iOS 26.5 | Fresh installation; 3 cold launches and 3 background/resume cycles | Passed |
| iPhone 17 Pro Max simulator, iOS 26.5 | 3 cold launches and 3 background/resume cycles | Passed |
| iPhone simulator navigation | 4 page swipes through Home, Courses, and Search in both directions; 2 navbar hold-drags; 9 repeated tab taps | Passed |
| iPhone simulator Search | 3 open/return cycles with all navbar items remaining visible | Passed |
| iPhone simulator guest guards | Nex AI and Downloads sign-in prompts opened and dismissed, returning to Home | Passed |
| Release validation regression tests | 5 tests covering scene configuration, missing scene setup, delegate registration, JavaScript bundle, and framework checks | Passed |
| Hermes regression check | A Debug binary with a stale Release marker is repaired; a repeated verification makes no further repair | Passed |
| Archive and exported IPA | Build identity, scene configuration, embedded startup assets, signatures, matching dSYM, Hermes UUID, ZIP integrity, and SHA-256 | Passed |
| Source checks | Podfile Ruby syntax and `git diff --check` | Passed |

No crash or blank screen was observed in these runs. Two initial simulator navigation assertions misread the label “Nex AI” as “Nex Al”. After correcting that specific OCR ambiguity in the test reader, both navigation tests passed. The simulator test run did not change app source.

## Release package identity

| Field | Value |
| --- | --- |
| Version and build | 1.0.1 (38) |
| Build SDK | iPhoneOS 26.5 |
| Minimum iOS version | 16.4 |
| Archive, IPA, and app dSYM UUID | `5AED2F28-4CE9-3154-8C88-94F8F0227399` (arm64) |
| IPA size | 43,411,535 bytes |
| IPA SHA-256 | `c93f28a12c7dc11717740224f3897ea3426fc781c6e503a19ca9c4a6616b944a` |

## Testing limits

- Apple's exact iOS 27.2 runtime was unavailable. Physical-device testing used iOS 27.0.1; simulator testing used iOS 26.5. These results do not establish behavior on every supported OS version.
- The simulator navigation checks used a guest session. Authenticated photo/video generation, purchases, and account flows were not tested in this pass.
- Animation frame rate was not measured; simulator gesture checks do not establish a physical-device FPS guarantee.
- No new Android validation was performed for this iOS startup change.

## Reproducing the package checks

Run from the repository root after installing the mobile dependencies and iOS Pods:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 mobile/scripts/test_ios_release_validation.py
node mobile/scripts/test_ios_hermes_repair.cjs
ruby -c mobile/ios/Podfile

python3 mobile/scripts/verify_ios_release.py \
  --archive mobile/release/Lookmefy-1.0.1-38.xcarchive \
  --ipa mobile/release/AppStore-1.0.1-38/Lookmefy.ipa \
  --version 1.0.1 --build 38
```

## Local evidence and submission status

The following artifacts are retained locally under `mobile/release/`, which is excluded from Git:

- `Lookmefy-1.0.1-38.xcarchive`, including the matching dSYM.
- `AppStore-1.0.1-38/Lookmefy.ipa`.
- `build38-release-validation.json` and `build38-validation-summary.json`.
- `build38-device-tests.xcresult` and `build38-ipad-tests.xcresult`.
- `simulator-review-build38/`, containing the simulator recording, screenshots, test source, result bundles, and `results.json`. The initial bundle retains the OCR assertion failures; the verified navigation bundle records both corrected tests passing.

The source fix, regression checks, and this report are intended for GitHub. Release binaries and device recordings remain local. App Store upload and review submission are still pending.
