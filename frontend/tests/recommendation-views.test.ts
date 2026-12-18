import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { createServer } from "vite";
import type { Recommendation } from "../src/api/client.ts";

// Use the existing Vite transform to render the real TSX components without a new test framework.
const server = await createServer({
  server: { middlewareMode: true },
  appType: "custom",
});
after(() => server.close());
const { RecommendationResults } = await server.ssrLoadModule(
  "/src/pages/Home.tsx",
);
const { AnswerComparison } = await server.ssrLoadModule(
  "/src/pages/RoommateProfile.tsx",
);
const sample: Recommendation = {
  roommate: {
    id: 7,
    full_name: "Test Roommate",
    age: 25,
    occupation: "Student",
    bio: "Test profile",
    life_stage: "Student",
    photo_url: "/images/maya.jpg",
    is_demo: true,
    housing: {
      city: "Brooklyn",
      neighborhood: "Williamsburg",
      budget_min: "1600",
      budget_max: "1900",
      move_in_date: "2027-01-01",
      lease_months: 12,
    },
    lifestyle: {},
    answers: [],
  },
  mutual_score: 0,
  viewer_to_candidate: {
    score: 0,
    requirements_passed: true,
    assessed_flexible_count: 1,
    fields: [
      {
        section: "lifestyle",
        field: "overnight_guests",
        preference: "1_2",
        personal_answer: "never",
        score: 1,
        is_requirement: true,
        status: "passed",
        included_in_average: false,
      },
      {
        section: "lifestyle",
        field: "pets",
        preference: "no_preference",
        personal_answer: "has_pets",
        score: null,
        is_requirement: false,
        status: "no_preference",
        included_in_average: false,
      },
      {
        section: "lifestyle",
        field: "noise",
        preference: "1",
        personal_answer: null,
        score: null,
        is_requirement: false,
        status: "missing",
        included_in_average: false,
      },
      {
        section: "lifestyle",
        field: "sleep_schedule",
        preference: "early",
        personal_answer: "late",
        score: 0,
        is_requirement: false,
        status: "assessed",
        included_in_average: true,
      },
    ],
  },
  candidate_to_viewer: {
    score: 0.5,
    requirements_passed: true,
    assessed_flexible_count: 1,
    fields: [],
  },
};

/** Render the real result component with its normal router context. */
function resultMarkup(
  recommendations: Recommendation[],
  results = recommendations,
) {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(RecommendationResults, {
        recommendations,
        results,
        search: "score=0&lifestyle=quiet",
        viewerId: 1,
        resetFilters() {},
      }),
    ),
  );
}

test("backend-empty results offer preference editing even when URL filters exist", () => {
  const html = resultMarkup([]);
  assert.match(html, /No recommendations available yet/);
  assert.match(html, /Set up or edit your profile/);
  assert.match(html, /href="\/setup"[^>]*>Set up or edit profile/);
  assert.match(html, /complete any missing answers/);
  assert.match(html, /href="\/app\/filters"[^>]*>Edit preferences/);
  assert.doesNotMatch(html, /Clear filters/);
});

test("filter-empty results offer reset instead of suggesting no eligible candidates", () => {
  const html = resultMarkup([sample], []);
  assert.match(html, /No recommendations match these filters/);
  assert.match(html, /Clear filters/);
  assert.doesNotMatch(html, /No recommendations available yet/);
  assert.doesNotMatch(html, /Edit preferences|Set up or edit profile/);
});

test("cards render legitimate zero scores and preserve query filters in detail links", () => {
  const html = resultMarkup([sample]);
  assert.match(html, /0% match/);
  assert.match(
    html,
    /aria-label="Save Test Roommate on this device" aria-pressed="false"/,
  );
  assert.match(html, /Williamsburg · Move-in Jan 1, 2027/);
  assert.match(html, /<strong>\$1,600–\$1,900<\/strong> \/ mo/);
  assert.match(html, />Demo<\/span>/);
  assert.doesNotMatch(
    html,
    /Student|Test profile|Connect|Showing|View profile/,
  );
  assert.match(html, /\/app\/roommates\/7\?score=0&amp;lifestyle=quiet/);
  assert.doesNotMatch(html, /No matches|Clear filters/);
});

test("directional breakdown renders backend values and distinct assessment states", () => {
  const forward = renderToStaticMarkup(
    createElement(AnswerComparison, {
      direction: sample.viewer_to_candidate,
      viewerHousing: null,
      roommate: sample.roommate,
    }),
  );
  assert.match(forward, /How well they meet your preferences/);
  assert.match(forward, /0% fit/);
  assert.match(forward, /Your preference or plan/);
  assert.match(forward, /Their answer or plan/);
  for (const label of [
    "Up to 2 nights per week",
    "Never",
    "Must-have met",
    "No preference · Not scored",
    "Missing answer · Not assessed",
    "Flexible · 0% fit",
  ]) {
    assert.ok(forward.includes(label), label);
  }
  const reverse = renderToStaticMarkup(
    createElement(AnswerComparison, {
      direction: sample.candidate_to_viewer,
      viewerHousing: null,
      roommate: sample.roommate,
      reverse: true,
    }),
  );
  assert.match(reverse, /How well you meet their preferences/);
  assert.match(reverse, /50% fit/);
  assert.match(reverse, /Their preference or plan/);
  assert.match(reverse, /Your answer or plan/);
});

test("a reverse must-have conflict takes precedence over a perfect score badge", () => {
  const html = resultMarkup([{
    ...sample,
    mutual_score: 100,
    candidate_to_viewer: { ...sample.candidate_to_viewer, requirements_passed: false },
  }]);
  assert.match(html, /Must-have conflict/);
  assert.doesNotMatch(html, /100% match/);
});
