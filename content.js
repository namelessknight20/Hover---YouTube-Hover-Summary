// content.js — runs on youtube.com
// Detects hovering over a video thumbnail/link, debounces, asks the
// background worker for a summary, and shows it in a floating tooltip.

const HOVER_DELAY_MS = 600; // how long the mouse must sit still before we trigger
let hoverTimer = null;
let currentVideoId = null;
let tooltipEl = null;

function extractVideoId(href) {
  try {
    const url = new URL(href, location.href);
    if (url.pathname === "/watch") {
      return url.searchParams.get("v");
    }
    // Shorts links: /shorts/<id>
    const shortsMatch = url.pathname.match(/^\/shorts\/([^/?]+)/);
    if (shortsMatch) return shortsMatch[1];
  } catch (e) {
    /* ignore malformed URLs */
  }
  return null;
}

function findVideoLink(el) {
  // Walk up from the hovered element to find an <a> that points at a video.
  let node = el;
  while (node && node !== document.body) {
    if (node.tagName === "A" && node.href) {
      const id = extractVideoId(node.href);
      if (id) return { link: node, videoId: id };
    }
    node = node.parentElement;
  }
  return null;
}

function ensureTooltip() {
  if (tooltipEl) return tooltipEl;
  tooltipEl = document.createElement("div");
  tooltipEl.id = "yhs-tooltip";
  document.body.appendChild(tooltipEl);
  return tooltipEl;
}

function positionTooltip(mouseEvent) {
  const el = ensureTooltip();
  const margin = 16;
  let x = mouseEvent.clientX + margin;
  let y = mouseEvent.clientY + margin;

  // Keep it on screen (rough clamp; refined after render via rect check)
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;

  requestAnimationFrame(() => {
    const rect = el.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
      el.style.left = `${window.innerWidth - rect.width - margin}px`;
    }
    if (rect.bottom > window.innerHeight) {
      el.style.top = `${window.innerHeight - rect.height - margin}px`;
    }
  });
}

function showTooltip(mouseEvent, state, text) {
  const el = ensureTooltip();
  el.className = `yhs-visible yhs-${state}`;
  el.textContent = text;
  positionTooltip(mouseEvent);
}

function hideTooltip() {
  if (tooltipEl) {
    tooltipEl.className = "";
  }
}

function requestSummary(videoId, mouseEvent) {
  showTooltip(mouseEvent, "loading", "Summarizing…");

  chrome.runtime.sendMessage(
    { type: "GET_SUMMARY", videoId },
    (response) => {
      // Bail if the user has since moved to a different video.
      if (currentVideoId !== videoId) return;

      if (chrome.runtime.lastError) {
        showTooltip(mouseEvent, "error", "Couldn't reach the extension. Try reloading the page.");
        return;
      }
      if (!response) {
        showTooltip(mouseEvent, "error", "No response.");
        return;
      }
      if (response.error) {
        showTooltip(mouseEvent, "error", response.error);
        return;
      }
      showTooltip(mouseEvent, "ready", response.summary);
    }
  );
}

document.addEventListener("mouseover", (e) => {
  const found = findVideoLink(e.target);
  if (!found) return;

  if (found.videoId === currentVideoId) return; // already hovering this one
  currentVideoId = found.videoId;

  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => {
    if (currentVideoId === found.videoId) {
      requestSummary(found.videoId, e);
    }
  }, HOVER_DELAY_MS);
});

document.addEventListener("mousemove", (e) => {
  if (tooltipEl && tooltipEl.className.includes("yhs-visible")) {
    positionTooltip(e);
  }
});

document.addEventListener("mouseout", (e) => {
  const found = findVideoLink(e.target);
  if (!found) return;
  // Only clear if we're actually leaving the link (not moving to a child element)
  if (found.link.contains(e.relatedTarget)) return;

  clearTimeout(hoverTimer);
  currentVideoId = null;
  hideTooltip();
});
