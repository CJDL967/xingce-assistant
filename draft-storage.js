// Store checkpoints locally while preserving legacy drafts from the current tab.
export function openDraftSlot(key, onFallback = () => {}) {
  const tabKey = `${key}:tab-only`;
  let baseline;
  let isolated = false;
  let warned = false;

  function saveInTab(raw) {
    isolated = true;
    if (!warned) {
      warned = true;
      onFallback();
    }
    try {
      if (raw === null) sessionStorage.removeItem(tabKey);
      else sessionStorage.setItem(tabKey, raw);
    } catch { /* The current draft is still available in memory. */ }
  }

  return {
    read() {
      let legacy;
      let tab;
      try {
        legacy = sessionStorage.getItem(key);
        tab = sessionStorage.getItem(tabKey);
      } catch { /* Tab storage may be unavailable. */ }
      try {
        baseline = localStorage.getItem(key);
        if (tab !== null && tab !== undefined) {
          isolated = true;
          return tab;
        }
        if (legacy !== null && legacy !== undefined) {
          if (baseline !== null && baseline !== legacy) {
            saveInTab(legacy);
          } else {
            localStorage.setItem(key, legacy);
            baseline = legacy;
          }
          try { sessionStorage.removeItem(key); } catch { /* Local copy is ready. */ }
          return legacy;
        }
        return baseline;
      } catch {
        return tab ?? legacy ?? null;
      }
    },

    write(raw) {
      try {
        // If another tab advanced this slot, retain this tab's work separately.
        if (!isolated && localStorage.getItem(key) === baseline) {
          if (raw === baseline) return;
          if (raw === null) localStorage.removeItem(key);
          else localStorage.setItem(key, raw);
          baseline = raw;
          if (typeof window !== "undefined") window.dispatchEvent(new Event("xingce:draft-changed"));
          return;
        }
      } catch { /* Fall back to the current tab. */ }
      saveInTab(raw);
    },
  };
}
