// Replica helper, not the IRS's code. It
// 1. mirrors entered values into attributes so DOM snapshots show what the engine entered;
// 2. keeps what was entered in sessionStorage (never the SSN: only its last 4), so Review & Submit
//    and EIN Assignment can show it back as the live pages do;
// 3. shows the assistant's full-page "Loading..." for a moment on every page, as the live site does
//    after each Continue (docs/walks/irs-ein-2026-12-01.md);
// 4. words the structure as the live pages do: "Single Member" or "Multi Member" Limited Liability Company.
(function () {
  function save(k, v) { try { sessionStorage.setItem("irs:" + k, v); } catch (e) { /* storage off */ } }
  window.irsGet = function (k) { try { return sessionStorage.getItem("irs:" + k) || ""; } catch (e) { return ""; } };
  window.irsMulti = function () { return Number(window.irsGet("members")) > 1; };
  // start.html?twist=county: Review & Submit shows a different county (tests the engine's read-back).
  var twist = new URLSearchParams(location.search).get("twist");
  if (twist) save("twist", twist);

  var style = document.createElement("style");
  style.textContent = "html.irs-loading body > *:not(#irs-loading) { display: none !important; } #irs-loading { display: none; } html.irs-loading #irs-loading { display: block; }";
  document.head.appendChild(style);
  document.documentElement.classList.add("irs-loading");
  document.addEventListener("DOMContentLoaded", function () {
    var box = document.createElement("div");
    box.id = "irs-loading";
    box.innerHTML = "<p>Loading...</p>";
    document.body.insertBefore(box, document.body.firstChild);
    window.irsStructure();
    setTimeout(function () { document.documentElement.classList.remove("irs-loading"); }, 500);
  });
  window.irsStructure = function () {
    var words = window.irsMulti() ? "Multi Member" : "Single Member";
    document.querySelectorAll("[data-structure]").forEach(function (el) { el.textContent = words; });
  };

  function keyOf(t) { return t.id || t.name; }
  function labelText(t) { var l = t.closest("label"); return l ? l.textContent.replace(/\s+/g, " ").trim() : t.value; }
  document.addEventListener("input", function (e) {
    var t = e.target;
    if (!t || t.tagName !== "INPUT" || t.type === "radio" || t.type === "checkbox") return;
    t.setAttribute("value", t.value);
    if (t.id === "ssn") save("ssn4", t.value.replace(/\D/g, "").slice(-4));
    else save(keyOf(t), t.value);
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (!t) return;
    if (t.tagName === "SELECT") {
      Array.from(t.options).forEach(function (o) { o.toggleAttribute("selected", o.selected); });
      save(keyOf(t), t.value);
      save(keyOf(t) + ":text", t.options[t.selectedIndex] ? t.options[t.selectedIndex].text : "");
    } else if (t.type === "radio" || t.type === "checkbox") {
      document.querySelectorAll('input[name="' + t.name + '"]').forEach(function (r) { r.toggleAttribute("checked", r.checked); });
      if (t.checked) { save(t.name, t.value); save(t.name + ":text", labelText(t)); }
    }
  });
})();
