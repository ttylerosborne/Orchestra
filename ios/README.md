# The iPhone app

A small native app around the live site, made with [Capacitor](https://capacitorjs.com/docs). The screens are the web app's own, so a merge to main reaches the phone without a new build. Native are the sign-in, the Face ID lock, the screen for no connection, and the file viewer.

## Put it on your iPhone

You need a Mac with Xcode 27 and Node 24. A free Apple account is enough, but then the app stops opening after 7 days and has to be installed again.

```
cd ios
npm ci
npm run sync
npm run open
```

In Xcode: click App at the top left, then Signing & Capabilities, and choose your own team. Plug in the iPhone, pick it at the top, and press the play button. The first time, iOS asks you to turn on Developer Mode and to trust yourself under Settings, General, VPN & Device Management. Don't commit the team that Xcode writes into the project.

## How it works

- **Signing in** follows [docs/owner-devices.md](../docs/owner-devices.md). The password is typed once. The token stays in the Keychain, and each start turns it into the web view's session cookie.
- **The web sign-in page never shows.** A session made there would keep working after this iPhone is revoked. When the web view lands on `/login`, the app gets a new session, or shows its own form if the token is revoked.
- **The lock** comes at every start and after 5 minutes away. It covers the app, it doesn't encrypt anything beyond what iOS does. A phone without a passcode has no lock.
- **The page is told when it is covered** by the lock or one of the app's own screens, so it doesn't mark replies as read behind them.
- **Links** to other sites open in Safari. Files open in iOS's viewer, and the copies are deleted when it closes, at the next start and on signing out.
- `AppModel.swift` decides what is on screen. `WebScreen.swift` is the web view.

## Working on it

- `npm run sync` writes the server's address into the app. `ORCHESTRA_URL=http://localhost:3000 npm run sync` points it at your own server, for the simulator.
- The play button makes a release build, the same as what belongs on a phone. To debug, choose Edit Scheme, Run, and set Build Configuration to Debug. The tests always use Debug.
- The version of Capacitor is pinned here and nowhere else. The web app doesn't use it.
- The icon and launch picture come from `scripts/make-icons.mjs` in the main folder.
- The `iPhone app` workflow runs all tests in a simulator and leaves screenshots in its results. `AppTests` need nothing but Xcode. `AppUITests` need a test server: the steps are in `.github/workflows/ios.yml`.
