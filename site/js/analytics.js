// Vercel Web Analytics (plain HTML setup from vercel.com/docs/analytics/quickstart). Cookieless.
// The snippet's inline <script> lives here instead, because the site's CSP blocks inline scripts.
// The site routes with #/ hashes, which the script can't see, so app.js sends a page view on
// every route change (see trackPageview) and automatic tracking is turned off.
window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };

// Only on Vercel: the script doesn't exist when running locally in Docker.
if (location.hostname.endsWith(".vercel.app") || document.documentElement.dataset.analytics === "on") {
  const s = document.createElement("script");
  s.defer = true;
  s.src = "/_vercel/insights/script.js";
  s.dataset.disableAutoTrack = "1";
  document.head.appendChild(s);
}
