// Fake Didomi: window.Didomi {shouldUserStatusBeCollected, getCurrentUserStatus().vendors, on("consent.changed"), preferences.show}, didomiOnReady queue; vendors "c:ga" and "c:fb".
(function () {
  var stored = localStorage.getItem("fake-cmp"), decided = stored !== null, granted = stored === "accept";
  var cookie = function (n, v) { document.cookie = n + "=" + encodeURIComponent(v) + ";path=/;max-age=3600"; };
  var changed = [];
  var vendors = function (on) { return { "c:ga": { enabled: on }, "c:fb": { enabled: on } }; };
  var status = vendors(granted);
  var api = { shouldUserStatusBeCollected: function () { return !decided; }, getCurrentUserStatus: function () { return { vendors: status }; },
    on: function (event, cb) { if (event === "consent.changed") changed.push(cb); }, preferences: { show: function () {} } };
  window.didomiOnReady = window.didomiOnReady || [];
  setTimeout(function () { window.Didomi = api; window.didomiOnReady.splice(0).forEach(function (cb) { cb(api); }); }, 50);
  function choose(on) { decided = true; status = vendors(on); changed.forEach(function (cb) { cb(); }); }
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
