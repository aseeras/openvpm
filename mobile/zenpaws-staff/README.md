# ZenPaws VPM staff app (iPhone and iPad)

A native shell around the clinic's OpenVPM system (`https://app.zenpawsdvm.com`)
for veterinarians and staff: schedule, patients and records, SOAP notes,
billing, inbox, video visits, inventory, reports and settings. It loads the
live system, so every feature and improvement reaches the app without a new
build. The client-facing app is separate (`../zenpaws-client`).

What the native layer adds (`ios/App/App/StaffBridgeViewController.swift`):

- **Safe area:** pages sit clear of the notch and home indicator.
- **Downloads:** reports, exports and documents open the share sheet, so they
  can be saved to Files, printed, AirDropped or sent.
- **Staying signed in:** links that open a new tab on the clinic's own site
  stay in the app; other sites open in Safari.
- **Pull to refresh**, swipe back and forward, and iPad support.
- **Camera and microphone** for video visits, visit recordings and photos.
- **Saved passwords:** iOS offers the staff login from Passwords/iCloud
  Keychain once the server publishes the app under `webcredentials`
  (`APPLE_WEB_CREDENTIAL_APP_IDS`; the ZenPaws updater sets it).
- **Sign in with Apple:** a native plugin (`StaffAppleSignInPlugin`) shows
  Apple's sheet on the sign-in page. It only opens staff logins that already
  exist: staff turn it on from the menu after signing in once, or it connects
  on first use when the Apple ID's verified email is listed for that login in
  `APPLE_STAFF_APPLE_IDS` (`deploy/zenpaws/allow-apple-id.sh`). The server needs
  `APPLE_STAFF_SIGN_IN_CLIENT_IDS=com.zenpawsdvm.staff` (the ZenPaws updater
  sets it), and the bundle id needs the Sign in with Apple capability
  (`scripts/register-bundle-id.mjs` turns it on before each build).

- **Meta smart glasses** (`ios/App/App/MetaGlasses.swift`, Ray-Ban Meta,
  Oakley Meta, Meta Ray-Ban Display) through Meta's Wearables Device Access
  Toolkit 1.0.1 (Swift package `facebook/meta-wearables-dat-ios`). "Take with
  glasses" on a patient's holistic workup takes a photo with the glasses and
  adds it to that patient's clinical photos. **Glasses mode**
  (`ios/App/App/GlassesMode.swift`, the "Glasses" button in the app) keeps the
  glasses connected: a short press of the capture button saves a photo to the
  patient or visit on screen, press and hold (or "Hey Meta, start ZenPaws")
  listens for a request, and a double press stops a visit recording. Spoken
  requests are recognized on the phone from the glasses' microphone: "record
  visit", "stop recording", "take a photo", "turn off glasses", or any
  question for the clinic assistant, which knows the patient or visit on
  screen. When the assistant wants to change something (a SOAP draft,
  vitals), it reads the change out and saves it only after the vet says yes. Replies play in the glasses and, on Meta Ray-Ban Display,
  show on the lens. Photos and recordings go through the open page
  (`apps/web/lib/glasses/page-actions.ts`), so the usual consent and patient
  rules apply. The capture button needs Inputs enabled for the app in the
  Developer Center; without it, use the phone's microphone button or "Hey
  Meta". The first photo opens the Meta AI app twice:
  once to allow the app, once to allow the camera. Until the app has a Meta
  Wearables Developer Center ID, each phone needs Meta AI's Developer Mode
  (Settings > App Info, tap the version 5 times). Leaving Developer Mode
  needs the Developer Center app ID and client token as the `META_APP_ID` and
  `META_CLIENT_TOKEN` build settings, an https universal link that opens the
  app, and staff invited to the integration's release channel; the build does
  not set them yet. The toolkit needs iOS 17.2, so the app does
  too. Meta does not yet allow toolkit apps in the App Store, so the
  app stays on TestFlight internal testing, which has no App Review.
- **Apple Watch** (`ios/App/Watch`, target `ZenPawsWatch`, bundle id
  `com.zenpawsdvm.staff.watchkitapp`, watchOS 10+): ships inside the staff
  app and installs on the paired watch. It shows today's visits in order;
  each visit has the pet's alerts, the reason, the client's address
  (Directions opens Maps) and phone (Call client), and one button for the
  next step: Arrived, Start exam, Finish visit (the same status rules as the
  schedule). **Ask ZenPaws** is the clinic assistant from the web app's Ask
  button, as a conversation: speak or scribble a question, ask follow-ups,
  hear the answer read aloud, and tap Yes when it offers to save a change
  (`/api/watch/ask`). The watch has no sign-in of its own: the phone hands it the
  clinic site's sign-in cookies over WatchConnectivity
  (`ios/App/App/WatchSync.swift`), the watch keeps them in its Keychain and
  calls `/api/watch/today`, `/api/watch/visit-status` and
  `/api/watch/ask` directly. Signing out on the phone signs the watch
  out the next time the phone app opens. A **watch-face complication**
  (`ios/App/Complication`, target `ZenPawsComplication`) shows the visit
  under way or the next one (time, pet, visit type, how many more) and moves
  on by itself as visits start and end; it reads the schedule again every
  30 minutes and whenever the watch app loads it. The watch app and the
  complication share the sign-in and the last schedule through a Keychain
  group (`$(AppIdentifierPrefix)com.zenpawsdvm.staff.watch`).
  Two more complications go with it: **Visits today** (done out of today's
  total, as a ring or bar) and **Ask ZenPaws** (one tap opens the assistant,
  through the `zenpawswatch://ask` link).
- **Offline:** `www/offline.html` is shown when the system cannot be reached.
- **Builds:** `.github/workflows/zenpaws-staff-ios-testflight.yml` archives
  the app on a GitHub macOS runner and uploads it to TestFlight whenever this
  folder changes on the `zenpaws` branch, or when run by hand from the Actions
  tab. It uses the same App Store Connect API key secrets as the client app.
  The App Store Connect app record (bundle id `com.zenpawsdvm.staff`) must
  exist before the first upload.

## Changing the app

```sh
npm install
npx cap sync ios            # after changing capacitor.config.json or plugins
```

Icon and launch-screen sources are in `assets/`.
