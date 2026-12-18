import test from "node:test";
import assert from "node:assert/strict";
import {
  filterRecommendations,
  filterRoommates,
  readFilters,
  recommendationAreas,
} from "../src/pages/discovery.ts";
import type { Recommendation, Roommate } from "../src/api/client.ts";

const roommates: Roommate[] = [
  {
    id: 1,
    full_name: "Maya",
    housing: {
      neighborhood: "Williamsburg",
      budget_min: "1600",
      move_in_date: "2027-01-01",
    },
    lifestyle: {
      smoking: "non_smoker",
      noise: "2",
      sleep_schedule: "early",
      pets: "no_pets",
    },
  },
  {
    id: 2,
    full_name: "Jordan",
    housing: {
      neighborhood: "Greenpoint",
      budget_min: "1700",
      move_in_date: "2027-01-15",
    },
    lifestyle: {
      smoking: "non_smoker",
      noise: "1",
      sleep_schedule: "late",
      pets: "has_pets",
    },
  },
  {
    id: 3,
    full_name: "Priya",
    housing: {
      neighborhood: "Bushwick",
      budget_min: "1300",
      move_in_date: "2027-02-01",
    },
    lifestyle: {
      smoking: "non_smoker",
      noise: "3",
      sleep_schedule: "flexible",
      pets: "okay_with_pets",
    },
  },
  {
    id: 4,
    full_name: "Elena",
    housing: {
      neighborhood: "Astoria",
      budget_min: "1400",
      move_in_date: "2027-02-15",
    },
    lifestyle: {
      smoking: "outside_only",
      noise: "2",
      sleep_schedule: "early",
      pets: "no_pets",
    },
  },
].map((roommate) => ({
  ...roommate,
  answers: [
    {
      question_key: "pets",
      own_answer: roommate.lifestyle.pets,
      roommate_answer: [2, 3].includes(roommate.id)
        ? "no_preference"
        : "no_pets",
      is_requirement: false,
    },
  ],
  age: 25,
  occupation: "Demo occupation",
  life_stage: "Young professional",
  bio: "Demo biography",
  photo_url: "/images/maya.jpg",
  is_demo: true,
  housing: {
    city: "Brooklyn",
    budget_max: "2100",
    lease_months: 12,
    ...roommate.housing,
  },
}));

const areas = roommates.map((person) => person.housing!.neighborhood!);

/** Return visible IDs for a browser filter query. */
function ids(query = "") {
  return filterRoommates(roommates, new URLSearchParams(query), areas).map(
    (person) => person.id,
  );
}

test("all four roommates appear by default and after resetting", () => {
  assert.deepEqual(ids(), [1, 2, 3, 4]);
  assert.deepEqual(ids("area=Williamsburg&area=Greenpoint"), [1, 2]);
  assert.deepEqual(ids(), [1, 2, 3, 4]);
});

test("filters combine across groups and include exact budget/date boundaries", () => {
  assert.deepEqual(ids("budget=1600"), [1, 3, 4]);
  assert.deepEqual(ids("date=2027-01-15"), [1, 2]);
  assert.deepEqual(
    ids("lifestyle=non_smoker&lifestyle=quiet&lifestyle=early"),
    [1],
  );
  assert.deepEqual(ids("lifestyle=pets"), [2, 3]);
  assert.deepEqual(ids("area=Astoria&lifestyle=non_smoker"), []);
});

test("sorting is explicit and never mutates the server order", () => {
  assert.deepEqual(ids("sort=budget"), [3, 4, 1, 2]);
  assert.deepEqual(ids("sort=name"), [4, 2, 1, 3]);
  assert.deepEqual(ids("sort=move"), [1, 2, 3, 4]);
  assert.deepEqual(ids(), [1, 2, 3, 4]);
});

test("invalid URL values cannot silently hide all results or duplicate active chips", () => {
  assert.deepEqual(
    ids("budget=bad&date=oops&area=unknown&lifestyle=unknown&sort=score"),
    [1, 2, 3, 4],
  );
  const params = new URLSearchParams("area=Astoria&area=Astoria");
  assert.deepEqual(readFilters(params, recommendationAreas([])).areas, []);
  const filters = readFilters(params, areas);
  assert.deepEqual(filters.areas, ["Astoria"]);
});

const direction = {
  score: 1,
  requirements_passed: true,
  assessed_flexible_count: 1,
  fields: [],
};
// Only three candidates are returned: filtering must never restore the omitted fourth.
const recommendations: Recommendation[] = [
  {
    roommate: roommates[2],
    mutual_score: 90,
    viewer_to_candidate: direction,
    candidate_to_viewer: direction,
  },
  {
    roommate: roommates[0],
    mutual_score: 79.6,
    viewer_to_candidate: direction,
    candidate_to_viewer: direction,
  },
  {
    roommate: roommates[1],
    mutual_score: 0,
    viewer_to_candidate: direction,
    candidate_to_viewer: direction,
  },
];

/** Read recommendation IDs without changing the fetched source array. */
function recommendedIds(query = "") {
  return filterRecommendations(recommendations, new URLSearchParams(query)).map(
    (item) => item.roommate.id,
  );
}

test("recommendation filters preserve backend order, include zero, and reset only to eligible candidates", () => {
  assert.deepEqual(recommendedIds(), [3, 1, 2]);
  assert.deepEqual(recommendedIds("lifestyle=quiet"), [1, 2]);
  assert.deepEqual(recommendedIds("sort=name"), [2, 1, 3]);
  assert.deepEqual(recommendedIds(), [3, 1, 2]);
  assert.deepEqual(
    recommendations.map((item) => item.roommate.id),
    [3, 1, 2],
  );
  assert.deepEqual(filterRecommendations([], new URLSearchParams()), []);
});

test("minimum score uses unrounded values and combines with all existing filters", () => {
  assert.deepEqual(recommendedIds("score=80"), [3]);
  assert.deepEqual(recommendedIds("score=79.6"), [3, 1]);
  assert.deepEqual(recommendedIds("score=100"), []);
  assert.deepEqual(recommendedIds("score=bad"), [3, 1, 2]);
  assert.deepEqual(recommendedIds("score=101"), [3, 1, 2]);
  assert.deepEqual(recommendedIds("score=-1"), [3, 1, 2]);
  assert.deepEqual(
    recommendedIds(
      "score=79&area=Williamsburg&budget=1600&date=2027-01-15&lifestyle=early&lifestyle=non_smoker",
    ),
    [1],
  );
  assert.deepEqual(recommendedIds("score=80&area=Williamsburg"), []);
});

test("location options come from the complete eligible list, including newly stored neighborhoods", () => {
  const custom = [
    {
      ...recommendations[0],
      roommate: {
        ...roommates[2],
        housing: { ...roommates[2].housing!, neighborhood: "Park Slope" },
      },
    },
  ];
  assert.deepEqual(recommendationAreas(custom), ["Park Slope"]);
  assert.equal(
    filterRecommendations(custom, new URLSearchParams("area=Park+Slope"))
      .length,
    1,
  );
  assert.deepEqual(recommendationAreas(recommendations), [
    "Bushwick",
    "Greenpoint",
    "Williamsburg",
  ]);
});

test("must-have conflicts stay below passing profiles when sorted by name", () => {
  const rows = recommendations.map((item) => item.roommate.id === 2
    ? { ...item, viewer_to_candidate: { ...direction, requirements_passed: false } }
    : item);
  const results = filterRecommendations(rows, new URLSearchParams("sort=name"));
  assert.deepEqual(results.map((item) => item.roommate.id), [1, 3, 2]);
});
