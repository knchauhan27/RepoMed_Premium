// Screenshot deterrence for premium content pages.
//
// A web page cannot block or reliably detect screenshots: phones and tablets
// give the browser no signal at all, and desktop OS shortcuts are often handled
// before the page sees them. This script does what is possible:
//   - shows a warning when a known screenshot/print shortcut reaches the page,
//   - hides the content while those modifier keys are held or the window loses
//     focus (snipping tools usually take focus), so captures show a blank curtain,
//   - blocks printing,
//   - on touch devices, shows the policy once per session up front, and
//   - tiles the signed-in user's email over the page, so any capture that
//     slips through (always possible on phones) can be traced to an account.
(function () {
  "use strict";

  const WARNING_TITLE = "Screenshots are not allowed";
  const WARNING_TEXT =
    "Capturing, recording or sharing RepoMed content is against our terms of use. " +
    "Repeated attempts may lead to suspension of your account.";
  const TOUCH_NOTICE_KEY = "repomed-screenshot-notice-shown";
  // Phones and tablets blur the window for ordinary things (address bar,
  // keyboard, notification shade, app switcher) and often never send focus
  // back, which left real readers stuck on the curtain. Screenshots on those
  // devices give no signal anyway, so the focus curtain is desktop-only.
  const IS_TOUCH =
    window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 1;

  const style = document.createElement("style");
  style.textContent = `
    #sg-curtain {
      position: fixed; inset: 0; z-index: 2147483646;
      display: none; align-items: center; justify-content: center;
      background: #0f172a; color: #e2e8f0;
      font: 600 16px/1.4 Inter, system-ui, sans-serif; text-align: center; padding: 24px;
    }
    body.sg-hidden #sg-curtain { display: flex; }
    #sg-modal {
      position: fixed; inset: 0; z-index: 2147483647;
      display: none; align-items: center; justify-content: center;
      background: rgba(15, 23, 42, 0.6); padding: 20px;
    }
    #sg-modal.sg-open { display: flex; }
    #sg-modal .sg-box {
      max-width: 420px; width: 100%; background: #fff; border-radius: 14px;
      padding: 24px; box-shadow: 0 10px 40px rgba(15, 23, 42, 0.25);
      font-family: Inter, system-ui, sans-serif; color: #0f172a;
    }
    #sg-modal .sg-icon {
      width: 44px; height: 44px; border-radius: 50%; background: #fee2e2; color: #b91c1c;
      display: flex; align-items: center; justify-content: center;
      font-size: 22px; font-weight: 700; margin-bottom: 12px;
    }
    #sg-modal h2 { margin: 0 0 8px; font-size: 18px; }
    #sg-modal p { margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #475569; }
    #sg-modal button {
      width: 100%; border: 0; border-radius: 10px; padding: 12px;
      background: #5b4cf5; color: #fff; font: 600 14px Inter, system-ui, sans-serif; cursor: pointer;
    }
    @media print {
      body > *:not(#sg-print-note) { display: none !important; }
      #sg-print-note { display: block !important; }
    }
    #sg-print-note { display: none; font: 16px sans-serif; padding: 40px; }
    #sg-watermark {
      position: fixed; inset: 0; z-index: 2147483000;
      pointer-events: none; user-select: none;
      background-repeat: repeat; background-size: 560px 400px; background-position: center;
    }
  `;
  document.head.appendChild(style);

  let curtain, modal;

  function buildUi() {
    curtain = document.createElement("div");
    curtain.id = "sg-curtain";
    curtain.textContent = "Content hidden. Tap or click to continue.";
    // A tap or click means the reader is here: always let them back in.
    curtain.addEventListener("pointerdown", () => {
      if (!modal || !modal.classList.contains("sg-open")) showContent();
    });

    modal = document.createElement("div");
    modal.id = "sg-modal";
    modal.setAttribute("role", "alertdialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "sg-title");
    modal.innerHTML =
      '<div class="sg-box">' +
      '<div class="sg-icon" aria-hidden="true">!</div>' +
      '<h2 id="sg-title"></h2><p></p>' +
      '<button type="button">I understand</button></div>';
    modal.querySelector("h2").textContent = WARNING_TITLE;
    modal.querySelector("p").textContent = WARNING_TEXT;
    modal.querySelector("button").addEventListener("click", closeWarning);

    const printNote = document.createElement("div");
    printNote.id = "sg-print-note";
    printNote.textContent = "Printing RepoMed content is not allowed.";

    document.body.append(curtain, modal, printNote);
  }

  function hideContent() {
    document.body.classList.add("sg-hidden");
  }

  function showContent() {
    document.body.classList.remove("sg-hidden");
  }

  function showWarning(trigger) {
    if (!modal) return;
    modal.classList.add("sg-open");
    modal.querySelector("button").focus();
    if (typeof window.gtag === "function") {
      window.gtag("event", "screenshot_attempt", { trigger, page_path: location.pathname });
    }
  }

  function closeWarning() {
    modal.classList.remove("sg-open");
    showContent();
  }

  function scrubClipboard() {
    // Best effort: replace a PrintScreen capture on the clipboard (Windows).
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(WARNING_TITLE).catch(() => {});
    }
  }

  function isScreenshotCombo(e) {
    const key = (e.key || "").toLowerCase();
    // macOS: Cmd+Shift+3/4/5/6 (key may arrive as the shifted symbol).
    if (e.metaKey && e.shiftKey && /^Digit[3-6]$/.test(e.code || "")) return true;
    if (e.metaKey && e.shiftKey && ["3", "4", "5", "6", "#", "$", "%", "^"].includes(key)) return true;
    // Windows: Win+Shift+S (Snipping Tool).
    if (e.metaKey && e.shiftKey && key === "s") return true;
    return false;
  }

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "PrintScreen") {
        hideContent();
        scrubClipboard();
        showWarning("printscreen");
        return;
      }
      // Hide as soon as Cmd/Win+Shift are held: the OS often swallows the
      // final key of a screenshot shortcut, so this is the last chance to react.
      if (e.metaKey && e.shiftKey) hideContent();
      if (isScreenshotCombo(e)) {
        e.preventDefault();
        showWarning("shortcut");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key || "").toLowerCase() === "p") {
        e.preventDefault();
        showWarning("print");
      }
    },
    true,
  );

  document.addEventListener(
    "keyup",
    (e) => {
      if (e.key === "PrintScreen") {
        // Windows often only delivers keyup for PrintScreen.
        hideContent();
        scrubClipboard();
        showWarning("printscreen");
        return;
      }
      if (!(modal && modal.classList.contains("sg-open")) && !(e.metaKey && e.shiftKey) && document.hasFocus()) {
        showContent();
      }
    },
    true,
  );

  // Snipping tools and screen recorders usually take focus from the page.
  window.addEventListener("blur", () => {
    if (IS_TOUCH) return;
    // Focus moving into an iframe on this page (e.g. the payment checkout)
    // also blurs the window; that is not a capture attempt.
    setTimeout(() => {
      const active = document.activeElement;
      if (active && active.tagName === "IFRAME") return;
      hideContent();
    }, 0);
  });

  window.addEventListener("focus", () => {
    if (!modal || !modal.classList.contains("sg-open")) showContent();
  });

  function restoreIfNoWarning() {
    if (!modal || !modal.classList.contains("sg-open")) showContent();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (!IS_TOUCH) hideContent();
    } else {
      restoreIfNoWarning();
    }
  });

  // Pages restored from the back/forward cache keep their old classes.
  window.addEventListener("pageshow", restoreIfNoWarning);

  window.addEventListener("beforeprint", () => showWarning("print"));

  function showTouchNotice() {
    if (!IS_TOUCH) return;
    try {
      if (sessionStorage.getItem(TOUCH_NOTICE_KEY)) return;
      sessionStorage.setItem(TOUCH_NOTICE_KEY, "1");
    } catch (_) {
      /* storage blocked: show it anyway */
    }
    showWarning("touch_notice");
  }

  function escapeXml(text) {
    return text.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);
  }

  function setWatermark(email) {
    let mark = document.getElementById("sg-watermark");
    if (!email) {
      if (mark) mark.remove();
      return;
    }
    if (!mark) {
      mark = document.createElement("div");
      mark.id = "sg-watermark";
      mark.setAttribute("aria-hidden", "true");
      document.body.appendChild(mark);
    }
    const date = new Date().toISOString().slice(0, 10);
    const line = escapeXml(`${email} · ${date}`);
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="400">' +
      '<text x="280" y="200" text-anchor="middle" dominant-baseline="middle" ' +
      'transform="rotate(-28 280 200)" fill="rgba(15,23,42,0.07)" ' +
      'font-family="Inter, system-ui, sans-serif" font-size="14" font-weight="600">' +
      line +
      "</text></svg>";
    mark.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }

  async function initWatermark() {
    const client = window.supabaseClient;
    if (!client || !client.auth) return;
    try {
      const { data } = await client.auth.getSession();
      setWatermark(data && data.session && data.session.user && data.session.user.email);
    } catch (_) {
      /* no session: no watermark */
    }
    client.auth.onAuthStateChange((_event, session) => {
      setWatermark(session && session.user && session.user.email);
    });
  }

  function init() {
    buildUi();
    showTouchNotice();
    initWatermark();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
