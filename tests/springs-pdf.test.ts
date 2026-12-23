import { readFileSync } from "node:fs";
import * as pdf from "pdfjs-dist/legacy/build/pdf.mjs";
import { expect, test } from "vitest";
import { bitsIn } from "@/lib/pdf";
import { centsIn, monthIn, readSprings, type Bit } from "@/lib/springs";

// Made-up people in the church's layout, printed to PDF from a spreadsheet (tests/files). None of them are real.
const read = async (name: string) => readSprings(await bitsIn(pdf, new Uint8Array(readFileSync(`tests/files/${name}.pdf`))), "2026-12-23");
const adds = (r: { people: { amount_cents: number }[] }) => r.people.reduce((t, p) => t + p.amount_cents, 0);

test("reads everyone, with the address from the second page", async () => {
  const r = await read("made-up-springs");
  expect(r.month).toBe("2026-11-01");
  expect(r.total_cents).toBe(191050);
  expect(adds(r)).toBe(191050);
  expect(r.people).toHaveLength(9);
  expect(r.people[0]).toEqual({ last: "Alderbrook", first: "Wren", amount_cents: 5000, email: "wren.alderbrook@example.com", phone: "(555) 010-0101", address: "12 Juniper Way\nPinefield, CO 80001", short: false });
  expect(r.people[3]).toMatchObject({ last: "Dovetail", email: "", phone: "5550100104", address: "" });
  expect(r.people[7]).toMatchObject({ last: "Hollowell Family Trust", first: "", amount_cents: 125000 });
});
test("a long email that the next column cuts off is left blank, not saved half", async () => {
  expect((await read("made-up-springs")).people[2]).toMatchObject({ first: "June and Sam", email: "", phone: "555.010.0103" });
});
test("a list that runs over several pages stays in step with its addresses", async () => {
  const r = await read("made-up-springs-long");
  expect(r.people).toHaveLength(80);
  expect(adds(r)).toBe(r.total_cents);
  // The made-up list numbers each person's email, phone and street, so a slip would show.
  r.people.forEach((p, i) => {
    if (i % 3) expect(p.email).toBe(`${p.first.toLowerCase()}${i}@example.com`);
    if (i % 5) expect(p.address).toBe(`${i + 1} Maple Ave\nPinefield, CO ${80000 + i}`); else expect(p.address).toBe("");
  });
});
test("narrow columns that cut text off still give the right names and amounts", async () => {
  const r = await read("made-up-springs-narrow");
  expect(adds(r)).toBe(r.total_cents);
  expect(r.people.map((p) => p.last)).toEqual(["Alderbrook", "Bramblewood", "Cloverfield", "Dovetail", "Eastmarsh", "Fennimore", "O'Greenleaf", "Hollowell Family", "Alderbrook"]);
  expect(r.people[1].address).toBe(""); // cut off, so not saved
  expect(r.people[5].address).toBe("1 A St\nRye, KS 67001");
});

// Straight from positions on a page, for shapes a spreadsheet program here can't print.
const line = (y: number, ...cells: [number, string][]): Bit[] => cells.map(([x, text]) => ({ x, y, w: text.length * 5.4, size: 10, text }));
const HEAD: [number, string][] = [[50, "Last Name"], [150, "First Name"], [250, "Amount"], [320, "Email"], [480, "Phone"]];
test("a name cut off by the next column is taken apart and marked", () => {
  const r = readSprings([[...line(20, [50, "Pat Example"]), ...line(30, [50, "October 2026"]), ...line(50, ...HEAD), ...line(80, [50, "Bartholomew-FitzgeraChristopher"], [260, "$10.00"]), ...line(95, [50, "Moss"], [150, "Ida"], [260, "$5.00"]), ...line(110, [50, "Reed"], [150, "Lou"], [260, "$6.00"]), ...line(125, [260, "$21.00"])]], "2026-12-23");
  expect(r.people.map((p) => [p.first, p.last, p.short])).toEqual([["Christopher", "Bartholomew-Fitzgera", true], ["Ida", "Moss", false], ["Lou", "Reed", false]]);
  expect([r.month, r.total_cents]).toEqual(["2026-10-01", 2100]);
});
test("text that's all there but runs under the next column is kept whole", () => {
  const r = readSprings([[...line(50, ...HEAD), ...line(65, [50, "Moss"], [150, "Ida"], [260, "$5.00"], [320, "ida.has.a.very.long.address@example.com"], [480, "555-010-0100"])]], "2026-12-23");
  expect(r.people[0]).toMatchObject({ email: "ida.has.a.very.long.address@example.com", phone: "555-010-0100" });
  expect(r.total_cents).toBeNull();
});
test("someone who gave nothing that month is left off", () => {
  const r = readSprings([[...line(50, ...HEAD), ...line(65, [50, "Moss"], [150, "Ida"], [260, "$0.00"]), ...line(80, [50, "Reed"], [150, "Lou"], [260, "$5.00"]), ...line(95, [50, "Total"], [260, "$5.00"])]], "2026-12-23");
  expect(r.people.map((p) => p.last)).toEqual(["Reed"]);
  expect(r.total_cents).toBe(500);
});
test("says so when the PDF is a picture, or something else", () => {
  expect(() => readSprings([[], []], "2026-12-23")).toThrow(/only a picture/);
  expect(() => readSprings([line(20, [50, "Water bill"], [150, "Due"])], "2026-12-23")).toThrow(/doesn't look like the Springs Church list/);
});
test("finds the month in the title", () => {
  const on = (t: string) => monthIn(t, "2026-12-23");
  expect(["Example, Pat - November 2026", "Pat Example Nov-26", "PAT EXAMPLE NOV. 2026", "Pat Example 11/2026", "11/1/2026 - 11/30/2026", "November 30, 2026", "Pat Example November", "2026-11"].map(on)).toEqual(Array(8).fill("2026-11-01"));
  expect(monthIn("Pat Example December", "2027-01-08")).toBe("2026-12-01");
  expect(on("Pat Example")).toBeNull();
});
test("reads amounts however the sheet shows them", () => {
  expect(["$1,250.00", "50", "$ 75.5", "(20.00)", "-$20.00", ".50"].map(centsIn)).toEqual([125000, 5000, 7550, -2000, -2000, 50]);
  expect(["", "Pat", undefined].map(centsIn)).toEqual([null, null, null]);
});
