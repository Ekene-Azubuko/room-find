import test from "node:test";
import assert from "node:assert/strict";
import {
  assessmentLabel,
  comparisonAnswer,
  housingAnswer,
} from "../src/pages/compatibility.ts";
import type { ComparisonField } from "../src/api/client.ts";
import { moveInLabel } from "../src/pages/discovery.ts";

test("assessment text distinguishes requirements, unrestricted, missing and scored zero", () => {
  const field: ComparisonField = {
    section: "lifestyle",
    field: "pets",
    score: 0,
    is_requirement: false,
    status: "assessed",
    included_in_average: true,
  };
  assert.equal(assessmentLabel(field), "Flexible · 0% fit");
  assert.equal(
    assessmentLabel({
      ...field,
      score: 1,
      status: "passed",
      is_requirement: true,
    }),
    "Must-have met · Not averaged",
  );
  assert.equal(
    assessmentLabel({ ...field, score: null, status: "no_preference" }),
    "No preference · Not scored",
  );
  assert.equal(
    assessmentLabel({ ...field, score: null, status: "missing" }),
    "Missing answer · Not assessed",
  );
});

test("guest comparisons explain maximum frequency separately from the person's habit", () => {
  assert.equal(
    comparisonAnswer("overnight_guests", "1_2", true),
    "Up to 2 nights per week",
  );
  assert.equal(comparisonAnswer("overnight_guests", "never"), "Never");
  assert.equal(
    comparisonAnswer("daytime_visitors", "3_4", true),
    "Up to 4 days per week",
  );
  assert.equal(
    comparisonAnswer("pets", "no_preference", true),
    "No preference (any answer)",
  );
  assert.equal(comparisonAnswer("pets", null), "Not provided");
  assert.equal(comparisonAnswer("guests", "rarely"), "Rare visitors");
});

test("housing explanations retain missing dates and partial budgets instead of calling them flexible", () => {
  assert.equal(moveInLabel(null), "Not provided");
  const housing = {
    city: "Brooklyn",
    neighborhood: null,
    budget_min: "0.00",
    budget_max: null,
    move_in_date: null,
    lease_months: 12,
  };
  assert.equal(
    housingAnswer("budget", housing),
    "$0 – maximum not provided / month",
  );
  assert.equal(housingAnswer("move_in_date", housing), "Not provided");
  assert.equal(housingAnswer("neighborhood", housing), "Not provided");
  assert.equal(housingAnswer("lease_months", housing), "12 months");
  assert.equal(housingAnswer("budget", null), "Not provided");
});
