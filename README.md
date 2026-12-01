# Nomi

Nomi is a source-only Safari extension prototype for turning a sentence into a calendar event on macOS. Enter something like “Design review next Tuesday at 2 pm.” The popup sends the text to the OpenAI API for parsing, then asks the native extension to save and open an iCalendar file. Calendar handles the import.

**Status:** Prototype. The repository contains the macOS app, Safari extension, and Xcode project. A local build requires Xcode and a macOS installation compatible with the selected targets. The extension target declares macOS 26.0. The parsing workflow requires an API key and network access.

## Inspect the project

- [Popup](Nomi%20Extension/Resources/popup.js) handles the text input, API request and iCalendar generation.
- [Background script](Nomi%20Extension/Resources/background.js) relays messages between the popup and native extension.
- [Swift handler](Nomi%20Extension/SafariWebExtensionHandler.swift) reads the local development configuration, writes the iCalendar file and asks macOS to open it.

Open `Nomi.xcodeproj` in Xcode and build the Nomi host app and its extension. For a basic source check without signing or making API calls, use:

```sh
node --check 'Nomi Extension/Resources/popup.js'
node --check 'Nomi Extension/Resources/background.js'
```

The current prototype reads `OPENAI_API_KEY` from the native process environment or local defaults and passes it to the popup for the request. Event text goes to the external API. Keep real credentials and sensitive calendar data out of the repository and use a generic example while developing.

## Before distribution

- Keep the parsing request and key handling on the native side, with an appropriate local credential store.
- Add fixtures for ambiguous dates, time zones and failed parser responses.
- Verify a signed installation and Calendar import on the supported macOS and Safari versions.

[MIT License](LICENSE) · [Portfolio archive](https://rabee.me/archive/)
