import assert from "node:assert/strict";
import test from "node:test";
import { computeFacetOptions } from "../supabase/functions/_shared/filter-facets.mjs";

const rows = [
  { year: 2019, topic: "Upper Limb", subtopic: "Brachial Plexus", exam: "Uni", marks: 5, type: "SAQ" },
  { year: 2019, topic: "Thorax", subtopic: "Heart", exam: "Pre", marks: 10, type: "LAQ" },
  { year: 2020, topic: "Upper Limb", subtopic: "Axilla", exam: "Uni", marks: 2, type: "VSQ" },
  { year: 2021, topic: "Lower Limb", subtopic: "Femoral Triangle", exam: "Uni", marks: 5, type: "SAQ" },
  { year: 2021, topic: "Thorax", subtopic: "Lungs", exam: "Internals", marks: 3.5, type: "SAQ" },
  { year: null, topic: "Thorax", subtopic: "", exam: null, marks: 1, type: "VSQ" },
];

test("with no filters every non-empty value is offered, years newest first", () => {
  const o = computeFacetOptions(rows, {});
  assert.deepEqual(o.years, [2021, 2020, 2019]);
  assert.deepEqual(o.topics, ["Lower Limb", "Thorax", "Upper Limb"]);
  assert.deepEqual(o.marks, [1, 2, 3.5, 5, 10]);
  assert.ok(!o.subtopics.includes(""));
});

test("selecting a year hides topics and other options with no questions that year", () => {
  const o = computeFacetOptions(rows, { years: [2019] });
  assert.deepEqual(o.topics, ["Thorax", "Upper Limb"]);
  assert.deepEqual(o.subtopics, ["Brachial Plexus", "Heart"]);
  assert.deepEqual(o.exams, ["Pre", "Uni"]);
  assert.deepEqual(o.types, ["LAQ", "SAQ"]);
  assert.deepEqual(o.marks, [5, 10]);
});

test("a group does not narrow itself, so more years can still be multi-selected", () => {
  const o = computeFacetOptions(rows, { years: [2019] });
  assert.deepEqual(o.years, [2021, 2020, 2019]);
});

test("year and topic together narrow subtopics, and topic narrows years", () => {
  const o = computeFacetOptions(rows, { years: [2019, 2020], topics: ["Upper Limb"] });
  assert.deepEqual(o.subtopics, ["Axilla", "Brachial Plexus"]);
  assert.deepEqual(computeFacetOptions(rows, { topics: ["Lower Limb"] }).years, [2021]);
});

test("selected values stay visible even when other filters exclude them", () => {
  const o = computeFacetOptions(rows, { years: [2021], exams: ["Pre"], marks: "10" });
  assert.ok(o.exams.includes("Pre"));
  assert.ok(o.marks.includes(10));
});

test("year values from the request are compared as numbers", () => {
  assert.deepEqual(computeFacetOptions(rows, { years: ["2020"] }).topics, ["Upper Limb"]);
});
