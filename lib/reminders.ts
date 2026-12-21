// Reminders for dated things that don't come through the bank (Medicaid renewal, insurance, ...).
export type Reminder = {
  id: string; title: string; note: string | null; url: string | null; due_on: string;
  heads_up_days: number; repeat_months: number | null; done_on: string | null; last_done_on: string | null;
};

// Whole days from today (phone's date) to a YYYY-MM-DD date; negative when it's past.
export function daysUntil(d: string) {
  const today = new Date(`${new Date().toLocaleDateString("en-CA")}T12:00:00`).getTime();
  return Math.round((new Date(`${d}T12:00:00`).getTime() - today) / 86400000);
}
// Shows on Home from its heads-up day until it's marked done.
export const isShowing = (r: Reminder) => !r.done_on && daysUntil(r.due_on) <= r.heads_up_days;

export function whenText(d: string) {
  const n = daysUntil(d);
  if (n < 0) return `${-n} day${n === -1 ? "" : "s"} past due`;
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  return `Due in ${n} days`;
}
export const repeatText = (m: number | null) => (!m ? "One time" : m === 12 ? "Every year" : m === 6 ? "Every 6 months" : m === 1 ? "Every month" : `Every ${m} months`);

// Health First Colorado (Medicaid) renews once a year. The packet arrives by mail and in PEAK ahead of the
// due date, so the heads-up starts two months out.
export const MEDICAID: Partial<Reminder> = {
  title: "Renew Medicaid (Health First Colorado)",
  note: "Watch the mail and PEAK for the renewal packet. Fill it in and send it back by the due date, even if nothing changed. Report a new baby, a move or a change in pay as it happens.",
  url: "https://www.healthfirstcolorado.gov/renewals",
  heads_up_days: 60,
  repeat_months: 12,
};
