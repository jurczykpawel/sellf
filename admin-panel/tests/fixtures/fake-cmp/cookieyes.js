// Fake CookieYes: getCkyConsent() {isUserActionCompleted, categories.analytics/advertisement}, events cookieyes_banner_load / cookieyes_consent_update on document.
(function () {
  var stored = localStorage.getItem("fake-cmp"), decided = stored !== null, granted = stored === "accept";
  var cookie = function (n, v) { document.cookie = n + "=" + encodeURIComponent(v) + ";path=/;max-age=3600"; };
  var state = { isUserActionCompleted: decided, categories: { analytics: granted, advertisement: granted } };
  window.getCkyConsent = function () { return state; };
  function choose(on) {
    state = { isUserActionCompleted: true, categories: { analytics: on, advertisement: on } };
    document.dispatchEvent(new CustomEvent("cookieyes_consent_update", { detail: {} }));
  }
  function ui(choose) { // three buttons; the decision is kept in localStorage so a reload keeps it
    var box = document.createElement("div");
    box.style.cssText = "position:fixed;left:0;bottom:0;z-index:2147483647;font-size:10px";
    ["accept", "reject", "withdraw"].forEach(function (name) {
      var b = document.createElement("button");
      b.textContent = name; b.setAttribute("data-testid", "fake-cmp-" + name);
      b.onclick = function () { localStorage.setItem("fake-cmp", name === "accept" ? "accept" : "reject"); choose(name === "accept"); };
      box.appendChild(b);
    });
    var add = function () { document.body.appendChild(box); };
    if (document.readyState === "complete") add(); else addEventListener("load", add);
  }
  ui(choose);
  document.dispatchEvent(new CustomEvent("cookieyes_banner_load"));
})();
