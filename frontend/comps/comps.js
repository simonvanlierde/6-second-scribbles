// Static comp switches: ?theme=dark&frame=a|b|none&word=a|b|none&tilt=1|2|0&timer=a|b|none&ink=1&t=7
const q = new URLSearchParams(location.search);
const root = document.documentElement;
const pick = (k, d) => q.get(k) ?? d;
root.dataset.theme = pick("theme", "light");
root.dataset.frame = pick("frame", "a");
root.dataset.word = pick("word", "a");
root.dataset.tilt = pick("tilt", "1");
root.dataset.timer = pick("timer", "a");
root.dataset.ink = pick("ink", "0");

// Hand-drawn strokes in a 400x300 box. Messy on purpose: these stand in for player drawings.
const DRAWINGS = {
  horse: [
    "M118,152 C140,118 250,116 282,148 C296,176 262,196 200,193 C150,194 110,182 118,152",
    "M272,142 L298,92 C304,76 326,70 336,84 L342,102 C336,110 320,106 312,101 L292,152",
    "M306,80 L301,63 L316,75",
    "M142,186 L136,252 M170,191 L173,256 M236,191 L229,253 M266,181 L277,249",
    "M118,150 C94,148 88,176 78,196 M117,160 C100,172 98,192 94,207",
    "M324,86 l2,2",
  ],
  cat: [
    "M60,230 C40,170 70,120 120,122 C170,124 190,180 170,232 Z",
    "M86,128 L80,92 L104,118 M138,120 L150,88 L158,124",
    "M100,160 l4,0 M140,160 l4,0 M116,178 C120,184 126,184 130,178",
    "M170,215 C210,205 220,170 205,150",
  ],
  fish: ["M250,90 C280,60 340,60 360,90 C340,120 280,120 250,90 Z M250,90 L225,70 L228,112 Z", "M338,84 l2,2"],
  dragon: [
    "M70,220 C90,150 150,130 190,160 C220,180 250,170 270,140 C290,110 330,110 340,140",
    "M340,140 L372,128 L360,150 L380,162 L346,160",
    "M150,150 L170,90 L200,140 L215,80 L240,150",
    "M110,205 L100,250 M170,195 L175,252 M230,180 L238,240",
    "M70,220 C50,240 40,260 20,262 L36,248",
    "M360,132 l3,2 M380,160 C392,166 396,178 392,190 M384,168 C398,168 404,176 404,186",
  ],
  firefighter: [
    "M90,90 C90,70 120,62 132,80 C142,96 126,116 108,112 C94,110 90,100 90,90 Z",
    "M86,82 C96,56 130,56 138,80 L146,84 L80,86 Z",
    "M112,114 L112,190 M112,140 L80,170 M112,140 L150,120 M112,190 L90,250 M112,190 L138,250",
    "M240,40 L210,270 M300,40 L270,270 M236,70 L296,70 M232,110 L292,110 M226,150 L286,150 M220,190 L280,190 M215,230 L275,230",
    "M150,120 C190,110 210,100 228,96",
  ],
};
const COLORS = { horse: "#3a332c", cat: "#e0592a", fish: "#2d5da1", dragon: "#2a8a4a", firefighter: "#d23c3c" };
for (const el of document.querySelectorAll("[data-drawing]")) {
  const names = el.dataset.drawing.split(" ");
  const paths = names.map((n) => DRAWINGS[n].map((d) => `<path d="${d}" stroke="${COLORS[n]}" />`).join("")).join("");
  el.innerHTML = `<svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><g fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
}

// Timer: digits from ?t=; mess level 0 calm, 1 at 10-7 s, 2 at 6-4 s, 3 at 3-0 s; ink state from share of time left.
const TIMER = `
  <svg class="tf tf-a" viewBox="0 0 140 90" preserveAspectRatio="none" aria-hidden="true">
    <path class="m1" d="M18,46 C14,18 60,8 100,12 C130,16 134,60 110,76 C80,88 30,84 16,62"/>
    <path class="m2" d="M24,30 C40,6 112,4 126,30 C138,56 116,84 70,84 C32,84 8,66 14,44 C18,30 30,24 40,22"/>
    <path class="m3" d="M8,52 C4,26 44,2 92,6 C124,8 140,34 132,58 C124,80 84,90 48,86 C18,82 6,64 12,40 M118,12 l9,-9 M126,20 l12,-5"/>
  </svg>
  <svg class="tf tf-b" viewBox="0 0 140 90" preserveAspectRatio="none" aria-hidden="true">
    <path class="m1" d="M8,10 L20,22 M132,10 L120,22"/>
    <path class="m2" d="M0,45 L13,45 M140,45 L127,45 M40,0 L44,9 M100,0 L96,9"/>
    <path class="m3" d="M8,80 L20,68 M132,80 L120,68 M66,90 L68,82 M2,28 L14,33 M138,62 L126,57"/>
  </svg>
  <span class="digits"></span>
  <svg class="blot" viewBox="0 0 20 20" aria-hidden="true">
    <path class="blot-fill" d="M10,2.5 C14.5,2 18,5.5 17.4,10 C17,14.6 13.6,17.6 9.6,17.4 C5.4,17.2 2.4,14 2.7,9.8 C3,5.8 5.8,2.8 10,2.5 Z"/>
    <ellipse class="blot-shine" cx="7.4" cy="7" rx="2" ry="1.2" transform="rotate(-30 7.4 7)"/>
  </svg>`;
for (const el of document.querySelectorAll(".timer")) {
  el.innerHTML = TIMER;
  const t = Number(el.dataset.t ?? pick("t", "7"));
  const total = Number(el.dataset.total ?? 60);
  el.querySelector(".digits").textContent = t;
  el.dataset.mess = t > 10 ? 0 : t > 6 ? 1 : t > 3 ? 2 : 3;
  el.dataset.dry = t / total > 0.5 ? "wet" : t > 10 ? "drying" : "dry";
}

// Rough frames: A is one marker pass of four overshooting strokes; B is a looser pencil overdraw
// outside the sticker border. Static paths, no filters, so nothing repaints per stroke.
const FRAME_A =
  "M1.5,2.2 C30,1.2 68,2.6 98.6,1.6 M98,0.4 C98.8,32 97.9,68 98.7,98.4 M99.4,98 C68,98.9 32,97.8 1.2,98.7 M2.1,99.6 C1.3,66 2.4,34 1.6,0.8";
const FRAME_B =
  "M-0.6,1.4 C34,-0.8 70,1 100.8,-0.2 C100.2,34 101.4,70 100.4,100.9 C66,101.6 30,99.8 -0.9,101.2 C0.4,68 -1.2,32 0.3,-1.2";
for (const el of document.querySelectorAll(".rough")) {
  el.insertAdjacentHTML(
    "afterbegin",
    `<svg class="rf rf-a" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${FRAME_A}"/></svg>` +
      `<svg class="rf rf-b" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${FRAME_B}"/></svg>`,
  );
}
