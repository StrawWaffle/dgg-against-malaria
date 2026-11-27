import * as d3 from "d3";
import {
  DAY, donations as saved, fromApi, launch, liveTotals, sortOldestFirst, totals as savedTotals,
  type ApiDonation, type ApiSummary, type Donation, type Team, type Totals, type Vote,
} from "../lib/data";
import {
  barPath, css, dayFmt, esc, num, responsive, shortDay, tipRow, tooltip, usd, usdTick, xAxis, yAxis,
} from "./kit";

const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
const emote = (name: string) => `${base}emotes/${name}.png`;
const inLaunch = (d: Donation) => d.day >= launch.from && d.day <= launch.to;
const byDay = (xs: Donation[]) => d3.rollup(xs, (v) => v, (d) => +d.day);

/* ------------------------------------------------------------------ */
/* The money: running total on top, what came in each day or month below. */

type Span = "launch" | "all";
let span: Span = "launch";

function moneyCharts(donations: Donation[]) {
  const totalRoot = document.getElementById("chart-total");
  const barsRoot = document.getElementById("chart-bars");
  if (!totalRoot || !barsRoot) return;

  // Running total, one point per day that had donations.
  const days = [...byDay(donations)].map(([t, v]) => ({ day: new Date(t), list: v, usd: d3.sum(v, (d) => d.usd) }));
  let running = 0;
  const points = days.map((d) => ({ ...d, total: (running += d.usd) }));

  const months = d3.rollups(donations, (v) => ({ usd: d3.sum(v, (d) => d.usd), list: v }), (d) => +d3.utcMonth.floor(d.day))
    .map(([t, v]) => ({ start: new Date(t), ...v }));

  const tip1 = tooltip(totalRoot);
  const tip2 = tooltip(barsRoot);

  const redrawTotal = responsive(totalRoot, (w) => (w < 560 ? 260 : 320), (w) => ({ top: 24, right: w < 560 ? 64 : 84, bottom: 30, left: 52 }), (f) => {
    const pts = span === "launch" ? points.filter((p) => p.day <= launch.to) : points;
    const from = span === "launch" ? launch.from : d3.utcMonth.floor(pts[0]!.day);
    const to = span === "launch" ? launch.to : pts[pts.length - 1]!.day;
    const x = d3.scaleUtc([from, to], [0, f.width]);
    const y = d3.scaleLinear([0, d3.max(pts, (p) => p.total)!], [f.height, 0]).nice();
    yAxis(f.g, y, f.width);
    const ticks = span === "launch" ? d3.utcWeek.every(1) : d3.utcYear.every(1);
    xAxis(f.g, d3.axisBottom(x).ticks(ticks).tickFormat((d) => (span === "launch" ? shortDay(d as Date) : d3.utcFormat("%Y")(d as Date))), f.height);

    // Step line: the total jumps on the day money arrives, then holds.
    const stepped = [{ day: from, total: 0 }, ...pts];
    const line = d3.line<{ day: Date; total: number }>().x((p) => x(p.day)).y((p) => y(p.total)).curve(d3.curveStepAfter);
    const area = d3.area<{ day: Date; total: number }>().x((p) => x(p.day)).y0(f.height).y1((p) => y(p.total)).curve(d3.curveStepAfter);
    const ext = [...stepped, { day: to, total: pts[pts.length - 1]!.total }];
    f.g.append("path").attr("d", area(ext)).attr("fill", css("--money")).attr("opacity", 0.1);
    f.g.append("path").attr("d", line(ext)).attr("fill", "none").attr("stroke", css("--money")).attr("stroke-width", 2).attr("stroke-linejoin", "round");

    // End label: the total so far.
    const last = ext[ext.length - 1]!;
    f.g.append("circle").attr("class", "ring").attr("cx", x(last.day)).attr("cy", y(last.total)).attr("r", 4).attr("fill", css("--money"));
    f.g.append("text").attr("class", "label big").attr("x", x(last.day) + 8).attr("y", y(last.total) + 5).text(usdTick(Math.round(last.total / 100) * 100).replace("$", "$"));

    // Call out the biggest day.
    const top = d3.greatest(pts, (p) => p.usd)!;
    const tx = x(top.day);
    const ty = y(top.total);
    f.g.append("text").attr("class", "label").attr("x", tx + 10).attr("y", ty + 20)
      .text(`${usd(top.usd)} on ${shortDay(top.day)} alone`);

    // Hover: the nearest day with donations.
    const hover = f.g.append("line").attr("class", "hover-line").attr("y1", 0).attr("y2", f.height).style("display", "none");
    const dot = f.g.append("circle").attr("class", "ring").attr("r", 4).attr("fill", css("--money")).style("display", "none");
    const find = d3.bisector((p: (typeof pts)[number]) => +p.day).center;
    f.g.append("rect").attr("width", f.width).attr("height", f.height).attr("fill", "transparent")
      .on("pointermove", (ev: PointerEvent) => {
        const [mx] = d3.pointer(ev);
        const p = pts[find(pts, +x.invert(mx))]!;
        hover.attr("x1", x(p.day)).attr("x2", x(p.day)).style("display", null);
        dot.attr("cx", x(p.day)).attr("cy", y(p.total)).style("display", null);
        const biggest = d3.greatest(p.list, (d) => d.usd)!;
        tip1.show(
          `<b>${dayFmt(p.day)}</b>${tipRow(css("--money"), "That day", usd(p.usd))}${tipRow("transparent", "Total so far", usd(p.total))}` +
          `<div class="row"><span>${num(p.list.length)} donation${p.list.length === 1 ? "" : "s"}, biggest ${usd(biggest.usd)} from ${esc(biggest.sponsor)}</span></div>`,
          x(p.day) + 52, y(p.total) + 24,
        );
      })
      .on("pointerleave", () => { hover.style("display", "none"); dot.style("display", "none"); tip1.hide(); });
  });

  const redrawBars = responsive(barsRoot, (w) => (w < 560 ? 170 : 200), (w) => ({ top: 20, right: w < 560 ? 64 : 84, bottom: 30, left: 52 }), (f) => {
    const launchMode = span === "launch";
    const bars = launchMode
      ? days.filter((d) => inLaunch(d.list[0]!)).map((d) => ({ start: d.day, end: new Date(+d.day + DAY), usd: d.usd, list: d.list }))
      : months.map((m) => ({ start: m.start, end: d3.utcMonth.offset(m.start, 1), usd: m.usd, list: m.list }));
    const from = launchMode ? launch.from : d3.utcMonth.floor(days[0]!.day);
    const to = launchMode ? new Date(+launch.to + DAY) : d3.utcMonth.offset(d3.utcMonth.floor(days[days.length - 1]!.day), 1);
    const x = d3.scaleUtc([from, to], [0, f.width]);
    const y = d3.scaleLinear([0, d3.max(bars, (b) => b.usd)!], [f.height, 0]).nice();
    yAxis(f.g, y, f.width, 3);
    const ticks = launchMode ? d3.utcWeek.every(1) : d3.utcYear.every(1);
    xAxis(f.g, d3.axisBottom(x).ticks(ticks).tickFormat((d) => (launchMode ? shortDay(d as Date) : d3.utcFormat("%Y")(d as Date))), f.height);

    const bw = (b: (typeof bars)[number]) => Math.max(1, Math.min(24, x(b.end) - x(b.start) - 2));
    f.g.append("g").selectAll("path").data(bars).join("path")
      .attr("d", (b) => barPath(x(b.start) + (x(b.end) - x(b.start) - bw(b)) / 2, y(b.usd), bw(b), f.height - y(b.usd), "up"))
      .attr("fill", css("--money"));

    // Hit areas the full height and width of each slot, so thin bars are easy to hover.
    f.g.append("g").selectAll("rect").data(bars).join("rect")
      .attr("x", (b) => x(b.start)).attr("width", (b) => Math.max(4, x(b.end) - x(b.start))).attr("y", 0).attr("height", f.height)
      .attr("fill", "transparent")
      .on("pointerenter pointermove", (ev: PointerEvent, b) => {
        const label = launchMode ? dayFmt(b.start) : d3.utcFormat("%B %Y")(b.start);
        tip2.show(`<b>${label}</b>${tipRow(css("--money"), `${num(b.list.length)} donation${b.list.length === 1 ? "" : "s"}`, usd(b.usd))}`,
          x(b.start) + 52, y(b.usd) + 20);
      })
      .on("pointerleave", () => tip2.hide());
  });

  document.querySelectorAll<HTMLButtonElement>("[data-span]").forEach((btn) => {
    btn.onclick = () => {
      span = btn.dataset.span as Span;
      document.querySelectorAll<HTMLButtonElement>("[data-span]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      document.getElementById("bars-title")!.textContent = span === "launch" ? "Each day" : "Each month";
      redrawTotal();
      redrawBars();
    };
  });
}

/* ------------------------------------------------------------------ */
/* Yee vs Pepe: each side's running total, emote at the end of its line. */

function raceChart(donations: Donation[]) {
  const root = document.getElementById("chart-race");
  if (!root) return;
  const tip = tooltip(root);
  const teams: { key: Team; name: string; color: string }[] = [
    { key: "yee", name: "YEE", color: css("--yee") },
    { key: "pepe", name: "PEPE", color: css("--pepe") },
  ];
  const sided = donations.filter((d) => d.team && inLaunch(d));
  const dayList = [...new Set(sided.map((d) => +d.day))].sort((a, b) => a - b);
  const series = teams.map((t) => {
    let total = 0;
    const per = byDay(sided.filter((d) => d.team === t.key));
    return { ...t, points: [{ day: launch.from, total: 0 }, ...dayList.map((day) => ({ day: new Date(day), total: (total += d3.sum(per.get(day) ?? [], (d) => d.usd)) }))] };
  });

  responsive(root, (w) => (w < 560 ? 260 : 320), (w) => ({ top: 24, right: w < 560 ? 92 : 112, bottom: 30, left: 52 }), (f) => {
    const x = d3.scaleUtc([launch.from, launch.to], [0, f.width]);
    const y = d3.scaleLinear([0, d3.max(series, (s) => s.points[s.points.length - 1]!.total)!], [f.height, 0]).nice();
    yAxis(f.g, y, f.width);
    xAxis(f.g, d3.axisBottom(x).ticks(d3.utcWeek.every(1)).tickFormat((d) => shortDay(d as Date)), f.height);
    const line = d3.line<{ day: Date; total: number }>().x((p) => x(p.day)).y((p) => y(p.total)).curve(d3.curveStepAfter);

    const ends = series.map((s) => {
      const pts = [...s.points, { day: launch.to, total: s.points[s.points.length - 1]!.total }];
      f.g.append("path").attr("d", line(pts)).attr("fill", "none").attr("stroke", s.color).attr("stroke-width", 2).attr("stroke-linejoin", "round");
      return { s, total: pts[pts.length - 1]!.total, cy: y(pts[pts.length - 1]!.total) };
    });
    // Keep the two end labels apart; leader lines if they had to move.
    ends.sort((a, b) => a.cy - b.cy);
    const gap = 34;
    if (ends[1]!.cy - ends[0]!.cy < gap) {
      const mid = (ends[0]!.cy + ends[1]!.cy) / 2;
      ends[0]!.cy = mid - gap / 2;
      ends[1]!.cy = mid + gap / 2;
    }
    for (const e of ends) {
      const ex = f.width;
      const ey = y(e.total);
      f.g.append("circle").attr("class", "ring").attr("cx", ex).attr("cy", ey).attr("r", 4).attr("fill", e.s.color);
      if (Math.abs(e.cy - ey) > 2) f.g.append("line").attr("class", "leader").attr("x1", ex + 5).attr("x2", ex + 10).attr("y1", ey).attr("y2", e.cy);
      f.g.append("image").attr("href", emote(e.s.name)).attr("x", ex + 12).attr("y", e.cy - 14).attr("width", 28).attr("height", 28);
      f.g.append("text").attr("class", "label big").attr("x", ex + 44).attr("y", e.cy - 1).text(e.s.name);
      f.g.append("text").attr("class", "label dim").attr("x", ex + 44).attr("y", e.cy + 14).text(usd(e.total));
    }

    const hover = f.g.append("line").attr("class", "hover-line").attr("y1", 0).attr("y2", f.height).style("display", "none");
    const dots = series.map((s) => f.g.append("circle").attr("class", "ring").attr("r", 4).attr("fill", s.color).style("display", "none"));
    const find = d3.bisector((p: { day: Date }) => +p.day).center;
    f.g.append("rect").attr("width", f.width).attr("height", f.height).attr("fill", "transparent")
      .on("pointermove", (ev: PointerEvent) => {
        const [mx] = d3.pointer(ev);
        const i = find(series[0]!.points, +x.invert(mx));
        const day = series[0]!.points[i]!.day;
        hover.attr("x1", x(day)).attr("x2", x(day)).style("display", null);
        series.forEach((s, k) => dots[k]!.attr("cx", x(day)).attr("cy", y(s.points[i]!.total)).style("display", null));
        const rows = [...series].sort((a, b) => b.points[i]!.total - a.points[i]!.total)
          .map((s) => tipRow(s.color, s.name, usd(s.points[i]!.total))).join("");
        tip.show(`<b>By ${dayFmt(day)}</b>${rows}`, x(day) + 52, y(d3.max(series, (s) => s.points[i]!.total)!) + 24);
      })
      .on("pointerleave", () => { hover.style("display", "none"); dots.forEach((d) => d.style("display", "none")); tip.hide(); });
  });
}

/* ------------------------------------------------------------------ */
/* Skip or continue: money asking to skip the movie above the line, to keep it going below. */

function voteChart(donations: Donation[]) {
  const root = document.getElementById("chart-vote");
  if (!root) return;
  const tip = tooltip(root);
  const voted = donations.filter((d) => d.vote && inLaunch(d));
  const days = d3.utcDays(launch.from, new Date(+launch.to + DAY)).map((day) => {
    const list = voted.filter((d) => +d.day === +day);
    const pick = (v: Vote) => list.filter((d) => d.vote === v);
    return { day, skip: d3.sum(pick("skip"), (d) => d.usd), cont: d3.sum(pick("continue"), (d) => d.usd), list };
  });

  responsive(root, (w) => (w < 560 ? 220 : 260), () => ({ top: 16, right: 16, bottom: 30, left: 52 }), (f) => {
    const x = d3.scaleUtc([launch.from, new Date(+launch.to + DAY)], [0, f.width]);
    const up = d3.max(days, (d) => d.skip)!;
    const down = Math.max(d3.max(days, (d) => d.cont)!, up * 0.25);
    const y = d3.scaleLinear([-down, up], [f.height, 0]).nice();
    yAxis(f.g, y, f.width, 4, (v) => usdTick(Math.abs(Number(v))));
    f.g.append("line").attr("class", "baseline").attr("x1", 0).attr("x2", f.width).attr("y1", y(0)).attr("y2", y(0));
    xAxis(f.g, d3.axisBottom(x).ticks(d3.utcWeek.every(1)).tickFormat((d) => shortDay(d as Date)), f.height);
    const slot = x(new Date(+launch.from + DAY)) - x(launch.from);
    const bw = Math.max(2, Math.min(24, slot - 2));
    const off = (slot - bw) / 2;
    f.g.append("g").selectAll("path").data(days).join("path")
      .attr("d", (d) => barPath(x(d.day) + off, y(d.skip), bw, y(0) - y(d.skip) - 1, "up")).attr("fill", css("--skip"));
    f.g.append("g").selectAll("path").data(days).join("path")
      .attr("d", (d) => barPath(x(d.day) + off, y(0) + 1, bw, y(-d.cont) - y(0) - 1, "down")).attr("fill", css("--continue"));
    f.g.append("text").attr("class", "label dim").attr("x", f.width).attr("y", 12).attr("text-anchor", "end").text("Skip ↑");
    f.g.append("text").attr("class", "label dim").attr("x", f.width).attr("y", f.height - 6).attr("text-anchor", "end").text("Continue ↓");

    f.g.append("g").selectAll("rect").data(days).join("rect")
      .attr("x", (d) => x(d.day)).attr("width", slot).attr("y", 0).attr("height", f.height).attr("fill", "transparent")
      .on("pointerenter pointermove", (ev: PointerEvent, d) => {
        if (!d.list.length) return tip.hide();
        const loudest = d3.greatest(d.list, (v) => v.usd)!;
        tip.show(`<b>${dayFmt(d.day)}</b>${tipRow(css("--skip"), "Skip", usd(d.skip))}${tipRow(css("--continue"), "Continue", usd(d.cont))}` +
          `<q>${esc(loudest.message.slice(0, 120))}</q>`, x(d.day) + 52, y(d.skip) + 10);
      })
      .on("pointerleave", () => tip.hide());
  });
}

/* ------------------------------------------------------------------ */
/* Who gave: donation sizes, and the biggest donors. */

const BINS = [
  { lo: 0, hi: 5, name: "Under $5", tick: "<$5" },
  { lo: 5, hi: 10, name: "$5 to $10", tick: "$5+" },
  { lo: 10, hi: 25, name: "$10 to $25", tick: "$10+" },
  { lo: 25, hi: 50, name: "$25 to $50", tick: "$25+" },
  { lo: 50, hi: 100, name: "$50 to $100", tick: "$50+" },
  { lo: 100, hi: 500, name: "$100 to $500", tick: "$100+" },
  { lo: 500, hi: Infinity, name: "$500 or more", tick: "$500+" },
];

function sizeCharts(donations: Donation[]) {
  const binned = BINS.map((b) => {
    const list = donations.filter((d) => d.usd >= b.lo && d.usd < b.hi);
    return { ...b, count: list.length, usd: d3.sum(list, (d) => d.usd) };
  });
  const draw = (id: string, value: (b: (typeof binned)[number]) => number, fmt: (v: number) => string, tickFmt: (v: d3.NumberValue) => string) => {
    const root = document.getElementById(id);
    if (!root) return;
    const tip = tooltip(root);
    const totalCount = d3.sum(binned, (b) => b.count);
    const totalUsd = d3.sum(binned, (b) => b.usd);
    responsive(root, () => 230, () => ({ top: 20, right: 8, bottom: 30, left: 48 }), (f) => {
      const x = d3.scaleBand(binned.map((b) => b.name), [0, f.width]).padding(0.25);
      const y = d3.scaleLinear([0, d3.max(binned, value)!], [f.height, 0]).nice();
      yAxis(f.g, y, f.width, 4, tickFmt);
      const ax = xAxis(f.g, d3.axisBottom(x), f.height);
      ax.selectAll("text").text((d) => binned.find((b) => b.name === d)!.tick);
      const bw = Math.min(24, x.bandwidth());
      f.g.append("g").selectAll("path").data(binned).join("path")
        .attr("d", (b) => barPath(x(b.name)! + (x.bandwidth() - bw) / 2, y(value(b)), bw, f.height - y(value(b)), "up"))
        .attr("fill", css("--money"));
      // Value on the tallest column only.
      const top = d3.greatest(binned, value)!;
      f.g.append("text").attr("class", "label").attr("text-anchor", "middle")
        .attr("x", x(top.name)! + x.bandwidth() / 2).attr("y", y(value(top)) - 6).text(fmt(value(top)));
      f.g.append("g").selectAll("rect").data(binned).join("rect")
        .attr("x", (b) => x(b.name)!).attr("width", x.step()).attr("y", 0).attr("height", f.height).attr("fill", "transparent")
        .on("pointerenter pointermove", (ev: PointerEvent, b) => {
          tip.show(`<b>${b.name}</b>${tipRow(css("--money"), "Donations", `${num(b.count)} (${Math.round((b.count / totalCount) * 100)}%)`)}` +
            `${tipRow("transparent", "Money", `${usd(b.usd)} (${Math.round((b.usd / totalUsd) * 100)}%)`)}`, x(b.name)! + 48, y(value(b)) + 20);
        })
        .on("pointerleave", () => tip.hide());
    });
  };
  draw("chart-size-count", (b) => b.count, num, (v) => num(Number(v)));
  draw("chart-size-usd", (b) => b.usd, usd, usdTick);
}

/** Horizontal ranked bars: name on the left, value at the tip. */
function rankChart(id: string, rows: { name: string; value: number; tip: string; icon?: string }[], fmt: (v: number) => string) {
  const root = document.getElementById(id);
  if (!root) return;
  const tip = tooltip(root);
  const row = 28;
  responsive(root, () => rows.length * row + 8, (w) => ({ top: 4, right: 64, bottom: 4, left: w < 560 ? 116 : 160 }), (f) => {
    const y = d3.scaleBand(rows.map((r) => r.name), [0, f.height]).padding(0.3);
    const x = d3.scaleLinear([0, d3.max(rows, (r) => r.value)!], [0, f.width]);
    const bh = Math.min(16, y.bandwidth());
    f.g.append("line").attr("class", "baseline").attr("x1", 0).attr("x2", 0).attr("y1", 0).attr("y2", f.height);
    const g = f.g.append("g").selectAll("g").data(rows).join("g").attr("transform", (r) => `translate(0,${y(r.name)! + y.bandwidth() / 2})`);
    g.append("path").attr("d", (r) => barPath(1, -bh / 2, x(r.value), bh, "right")).attr("fill", css("--money"));
    g.append("text").attr("class", "label").attr("x", -8).attr("dy", "0.35em").attr("text-anchor", "end")
      .text((r) => (r.name.length > 18 ? `${r.name.slice(0, 17)}…` : r.name));
    g.append("text").attr("class", "label dim").attr("x", (r) => x(r.value) + 8).attr("dy", "0.35em").text((r) => fmt(r.value));
    g.append("rect").attr("x", -f.width).attr("width", f.width * 2 + 64).attr("y", -y.step() / 2).attr("height", y.step()).attr("fill", "transparent")
      .on("pointerenter pointermove", (ev: PointerEvent, r) => {
        const [, my] = d3.pointer(ev, f.svg.node());
        tip.show(r.tip, f.width / 2, my);
      })
      .on("pointerleave", () => tip.hide());
  });
}

function donorChart(donations: Donation[]) {
  const people = d3.rollups(donations.filter((d) => !/^anon/.test(d.who)), (v) => v, (d) => d.who)
    .map(([, v]) => {
      const names = d3.rollups(v, (x) => x.length, (d) => d.sponsor.trim()).sort((a, b) => b[1] - a[1]);
      const biggest = d3.greatest(v, (d) => d.usd)!;
      const total = d3.sum(v, (d) => d.usd);
      return {
        name: names[0]![0],
        value: total,
        tip: `<b>${esc(names[0]![0])}</b>${tipRow(css("--money"), `${num(v.length)} donation${v.length === 1 ? "" : "s"}`, usd(total))}` +
          (biggest.message ? `<q>${esc(biggest.message.slice(0, 140))}</q>` : ""),
      };
    })
    .sort((a, b) => b.value - a.value)
    .slice(0, 15);
  rankChart("chart-donors", people, usd);
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
/** AMF's flag codes are ISO codes, plus the UK's four nations. */
function countryName(cc: string) {
  const nations: Record<string, string> = { ww: "No country given", "": "No country given", england: "England", scotland: "Scotland", wales: "Wales", "northern-ireland": "Northern Ireland", nireland: "Northern Ireland" };
  if (nations[cc]) return nations[cc]!;
  try { return regionNames.of(cc.toUpperCase()) ?? cc; } catch { return cc || "Unknown"; }
}

function countryChart(donations: Donation[]) {
  const groups = d3.rollups(donations, (v) => v, (d) => countryName(d.cc))
    .map(([name, v]) => ({ name, list: v, value: d3.sum(v, (d) => d.usd) }))
    .sort((a, b) => b.value - a.value);
  const top = groups.slice(0, 10);
  const rest = groups.slice(10);
  const rows = top.map((g) => ({
    name: g.name, value: g.value,
    tip: `<b>${esc(g.name)}</b>${tipRow(css("--money"), `${num(g.list.length)} donations`, usd(g.value))}`,
  }));
  if (rest.length) {
    const v = d3.sum(rest, (g) => g.value);
    rows.push({ name: `${rest.length} more`, value: v, tip: `<b>${rest.length} more countries</b><div>${esc(rest.map((g) => g.name).join(", "))}</div>` });
  }
  rankChart("chart-countries", rows, usd);
}

function netsChart(donations: Donation[]) {
  const groups = d3.rollups(donations.filter((d) => d.distribution), (v) => v, (d) => d.distribution.split(",")[0]!.trim())
    .map(([name, v]) => {
      const places = [...new Set(v.map((d) => d.distribution.split(",").slice(1).join(",").trim()))];
      return {
        name, value: d3.sum(v, (d) => d.nets),
        tip: `<b>${esc(name)}</b>${tipRow(css("--money"), "Nets", num(d3.sum(v, (d) => d.nets)))}<div>${esc(places.slice(0, 6).join("; "))}</div>`,
      };
    })
    .sort((a, b) => b.value - a.value);
  rankChart("chart-nets", groups, num);
}

/* ------------------------------------------------------------------ */
/* Every donation, searchable. The page arrives with the saved list's rows;
   live data replaces them. */

const tableDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
const cents2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

function fillTable(donations: Donation[]) {
  const body = document.querySelector<HTMLTableSectionElement>("#all tbody");
  if (!body) return;
  const rows = [...donations].reverse().map((d) => {
    const tr = document.createElement("tr");
    const cells: [string, string, string?][] = [
      ["when", tableDay(d.day)], ["who", d.sponsor], ["where", d.location], ["num", cents2.format(d.usd), d.amount], ["msg", d.message],
    ];
    for (const [cls, text, title] of cells) {
      const td = document.createElement("td");
      td.className = cls;
      td.textContent = text;
      if (title) td.title = title;
      tr.append(td);
    }
    return tr;
  });
  body.replaceChildren(...rows);
}

function table() {
  const input = document.getElementById("find") as HTMLInputElement | null;
  const count = document.getElementById("find-count");
  if (!input || !count) return;
  const rows = [...document.querySelectorAll<HTMLTableRowElement>("#all tbody tr")];
  const text = rows.map((r) => r.textContent!.toLowerCase());
  const filter = () => {
    const q = input.value.trim().toLowerCase();
    let shown = 0;
    rows.forEach((r, i) => {
      const hit = !q || text[i]!.includes(q);
      r.hidden = !hit;
      if (hit) shown++;
    });
    count.textContent = q ? `${num(shown)} of ${num(rows.length)} donations` : `${num(rows.length)} donations`;
  };
  input.oninput = filter;
  filter();
}

/* ------------------------------------------------------------------ */
/* The headline numbers. */

const wholeUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const checkedFmt = (d: Date) =>
  d.toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

function headline(t: Totals, isLive: boolean) {
  const set = (key: string, text: string) => {
    for (const el of document.querySelectorAll<HTMLElement>(`[data-live="${key}"]`)) el.textContent = text;
  };
  set("raised", wholeUsd.format(t.raised));
  set("nets", num(t.nets));
  set("count", num(t.count));
  set("donors", num(t.donors));
  if (isLive) set("checked", `live from AMF, last checked ${checkedFmt(t.fetched)}`);
}

/* ------------------------------------------------------------------ */

function render(list: Donation[], t: Totals, isLive: boolean) {
  moneyCharts(list);
  raceChart(list);
  voteChart(list);
  sizeCharts(list);
  donorChart(list);
  countryChart(list);
  netsChart(list);
  if (isLive) fillTable(list);
  table();
  headline(t, isLive);
}

render(saved, savedTotals, false);

/* ------------------------------------------------------------------ */
/* Live: the raffle API's data, then new donations as they arrive. */

import { startRaffle } from "./raffle-live";

const API = (import.meta.env.PUBLIC_API_URL as string | undefined)?.replace(/\/$/, "");

async function goLive(api: string) {
  const getJson = async <T>(path: string) => {
    const res = await fetch(`${api}${path}`);
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    return (await res.json()) as T;
  };
  // Teams as the 2023 raffle had them, so the YEE vs PEPE race reads the same as before.
  const [summary, data] = await Promise.all([
    getJson<ApiSummary>("/api/summary"),
    getJson<{ donations: ApiDonation[] }>("/api/donations?campaign=2023"),
  ]);
  let list = sortOldestFirst(data.donations.map(fromApi));
  let current = summary;
  render(list, liveTotals(list, current), true);
  const raffle = startRaffle(api, (summary as { featured?: string | null }).featured ?? null);

  let pending = false;
  const redraw = () => {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      render(list, liveTotals(list, current), true);
    }, 500);
  };

  let wait = 2_000;
  const connect = () => {
    const ws = new WebSocket(`${api.replace(/^http/, "ws")}/live`);
    ws.onopen = () => { wait = 2_000; };
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data)) as { type: string; donations?: ApiDonation[]; totals?: ApiSummary };
      raffle(msg as Parameters<typeof raffle>[0]);
      if (msg.type === "donations" && msg.donations) {
        const known = new Set(list.map((d) => d.id));
        list = sortOldestFirst([...list, ...msg.donations.map(fromApi).filter((d) => !known.has(d.id))]);
        redraw();
      } else if (msg.type === "totals" && msg.totals) {
        current = msg.totals;
        redraw();
      }
    };
    ws.onclose = () => {
      setTimeout(connect, wait);
      wait = Math.min(wait * 2, 60_000);
    };
  };
  connect();
}

if (API) {
  goLive(API).catch((e) => console.warn("Raffle API unavailable, showing the saved data:", e));
}
