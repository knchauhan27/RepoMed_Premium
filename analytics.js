// Google Analytics 4 (gtag.js is loaded by the async <script> tag in each page head).
// page_location is sent without auth tokens or one-time codes that Supabase
// sign-in and email links can place in the URL.
(function () {
  var MEASUREMENT_ID = "G-47FTDRDJDM";
  var SENSITIVE_PARAMS = [
    "code", "access_token", "refresh_token", "provider_token", "token", "token_hash",
    "type", "error", "error_code", "error_description",
  ];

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
})();
