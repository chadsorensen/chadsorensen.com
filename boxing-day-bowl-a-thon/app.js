(() => {
  "use strict";

  // Sign-ups are shared through the site's API (api/bowlathon.ts, Upstash Redis).
  const API = "/api/bowlathon";
  const CACHE_KEY = "bowlathon:2026:state";   // last list seen, for an instant first paint
  const NAME_KEY = "bowlathon:2026:name";     // the name this visitor last used
  const MINE_KEY = "bowlathon:2026:mine";     // entries saved from this browser (they get an Edit button)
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
  const removeBtn = $("remove-btn");
  const editBanner = $("edit-banner");
  const confirmDialog = $("confirm");

  let signups = [];
  let busy = false;
  let editing = null;   // names of the entry being edited, or null

  // localStorage can throw (private mode, storage disabled), so guard every access.
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => {
    try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ }
  };

  const key = name => name.trim().replace(/\s+/g, " ").toLowerCase();
  const clampParty = n => Math.min(MAX_PARTY, Math.max(1, Math.round(Number(n) || 1)));
  const setParty = n => { partyInput.value = clampParty(n); };
  const find = name => signups.find(s => key(s.names) === key(name));
  const say = (text, isError = false) => {
    notice.textContent = text;
    notice.classList.toggle("is-error", isError);
  };

  // ----- which entries this browser saved -----
  const mine = new Set((() => {
    try { const a = JSON.parse(read(MINE_KEY) || "[]"); return Array.isArray(a) ? a : []; }
    catch { return []; }
  })());
  { const last = read(NAME_KEY); if (last) mine.add(key(last)); }
  const saveMine = () => write(MINE_KEY, JSON.stringify([...mine]));

  // ----- API -----
  async function api(payload) {
    const res = await fetch(API, {
      method: payload ? "POST" : "GET",
      cache: "no-store",
      headers: payload ? { "Content-Type": "application/json" } : undefined,
      body: payload ? JSON.stringify({ ...payload, website: honeypot.value }) : undefined,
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

  // ----- rendering -----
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
      const num = document.createElement("td");
      num.className = "c-num";
      num.textContent = i + 1;
      const name = document.createElement("td");
      name.className = "c-name";
      const party = document.createElement("td");
      party.className = "c-party";
      if (s) {
        const k = key(s.names);
        if (k === highlightKey) tr.classList.add("is-new");
        if (editing && k === key(editing)) tr.classList.add("is-editing");
        tr.classList.add("is-filled");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "name-btn";
        btn.setAttribute("aria-label", `Change or remove ${s.names}`);
        const nm = document.createElement("span");
        nm.className = "nm";
        nm.textContent = s.names;
        btn.append(nm);
        if (mine.has(k)) {
          const pill = document.createElement("span");
          pill.className = "pill";
          pill.textContent = "Edit";
          btn.append(pill);
        } else {
          btn.insertAdjacentHTML("beforeend", '<svg class="pencil" aria-hidden="true"><use href="#i-pencil"/></svg>');
        }
        name.append(btn);
        // The whole row is a tap target on phones; the button keeps it keyboard-friendly.
        tr.addEventListener("click", () => startEdit(s));
        party.textContent = s.party;
      }
      tr.append(num, name, party);
      frag.append(tr);
    }
    body.replaceChildren(frag);
    $("roster-hint").hidden = signups.length === 0;
    syncForm();
  }

  // Button labels follow what the form will do: add, update by name, or edit.
  function syncForm() {
    fitNames();
    const existing = !editing && namesInput.value.trim() ? find(namesInput.value) : null;
    submitBtn.textContent = editing ? "Save changes" : existing ? "Update my party" : "Count me in";
    removeBtn.hidden = !(editing || existing);
    editBanner.hidden = !editing;
    if (editing) $("edit-name").textContent = editing;
    return existing;
  }

  function startEdit(s) {
    editing = s.names;
    namesInput.value = s.names;
    setParty(s.party);
    say("");
    render();
    form.scrollIntoView({ behavior: "smooth", block: "center" });
    namesInput.focus({ preventScroll: true });
  }

  function stopEdit() {
    editing = null;
    render();
  }

  function forget(name) {
    mine.delete(key(name));
    saveMine();
    if (key(read(NAME_KEY) || "") === key(name)) write(NAME_KEY, null);
  }

  function remember(name) {
    mine.add(key(name));
    saveMine();
    write(NAME_KEY, name);
  }

  // ----- events -----
  $("decrease").addEventListener("click", () => setParty(clampParty(partyInput.value) - 1));
  $("increase").addEventListener("click", () => setParty(clampParty(partyInput.value) + 1));
  partyInput.addEventListener("change", () => setParty(partyInput.value));
  // The name box is a one-line textarea so long names wrap on phones; it grows to fit.
  const fitNames = () => {
    namesInput.style.height = "auto";
    namesInput.style.height = namesInput.scrollHeight + 2 + "px";
  };
  namesInput.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); form.requestSubmit(); }
  });
  window.addEventListener("resize", fitNames);
  namesInput.addEventListener("input", () => {
    if (/\n/.test(namesInput.value)) namesInput.value = namesInput.value.replace(/\s*\n\s*/g, " ");
    fitNames();
    say("");
    const existing = syncForm();
    if (existing) setParty(existing.party);
  });
  $("cancel-edit").addEventListener("click", () => {
    stopEdit();
    form.reset();
    setParty(1);
    syncForm();
    say("");
  });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (busy) return;
    const names = namesInput.value.trim().replace(/\s+/g, " ");
    if (!names) { say("Add your name first.", true); namesInput.focus(); return; }
    const party = clampParty(partyInput.value);
    const from = editing;
    const updating = Boolean(from || syncForm());

    busy = true;
    submitBtn.disabled = true;
    say("Saving…");
    try {
      setList(await api(from ? { names, party, from } : { names, party }));
      const saved = find(names);
      const shown = saved ? saved.names : names;
      if (from && key(from) !== key(shown)) forget(from);
      remember(shown);
      editing = null;
      namesInput.value = shown;
      render(key(shown));
      say(updating ? `Updated: ${shown}, party of ${party}.` : `You're in! ${shown}, party of ${party}.`);
    } catch (err) {
      say(err.message, true);
    } finally {
      busy = false;
      submitBtn.disabled = false;
    }
  });

  // Remove, after a confirmation so a stray tap can't take anyone off the list.
  removeBtn.addEventListener("click", () => {
    const target = editing || (find(namesInput.value) || {}).names;
    if (!target || busy) return;
    $("confirm-name").textContent = target;
    confirmDialog.returnValue = "";
    confirmDialog.showModal();
    confirmDialog.addEventListener("close", async () => {
      if (confirmDialog.returnValue !== "remove") return;
      busy = true;
      say("Removing…");
      try {
        setList(await api({ op: "remove", names: target }));
        forget(target);
        editing = null;
        form.reset();
        setParty(1);
        render();
        say(`${target} is off the list. Hope to see you next year!`);
      } catch (err) {
        say(err.message, true);
      } finally {
        busy = false;
      }
    }, { once: true });
  });

  async function refresh() {
    if (busy || document.hidden) return;
    try { setList(await api()); render(); }
    catch { /* keep showing what we have; the next poll will retry */ }
  }

  // ----- start: cached list first, then the live one -----
  try {
    const cached = JSON.parse(read(CACHE_KEY) || "[]");
    if (Array.isArray(cached)) signups = cached;
  } catch { /* ignore */ }
  const lastName = read(NAME_KEY);
  if (lastName) namesInput.value = lastName;
  const prefill = () => { const me = syncForm(); if (me) setParty(me.party); };
  render();
  prefill();

  api()
    .then(list => { setList(list); render(); prefill(); })
    .catch(() => say("Couldn't load the sign-up sheet. Refresh to try again.", true));

  setInterval(refresh, POLL_MS);
  document.addEventListener("visibilitychange", refresh);
})();
