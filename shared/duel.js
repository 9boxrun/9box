// Duels: nine coins against nine others for 24 hours. Used by the app, the API and the tests.
export const SIDE = 9; // coins on each side
export const LENGTH = 86_400; // seconds
export const RULES_NAME = "The Rules";

// The post on X that results made here quote. An empty one posts the duel's own card instead.
export const QUOTE = "";

// Nobody types a name here, so there is nothing to moderate: a nine is called after its id.
const HUES = ["Amber", "Azure", "Bright", "Bronze", "Calm", "Clever", "Cobalt", "Copper", "Coral", "Cosmic", "Crisp", "Crystal", "Dawn", "Deep", "Drifting", "Dusky", "Early", "Electric", "Frosted", "Gentle", "Gilded", "Glass", "Golden", "Hidden", "Humming", "Indigo", "Ivory", "Jade", "Kindled", "Late", "Lilac", "Little", "Lucky", "Lunar", "Magnetic", "Marble", "Mellow", "Midnight", "Misty", "Neon", "Northern", "Opal", "Paper", "Patient", "Pearl", "Polar", "Quiet", "Rapid", "Rolling", "Rosy", "Royal", "Sapphire", "Silver", "Sleepy", "Snowy", "Solar", "Steady", "Stellar", "Sunlit", "Velvet", "Violet", "Wandering", "Winter", "Woven"];
const THINGS = ["Anchor", "Arcade", "Atlas", "Badger", "Beacon", "Bell", "Bridge", "Button", "Canyon", "Carousel", "Castle", "Cloud", "Comet", "Compass", "Cube", "Dial", "Domino", "Falcon", "Fern", "Ferry", "Forge", "Fox", "Garden", "Glacier", "Harbor", "Heron", "Kite", "Ladder", "Lamp", "Lantern", "Lark", "Lighthouse", "Lynx", "Maple", "Marble", "Meadow", "Meteor", "Mitten", "Mosaic", "Nebula", "Oasis", "Orbit", "Otter", "Owl", "Parade", "Pebble", "Pilot", "Pixel", "Planet", "Prism", "Puzzle", "Quartz", "Radio", "Raven", "River", "Rocket", "Sail", "Signal", "Sled", "Sparrow", "Summit", "Tram", "Tundra", "Whale"];

export const isId = (v) => typeof v === "string" && /^[0-9a-f]{12}$/.test(v);
export const nameOf = (id) => (isId(id) ? `${HUES[parseInt(id.slice(0, 4), 16) % HUES.length]} ${THINGS[parseInt(id.slice(4, 8), 16) % THINGS.length]}` : RULES_NAME);

// The average change of a side, every coin counting the same. 0.05 is up 5%.
export const score = (coins) => coins.reduce((a, c) => a + c.change, 0) / coins.length;

// +3.1%, -0.4%, 0.0%: one decimal, the same everywhere a score is shown.
export function points(x) {
  const v = Math.round(x * 1000) / 10;
  return `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v).toFixed(1)}%`;
}
// Who is ahead at the precision people see: "a", "b" or null for a draw.
export function ahead(a, b) {
  const [x, y] = [Math.round(a * 1000), Math.round(b * 1000)];
  return x === y ? null : x > y ? "a" : "b";
}

export const linkOf = (id, site = "https://9box.run") => `${site}/d/${id}`;

// What the X button writes. The visitor can change every word before posting.
export function words(d) {
  const [me, you] = [nameOf(d.id), nameOf(d.vs)];
  if (d.now <= d.at + 120) return `My nine coins against ${d.vs ? you : "the nine 9box.run's rules picked"}, for 24 hours. No money, only the score.\n\nQuote this with your nine.`;
  const lead = ahead(d.score.a, d.score.b);
  const sum = `${me} ${points(d.score.a)}, ${you} ${points(d.score.b)}`;
  if (d.final) return `Final after 24 hours: ${sum}. ${lead === "a" ? "My nine won." : lead === "b" ? "My nine lost." : "A draw."}\n\nQuote this with a better nine.`;
  return `${sum}. ${Math.max(1, Math.round((d.ends - d.now) / 3600))}h to go.\n\nQuote this with your nine.`;
}

// The address that opens X with the post written. With QUOTE set it is a quote of that post.
export function postUrl(d, site) {
  const link = linkOf(d.id, site);
  const text = QUOTE ? `${words(d)}\n\n${link}` : words(d);
  const url = QUOTE ? `https://x.com/9boxrun/status/${QUOTE}` : link;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}
