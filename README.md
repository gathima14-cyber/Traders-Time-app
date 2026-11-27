# Traders Time

Traders Time is a cross-platform Expo app for recurring 15-minute trading-candle reminders. By default, it alerts at :14, :29, :44, and :59 of every hour, one minute before each 15-minute candle closes. You can add or remove any minute from :00 to :59; the selected minutes repeat each hour until you switch alerts off.

## Run locally

1. Install Node.js LTS.
2. From this folder, run `npm install`.
3. Run `npx expo start`.
4. Open the project in Expo Go for development, or use an Android/iOS development build for native notification behavior.

## Open the website

The web app is hosted at <https://gathima14-cyber.github.io/Traders-Time-app/>. GitHub Actions rebuilds and publishes it whenever changes are pushed to `main`. Paste this URL into Appilix to wrap the website as an app.

To build the website locally, run `npx expo export --platform web`; the static site is written to `dist`.

## Build an installable app

Install the EAS CLI, sign in to an Expo account, then run `eas build:configure` and `eas build --platform all`. EAS produces installable Android and iOS builds; store distribution and signing credentials are managed in the associated Expo account.

## Platform notes

- Allow notifications when prompted. On Android, allow exact alarms if the OS asks; battery-saving policies can still delay notifications.
- Alerts use local repeating calendar notifications and the phone's local time zone. They do not require a server or network connection.
- Use the **Test** button to schedule a one-second local notification and confirm permissions and notification delivery.
- Imported audio is kept for in-app preview. iOS and Android restrict custom sounds on scheduled notifications to sounds bundled with the installed app, so background alerts use the device's default notification sound.
- Notifications are subject to operating-system settings such as Focus/Do Not Disturb, notification permission, and battery optimization. Test on a real phone before relying on alerts during a trading session.
