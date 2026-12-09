(() => {
  "use strict";

  // Sign-ups are shared through the site's API (api/bowlathon.ts, Upstash Redis).
  const API = "/api/bowlathon";
  const CACHE_KEY = "bowlathon:2026:state";   // last list seen, for an instant first paint
  const NAME_KEY = "bowlathon:2026:name";     // this visitor's own name, to make updating easy
  const MIN_ROWS = 6;                         // empty lines shown on the sheet, like the poster
  const MAX_PARTY = 30;
  const POLL_MS = 20000;

  const $ = id => document.getElementById(id);
  const form = $("signup-form");
  const namesInput = $("names");
  const partyInput = $("party-size");
  const honeypot = $("website");
  const body = $("roster-body");
  const notice = $("notice");
  const submitBtn = $("submit-btn");

  let signups = [];
  let busy = false;

  // localStorage can throw (private mode, storage disabled), so guard every access.
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

  const key = name => name.trim().replace(/\s+/g, " ").toLowerCase();
  const clampParty = n => Math.min(MAX_PARTY, Math.max(1, Math.round(Number(n) || 1)));
  const setParty = n => { partyInput.value = clampParty(n); };
  const say = (text, isError = false) => {
    notice.textContent = text;
    notice.classList.toggle("is-error", isError);
  };

  async function api(payload) {
    const res = await fetch(API, {
      method: payload ? "POST" : "GET",
      cache: "no-store",
      headers: payload ? { "Content-Type": "application/json" } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !Array.isArray(data.signups)) {
      throw new Error((data && data.error) || "Something went wrong. Please try again.");
    }
    return data.signups;
  }

  function setList(list) {
    signups = list;
    write(CACHE_KEY, JSON.stringify(list));
  }

  function render(highlightKey = "") {
    const total = signups.reduce((sum, s) => sum + s.party, 0);
    $("bowler-count").textContent = total;
    $("bowler-label").textContent = total === 1 ? "bowler" : "bowlers";
    $("signup-count").textContent = signups.length;
    $("signup-label").textContent = signups.length === 1 ? "sign-up" : "sign-ups";

    const rows = Math.max(MIN_ROWS, signups.length + 1);
    const frag = document.createDocumentFragment();
    for (let i = 0; i < rows; i++) {
      const s = signups[i];
      const tr = document.createElement("tr");
      if (s && highlightKey && key(s.names) === highlightKey) tr.className = "is-new";
      const num = document.createElement("td");
      num.className = "c-num";
      num.textContent = i + 1;
      const name = document.createElement("td");
      name.className = "c-name";
      const party = document.createElement("td");
      party.className = "c-party";
      if (s) { name.textContent = s.names; party.textContent = s.party; }
      tr.append(num, name, party);
      frag.append(tr);
    }
    body.replaceChildren(frag);
    syncButton();
  }

  // If the name is already on the sheet, the button updates that line instead.
  function syncButton() {
    const k = key(namesInput.value);
    const existing = k && signups.find(s => key(s.names) === k);
    submitBtn.textContent = existing ? "Update my party" : "Count me in";
    return existing;
  }

  async function refresh() {
    if (busy || document.hidden) return;
    try { setList(await api()); render(); }
    catch { /* keep showing what we have; the next poll will retry */ }
  }

  $("decrease").addEventListener("click", () => setParty(clampParty(partyInput.value) - 1));
  $("increase").addEventListener("click", () => setParty(clampParty(partyInput.value) + 1));
  partyInput.addEventListener("change", () => setParty(partyInput.value));
  namesInput.addEventListener("input", () => {
    say("");
    const existing = syncButton();
    if (existing) setParty(existing.party);
  });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (busy) return;
    const names = namesInput.value.trim().replace(/\s+/g, " ");
    if (!names) { say("Add your name first.", true); namesInput.focus(); return; }
    const party = clampParty(partyInput.value);
    const updating = Boolean(syncButton());

    busy = true;
    submitBtn.disabled = true;
    say("Saving…");
    try {
      setList(await api({ names, party, website: honeypot.value }));
      const saved = signups.find(s => key(s.names) === key(names));
      const shown = saved ? saved.names : names;
      namesInput.value = shown;
      write(NAME_KEY, shown);
      render(key(names));
      say(updating ? `Updated: ${shown}, party of ${party}.` : `You're in! ${shown}, party of ${party}.`);
    } catch (err) {
      say(err.message, true);
    } finally {
      busy = false;
      submitBtn.disabled = false;
    }
  });

  // First paint from cache, then the live list.
  try {
    const cached = JSON.parse(read(CACHE_KEY) || "[]");
    if (Array.isArray(cached)) signups = cached;
  } catch { /* ignore */ }
  const myName = read(NAME_KEY);
  if (myName) namesInput.value = myName;
  render();
  const mine = syncButton();
  if (mine) setParty(mine.party);

  api()
    .then(list => {
      setList(list);
      render();
      const me = syncButton();
      if (me) setParty(me.party);
    })
    .catch(() => say("Couldn't load the sign-up sheet. Refresh to try again.", true));

  setInterval(refresh, POLL_MS);
  document.addEventListener("visibilitychange", refresh);
})();
