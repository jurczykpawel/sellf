// Fake IAB TCF v2.2 CMP: __tcfapi stub with a queue until the CMP "loads", addEventListener / removeEventListener, eventStatus cmpuishown | tcloaded | useractioncomplete.
(function () {
  var stored = localStorage.getItem("fake-cmp"), decided = stored !== null, granted = stored === "accept";
  var cookie = function (n, v) { document.cookie = n + "=" + encodeURIComponent(v) + ";path=/;max-age=3600"; };
  var listeners = {}, nextId = 1, queue = [], loaded = false, purposes = granted ? { 1: true, 3: true, 4: true, 8: true } : {};
  function data(status, id) { return { gdprApplies: true, eventStatus: status, listenerId: id, purpose: { consents: purposes } }; }
  function api(command, version, cb, param) {
    if (!loaded) return queue.push([command, version, cb, param]);
    if (command === "addEventListener") { var id = nextId++; listeners[id] = cb; cb(data(decided ? "tcloaded" : "cmpuishown", id), true); }
    else if (command === "removeEventListener") { delete listeners[param]; cb(true, true); }
  }
  window.__tcfapi = api;
  setTimeout(function () { loaded = true; queue.splice(0).forEach(function (call) { api.apply(null, call); }); }, 50);
  function choose(on) {
    decided = true; // a listener added later gets "tcloaded" with this choice, as the IAB spec requires
    purposes = on ? { 1: true, 3: true, 4: true, 8: true } : { 1: false, 3: false, 4: false, 8: false };
    Object.keys(listeners).forEach(function (id) { listeners[id](data("useractioncomplete", Number(id)), true); });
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
