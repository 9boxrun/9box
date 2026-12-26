// Anyone can launch a coin under any name. Coins named with a slur or in praise of hate stay out of
// the nine picks and out of duels, because those are shown and shared under this site's own name.
const PARTS = /nigg|faggot|chink|gook|kike|tranny|retard|wetback|raghead|towelhead|hitler|holocaust|heilh/;
const WORDS = new Set(["fag", "fags", "nazi", "nazis", "spic", "spics", "paki", "pakis", "kkk", "rape", "rapist", "pedo", "nig", "nigs"]);
const LOOKALIKE = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s", "!": "i" };

export function rude(...names) {
  return names.some((n) => {
    const plain = String(n || "").normalize("NFKD").toLowerCase().replace(/[013457@$!]/g, (c) => LOOKALIKE[c]);
    return PARTS.test(plain.replace(/[^a-z]/g, "")) || plain.split(/[^a-z]+/).some((w) => WORDS.has(w));
  });
}
