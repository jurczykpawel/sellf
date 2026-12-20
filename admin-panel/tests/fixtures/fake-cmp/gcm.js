// Fake Google Consent Mode traces: gtag("consent","default"|"update",{...}) pushed to dataLayer as Arguments (a bare default is no decision).
(function () {
  var stored = localStorage.getItem("fake-cmp"), decided = stored !== null, granted = stored === "accept";
  var cookie = function (n, v) { document.cookie = n + "=" + encodeURIComponent(v) + ";path=/;max-age=3600"; };
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  var state = function (on) { var v = on ? "granted" : "denied"; return { analytics_storage: v, ad_storage: v, ad_user_data: v, ad_personalization: v }; };
  gtag("consent", "default", state(false));
  if (decided) gtag("consent", "update", state(granted));
  function choose(on) { gtag("consent", "update", state(on)); }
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
