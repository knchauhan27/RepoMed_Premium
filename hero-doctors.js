/* Hero doctor mascots: small inline-SVG cartoons that bob idly, react when
   tapped and can be dragged around the hero gradient.
   Lightweight by design: no libraries, no canvas, no requestAnimationFrame
   loop. Idle motion is pure CSS (transform/opacity only) and is paused while
   the hero is off screen or the user prefers reduced motion. */
(function () {
  "use strict";

  var hero = document.querySelector(".hero");
  if (!hero) return;

  var INK = "#2b2d42";
  var SKIN = ["#f6c9a4", "#e0a77f", "#c68863", "#f2d1b3"];

  var HAIR = {
    short: function (c) {
      return '<path d="M26 44Q22 14 50 14Q78 14 74 44Q71 30 60 27Q50 34 38 28Q30 33 26 44Z" fill="' + c + '"/>';
    },
    bun: function (c) {
      return '<circle cx="50" cy="13" r="9" fill="' + c + '"/>' +
        '<path d="M25 46Q22 16 50 16Q78 16 75 46Q72 28 50 27Q30 28 25 46Z" fill="' + c + '"/>';
    },
    curly: function (c) {
      var s = "";
      [[30, 30], [38, 21], [50, 18], [62, 21], [70, 30], [27, 40], [73, 40]].forEach(function (p) {
        s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="9" fill="' + c + '"/>';
      });
      return s;
    },
    cap: function (c) {
      return '<path d="M24 38Q25 13 50 13Q75 13 76 38Q50 32 24 38Z" fill="' + c + '"/>' +
        '<circle cx="40" cy="24" r="1.6" fill="#fff" opacity=".6"/><circle cx="52" cy="20" r="1.6" fill="#fff" opacity=".6"/><circle cx="62" cy="27" r="1.6" fill="#fff" opacity=".6"/>';
    }
  };

  var EXTRA = {
    stethoscope:
      '<path d="M41 68Q37 86 46 92M59 68Q63 86 54 92M46 92Q50 97 54 92" fill="none" stroke="#4b5675" stroke-width="2.4" stroke-linecap="round"/>' +
      '<circle cx="50" cy="99" r="4.2" fill="#aab3d4" stroke="#4b5675" stroke-width="2"/>',
    mirror:
      '<path d="M27 30Q50 22 73 30" fill="none" stroke="#4b5675" stroke-width="2.4"/>' +
      '<circle cx="50" cy="25" r="7" fill="#eef1ff" stroke="#8d97bb" stroke-width="2"/><circle cx="50" cy="25" r="2" fill="#8d97bb"/>',
    glasses:
      '<g fill="none" stroke="' + INK + '" stroke-width="1.8"><circle cx="41" cy="45" r="6"/><circle cx="59" cy="45" r="6"/><path d="M47 45h6"/></g>',
    mask: '<path class="doc-mask" d="M36 50Q50 47 64 50L62 60Q50 65 38 60Z" fill="#cfeee6" stroke="#8cc9ba" stroke-width="1.4"/>',
    clipboard:
      '<g class="doc-prop"><rect x="66" y="92" width="16" height="21" rx="2.5" fill="#c98b4f"/><rect x="68.5" y="95.5" width="11" height="15" rx="1" fill="#fff"/>' +
      '<rect x="71" y="90" width="6" height="4" rx="1" fill="#8d97bb"/><path d="M70.5 100h7M70.5 104h7M70.5 108h5" stroke="#b3bad3" stroke-width="1.3"/></g>'
  };

  function doctorSVG(o) {
    var coat = o.coat, trim = o.trim, skin = o.skin;
    return (
      '<svg viewBox="0 0 100 140" aria-hidden="true" focusable="false">' +
      '<ellipse cx="50" cy="134" rx="25" ry="4" fill="rgba(20,10,60,.22)"/>' +
      '<rect x="38" y="110" width="9" height="20" rx="4" fill="' + INK + '"/><rect x="53" y="110" width="9" height="20" rx="4" fill="' + INK + '"/>' +
      '<ellipse cx="41" cy="131" rx="7" ry="3.5" fill="#1b1c2c"/><ellipse cx="59" cy="131" rx="7" ry="3.5" fill="#1b1c2c"/>' +
      '<g class="doc-arm doc-arm-l"><rect x="19" y="72" width="11" height="32" rx="5.5" fill="' + coat + '" stroke="' + trim + '" stroke-width="1.4"/><circle cx="24.5" cy="106" r="5" fill="' + skin + '"/></g>' +
      '<path d="M29 82Q29 69 41 67H59Q71 69 71 82L74 117Q50 123 26 117Z" fill="' + coat + '" stroke="' + trim + '" stroke-width="1.4"/>' +
      '<path d="M43 67L50 84L57 67Z" fill="' + o.shirt + '"/><path d="M50 84V118" stroke="' + trim + '" stroke-width="1.4"/>' +
      '<rect x="57" y="96" width="9" height="7" rx="1.5" fill="none" stroke="' + trim + '" stroke-width="1.4"/>' +
      '<g class="doc-arm doc-arm-r"><rect x="70" y="72" width="11" height="32" rx="5.5" fill="' + coat + '" stroke="' + trim + '" stroke-width="1.4"/><circle cx="75.5" cy="106" r="5" fill="' + skin + '"/>' + (o.prop || "") + "</g>" +
      (o.neck || "") +
      '<g class="doc-head">' +
      '<circle cx="26" cy="46" r="5" fill="' + skin + '"/><circle cx="74" cy="46" r="5" fill="' + skin + '"/>' +
      '<circle cx="50" cy="43" r="24" fill="' + skin + '"/>' +
      '<circle class="doc-green" cx="50" cy="43" r="24" fill="#7ed38f"/>' +
      HAIR[o.hair](o.hairColor) +
      '<g class="doc-eyes"><ellipse cx="41" cy="45" rx="2.8" ry="3.4" fill="' + INK + '"/><ellipse cx="59" cy="45" rx="2.8" ry="3.4" fill="' + INK + '"/></g>' +
      '<path class="doc-xeyes" d="M38 42l6 6M44 42l-6 6M56 42l6 6M62 42l-6 6" stroke="' + INK + '" stroke-width="2.2" stroke-linecap="round"/>' +
      '<circle cx="35" cy="53" r="3.6" fill="#ff8fa3" opacity=".45"/><circle cx="65" cy="53" r="3.6" fill="#ff8fa3" opacity=".45"/>' +
      '<path class="doc-smile" d="M44 54Q50 59.5 56 54" fill="none" stroke="' + INK + '" stroke-width="2" stroke-linecap="round"/>' +
      '<path class="doc-grin" d="M43 53Q50 64 57 53Z" fill="' + INK + '"/>' +
      (o.face || "") +
      "</g></svg>"
    );
  }

  var DOCTORS = [
    { cls: "hero-doc--a", coat: "#ffffff", trim: "#d5daf0", shirt: "#7aa2ff", skin: SKIN[0], hair: "short", hairColor: "#3b2a24", neck: EXTRA.stethoscope, fx: "dizzy" },
    { cls: "hero-doc--b", coat: "#ffffff", trim: "#d5daf0", shirt: "#ff9ec4", skin: SKIN[1], hair: "bun", hairColor: "#2a1d1a", face: EXTRA.mirror + EXTRA.glasses, prop: EXTRA.clipboard, fx: "vomit" },
    { cls: "hero-doc--c", coat: "#58c3ab", trim: "#3f9c88", shirt: "#3f9c88", skin: SKIN[3], hair: "cap", hairColor: "#3f9c88", face: EXTRA.mask, fx: "sneeze" },
    { cls: "hero-doc--d", coat: "#ffffff", trim: "#d5daf0", shirt: "#ffd166", skin: SKIN[2], hair: "curly", hairColor: "#1f1716", neck: EXTRA.stethoscope, fx: "heart" }
  ];

  var LINES = [
    "Revised today? 📚", "Stay hydrated! 💧", "PYQs first! 🎯", "Deep breaths 🫁",
    "You've got this 💪", "Brachial plexus? 😅", "Heart rate: 72 ❤️", "Sleep counts too 😴",
    "One more topic! ✨", "Hi, future Dr! 👋"
  ];
  var DRAG_LINES = ["Wheee! 🎢", "Careful! 😵", "Put me down! 😆"];
  // Shake hard (or tap fast) and each doctor has their own overload gag.
  var FX = {
    dizzy:  { line: "Room's spinning 😵‍💫", ms: 2200, n: 3,  cls: "fx-star",  glyph: "💫" },
    vomit:  { line: "Bleurgh… 🤢",          ms: 2000, n: 12, cls: "fx-puke" },
    sneeze: { line: "ACHOO! 🤧",            ms: 1500, n: 14, cls: "fx-drop" },
    heart:  { line: "My heart! 💓",         ms: 2000, n: 5,  cls: "fx-love", glyph: "❤️" }
  };
  var REACTIONS = ["is-jump", "is-wave", "is-spin", "is-wiggle"];

  var layer = document.createElement("div");
  layer.className = "hero-docs";
  layer.setAttribute("aria-hidden", "true");

  DOCTORS.forEach(function (d) {
    var el = document.createElement("div");
    el.className = "hero-doc " + d.cls;
    el.innerHTML =
      '<div class="hero-doc-bob">' + doctorSVG(d) + "</div>" +
      '<span class="hero-doc-bubble"></span>';
    layer.appendChild(el);
    wire(el, d.fx);
  });

  hero.insertBefore(layer, hero.firstChild);

  // Pause idle animations while the hero is off screen.
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) {
      layer.classList.toggle("is-paused", !entries[0].isIntersecting);
    }).observe(hero);
  }

  var lastLine = -1;
  function pickLine() {
    var i;
    do { i = Math.floor(Math.random() * LINES.length); } while (i === lastLine && LINES.length > 1);
    lastLine = i;
    return LINES[i];
  }

  function wire(el, fxName) {
    var bubble = el.querySelector(".hero-doc-bubble");
    var dx = 0, dy = 0;
    var drag = null;
    var bubbleTimer = 0, reactTimer = 0;
    var taps = [], busyUntil = 0;

    // One short burst of particles; spans are removed when it ends.
    function overload() {
      var fx = FX[fxName];
      var now = Date.now();
      if (!fx || now < busyUntil) return;
      busyUntil = now + fx.ms + 600;
      taps = [];
      REACTIONS.concat("is-land", "is-happy").forEach(function (r) { el.classList.remove(r); });
      el.classList.add("is-fx", "fx-" + fxName);
      say(fx.line, fx.ms);
      var frag = document.createDocumentFragment(), bits = [];
      for (var i = 0; i < fx.n; i++) {
        var b = document.createElement("span");
        b.className = "fx-bit " + fx.cls + (i === 0 ? " fx-main" : "");
        if (fx.glyph) b.textContent = fx.glyph;
        b.style.setProperty("--i", i);
        b.style.setProperty("--r", Math.random().toFixed(2));
        b.style.setProperty("--r2", Math.random().toFixed(2));
        frag.appendChild(b);
        bits.push(b);
      }
      el.appendChild(frag);
      setTimeout(function () {
        bits.forEach(function (b) { b.remove(); });
        el.classList.remove("is-fx", "fx-" + fxName);
      }, fx.ms);
    }

    function say(text, ms) {
      bubble.textContent = text;
      el.classList.add("is-talking");
      clearTimeout(bubbleTimer);
      bubbleTimer = setTimeout(function () { el.classList.remove("is-talking"); }, ms || 1800);
    }

    function react(name) {
      if (Date.now() < busyUntil) return;
      REACTIONS.concat("is-land").forEach(function (r) { el.classList.remove(r); });
      void el.offsetWidth; // restart the CSS animation
      el.classList.add(name, "is-happy");
      clearTimeout(reactTimer);
      reactTimer = setTimeout(function () { el.classList.remove(name, "is-happy"); }, 900);
    }

    el.addEventListener("pointerdown", function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      var rect = el.getBoundingClientRect();
      var box = hero.getBoundingClientRect();
      drag = {
        id: e.pointerId, x: e.clientX, y: e.clientY, dx: dx, dy: dy, moved: false,
        sx: 0, sy: 0, lx: e.clientX, ly: e.clientY, flips: [],
        minX: box.left - rect.left + dx, maxX: box.right - rect.right + dx,
        minY: box.top - rect.top + dy, maxY: box.bottom - rect.bottom + dy
      };
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
    });

    el.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var mx = e.clientX - drag.x, my = e.clientY - drag.y;
      if (!drag.moved) {
        if (mx * mx + my * my < 36) return;
        drag.moved = true;
        el.classList.add("is-dragging");
        say(DRAG_LINES[Math.floor(Math.random() * DRAG_LINES.length)]);
      }
      dx = Math.min(drag.maxX, Math.max(drag.minX, drag.dx + mx));
      dy = Math.min(drag.maxY, Math.max(drag.minY, drag.dy + my));
      el.style.transform = "translate3d(" + dx + "px," + dy + "px,0)";

      // Shake detection: count sharp direction reversals in the last second.
      var vx = e.clientX - drag.lx, vy = e.clientY - drag.ly;
      drag.lx = e.clientX; drag.ly = e.clientY;
      var t = Date.now();
      [["sx", vx], ["sy", vy]].forEach(function (a) {
        if (Math.abs(a[1]) < 4) return;
        var sign = a[1] > 0 ? 1 : -1;
        if (drag[a[0]] && sign !== drag[a[0]]) drag.flips.push(t);
        drag[a[0]] = sign;
      });
      while (drag.flips.length && t - drag.flips[0] > 1000) drag.flips.shift();
      if (drag.flips.length >= 6) { drag.flips = []; overload(); }
    });

    function end(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var wasDrag = drag.moved;
      drag = null;
      el.classList.remove("is-dragging");
      if (wasDrag) {
        react("is-land");
      } else {
        var t = Date.now();
        taps.push(t);
        while (taps.length && t - taps[0] > 1600) taps.shift();
        if (taps.length >= 5) return overload();
        if (t < busyUntil) return;
        react(REACTIONS[Math.floor(Math.random() * REACTIONS.length)]);
        say(pickLine());
      }
    }
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }
})();
