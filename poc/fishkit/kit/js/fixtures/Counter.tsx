/** @jsx h */
/** @jsxFrag Fragment */

type VNode = {
  type: string;
  props: Record<string, unknown>;
  children: VNode[];
};
type Action =
  | { type: "increment" }
  | { type: "decrement" }
  | { type: "select"; key: string };

declare const native: { emit(json: string): void };

function h(
  type: string,
  props: Record<string, unknown> | null,
  ...children: VNode[]
): VNode {
  return { type, props: props ?? {}, children };
}
const Fragment = "fragment";

function Counter() {
  let count = 0;
  let selected = "tide";
  const tabs: { key: string; title: string }[] = [
    { key: "tide", title: "Tide" },
    { key: "reef", title: "Reef" },
  ];

  function dispatch(action: Action): VNode {
    if (action.type === "increment") count += 1;
    if (action.type === "decrement") count -= 1;
    if (action.type === "select") selected = action.key;
    native.emit(JSON.stringify({ type: "action", action }));
    return render();
  }

  function render(): VNode {
    return h(
      "view",
      null,
      h("label", null, `count:${count}`),
      h("button", { action: "increment" }, "+"),
      h("button", { action: "decrement" }, "−"),
      ...tabs.map((tab) =>
        h("tab", { key: tab.key, selected: tab.key === selected }, tab.title),
      ),
    );
  }

  function snapshot() {
    return { count, selected, tabs: tabs.map((tab) => tab.key) };
  }

  function burn(): void {
    let total = 0;
    for (let index = 0; index < 500000; index++) total += index % 7;
    if (total < 0) native.emit("impossible");
  }

  return { render, dispatch, snapshot, burn };
}

globalThis.FishCounter = Counter();
