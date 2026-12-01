# Nomi

Nomi is a source-only Safari extension prototype for turning a sentence into a calendar event on macOS. Enter something like “Design review next Tuesday at 2 pm.” The popup asks the native extension to parse the text using the OpenAI API, then sends it an iCalendar file to save and open. Calendar handles the import.

**Status:** Prototype. The repository contains the macOS app, Safari extension, and Xcode project. A local build requires Xcode and a macOS installation compatible with the selected targets. The extension target declares macOS 26.0. The parsing workflow requires an API key and network access.

## Inspect the project

- [Popup](Nomi%20Extension/Resources/popup.js) handles text input, result validation and iCalendar generation.
- [Background script](Nomi%20Extension/Resources/background.js) relays messages between the popup and native extension.
- [Swift handler](Nomi%20Extension/SafariWebExtensionHandler.swift) reads the development configuration, sends the parsing request, writes the iCalendar file and asks macOS to open it.

Open `Nomi.xcodeproj` in Xcode and build the Nomi host app and its extension. For a basic source check without signing or making API calls, use:

```sh
node --check 'Nomi Extension/Resources/popup.js'
node --check 'Nomi Extension/Resources/background.js'
node --test tests/popup.test.cjs
```

The current prototype reads `OPENAI_API_KEY` from the native process environment or local defaults and uses it only in the native request. The popup receives the parser output. Event text goes to the external API. Keep real credentials and sensitive calendar data out of the repository and use a generic example while developing.

## Before distribution

- Replace the development environment/defaults configuration with an appropriate local credential store for distribution.
- Add fixtures for ambiguous dates, time zones and failed parser responses.
- Verify a signed installation and Calendar import on the supported macOS and Safari versions.

[MIT License](LICENSE) · [Portfolio archive](https://rabee.me/archive/)
