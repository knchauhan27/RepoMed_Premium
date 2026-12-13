/**
 * ============================================================
 * RepoMed — subject.js  (v3)
 * Dynamic PYQ Subject Page Logic
 *
 * Changes in v3:
 *   • Year, Topic, Subtopic → multi-select chip groups (like Type)
 *   • "Last 5 Years" / "Last 10 Years" quick-select buttons
 *   • PDF export via jsPDF (cover page + watermark + footer)
 *   • CSV export retained
 *
 * Architecture:
 *   State   → Single source of truth for all filters/sort/search
 *   Data    → Filtering, sorting, and pagination all happen server-side
 *             (Edge Function); the browser only sends filter criteria and
 *             renders whatever comes back.
 *   Render  → Pure DOM update from State.allQuestions
 * ============================================================
 */

"use strict";

/* ============================================================
   MODULE: App State
   All sets are multi-select; empty set = "All" (no filter).
   ============================================================ */
const State = (() => {
  let _state = {
    subject: "",
    allQuestions: [],
    totalQuestions: 0,
    pagination: { page: 0, limit: 250, hasMore: false },
    filterOptions: { years: [], parts: [], subjectParts: [], topics: [], subtopics: [], exams: [], marks: [], types: [] },
    access: { isPremium: false, previewLimit: 10 },
    searchQuery: "",
    filters: {
      years: new Set(), // ← now multi-select Set
      parts: new Set(), // paper 1 / paper 2 (questions.part)
      topics: new Set(), // ← now multi-select Set
      subtopics: new Set(), // ← now multi-select Set
      exams: new Set(), // new exam filter
      marks: "", // single select (dropdown)
      types: new Set(), // multi-select (unchanged)
    },
    sort: { by: "year", order: "desc" },
  };

  return {
    get: (key) => (key ? _state[key] : { ..._state }),
    set: (key, value) => {
      _state[key] = value;
    },

    // Generic toggle for any Set-based filter
    toggleSetFilter: (filterKey, value) => {
      const s = _state.filters[filterKey];
      s.has(value) ? s.delete(value) : s.add(value);
    },

    // Replace a Set filter entirely (used for last-5/last-10)
    setSetFilter: (filterKey, valuesArray) => {
      _state.filters[filterKey] = new Set(valuesArray);
    },

    setFilter: (key, value) => {
      _state.filters[key] = value;
    },
    getFilter: (key) => _state.filters[key],

    resetFilters: () => {
      _state.filters = {
        years: new Set(),
        parts: new Set(),
        topics: new Set(),
        subtopics: new Set(),
        exams: new Set(),
        marks: "",
        types: new Set(),
      };
      _state.searchQuery = "";
    },

    setSort: (key, value) => {
      _state.sort[key] = value;
    },
    getSort: () => ({ ..._state.sort }),
  };
})();

function buildQuestionRequest({ page = 0, pageSize = 250, includeOptions = true, loadAll = false } = {}) {
  const filters = State.get("filters");
  const sort = State.getSort();
  return {
    subject: State.get("subject"),
    years: [...filters.years],
    parts: [...filters.parts],
    topics: [...filters.topics],
    subtopics: [...filters.subtopics],
    exams: [...filters.exams],
    marks: filters.marks || null,
    types: [...filters.types],
    search: State.get("searchQuery"),
    sortBy: sort.by,
    sortOrder: sort.order,
    page,
    pageSize,
    includeOptions,
    loadAll,
  };
}

const DeviceIdentity = (() => {
  const storageKey = "repomed_device_token_v1";
  function token() {
    let value = localStorage.getItem(storageKey);
    if (/^[A-Za-z0-9_-]{32,128}$/.test(value || "")) return value;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    value = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    localStorage.setItem(storageKey, value);
    return value;
  }
  return { token };
})();

/* ============================================================
   MODULE: Data Loader
   ============================================================ */
const DataLoader = (() => {
  // Recent server responses by request, so returning to a filter combination
  // is instant. Only server-filtered (free-user) responses are cached; a
  // full-subject load is kept by LocalQuestions instead.
  const CACHE_TTL_MS = 5 * 60 * 1000;
  const CACHE_MAX = 60;
  const cache = new Map();

  async function loadData(paging) {
    const body = buildQuestionRequest(paging);
    const key = JSON.stringify(body);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;

    const { data, error } = await supabaseClient.functions.invoke(
      "get-questions",
      { body, headers: { "x-repomed-device": DeviceIdentity.token() } },
    );
    if (error) throw error;
    if (!data || !Array.isArray(data.questions) || typeof data.total !== "number") {
      throw new Error("Question service returned an invalid response");
    }
    if (data.mode !== "all") {
      cache.set(key, { at: Date.now(), data });
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    }
    return data;
  }

  function clearCache() {
    cache.clear();
  }

  return { loadData, clearCache };
})();

/* ============================================================
   MODULE: Local questions (premium)
   Premium users receive the whole subject once; after that every filter,
   search and sort change is computed in the browser with the same logic the
   server uses (supabase/functions/_shared/filter-facets.mjs).
   ============================================================ */
const LocalQuestions = (() => {
  let facets = null;
  let rows = null;
  let rowsSubject = null;

  async function loadModule() {
    if (!facets) facets = await import("./supabase/functions/_shared/filter-facets.mjs?v=20261212");
    return facets;
  }

  function isReady() {
    return Boolean(facets) && rows !== null && rowsSubject === State.get("subject");
  }

  function setRows(questions) {
    rows = questions;
    rowsSubject = State.get("subject");
  }

  function clear() {
    rows = null;
    rowsSubject = null;
  }

  function query(request) {
    const questions = facets.filterAndSortQuestions(rows, request);
    return {
      questions,
      total: questions.length,
      page: 0,
      limit: questions.length,
      hasMore: false,
      access: { isPremium: true, previewLimit: null, freeSampleOnly: false },
      options: facets.computeFacetOptions(rows, request),
    };
  }

  return { loadModule, isReady, setRows, clear, query };
})();

async function getFunctionErrorMessage(error, fallback) {
  try {
    if (error?.context instanceof Response) {
      const body = await error.context.json();
      return body.error || fallback;
    }
  } catch (_) {
    // Use the safe fallback below when an error body is unavailable.
  }
  return error?.message || fallback;
}

const PremiumPayment = (() => {
  const subjectProducts = {
    Anatomy: "EMBRYO", Physiology: "EMBRYO", Biochemistry: "EMBRYO",
    Patho: "SYNAPSE", Pharmac: "SYNAPSE", Micro: "SYNAPSE",
    "PSM/CM": "NEXUS", FM: "NEXUS", ENT: "NEXUS", Ophthal: "NEXUS",
    Medicine: "APEX", Surgery: "APEX", Obstetrics: "APEX", Gynaecology: "APEX", Pediatrics: "APEX",
    Orthopedics: "APEX", Anesthesia: "APEX", Dermatology: "APEX", Psychiatry: "APEX", Radiology: "APEX",
  };
  async function validateReferral() {
    const input = DOM.get("referral-code");
    const code = input?.value.trim();
    if (!code) return null;
    const { data, error } = await supabaseClient.functions.invoke("validate-referral-code", { body: { referralCode: code } });
    if (error || !data?.valid) throw new Error("Referral code is not valid or unavailable");
    alert(`Referral ${data.code}: -₹${(data.discountAmount / 100).toFixed(2)}. You pay ₹${(data.finalAmount / 100).toFixed(2)}.`);
    return { code: data.code, finalAmount: data.finalAmount };
  }

  function updateUi(access) {
    const button = DOM.get("btn-get-premium");
    if (!button) return;
    const product = subjectProducts[State.get("subject")];
    button.hidden = Boolean(access.isPremium) || !product;
    button.disabled = false;
    button.textContent = `View ${product} plan`;
    const referralControl = DOM.get("referral-control");
    if (referralControl) referralControl.hidden = Boolean(access.isPremium);
  }

  function renderPreviewCta(access) {
    const panel = DOM.get("preview-cta");
    const product = subjectProducts[State.get("subject")];
    if (!panel || access?.isPremium || !product) { if (panel) panel.hidden = true; return; }
    const planSubjects = {
      EMBRYO: "Anatomy • Physiology • Biochemistry",
      SYNAPSE: "Pathology • Pharmacology • Microbiology",
      NEXUS: "PSM • FMT • ENT • Ophthalmology",
      APEX: "Medicine • Surgery • OBGY • Pediatrics • Ortho • Anaesthesia • Derm • Psychiatry • Radiology",
    };
    DOM.get("preview-cta-title").textContent = `Unlock all ${State.get("subject")} PYQs with RepoMed ${product}.`;
    DOM.get("preview-cta-detail").textContent = `Includes ${planSubjects[product]} · ₹249/year`;
    DOM.get("preview-cta-link").href = `checkout.html?product=${encodeURIComponent(product)}`;
    panel.hidden = false;
  }

  async function startCheckout() {
    const button = DOM.get("btn-get-premium");
    if (!button || button.disabled) return;
    const product = subjectProducts[State.get("subject")];
    if (product) {
      window.location.href = `checkout.html?product=${encodeURIComponent(product)}`;
      return;
    }

    try {
      button.disabled = true;
      button.textContent = "Preparing checkout…";
      const referral = await validateReferral();
      if (referral?.finalAmount === 0) {
        const { data, error } = await supabaseClient.functions.invoke("redeem-free-referral", { body: { referralCode: referral.code } });
        if (error || !data?.premium) throw new Error(await getFunctionErrorMessage(error, "Unable to redeem referral code"));
        DataLoader.clearCache();
        await applyAndRender();
        alert("Referral redeemed. Premium access is now active.");
        return;
      }
      const { data: order, error: orderError } = await supabaseClient.functions.invoke(
        "create-razorpay-order",
        { body: referral ? { referralCode: referral.code } : {} },
      );
      if (orderError) throw new Error(await getFunctionErrorMessage(orderError, "Unable to create payment order"));
      if (!window.Razorpay) throw new Error("Razorpay Checkout did not load. Please refresh and try again.");

      const { data: { session } } = await supabaseClient.auth.getSession();
      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: "RepoMed",
        description: "Premium access (Test Mode)",
        order_id: order.razorpayOrderId,
        prefill: { email: session?.user?.email || "" },
        theme: { color: "#5b4cf5" },
        handler: async (paymentResponse) => {
          try {
            button.textContent = "Verifying payment…";
            const { data: verification, error: verificationError } = await supabaseClient.functions.invoke(
              "verify-razorpay-payment",
              {
                body: {
                  paymentOrderId: order.paymentOrderId,
                  razorpayPaymentId: paymentResponse.razorpay_payment_id,
                  razorpayOrderId: paymentResponse.razorpay_order_id,
                  razorpaySignature: paymentResponse.razorpay_signature,
                },
              },
            );
            if (verificationError || !verification?.premium) {
              throw new Error(await getFunctionErrorMessage(verificationError, "Payment verification failed"));
            }
            DataLoader.clearCache();
            await applyAndRender();
            alert("Payment verified. Premium access is now active.");
          } catch (error) {
            alert(`Payment could not be verified: ${error.message}`);
          } finally {
            const access = State.get("access");
            updateUi(access);
          }
        },
        modal: { ondismiss: () => updateUi(State.get("access")) },
      });
      checkout.on("payment.failed", () => updateUi(State.get("access")));
      checkout.open();
    } catch (error) {
      alert(`Unable to start payment: ${error.message}`);
      updateUi(State.get("access"));
    }
  }

  function wire() {
    const button = DOM.get("btn-get-premium");
    if (button && !button.dataset.listenerAdded) {
      button.dataset.listenerAdded = "true";
      button.addEventListener("click", startCheckout);
    }
    const applyButton = DOM.get("btn-apply-referral");
    if (applyButton && !applyButton.dataset.listenerAdded) {
      applyButton.dataset.listenerAdded = "true";
      applyButton.addEventListener("click", async () => {
        try { await validateReferral(); } catch (error) { alert(error.message); }
      });
    }
  }

  return { updateUi, renderPreviewCta, wire };
})();

/* ============================================================
   MODULE: DOM Helpers
   ============================================================ */
const DOM = (() => {
  const _cache = {};

  function get(id) {
    if (!_cache[id]) _cache[id] = document.getElementById(id);
    return _cache[id];
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function highlight(text, query) {
    if (!query || !query.trim()) return escHtml(text);
    const re = new RegExp(
      `(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`,
      "gi",
    );
    return escHtml(text).replace(re, '<mark class="q-highlight">$1</mark>');
  }

  function typeClass(type) {
    const map = { LAQ: "laq", SAQ: "saq", VSQ: "vsq", CASE: "case" };
    return map[type?.toUpperCase()] || "default";
  }

  /**
   * buildChipGroup — renders a chip group inside a container element.
   * @param {HTMLElement} container
   * @param {Array}       values       — all available values
   * @param {Set}         activeSet    — currently selected values
   * @param {Function}    labelFn      — optional value → display label
   */
  function buildChipGroup(container, values, activeSet, labelFn) {
    container.innerHTML = "";
    values.forEach((v) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "type-chip" + (activeSet.has(v) ? " active" : "");
      btn.textContent = labelFn ? labelFn(v) : v;
      btn.dataset.value = String(v);
      btn.setAttribute("aria-pressed", activeSet.has(v) ? "true" : "false");
      container.appendChild(btn);
    });
  }

  // Rebuild marks <select> (single-select, unchanged)
  function rebuildSelect(selectEl, values, allLabel, isNumeric = false) {
    const current = selectEl.value;
    selectEl.innerHTML = `<option value="">${allLabel}</option>`;
    values.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = isNumeric ? String(v) : v;
      opt.textContent = isNumeric ? `${v}m` : v;
      selectEl.appendChild(opt);
    });
    if (current && [...selectEl.options].some((o) => o.value === current)) {
      selectEl.value = current;
    }
  }

  return { get, escHtml, highlight, typeClass, buildChipGroup, rebuildSelect };
})();

/* ============================================================
   MODULE: Renderer
   ============================================================ */
const Renderer = (() => {
  // Large result sets render in batches: the first screenful synchronously,
  // the rest in later tasks, so a filter click paints immediately. A newer
  // render cancels any batches still pending.
  const FIRST_BATCH = 40;
  const LATER_BATCH = 300;
  let renderToken = 0;

  function appendCards(list, questions, searchQuery) {
    const frag = document.createDocumentFragment();
    questions.forEach((q) => {
      const article = document.createElement("article");
      article.className = "q-card";
      article.setAttribute("role", "listitem");
      article.innerHTML = buildCardHTML(q, searchQuery);
      frag.appendChild(article);
    });
    list.appendChild(frag);
  }

  function renderCards(questions, searchQuery) {
    const token = ++renderToken;
    const list = DOM.get("questions-list");
    const empty = DOM.get("empty-state");
    const meta = DOM.get("results-meta");

    const total = State.get("totalQuestions");
    const access = State.get("access");
    const freeSample = !access.isPremium && access.freeSampleOnly === true;
    const emptyTitle = empty.querySelector(".empty-title");
    const emptyDesc = empty.querySelector(".empty-desc");

    if (questions.length === 0) {
      list.innerHTML = "";
      empty.hidden = false;
      meta.innerHTML = "";
      // Free users only see a fixed sample, so "no results" may still mean
      // there are premium questions for these filters.
      if (freeSample && total > 0) {
        emptyTitle.textContent = "No free sample questions match these filters";
        emptyDesc.textContent =
          `${total} question${total === 1 ? "" : "s"} match in Premium. ` +
          "Reset filters to see the free sample, or unlock Premium for every question.";
      } else {
        emptyTitle.textContent = "No questions found";
        emptyDesc.textContent = "Try adjusting your filters or search query.";
      }
      return;
    }

    empty.hidden = true;

    list.innerHTML = "";
    appendCards(list, questions.slice(0, FIRST_BATCH), searchQuery);
    let next = FIRST_BATCH;
    const appendNextBatch = () => {
      if (token !== renderToken || next >= questions.length) return;
      appendCards(list, questions.slice(next, next + LATER_BATCH), searchQuery);
      next += LATER_BATCH;
      setTimeout(appendNextBatch, 0);
    };
    setTimeout(appendNextBatch, 0);

    if (freeSample) {
      const n = questions.length;
      meta.innerHTML =
        `Showing <strong>${n}</strong> free sample question${n === 1 ? "" : "s"} · ` +
        `<strong>${total}</strong> question${total === 1 ? "" : "s"} match your filters in Premium`;
    } else if (!access.isPremium) {
      meta.innerHTML = `Showing <strong>${questions.length}</strong> of <strong>${total}</strong> questions · Preview mode: unlock Premium to view more than ${access.previewLimit} questions`;
    } else {
      meta.innerHTML = `Showing <strong>${questions.length}</strong> of <strong>${total}</strong> questions`;
    }
  }

  function buildCardHTML(q, searchQuery) {
    const typeKey = DOM.typeClass(q.type);
    const examLabel = q.exam ? DOM.escHtml(q.exam) : "";
    const partLabel = q.part ? `Part ${q.part}` : "";
    const titleStr = `${DOM.escHtml(q.subject)} (${q.year}) — ${q.marks}m ${DOM.escHtml(q.type)}${partLabel ? " · " + partLabel : ""}`;

    return `
      <div class="q-card-header">
        <span class="q-card-title">${titleStr}</span>
        <div class="q-card-meta-pills">
          <span class="pill-marks">${q.marks}m</span>
          <span class="pill-type pill-type--${typeKey}">${DOM.escHtml(q.type)}</span>
        </div>
      </div>
      <p class="q-card-question">${DOM.highlight(q.question, searchQuery.toLowerCase())}</p>
      <div class="q-card-footer">
        <span class="tag tag-topic">
          ${DOM.escHtml(q.topic)}
          <span class="tag-arrow">→</span>
          ${DOM.escHtml(q.subtopic)}
        </span>
        ${examLabel ? `<span class="tag tag-exam">${examLabel}</span>` : ""}
        <span class="tag tag-college">${DOM.escHtml(q.college)}</span>
      </div>
    `;
  }

  /** Rebuild all filter chip groups + marks select (cascade-aware) */
  function renderFilterDropdowns() {
    const filters = State.get("filters");
    const options = State.get("filterOptions");

    // Filter options are returned by the protected server endpoint. They must
    // not be derived from hidden question rows in the browser.
    DOM.buildChipGroup(DOM.get("filter-year"), options.years, filters.years, (v) =>
      String(v),
    );

    // Paper chips only for subjects that have more than one paper.
    const paperGroup = DOM.get("filter-paper-group");
    if (paperGroup) {
      paperGroup.hidden = (options.subjectParts ?? []).length < 2;
      DOM.buildChipGroup(DOM.get("filter-paper"), options.parts ?? [], filters.parts, (v) => `Paper ${v}`);
    }

    DOM.buildChipGroup(DOM.get("filter-topic"), options.topics, filters.topics);

    DOM.buildChipGroup(
      DOM.get("filter-subtopic"),
      options.subtopics,
      filters.subtopics,
    );

    DOM.buildChipGroup(DOM.get("filter-exam"), options.exams, filters.exams);

    // Options are narrowed server-side to values that still have questions
    // given the other selected filters, so types re-render with the rest.
    renderTypeChips(options.types);

    // Dim subtopic group if no topic selected
    const subWrap = DOM.get("filter-subtopic");
    subWrap.style.opacity = filters.topics.size === 0 ? "0.45" : "1";
    subWrap.style.pointerEvents = filters.topics.size === 0 ? "none" : "";

    // --- MARKS (single <select>, cascade after years+topics+subtopics) ---
    DOM.rebuildSelect(DOM.get("filter-marks"), options.marks, "All Marks", true);
    DOM.get("filter-marks").value = filters.marks;
  }

  /** Render type chips */
  function renderTypeChips(allTypes) {
    DOM.buildChipGroup(
      DOM.get("filter-type"),
      allTypes,
      State.getFilter("types"),
    );
  }

  /** Active filter badge count on the Filters button */
  function renderFilterBadge() {
    const f = State.get("filters");
    const s = State.get("searchQuery");
    let count =
      f.years.size +
      f.parts.size +
      f.topics.size +
      f.subtopics.size +
      f.exams.size +
      f.types.size +
      (f.marks ? 1 : 0) +
      (s.trim() ? 1 : 0);

    const badge = DOM.get("filter-badge");
    if (count > 0) {
      badge.textContent = count;
      badge.classList.add("visible");
    } else {
      badge.classList.remove("visible");
      badge.textContent = "";
    }
  }

  return {
    renderCards,
    renderFilterDropdowns,
    renderTypeChips,
    renderFilterBadge,
  };
})();

/* ============================================================
   MODULE: Event Handlers
   ============================================================ */
const Events = (() => {

  function wireAll() {
    // ── Filter panel toggle ──
    DOM.get("btn-toggle-filters").addEventListener("click", () => {
      const panel = DOM.get("filter-panel");
      const btn = DOM.get("btn-toggle-filters");
      const isOpen = panel.classList.toggle("open");
      btn.setAttribute("aria-expanded", String(isOpen));
      panel.setAttribute("aria-hidden", String(!isOpen));
    });

    // ── YEAR chips (event delegation) ──
    DOM.get("filter-year").addEventListener("click", (e) => {
      const chip = e.target.closest(".type-chip");
      if (!chip) return;
      const val = Number(chip.dataset.value);
      State.toggleSetFilter("years", val);
      // Cascade: reset topics + subtopics when year selection changes
      State.setSetFilter("topics", []);
      State.setSetFilter("subtopics", []);
      applyAndRender();
    });

    // ── PAPER chips ── topics differ by paper, so reset them like year does
    DOM.get("filter-paper").addEventListener("click", (e) => {
      const chip = e.target.closest(".type-chip");
      if (!chip) return;
      State.toggleSetFilter("parts", Number(chip.dataset.value));
      State.setSetFilter("topics", []);
      State.setSetFilter("subtopics", []);
      applyAndRender();
    });

    // ── TOPIC chips ──
    DOM.get("filter-topic").addEventListener("click", (e) => {
      const chip = e.target.closest(".type-chip");
      if (!chip) return;
      State.toggleSetFilter("topics", chip.dataset.value);
      // Cascade: reset subtopics when topic changes
      State.setSetFilter("subtopics", []);
      applyAndRender();
    });

    // ── SUBTOPIC chips ──
    DOM.get("filter-subtopic").addEventListener("click", (e) => {
      const chip = e.target.closest(".type-chip");
      if (!chip) return;
      State.toggleSetFilter("subtopics", chip.dataset.value);
      applyAndRender();
    });

    // ── EXAM chips ──
    DOM.get("filter-exam").addEventListener("click", (e) => {
      const chip = e.target.closest(".type-chip");
      if (!chip) return;
      State.toggleSetFilter("exams", chip.dataset.value);
      applyAndRender();
    });

    // ── MARKS select ──
    DOM.get("filter-marks").addEventListener("change", (e) => {
      State.setFilter("marks", e.target.value);
      applyAndRender();
    });

    // ── TYPE chips ──
    DOM.get("filter-type").addEventListener("click", (e) => {
      const chip = e.target.closest(".type-chip");
      if (!chip) return;
      State.toggleSetFilter("types", chip.dataset.value);
      Renderer.renderTypeChips(State.get("filterOptions").types);
      applyAndRender();
    });

    // ── Last 5 / Last 10 years ──
    DOM.get("btn-last5").addEventListener("click", () => {
      const top5 = State.get("filterOptions").years.slice(0, 5);
      State.setSetFilter("years", top5);
      State.setSetFilter("topics", []);
      State.setSetFilter("subtopics", []);
      applyAndRender();
    });

    DOM.get("btn-last10").addEventListener("click", () => {
      const top10 = State.get("filterOptions").years.slice(0, 10);
      State.setSetFilter("years", top10);
      State.setSetFilter("topics", []);
      State.setSetFilter("subtopics", []);
      applyAndRender();
    });

    // ── Sort ──
    DOM.get("sort-by").addEventListener("change", (e) => {
      State.setSort("by", e.target.value);
      applyAndRender();
    });
    DOM.get("sort-order").addEventListener("change", (e) => {
      State.setSort("order", e.target.value);
      applyAndRender();
    });

    // ── Search (debounced) ──
    DOM.get("search-input").addEventListener(
      "input",
      debounce((e) => {
        State.set("searchQuery", e.target.value);
        DOM.get("search-clear").hidden = !e.target.value;
        applyAndRender();
      }, 200),
    );

    DOM.get("search-clear").addEventListener("click", () => {
      DOM.get("search-input").value = "";
      State.set("searchQuery", "");
      DOM.get("search-clear").hidden = true;
      applyAndRender();
    });

    // ── Reset ──
    const doReset = () => {
      State.resetFilters();
      DOM.get("search-input").value = "";
      DOM.get("search-clear").hidden = true;
      DOM.get("sort-by").value = "year";
      DOM.get("sort-order").value = "desc";
      State.setSort("by", "year");
      State.setSort("order", "desc");
      Renderer.renderTypeChips(State.get("filterOptions").types);
      applyAndRender();
    };
    DOM.get("btn-reset-filters").addEventListener("click", doReset);
    DOM.get("btn-reset-empty").addEventListener("click", doReset);

    // ── Export button → shows modal with PDF / CSV choice ──
    DOM.get("btn-export").addEventListener("click", () => {
      DOM.get("export-modal").classList.add("open");
    });
    DOM.get("modal-close").addEventListener("click", () => {
      DOM.get("export-modal").classList.remove("open");
    });
    DOM.get("export-modal").addEventListener("click", (e) => {
      if (e.target === DOM.get("export-modal"))
        DOM.get("export-modal").classList.remove("open");
    });

    DOM.get("btn-pyt-download").addEventListener("click", triggerPytDownload);

    DOM.get("btn-export-pdf").addEventListener("click", () => {
      DOM.get("export-modal").classList.remove("open");
      triggerPDFExport();
    });
    DOM.get("btn-export-csv").addEventListener("click", () => {
      DOM.get("export-modal").classList.remove("open");
      triggerCSVExport();
    });
  }


  return { wireAll };
})();

/* ============================================================
   UTILITY
   ============================================================ */
function debounce(fn, delay) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

async function triggerPDFExport() {
  const exportButton = DOM.get("btn-export");
  const pdfButton = DOM.get("btn-export-pdf");
  const originalLabel = pdfButton.querySelector("strong")?.textContent || "Export as PDF";

  try {
    exportButton.disabled = true;
    pdfButton.disabled = true;
    const label = pdfButton.querySelector("strong");
    if (label) label.textContent = "Generating secure PDF…";

    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session?.access_token) throw new Error("Please sign in to export questions");

    // Only filter criteria leave the browser. The Edge Function independently
    // retrieves the questions, validates Premium/device access, and reserves
    // a daily quota slot before generating the document.
    const request = buildQuestionRequest({ includeOptions: false });
    delete request.page;
    delete request.pageSize;
    const response = await fetch(`${SUPABASE_URL}/functions/v1/export-questions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
        "x-repomed-device": DeviceIdentity.token(),
      },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      let message = "Unable to generate the PDF";
      try {
        const payload = await response.json();
        if (typeof payload?.error === "string") message = payload.error;
      } catch (_) {
        // Keep the safe fallback for a malformed error response.
      }
      throw new Error(message);
    }

    const blob = await response.blob();
    if (!blob.size) throw new Error("The generated PDF was empty");
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${State.get("subject").replace(/[^A-Za-z0-9_-]/g, "_")}_PYQs_RepoMed.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error("Secure PDF export failed:", error);
    alert(error instanceof Error ? error.message : "Unable to generate the PDF");
  } finally {
    exportButton.disabled = !State.get("access")?.isPremium;
    pdfButton.disabled = false;
    const label = pdfButton.querySelector("strong");
    if (label) label.textContent = originalLabel;
  }
}

// Whether a subject has a current published PYT list (public.pyt_lists), asked
// once per subject, so publishing with scripts/pyt/publish-pyt-list.mjs is
// enough to show the button.
const pytListAvailable = new Map();
// Site subject keys that differ from the subject names stored in pyt_lists
// (same mapping as subjectMap in supabase/functions/export-pyt).
const PYT_SUBJECT_NAMES = {
  Patho: "Pathology", Pharmac: "Pharmacology", Micro: "Microbiology",
  "PSM/CM": "PSM", FM: "FMT", Ophthal: "Ophthalmology",
};

async function hasPytList(subject) {
  if (!pytListAvailable.has(subject)) {
    pytListAvailable.set(subject, supabaseClient
      .rpc("pyt_list_summary", { p_subject: PYT_SUBJECT_NAMES[subject] ?? subject })
      .then(({ data, error }) => !error && Boolean(data))
      .catch(() => false));
  }
  return pytListAvailable.get(subject);
}

async function updatePytButton(access) {
  const button = DOM.get("btn-pyt-download");
  if (!button) return;
  const subject = State.get("subject");
  const available = await hasPytList(subject);
  if (subject !== State.get("subject")) return;
  button.hidden = !available;
  if (button.dataset.busy === "true") return;
  button.disabled = !access?.isPremium;
  button.title = access?.isPremium
    ? "Download the Gold / Silver / Bronze PYT list for this subject"
    : "Premium access is required to download the PYT list";
}

async function triggerPytDownload() {
  const button = DOM.get("btn-pyt-download");
  const label = button.querySelector(".btn-pyt-label");
  try {
    button.dataset.busy = "true";
    button.disabled = true;
    label.textContent = "Preparing…";

    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session?.access_token) throw new Error("Please sign in to download the PYT list");

    // The Edge Function checks the plan and device, then stamps the stored
    // list with this account's name and email; nothing else leaves the browser.
    const response = await fetch(`${SUPABASE_URL}/functions/v1/export-pyt`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
        "x-repomed-device": DeviceIdentity.token(),
      },
      body: JSON.stringify({ subject: State.get("subject") }),
    });

    if (!response.ok) {
      let message = "Unable to download the PYT list";
      try {
        const payload = await response.json();
        if (typeof payload?.error === "string") message = payload.error;
      } catch (_) {
        // Keep the safe fallback for a malformed error response.
      }
      throw new Error(message);
    }

    const blob = await response.blob();
    if (!blob.size) throw new Error("The PYT list PDF was empty");
    const fromHeader = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") || "")?.[1];
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fromHeader || `${State.get("subject").replace(/[^A-Za-z0-9_-]/g, "_")}_PYT_List_RepoMed.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error("PYT list download failed:", error);
    alert(error instanceof Error ? error.message : "Unable to download the PYT list");
  } finally {
    delete button.dataset.busy;
    label.textContent = "PYT List";
    updatePytButton(State.get("access"));
  }
}

function triggerCSVExport() {
  // A client-side CSV would evade the server's entitlement and quota checks.
  alert("CSV export is not available. Use the secure PDF export instead.");
}

/* ============================================================
   CORE: applyAndRender
   ============================================================ */
let latestRequest = 0;
async function applyAndRender() {
  const requestId = ++latestRequest;
  let response;
  if (LocalQuestions.isReady()) {
    response = LocalQuestions.query(buildQuestionRequest());
  } else {
    // Ask for the whole subject; the server only honours this for premium
    // users. Without the shared filter module, fall back to server paging.
    const canFilterLocally = await LocalQuestions.loadModule().then(() => true, (error) => {
      console.warn("Local filtering unavailable; using server filtering", error);
      return false;
    });
    response = await DataLoader.loadData({ page: 0, pageSize: 250, includeOptions: true, loadAll: canFilterLocally });
    if (response.mode === "all") {
      LocalQuestions.setRows(response.questions);
      if (requestId !== latestRequest) return;
      response = LocalQuestions.query(buildQuestionRequest());
    }
  }
  if (requestId !== latestRequest) return;

  State.set("allQuestions", response.questions);
  State.set("totalQuestions", response.total);
  State.set("pagination", { page: response.page ?? 0, limit: response.limit ?? 250, hasMore: response.hasMore === true });
  if (response.options) State.set("filterOptions", response.options);
  State.set("access", response.access);

  // Questions remain paginated at the Edge Function, but premium users should
  // finish with every row matching their current filter—not merely page one.
  if (response.access?.isPremium && response.hasMore) {
    DOM.get("results-meta").textContent = "Loading all matching questions…";
    await loadRemainingPremiumPages(requestId);
    if (requestId !== latestRequest) return;
  }

  PremiumPayment.updateUi(response.access);
  PremiumPayment.renderPreviewCta(response.access);
  const exportButton = DOM.get("btn-export");
  exportButton.disabled = !response.access.isPremium;
  exportButton.title = response.access.isPremium
    ? "Export the current filtered results"
    : "Premium access is required to export questions";
  updatePytButton(response.access);
  Renderer.renderCards(State.get("allQuestions"), State.get("searchQuery"));
  Renderer.renderFilterDropdowns();
  Renderer.renderFilterBadge();
}

async function loadRemainingPremiumPages(requestId) {
  while (requestId === latestRequest && State.get("pagination").hasMore) {
    const paging = State.get("pagination");
    const response = await DataLoader.loadData({
      page: paging.page + 1,
      pageSize: paging.limit,
      includeOptions: false,
    });
    if (requestId !== latestRequest) return;
    if (!response.access?.isPremium) throw new Error("Premium access is required to load more questions");

    const existing = State.get("allQuestions");
    const existingIds = new Set(existing.map((question) => question.id));
    State.set("allQuestions", [...existing, ...response.questions.filter((question) => !existingIds.has(question.id))]);
    State.set("totalQuestions", response.total);
    State.set("pagination", { page: response.page, limit: response.limit, hasMore: response.hasMore === true });
  }
}

/* ============================================================
   AUTH UI MANAGEMENT (for subject page)
   ============================================================ */
async function updateAuthUI() {
  try {
    const {
      data: { session },
    } = await supabaseClient.auth.getSession();

    const signInBtn = document.getElementById("sign-in-btn");
    const userMenu = document.getElementById("user-menu");
    const userEmail = document.getElementById("user-email");
    const logoutBtn = document.getElementById("logout-btn");

    if (!signInBtn || !userMenu) return;

    if (session && session.user) {
      // User is logged in
      signInBtn.style.display = "none";
      userMenu.classList.remove("hidden");
      userEmail.textContent = session.user.email || "Account";
      await updateEntitlementBadge(session);

      // Set up logout handler
      if (logoutBtn && !logoutBtn.dataset.listenerAdded) {
        logoutBtn.dataset.listenerAdded = "true";
        logoutBtn.addEventListener("click", async () => {
          try {
            logoutBtn.disabled = true;
            logoutBtn.textContent = "Signing out...";

            const { error } = await supabaseClient.auth.signOut();

            if (error) {
              alert("Error signing out: " + error.message);
              return;
            }

            // Update UI
            signInBtn.style.display = "block";
            userMenu.classList.add("hidden");
            signInBtn.textContent = "Sign In";

            alert("Signed out successfully!");
          } catch (error) {
            alert("Error: " + error.message);
          } finally {
            logoutBtn.disabled = false;
            logoutBtn.textContent = "Sign Out";
          }
        });
      }
    } else {
      // User is not logged in
      signInBtn.style.display = "block";
      userMenu.classList.add("hidden");
      const accessBadge = document.getElementById("access-badge");
      if (accessBadge) accessBadge.hidden = true;
    }
  } catch (error) {
    console.error("Error updating auth UI:", error);
  }
}

async function updateEntitlementBadge(session) {
  const badge = document.getElementById("access-badge");
  if (!badge || !session?.access_token) return;
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/get-my-entitlements`, {
      headers: { Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_ANON_KEY },
    });
    const payload = await response.json();
    const entitlements = payload?.entitlements || [];
    if (!entitlements.length) { badge.hidden = true; return; }
    const gold = entitlements.find((entry) => entry.products?.code === "GOLD");
    badge.hidden = false;
    badge.textContent = gold ? "GOLD" : `${entitlements.length} Plan${entitlements.length > 1 ? "s" : ""}`;
    badge.title = entitlements.map((entry) => `${entry.products?.code || "Plan"}: valid until ${new Date(entry.expires_at).toLocaleDateString("en-IN")}`).join("\n");
    badge.style.color = gold ? "#9a6700" : "";
  } catch (error) {
    console.warn("Unable to load entitlement badge", error);
    badge.hidden = true;
  }
}

/* ============================================================
   SEO: per-subject metadata
   Keys are the ?name= values used in links and by the question service.
   ============================================================ */
const SUBJECT_INFO = {
  Anatomy: { name: "Anatomy", phase: "1st year MBBS" },
  Physiology: { name: "Physiology", phase: "1st year MBBS" },
  Biochemistry: { name: "Biochemistry", phase: "1st year MBBS" },
  Patho: { name: "Pathology", phase: "2nd year MBBS" },
  Pharmac: { name: "Pharmacology", phase: "2nd year MBBS" },
  Micro: { name: "Microbiology", phase: "2nd year MBBS" },
  "PSM/CM": { name: "Community Medicine (PSM)", phase: "3rd year MBBS" },
  FM: { name: "Forensic Medicine & Toxicology", phase: "3rd year MBBS" },
  ENT: { name: "ENT (Otorhinolaryngology)", phase: "3rd year MBBS" },
  Ophthal: { name: "Ophthalmology", phase: "3rd year MBBS" },
  Medicine: { name: "General Medicine", phase: "final year MBBS" },
  Surgery: { name: "General Surgery", phase: "final year MBBS" },
  Obstetrics: { name: "Obstetrics", phase: "final year MBBS" },
  Gynaecology: { name: "Gynaecology", phase: "final year MBBS" },
  Pediatrics: { name: "Pediatrics", phase: "final year MBBS" },
  Orthopedics: { name: "Orthopaedics", phase: "final year MBBS" },
  Anesthesia: { name: "Anaesthesiology", phase: "final year MBBS" },
  Dermatology: { name: "Dermatology, Venereology & Leprosy", phase: "final year MBBS" },
  Psychiatry: { name: "Psychiatry", phase: "final year MBBS" },
  Radiology: { name: "Radiodiagnosis & Radiotherapy", phase: "final year MBBS" },
};

function setMeta(selector, attribute, value) {
  const element = document.head.querySelector(selector);
  if (element) element.setAttribute(attribute, value);
}

function applySubjectSeo(subjectKey, info) {
  const url = `https://repomed.in/subject.html?name=${subjectKey}`;
  const title = `${info.name} PYQs – GMERS Gotri & BMC | RepoMed`;
  const description =
    `${info.name} previous year questions (PYQs) for ${info.phase} from GMERS Gotri and BMC ` +
    `university and prelim exams. Filter by year, topic, marks and question type on RepoMed.`;
  document.title = title;
  setMeta('meta[name="description"]', "content", description);
  setMeta('link[rel="canonical"]', "href", url);
  setMeta('meta[property="og:title"]', "content", title);
  setMeta('meta[property="og:description"]', "content", description);
  setMeta('meta[property="og:url"]', "content", url);
}

// Signed-out visitors (and search engines) get a crawlable subject landing
// view instead of a redirect. Questions are only returned by the server to
// signed-in users, so nothing protected is shown here.
function renderGuestView(info) {
  DOM.get("loading-state").hidden = true;
  const topBar = document.querySelector(".top-bar");
  if (topBar) topBar.style.display = "none";
  const filtersButton = DOM.get("btn-toggle-filters");
  if (filtersButton) filtersButton.style.display = "none";

  const panel = document.createElement("section");
  panel.className = "preview-cta";
  const eyebrow = document.createElement("p");
  eyebrow.className = "preview-cta-eyebrow";
  eyebrow.textContent = `${info.phase} · GMERS Gotri & BMC`;
  const heading = document.createElement("h2");
  heading.textContent = `${info.name} previous year questions`;
  const detail = document.createElement("p");
  detail.textContent =
    `Browse ${info.name} PYQs from university and prelim exams, organised by year, topic, ` +
    `marks and question type. Sign in with a free RepoMed account to start with preview questions.`;
  const signIn = document.createElement("button");
  signIn.type = "button";
  signIn.className = "btn-dark";
  signIn.textContent = `Sign in to view ${info.name} PYQs`;
  signIn.addEventListener("click", () => DOM.get("sign-in-btn")?.click());
  const plans = document.createElement("p");
  plans.style.marginTop = "14px";
  const plansLink = document.createElement("a");
  plansLink.href = "pricing.html";
  plansLink.textContent = "See RepoMed plans";
  plans.append(plansLink);
  panel.append(eyebrow, heading, detail, signIn, plans);
  DOM.get("questions-list").after(panel);
}

/* ============================================================
   BOOT
   ============================================================ */
async function init() {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("name");
  const subject = SUBJECT_INFO[requested] ? requested : "Anatomy";
  const info = SUBJECT_INFO[subject];
  State.set("subject", subject);

  applySubjectSeo(subject, info);
  const titleEl = DOM.get("subject-title");
  titleEl.textContent = info.name;
  // Size the title so its longest word fits on narrow screens.
  const longestWord = Math.max(...info.name.split(/\s+/).map((w) => w.length));
  titleEl.style.setProperty("--title-word-chars", String(longestWord));

  DOM.get("loading-state").hidden = false;
  DOM.get("questions-list").innerHTML = "";
  DOM.get("empty-state").hidden = true;

  // Check and update authentication status UI
  await updateAuthUI();

  const { data: { session } } = await supabaseClient.auth.getSession();
  const signedIn = Boolean(session?.user && session.user.is_anonymous !== true);

  // Reload on sign-in/sign-out so the page switches between guest and question views.
  supabaseClient.auth.onAuthStateChange((event) => {
    updateAuthUI();
    if (event === "SIGNED_OUT" && signedIn) window.location.reload();
    if (event === "SIGNED_IN" && !signedIn) window.location.reload();
  });

  if (!signedIn) {
    renderGuestView(info);
    return;
  }

  try {
    await applyAndRender();


    Events.wireAll();
    PremiumPayment.wire();

    DOM.get("loading-state").hidden = true;
  } catch (err) {
    DOM.get("loading-state").hidden = true;
    const questionsList = DOM.get("questions-list");
    questionsList.replaceChildren();
    const message = await getFunctionErrorMessage(err, "Failed to load questions. Please refresh the page.");
    const errorText = document.createElement("p");
    errorText.textContent = message;
    errorText.style.cssText = "color:#ef4444;padding:24px 0;text-align:center";
    questionsList.append(errorText);

    const lowerMessage = message.toLowerCase();
    if (lowerMessage.includes("registered device") || lowerMessage.includes("two registered devices")) {
      const replaceButton = document.createElement("button");
      replaceButton.type = "button";
      replaceButton.className = "btn-dark";
      replaceButton.textContent = "Replace oldest registered device";
      replaceButton.style.cssText = "display:block;margin:0 auto 24px";
      replaceButton.addEventListener("click", async () => {
        const confirmed = window.confirm(
          "This will replace the oldest registered device on your RepoMed account. That device will need to register again. Continue?",
        );
        if (!confirmed) return;
        replaceButton.disabled = true;
        replaceButton.textContent = "Replacing device…";
        try {
          const { error: replaceError } = await supabaseClient.functions.invoke("replace-premium-device", {
            body: { label: navigator.userAgent.slice(0, 80) },
            headers: { "x-repomed-device": DeviceIdentity.token() },
          });
          if (replaceError) throw new Error(await getFunctionErrorMessage(replaceError, "Unable to replace device"));
          window.location.reload();
        } catch (replaceFailure) {
          errorText.textContent = replaceFailure instanceof Error ? replaceFailure.message : "Unable to replace device";
          replaceButton.disabled = false;
          replaceButton.textContent = "Try replacing device again";
        }
      });
      questionsList.append(replaceButton);
    }
    console.error("[RepoMed] Data load error:", err);
  }
}

document.addEventListener("DOMContentLoaded", init);
