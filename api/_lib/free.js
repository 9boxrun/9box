// Free replies: a few per wallet, and a daily cap for everyone together, because the site pays for them.
import { FREE_MAX_MICRO, FREE_PER_WALLET, freePerDay } from "./config.js";
import { store } from "./store.js";

const dayKey = () => `day:${new Date().toISOString().slice(0, 10)}`;

// Takes one free reply for this wallet, or returns null. `back` undoes it when Claude never answered.
export async function takeFree(address, hold) {
  const cap = freePerDay();
  if (!cap || hold > FREE_MAX_MICRO) return null;
  // The wallet's own count goes first, so a wallet that has none left can't use up the day.
  if (!(await store().takeFree(address, FREE_PER_WALLET))) return null;
  const day = dayKey();
  if (!(await store().takeFree(day, cap))) {
    await store().giveFree(address);
    return null;
  }
  return { back: () => Promise.all([store().giveFree(address), store().giveFree(day)]) };
}

// How many this wallet could still use now.
export async function freeLeft(address) {
  const cap = freePerDay();
  if (!cap) return 0;
  const [mine, today] = await Promise.all([store().freeUsed(address), store().freeUsed(dayKey())]);
  return Math.max(0, Math.min(FREE_PER_WALLET - mine, cap - today));
}
