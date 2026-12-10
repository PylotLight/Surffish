import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFavouriteQuickLinks,
  buildFrequentSites,
  customPinnedSite,
  isMapsQuickLinkUrl,
  quickLinkTargetUrl,
  toQuickLinkSite,
} from "./quick-links.ts";
import type { BrowsingHistoryEntry } from "./types";

function visit(
  id: string,
  url: string,
  title: string,
  visitedAt: number,
): BrowsingHistoryEntry {
  return { id, url, title, visitedAt };
}

test("a favourite tile opens the host root, not the deep page it was pinned from", () => {
  assert.deepEqual(
    toQuickLinkSite({
      title: "Some video - YouTube",
      url: "https://www.youtube.com/watch?v=abc#t=3",
    }),
    {
      title: "youtube.com",
      url: "https://www.youtube.com/",
      origin: "https://www.youtube.com",
    },
  );
  assert.equal(
    quickLinkTargetUrl("https://github.com/PylotLight/Surffish/issues?q=x"),
    "https://github.com/",
  );
});

test("a favourite pinned at a site root keeps its title", () => {
  assert.deepEqual(
    toQuickLinkSite({ title: "GitHub", url: "https://github.com/" }),
    {
      title: "GitHub",
      url: "https://github.com/",
      origin: "https://github.com",
    },
  );
});

test("maps favourites keep their exact page and title", () => {
  const place =
    "https://www.google.com/maps/place/Cafe/@-37.8,144.9,17z/data=!3m1";
  assert.equal(isMapsQuickLinkUrl(place), true);
  assert.equal(quickLinkTargetUrl(place), place);
  assert.deepEqual(toQuickLinkSite({ title: "Cafe", url: place }), {
    title: "Cafe",
    url: place,
    origin: "https://www.google.com",
  });
  assert.equal(isMapsQuickLinkUrl("https://maps.google.com/?q=cafe"), true);
  assert.equal(
    isMapsQuickLinkUrl("https://www.google.co.uk/maps/search/pizza"),
    true,
  );
  assert.equal(isMapsQuickLinkUrl("https://maps.apple.com/?q=cafe"), true);
  assert.equal(
    isMapsQuickLinkUrl("https://www.google.com/search?q=cafe"),
    false,
  );
  assert.equal(
    isMapsQuickLinkUrl("https://google.com.evil.com/maps/place/Cafe"),
    false,
  );
});

test("favourite tiles de-duplicate hosts but keep distinct maps pages", () => {
  const sites = buildFavouriteQuickLinks([
    { title: "One", url: "https://www.youtube.com/watch?v=1" },
    { title: "Two", url: "https://www.youtube.com/feed/subscriptions" },
    {
      title: "Cafe",
      url: "https://www.google.com/maps/place/Cafe",
    },
    {
      title: "Park",
      url: "https://www.google.com/maps/place/Park",
    },
  ]);
  assert.deepEqual(
    sites.map((site) => site.url),
    [
      "https://www.youtube.com/",
      "https://www.google.com/maps/place/Cafe",
      "https://www.google.com/maps/place/Park",
    ],
  );
});

test("most visited groups by host and is labelled by host, not the last page title", () => {
  const sites = buildFrequentSites(
    [
      visit("1", "https://www.youtube.com/watch?v=1", "First video", 10),
      visit("2", "https://www.youtube.com/watch?v=2", "Second video", 20),
      visit("3", "https://github.com/a/b", "Repo", 15),
    ],
    [],
  );
  assert.deepEqual(sites, [
    {
      title: "youtube.com",
      url: "https://www.youtube.com",
      origin: "https://www.youtube.com",
    },
    {
      title: "github.com",
      url: "https://github.com",
      origin: "https://github.com",
    },
  ]);
});

test("most visited collapses maps places into one Maps tile and drops pinned hosts", () => {
  const sites = buildFrequentSites(
    [
      visit("1", "https://www.google.com/maps/place/Cafe", "Cafe", 30),
      visit("2", "https://www.google.com/maps/dir/Home/Work", "Directions", 20),
      visit("3", "https://github.com/a/b", "Repo", 40),
    ],
    [{ title: "GitHub", url: "https://github.com/" }],
  );
  assert.deepEqual(sites, [
    {
      title: "Google Maps",
      url: "https://www.google.com/maps",
      origin: "https://www.google.com",
    },
  ]);
});

test("a typed custom pin gets a scheme and collapses to the host root", () => {
  assert.deepEqual(customPinnedSite("github.com/PylotLight/Surffish"), {
    title: "github.com",
    url: "https://github.com/",
  });
  assert.deepEqual(
    customPinnedSite("https://www.youtube.com/watch?v=abc", "Videos"),
    { title: "Videos", url: "https://www.youtube.com/" },
  );
  assert.deepEqual(customPinnedSite("localhost:3000/app/dashboard"), {
    title: "localhost",
    url: "http://localhost:3000/",
  });
});

test("a typed maps pin keeps its page (and is labelled by the maps service)", () => {
  const place = "https://www.google.com/maps/place/Cafe/@-37.8,144.9,17z";
  assert.deepEqual(customPinnedSite(place), {
    title: "Google Maps",
    url: place,
  });
  assert.deepEqual(customPinnedSite("maps.google.com/"), {
    title: "Google Maps",
    url: "https://maps.google.com/",
  });
});

test("unusable custom pin input is rejected", () => {
  for (const input of [
    "",
    "   ",
    "GitHub",
    "two words.com",
    "ftp://example.com/",
    "https://user:pass@example.com/",
  ]) {
    assert.equal(customPinnedSite(input), null, input);
  }
});
