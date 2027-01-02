# The iPhone and iPad app

The iOS app is the same web app in a native shell
([Capacitor](https://capacitorjs.com)), plus a small Swift bridge that forwards Apple Pencil
double-tap and squeeze to the app. You need a Mac with Xcode 16+ and an Apple ID.

```bash
npm install
npm run ios:sync -w @nodaro/web    # build the app and copy it into the Xcode project
npm run ios:open -w @nodaro/web    # opens Xcode
```

In Xcode, select the **App** target › *Signing & Capabilities*, choose your team, plug in your
iPad, and press Run. A free Apple ID works, but the app must be re-installed every 7 days; a paid
developer account removes that limit and allows TestFlight.

**Updating.** Run `git pull`, then `npm run ios:sync -w @nodaro/web` again, and press Run in Xcode.
`ios:sync` first installs any packages the update added or changed (`npm install` does the same by
hand).

**Apple's on-device handwriting recognition.** In the iOS/iPadOS app, *Convert to text* (for
drawings and pictures) and the background recognition that makes handwriting searchable use
Apple's Vision text recognizer, which runs on the iPad itself: fast, private, free and offline.
Nodaro still works out the structure (lines, bullets, indentation) from your strokes and only
asks Apple to read each line. The text is synced, so it's searchable on every device, and the
server skips its own recognition for those drawings. Your server's AI agents are used when Apple
finds nothing, or in the web app. Settings › *Handwriting recognition on this device* switches it
off or adds a polish pass with your clean-up agent.

**Open in Nodaro.** Files, Mail and other apps offer *Open in… / Copy to Nodaro* for
pictures, PDFs, recordings and other files: each becomes a new note. Nothing to set up.

**Share → Nodaro (share sheet) and the Quick capture widget.** To share links from Safari,
photos from Photos, recordings from Voice Memos and so on, and to get the Home Screen and Lock Screen
widget, add the app extensions once, on the Mac. Sharing offers *New note* or one of your pinned
and recent notes to add to the end of. For a link it also offers *My next newspaper*, once the app has a server.

```bash
gem install --user-install xcodeproj                      # once (or: sudo gem install xcodeproj)
npm run ios:add-extensions -w @nodaro/web
```

This adds the *ShareExtension* and *NodaroWidget* targets, embeds them in the app, and gives
the app and the share extension the App Group `group.com.nodaro.app`. Everything is signed with
the App target's team. Then run the app from Xcode as usual. It's safe to run again after updates.

**Notifications from your server (push).** Real iPhone / iPad notifications, sent by your server
straight to Apple's push service – no other service. Needs a paid Apple Developer Program
membership (Apple doesn't allow push for apps signed with a free Apple ID).

1. On developer.apple.com: *Certificates, IDs & Profiles › Keys › ＋*, tick *Apple Push
   Notifications service (APNs)*, and download the `.p8` key. Note its Key ID and your Team ID.
2. On the Mac, switch push on for the app once, then build and run from Xcode:
   ```bash
   npm run ios:enable-push -w @nodaro/web
   ```
   (Or in Xcode: *App target › Signing & Capabilities › ＋ Capability › Push Notifications*.)
3. In the app: *Settings › Notifications*, enter the Key ID, Team ID and the `.p8` contents (once,
   from any device), then tick *Notify me when a job I started here finishes* on each iPhone / iPad
   and tap *Send a test*.

Each device gets notifications for the jobs it started, and none while it's open on screen (it
shows the result itself). Builds from Xcode and TestFlight builds both work.

`npm run ios:setup -w @nodaro/web` (share extension, widget, push, iCloud) switches push on only when
your signing team can have it: a free Apple ID (Personal Team) can't, so it's left off (or taken
off again) – use ntfy or the Home Assistant companion app instead (*Settings › Notifications ›
Server notifications*). `npm run ios:disable-push` takes it off by hand.

**Daily backup to iCloud Drive (no server needed).** *Settings › Sync & devices › iCloud backup*
saves an Export-everything zip to iCloud Drive › Nodaro › Backups once a day (the last 14 are
kept), and a new device with no notes offers to restore the latest. Needs a paid Apple Developer
Program membership (Apple doesn't allow iCloud for apps signed with a free Apple ID). On the Mac,
switch iCloud on for the app once, then build and run from Xcode:
```bash
npm run ios:enable-icloud -w @nodaro/web
```
(Or in Xcode: *App target › Signing & Capabilities › ＋ Capability › iCloud*, tick *iCloud
Documents*, container `iCloud.com.nodaro.app`.) `npm run ios:setup` does this too when your team
can have it; `npm run ios:disable-icloud` takes it off.

**Siri and Shortcuts.** *"New note in Nodaro"*, *"Record a Nodaro voice note"* and
*"Scan into Nodaro"* work with Siri, Spotlight, the Action button and the Shortcuts app with no
setup. The links `nodaro://new?text=…`, `nodaro://record` and `nodaro://scan` also work
from anywhere.
(By hand instead: *File › New › Target › Share Extension* named **ShareExtension**, run
`sh apps/web/ios/App/ShareExtension-src/install.sh`, and add the App Group to both targets.)

Shared things land in a new note the next time you open Nodaro. App Groups need a paid
Apple developer account; with a free Apple ID, use *Open in Nodaro* instead.

**App Store and TestFlight.** Needs a paid Apple Developer Program membership and a current Xcode
(Apple raises the minimum every spring: see *Upcoming Requirements* on developer.apple.com).

1. In Xcode, choose your paid team for the **App** target and run it once on a
   connected iPhone or iPad (not the simulator). Then run
   `npm run ios:setup -w @nodaro/web`: it adds the share extension, the widget and the privacy
   manifest (`PrivacyInfo.xcprivacy`), all signed with that team, and push and iCloud if it can see
   that the team is a paid one. Check that it says both are on.
2. In App Store Connect, make the app with the bundle ID `com.nodaro.app`.
3. Before each upload, give the **App** target a higher *Build* number (*General › Identity*) and run
   `npm run ios:sync -w @nodaro/web` and `npm run ios:setup -w @nodaro/web` again, so the extensions get the same number.
4. Choose *Any iOS Device* and *Product › Archive*, then *Distribute App › App Store Connect*.
5. App Store Connect asks about encryption for each build. Nodaro encrypts locked folders, so read the
   question and answer it yourself; it's a legal declaration.

If the app starts using more of the system calls Apple wants a reason for, or collects anything, change
`apps/web/ios/App/App/PrivacyInfo.xcprivacy` too.

**No Mac?** Serve the web app from your server, open it in Safari on the iPad, and use
*Share › Add to Home Screen*. It works offline and supports Apple Pencil pressure, but Pencil
double-tap and squeeze need the native app (Safari doesn't pass them to web pages; a round Tools
button at the bottom left stands in for them). Serve it over HTTPS (e.g. Tailscale); browsers only
allow offline app caching on secure origins.
