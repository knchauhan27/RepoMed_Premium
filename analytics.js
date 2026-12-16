// Google Analytics 4 (gtag.js is loaded by the async <script> tag in each page head).
// page_location is sent without auth tokens or one-time codes that Supabase
// sign-in and email links can place in the URL.
(function () {
  var MEASUREMENT_ID = "G-47FTDRDJDM";
  var SENSITIVE_PARAMS = [
    "code", "access_token", "refresh_token", "provider_token", "token", "token_hash",
    "type", "error", "error_code", "error_description",
  ];

  // Local previews must not send hits to the live property.
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
    window["ga-disable-" + MEASUREMENT_ID] = true;
  }

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = gtag;

  var pageLocation = location.origin + location.pathname;
  try {
    var url = new URL(location.href);
    SENSITIVE_PARAMS.forEach(function (name) { url.searchParams.delete(name); });
    url.hash = "";
    pageLocation = url.href;
  } catch (_) {
    // Fall back to origin + path above.
  }

  gtag("js", new Date());
  gtag("config", MEASUREMENT_ID, { page_location: pageLocation });

  // Sends a GA4 event; never lets analytics break the page.
  function track(name, params) {
    try { gtag("event", name, params || {}); } catch (_) { /* ignore */ }
  }

  // sign_up fires once per account on this device. A Google account counts as
  // new when its first sign-in is its creation; an email account counts when
  // signUp() succeeds (auth.js calls track directly for that case).
  var SIGNUP_KEY_PREFIX = "repoMedSignupTracked:";
  function trackSignUpOnce(userId, method) {
    if (!userId) return;
    try {
      if (localStorage.getItem(SIGNUP_KEY_PREFIX + userId)) return;
      localStorage.setItem(SIGNUP_KEY_PREFIX + userId, "1");
    } catch (_) { /* storage blocked: still send once for this page */ }
    track("sign_up", { method: method });
  }

  function trackNewGoogleUser(user) {
    if (!user || user.is_anonymous === true) return;
    if ((user.app_metadata && user.app_metadata.provider) !== "google") return;
    var created = Date.parse(user.created_at);
    var lastSignIn = Date.parse(user.last_sign_in_at);
    if (!created || !lastSignIn) return;
    var NEW_WINDOW_MS = 2 * 60 * 1000;
    if (Math.abs(lastSignIn - created) > NEW_WINDOW_MS) return; // signed in before
    if (Date.now() - created > 60 * 60 * 1000) return; // old session, not a fresh sign-up
    trackSignUpOnce(user.id, "google");
  }

  window.RepoMedAnalytics = { track: track, trackSignUpOnce: trackSignUpOnce, trackNewGoogleUser: trackNewGoogleUser };
})();
