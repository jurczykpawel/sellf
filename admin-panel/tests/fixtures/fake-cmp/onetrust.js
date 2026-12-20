// Fake OneTrust: window.OneTrust {IsAlertBoxClosed, OnConsentChanged, ToggleInfoDisplay}, OnetrustActiveGroups ",C0001,C0002,C0004,", cookie OptanonConsent (groups=C0001:1,...).
(function () {
  var stored = localStorage.getItem("fake-cmp"), decided = stored !== null, granted = stored === "accept";
  var cookie = function (n, v) { document.cookie = n + "=" + encodeURIComponent(v) + ";path=/;max-age=3600"; };
  var listeners = [], closed = decided;
  var groups = function (on) { return on ? ",C0001,C0002,C0004," : ",C0001,"; };
  function save(on) { cookie("OptanonConsent", "groups=" + (on ? "C0001:1,C0002:1,C0004:1" : "C0001:1,C0002:0,C0004:0")); }
  window.OnetrustActiveGroups = groups(granted);
  window.OneTrust = {
    IsAlertBoxClosed: function () { return closed; }, ToggleInfoDisplay: function () {},
    OnConsentChanged: function (cb) { listeners.push(cb); },
  };
  if (decided) save(granted);
  function choose(on) { closed = true; window.OnetrustActiveGroups = groups(on); save(on); listeners.forEach(function (cb) { cb({ detail: [] }); }); }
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
