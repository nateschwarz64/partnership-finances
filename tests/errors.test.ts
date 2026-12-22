import { expect, test } from "vitest";
import { friendly } from "@/lib/errors";

test("our own database messages show as written", () => {
  expect(friendly({ code: "P0001", message: "The parts add up to 5 but the purchase is 6" })).toBe("The parts add up to 5 but the purchase is 6");
});
test("messages the app throws itself show as written", () => {
  expect(friendly(new Error("No orders found in that file."))).toBe("No orders found in that file.");
});
test("no connection says so", () => {
  expect(friendly({ code: "", message: "TypeError: Failed to fetch" })).toMatch(/No connection/);
  expect(friendly(new TypeError("Load failed"))).toMatch(/No connection/); // how iPhones word it
});
test("technical wording never reaches the screen", () => {
  for (const e of [
    { code: "42P01", message: 'relation "pf_x" does not exist' }, { code: "57014", message: "canceling statement due to statement timeout" },
    { code: "42501", message: 'new row violates row-level security policy for table "pf_gifts"' }, { code: "23505", message: "duplicate key value violates unique constraint" }, null,
  ]) expect(friendly(e)).not.toMatch(/relation|pf_|constraint|statement|policy|undefined/);
});
