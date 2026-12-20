// Fake Cookiebot: window.Cookiebot {hasResponse, consent.statistics/marketing, renew}, events CookiebotOnConsentReady / OnAccept / OnDecline, cookie CookieConsent.
// data-blockingmode="auto" on this script: scripts added to the page without consent are turned into type=text/plain (Cookiebot auto-blocking, worst case: no allow list).
(function () {
  var stored = localStorage.getItem("fake-cmp"), decided = stored !== null, granted = stored === "accept";
  var cookie = function (n, v) { document.cookie = n + "=" + encodeURIComponent(v) + ";path=/;max-age=3600"; };
  var self = document.currentScript, auto = self && self.getAttribute("data-blockingmode") === "auto";
  var cb = window.Cookiebot = { hasResponse: decided, consent: { statistics: granted, marketing: granted }, renew: function () {} };
  function save() { cookie("CookieConsent", "{stamp:'x',necessary:true,preferences:" + granted + ",statistics:" + granted + ",marketing:" + granted + ",method:'explicit',ver:1}"); }
  if (decided) save();
  if (auto) ["appendChild", "insertBefore"].forEach(function (m) {
    var original = Node.prototype[m];
    Node.prototype[m] = function (node) {
      if (!granted && node && node.tagName === "SCRIPT" && node.src) { node.setAttribute("data-cookieconsent-blocked", node.src); node.type = "text/plain"; }
      return original.apply(this, arguments);
    };
  });
  function choose(on) {
    granted = on; cb.hasResponse = true; cb.consent = { statistics: on, marketing: on }; save();
    dispatchEvent(new Event("CookiebotOnConsentReady")); dispatchEvent(new Event(on ? "CookiebotOnAccept" : "CookiebotOnDecline"));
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
  if (decided) setTimeout(function () { dispatchEvent(new Event("CookiebotOnConsentReady")); }, 0);
})();
