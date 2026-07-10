const status = document.getElementById("status");

document.getElementById("clearCache").addEventListener("click", async () => {
  const all = await chrome.storage.local.get(null);
  const summaryKeys = Object.keys(all).filter((k) => k.startsWith("summary:"));
  if (summaryKeys.length > 0) {
    await chrome.storage.local.remove(summaryKeys);
  }
  status.textContent = `Cleared ${summaryKeys.length} cached summar${summaryKeys.length === 1 ? "y" : "ies"}.`;
  setTimeout(() => (status.textContent = ""), 2000);
});
