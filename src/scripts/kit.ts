// Small shared pieces for the charts: sizing, axes, number formats, tooltips.
import * as d3 from "d3";

export const css = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const whole = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });
const plain = new Intl.NumberFormat("en-US");

/** $35,192 for big amounts, $4.50 for small ones. */
export const usd = (v: number) => (Math.abs(v) >= 100 || Number.isInteger(v) ? whole : cents).format(v);
export const num = (v: number) => plain.format(v);

/** Axis ticks: $0 / $500 / $1K / $10K. */
export const usdTick = (v: d3.NumberValue) => {
  const n = Number(v);
  return n >= 1000 ? `$${d3.format("~s")(n).replace("k", "K")}` : `$${n}`;
};

export const dayFmt = d3.utcFormat("%-d %b %Y");
export const shortDay = d3.utcFormat("%-d %b");

export interface Frame {
  svg: d3.Selection<SVGSVGElement, unknown, null, undefined>;
  g: d3.Selection<SVGGElement, unknown, null, undefined>;
  width: number;
  height: number;
  root: HTMLElement;
}

export interface Margin { top: number; right: number; bottom: number; left: number }

/**
 * Draws a chart into `root` at its current width and again whenever that
 * changes. `draw` gets a fresh, empty frame each time.
 */
const watchers = new WeakMap<HTMLElement, ResizeObserver>();

export function responsive(root: HTMLElement, height: (w: number) => number, margin: (w: number) => Margin, draw: (f: Frame) => void) {
  let last = 0;
  const render = () => {
    const w = Math.round(root.clientWidth);
    if (!w || w === last) return;
    last = w;
    root.querySelector("svg")?.remove();
    const m = margin(w);
    const h = height(w);
    const svg = d3.select(root).insert("svg", ":first-child")
      .attr("viewBox", `0 0 ${w} ${h}`)
      .attr("width", w)
      .attr("height", h)
      .attr("role", "img")
      .attr("aria-label", root.dataset.label ?? "");
    const g = svg.append("g").attr("transform", `translate(${m.left},${m.top})`);
    draw({ svg, g, width: w - m.left - m.right, height: h - m.top - m.bottom, root });
  };
  // Drawing the same chart again (new data) replaces its old watcher.
  watchers.get(root)?.disconnect();
  const watcher = new ResizeObserver(render);
  watchers.set(root, watcher);
  watcher.observe(root);
  render();
  return () => { last = 0; render(); };
}

/** Hairline gridlines and quiet tick labels for a value axis on the left. */
export function yAxis(g: Frame["g"], y: d3.ScaleLinear<number, number>, width: number, ticks = 4, fmt = usdTick) {
  const axis = g.append("g").call(d3.axisLeft(y).ticks(ticks).tickSize(-width).tickPadding(8).tickFormat(fmt));
  axis.select(".domain").remove();
  axis.selectAll(".tick line").attr("stroke", css("--grid"));
  return axis;
}

export function xAxis(g: Frame["g"], axis: d3.Axis<any>, height: number) {
  const a = g.append("g").attr("transform", `translate(0,${height})`).call(axis.tickSizeOuter(0).tickPadding(8));
  a.select(".domain").attr("stroke", css("--axis"));
  a.selectAll(".tick line").remove();
  return a;
}

/** A bar with a rounded data end and a square base (4px corners). */
export function barPath(x: number, y: number, w: number, h: number, dir: "up" | "down" | "right") {
  const r = Math.max(0, Math.min(4, w / 2, h));
  if (h <= 0 || w <= 0) return "";
  if (dir === "up") {
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  if (dir === "down") {
    return `M${x},${y}V${y + h - r}Q${x},${y + h} ${x + r},${y + h}H${x + w - r}Q${x + w},${y + h} ${x + w},${y + h - r}V${y}Z`;
  }
  // right: base on the left edge, x..x+w is the length, y..y+h the thickness
  const rr = Math.max(0, Math.min(4, h / 2, w));
  return `M${x},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h - rr}Q${x + w},${y + h} ${x + w - rr},${y + h}H${x}Z`;
}

/** One tooltip per chart, placed next to the pointer and kept inside the chart. */
export function tooltip(root: HTMLElement) {
  d3.select(root).selectAll(":scope > .tip").remove();
  const tip = d3.select(root).append("div").attr("class", "tip").attr("role", "status").style("display", "none");
  return {
    show(html: string, px: number, py: number) {
      tip.html(html).style("display", "block");
      const node = tip.node()!;
      const w = node.offsetWidth;
      const h = node.offsetHeight;
      const max = root.clientWidth;
      let left = px + 14;
      if (left + w > max) left = px - w - 14;
      if (left < 0) left = Math.max(0, Math.min(max - w, px - w / 2));
      const top = Math.max(0, py - h - 12);
      tip.style("left", `${left}px`).style("top", `${top}px`);
    },
    hide() { tip.style("display", "none"); },
  };
}

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A tooltip row: colour key, name, value. */
export const tipRow = (color: string, name: string, value: string) =>
  `<div class="row"><i style="background:${color}"></i><span>${esc(name)}</span><span>${value}</span></div>`;
