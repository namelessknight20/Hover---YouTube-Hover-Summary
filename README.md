# YouTube Hover Summary

A Chrome extension that shows a summary of a YouTube video when you hover
over its thumbnail for ~0.6 seconds. **100% free** — no API key, no
account, no external calls, no cost, ever.

## How it works

1. When you hover over a video link/thumbnail on youtube.com, the content
   script waits briefly (to avoid firing on every mouse pass) then asks the
   background service worker for a summary.
2. The background worker fetches the video's watch page and pulls the
   caption track YouTube already serves for that video, then extracts the
   transcript text from it.
3. If no captions exist, it falls back to summarizing the description
   instead (and says so in the tooltip).
4. The transcript (or fallback text) is summarized **entirely on your
   device** using a lightweight extractive algorithm (in the spirit of
   Luhn's algorithm): it scores sentences by word frequency and picks the
   2-3 most representative ones, in their original order. No text is ever
   sent anywhere — the only network request is fetching YouTube's own
   public watch page and caption file.
5. Results are cached locally for 7 days so re-hovering the same video is
   instant.

## Install (unpacked, for personal use)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder.
4. Go to youtube.com and hover over any thumbnail. That's it — no setup,
   no key, no sign-up.

## Important caveats

- **Unofficial transcript source.** This reads the same caption data your
  browser would load anyway, by scraping it off the watch page. YouTube
  doesn't provide this as a stable public API, so this may break if YouTube
  changes their page structure, and heavy use could hit rate limits or be
  flagged as unusual traffic.
- **Extractive, not generative.** The summary is made of real sentences
  pulled straight from the transcript/description, not new sentences
  written about it. It's noticeably rougher than an LLM-written summary,
  especially for casual/rambling spoken transcripts, but it costs nothing
  and needs nothing from you.
- **No captions = weaker summary.** Videos without captions (music videos,
  some Shorts, very new uploads) fall back to the description only, which
  is a much thinner signal.

## Possible improvements

- Add a manual "on click" mode instead of hover, for even fewer page fetches.
- Let advanced users plug in their own local LLM (e.g. via Ollama) as an
  optional, still-free upgrade to the extractive summarizer.
- Show a "why these sentences were picked" tooltip for transparency.
