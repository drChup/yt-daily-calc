# YT Daily View Calculator

A Chrome extension that shows the view count for any 24-hour window on the YouTube Studio analytics card.

[Chrome Web Store](https://chromewebstore.google.com/detail/yt-daily-view-calculator/miifndiknkbeomepjkfbbmpckelfemeg) · [Privacy policy](https://drchup.github.io/yt-daily-calc/)

YouTube Studio shows views for the last 48 hours, but not for a specific day such as 8 AM yesterday → 8 AM today. This extension reads the hourly chart already on the page and adds that number next to the 48-hour total.

*Unofficial tool, not affiliated with YouTube or Google.*

## Features

- 24-hour view count shown inline on the "Latest activity" card
- Pick any start hour (0–23); the current, unfinished hour is never counted
- Recalculates automatically when Studio updates
- One-click copy as a plain number, ready for a spreadsheet
- Remembers your channel ID and opens your analytics in one click
- English and Korean UI; works with Studio in English or Korean

No account, no server, no tracking: all calculation runs locally in your browser.

## Roadmap: Grok features (planned)

The calculator has no AI today. Next, I plan to add **opt-in** features on the Grok API, so the default stays fully local:

- **Explain the numbers** – send the hourly views already on the page to Grok and get a one-line summary of the day: trend, spikes, and which hours drove them.
- **Title and thumbnail ideas** – compare recent videos' performance and suggest titles and thumbnail text, in Korean or English.

I'll test both on Korean-language channels and report what works and what doesn't.

## Install from source

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension/` folder.

## Tech

Manifest V3, plain JavaScript (content script + popup), no dependencies and no build step.
