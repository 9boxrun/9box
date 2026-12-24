// The site's outside links, in one place. An empty one shows its icon without a destination.
import { BUY, COIN } from "../shared/coin.js";
import { h } from "./util.js";

const LINKS = {
  x: "https://x.com/9boxrun",
  github: "https://github.com/9boxrun/9box",
  coin: BUY || (COIN && `/app#coin=${COIN}`), // until the coin is set the button opens the $9BOX section of the docs
};

for (const a of document.querySelectorAll("a[data-link]")) {
  const key = a.dataset.link;
  const url = LINKS[key];
  if (url) {
    a.href = url;
    if (url.startsWith("https:")) Object.assign(a, { target: "_blank", rel: "noopener" });
  } else if (key === "coin") a.href = "/docs#9box";
  else {
    a.removeAttribute("href");
    a.setAttribute("aria-disabled", "true");
  }
}

// The coin's address with a copy button, and the buy link.
for (const box of COIN ? document.querySelectorAll("[data-ca]") : []) {
  const said = h("span.ca9-ok", { role: "status", text: "Copy" });
  const code = h("code", {}, COIN.slice(0, 6), h("span.ca9-mid", { text: COIN.slice(6, -4) }), h("i", { text: "..." }), COIN.slice(-4));
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(COIN);
      said.textContent = "Copied";
    } catch {
      getSelection().selectAllChildren(code);
      said.textContent = "Selected";
    }
    setTimeout(() => (said.textContent = "Copy"), 2000);
  };
  box.replaceChildren(
    h("button.ca9-copy", { type: "button", "aria-label": `Copy the $9BOX contract address ${COIN}`, onclick: copy }, h("b", { text: "$9BOX" }), code, said),
    h("a.ca9-buy", { href: BUY || `/app#coin=${COIN}`, text: "Buy $9BOX", ...(BUY && { target: "_blank", rel: "noopener" }) }),
  );
  box.hidden = false;
}
