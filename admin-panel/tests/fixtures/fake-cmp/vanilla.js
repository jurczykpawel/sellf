// Fake vanilla-cookieconsent v3 on the seller's site: window.CookieConsent, cookie cc_cookie {categories}, events cc:onConsent / cc:onChange.
(function () {
  var stored = localStorage.getItem("fake-cmp"), decided = stored !== null, granted = stored === "accept";
  var cookie = function (n, v) { document.cookie = n + "=" + encodeURIComponent(v) + ";path=/;max-age=3600"; };
  function save(on) {
    cookie("cc_cookie", JSON.stringify({ categories: on ? ["necessary", "analytics", "marketing"] : ["necessary"] }));
  }
  window.CookieConsent = { showPreferences: function () {} };
  if (decided) save(granted);
  function choose(on) { save(on); dispatchEvent(new CustomEvent("cc:onChange", { detail: {} })); }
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
})();
