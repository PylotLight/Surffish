import assert from "node:assert/strict";
import test from "node:test";
import {
  arrowMiniOmnibox,
  emptyMiniOmnibox,
  miniOmniboxView,
  removeMiniOmniboxRow,
  type MiniOmniboxSources,
} from "./mini-window-omnibox.ts";

const history = [
  { id: "h1", title: "History one", url: "https://one.test/", visitedAt: 2 },
  { id: "h2", title: "History two", url: "https://two.test/", visitedAt: 1 },
];
const sources: MiniOmniboxSources = {
  tabs: [],
  bookmarks: [{ title: "Bookmark test", url: "https://bookmark.test/" }],
  history,
  engines: [],
};

test("removes a History row from the mini omnibox sources", () => {
  const model = emptyMiniOmnibox("test");
  assert.equal(miniOmniboxView(model, sources).rows[0]?.source, "Bookmark");
  assert.equal(miniOmniboxView(model, sources).rows[1]?.source, "History");

  const removal = removeMiniOmniboxRow(model, sources, 1);
  assert.ok(removal);
  assert.equal(removal.url, "https://one.test/");
  assert.deepEqual(removal.model, model);
  assert.deepEqual(
    removal.sources.history.map((entry) => entry.id),
    ["h2"],
  );
  assert.equal(
    miniOmniboxView(model, removal.sources).rows.some(
      (row) => row.url === "https://one.test/",
    ),
    false,
  );
});

test("does not remove a row that is not from History", () => {
  assert.equal(
    removeMiniOmniboxRow(emptyMiniOmnibox("test"), sources, 0),
    null,
  );
  assert.equal(
    removeMiniOmniboxRow(emptyMiniOmnibox("test"), sources, 99),
    null,
  );
});

test("removing the previewed row puts the typed text back", () => {
  const first = arrowMiniOmnibox(emptyMiniOmnibox("test"), sources, "down");
  const previewed = arrowMiniOmnibox(
    { text: first.text, preview: first.preview },
    sources,
    "down",
  );
  assert.equal(previewed.preview?.index, 1);
  assert.equal(previewed.text, "https://one.test/");
  const removal = removeMiniOmniboxRow(previewed, sources, 1);
  assert.ok(removal);
  assert.deepEqual(removal.model, { text: "test", preview: null });
});

test("removing an earlier row keeps the preview on the same page", () => {
  const historyOnly: MiniOmniboxSources = {
    tabs: [],
    bookmarks: [],
    history: [
      {
        id: "h1",
        title: "History alpha",
        url: "https://alpha.test/",
        visitedAt: 2,
      },
      {
        id: "h2",
        title: "History beta",
        url: "https://beta.test/",
        visitedAt: 1,
      },
    ],
    engines: [],
  };
  const first = arrowMiniOmnibox(
    emptyMiniOmnibox("history"),
    historyOnly,
    "down",
  );
  const previewed = arrowMiniOmnibox(
    { text: first.text, preview: first.preview },
    historyOnly,
    "down",
  );
  assert.equal(previewed.preview?.index, 1);
  assert.equal(previewed.text, "https://beta.test/");
  const removal = removeMiniOmniboxRow(previewed, historyOnly, 0);
  assert.ok(removal);
  assert.deepEqual(removal.model, {
    text: previewed.text,
    preview: { typed: "history", index: 0 },
  });
});
