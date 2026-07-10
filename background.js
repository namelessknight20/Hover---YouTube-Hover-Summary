// background.js — service worker
// Handles: fetching the video's transcript (or falling back to
// title/description), summarizing it locally (no API, no key, no cost),
// and caching results so repeat hovers are instant.

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_TRANSCRIPT_CHARS = 8000; // keep things fast to process

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== "GET_SUMMARY") return false;

  handleGetSummary(message.videoId)
    .then((summary) => sendResponse({ summary }))
    .catch((err) => sendResponse({ error: err.message || "Something went wrong." }));

  return true; // keep the message channel open for the async response
});

async function handleGetSummary(videoId) {
  const cached = await getCached(videoId);
  if (cached) return cached;

  const { transcript, title, isFallback } = await getTranscriptOrFallback(videoId);
  const summary = summarizeLocally({ transcript, title, isFallback });

  await setCached(videoId, summary);
  return summary;
}

// ---------- Transcript extraction ----------

async function getTranscriptOrFallback(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const res = await fetch(watchUrl, { credentials: "omit" });
  if (!res.ok) throw new Error("Couldn't load the video page.");
  const html = await res.text();

  const title = extractTitle(html);
  const captionUrl = extractCaptionUrl(html);

  if (captionUrl) {
    try {
      const transcript = await fetchTranscriptText(captionUrl);
      if (transcript && transcript.length > 0) {
        return { transcript: transcript.slice(0, MAX_TRANSCRIPT_CHARS), title, isFallback: false };
      }
    } catch (e) {
      // fall through to fallback below
    }
  }

  // No usable captions — fall back to title + description only.
  const description = extractDescription(html);
  return {
    transcript: description ? description.slice(0, MAX_TRANSCRIPT_CHARS) : "",
    title,
    isFallback: true,
  };
}

function extractTitle(html) {
  const match = html.match(/"title":"((?:[^"\\]|\\.)*)"/);
  return match ? decodeJsonString(match[1]) : "";
}

function extractDescription(html) {
  const match = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
  return match ? decodeJsonString(match[1]) : "";
}

function decodeJsonString(s) {
  try {
    return JSON.parse(`"${s}"`);
  } catch (e) {
    return s;
  }
}

function extractCaptionUrl(html) {
  const match = html.match(/"captionTracks":(\[.*?\])/);
  if (!match) return null;

  let tracks;
  try {
    tracks = JSON.parse(match[1]);
  } catch (e) {
    return null;
  }
  if (!tracks || tracks.length === 0) return null;

  // Prefer English, then any manually-created track, then auto-generated (asr).
  const byLangEnglish = tracks.find((t) => (t.languageCode || "").startsWith("en"));
  const manual = tracks.find((t) => t.kind !== "asr");
  const chosen = byLangEnglish || manual || tracks[0];

  return chosen.baseUrl + "&fmt=json3";
}

async function fetchTranscriptText(captionUrl) {
  const res = await fetch(captionUrl, { credentials: "omit" });
  if (!res.ok) return "";
  const data = await res.json();
  if (!data.events) return "";

  let text = "";
  for (const event of data.events) {
    if (!event.segs) continue;
    for (const seg of event.segs) {
      if (seg.utf8) text += seg.utf8;
    }
  }
  return text.replace(/\s+/g, " ").trim();
}

// ---------- Summarization (fully local — no API, no key, no cost) ----------
//
// This is an extractive summarizer: it never generates new sentences, it
// picks the most representative sentences already present in the
// transcript/description and returns them in their original order. It's a
// classic frequency-weighted approach (in the spirit of Luhn's algorithm):
//   1. Tokenize into sentences and words.
//   2. Score words by frequency, ignoring common stopwords.
//   3. Score each sentence by the sum of its (non-stopword) word scores,
//      normalized by length, with a small bonus for early sentences (video
//      intros tend to state the topic).
//   4. Take the top N sentences, re-sorted back into their original order
//      so the summary still reads coherently.

const SUMMARY_SENTENCE_COUNT = 3;

const STOPWORDS = new Set(
  ("a about above after again all also am an and any are aren't as at be " +
    "because been before being below between both but by can't cannot " +
    "could couldn't did didn't do does doesn't doing don't down during " +
    "each few for from further had hadn't has hasn't have haven't having " +
    "he he'd he'll he's her here here's hers herself him himself his how " +
    "how's i i'd i'll i'm i've if in into is isn't it it's its itself " +
    "just let's me more most mustn't my myself no nor not of off on once " +
    "only or other ought our ours ourselves out over own same shan't she " +
    "she'd she'll she's should shouldn't so some such than that that's " +
    "the their theirs them themselves then there there's these they " +
    "they'd they'll they're they've this those through to too under " +
    "until up very was wasn't we we'd we'll we're we've were weren't " +
    "what what's when when's where where's which while who who's whom " +
    "why why's with won't would wouldn't you you'd you'll you're you've " +
    "your yours yourself yourselves like just really gonna going um uh " +
    "okay ok yeah").split(" ")
);

function splitSentences(text) {
  if (!text) return [];
  // Split on sentence-ending punctuation followed by whitespace/end.
  const raw = text.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]*/g) || [];
  return raw.map((s) => s.trim()).filter((s) => s.length > 0);
}

function tokenizeWords(text) {
  return (text.toLowerCase().match(/[a-z0-9']+/g) || []).filter(
    (w) => w.length > 2 && !STOPWORDS.has(w)
  );
}

function summarizeExtractively(text, sentenceCount) {
  const sentences = splitSentences(text);
  if (sentences.length <= sentenceCount) return sentences.join(" ");

  // Word frequency across the whole text.
  const freq = new Map();
  for (const word of tokenizeWords(text)) {
    freq.set(word, (freq.get(word) || 0) + 1);
  }

  // Score each sentence.
  const scored = sentences.map((sentence, index) => {
    const words = tokenizeWords(sentence);
    let score = 0;
    for (const w of words) score += freq.get(w) || 0;
    const lengthNorm = words.length > 0 ? score / Math.sqrt(words.length) : 0;
    const positionBonus = index === 0 ? lengthNorm * 0.25 : 0; // slight favor for the opening line
    return { sentence, index, score: lengthNorm + positionBonus };
  });

  const top = scored
    .slice()
    .sort((a, b) => b.score - a.score)
    .slice(0, sentenceCount)
    .sort((a, b) => a.index - b.index); // restore original order

  return top.map((s) => s.sentence).join(" ");
}

function summarizeLocally({ transcript, title, isFallback }) {
  const source = (transcript || "").trim();

  if (!source) {
    return isFallback
      ? `⚠️ No captions or description available for "${title || "this video"}".`
      : `"${title || "This video"}" — no transcript text was found to summarize.`;
  }

  const summary = summarizeExtractively(source, SUMMARY_SENTENCE_COUNT);
  const body = summary || source.slice(0, 300);

  return isFallback
    ? `⚠️ No captions found, summarized from the description only.\n${body}`
    : body;
}

// ---------- Cache ----------

async function getCached(videoId) {
  const key = `summary:${videoId}`;
  const stored = await chrome.storage.local.get(key);
  const entry = stored[key];
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) return null;
  return entry.summary;
}

async function setCached(videoId, summary) {
  const key = `summary:${videoId}`;
  await chrome.storage.local.set({ [key]: { summary, timestamp: Date.now() } });
}
