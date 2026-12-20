// Fake Klaro: window.klaro {getManager, show}, manager {confirmed, consents{service:bool}, watch, unwatch}, cookie klaro; services "ga" (analytics) and "meta-pixel" (marketing).
(function () {
  var stored = localStorage.getItem("fake-cmp"), decided = stored !== null, granted = stored === "accept";
  var cookie = function (n, v) { document.cookie = n + "=" + encodeURIComponent(v) + ";path=/;max-age=3600"; };
  var watchers = [];
  var manager = { confirmed: decided, consents: { ga: granted, "meta-pixel": granted },
    watch: function (w) { watchers.push(w); }, unwatch: function (w) { watchers = watchers.filter(function (x) { return x !== w; }); } };
  window.klaro = { getManager: function () { return manager; }, show: function () {} };
  if (decided) cookie("klaro", JSON.stringify(manager.consents));
  function choose(on) {
    manager.confirmed = true; manager.consents = { ga: on, "meta-pixel": on }; cookie("klaro", JSON.stringify(manager.consents));
    watchers.forEach(function (w) { w.update(manager, "saveConsents"); });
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
})();
