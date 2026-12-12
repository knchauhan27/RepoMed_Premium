import assert from "node:assert/strict";
import test from "node:test";
import { computeFacetOptions, filterAndSortQuestions } from "../supabase/functions/_shared/filter-facets.mjs";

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

const paperRows = [
  { year: 2019, part: 1, topic: "Cardiology", subtopic: "MI", exam: "Uni", marks: 5, type: "SAQ" },
  { year: 2019, part: 2, topic: "Neurology", subtopic: "Stroke", exam: "Uni", marks: 10, type: "LAQ" },
  { year: 2020, part: 2, topic: "Neurology", subtopic: "Epilepsy", exam: "Pre", marks: 5, type: "SAQ" },
  { year: 2021, part: null, topic: "Cardiology", subtopic: "Heart Failure", exam: "Uni", marks: 5, type: "SAQ" },
];

test("papers are offered as a facet and subjectParts lists every paper of the subject", () => {
  const o = computeFacetOptions(paperRows, {});
  assert.deepEqual(o.parts, [1, 2]);
  assert.deepEqual(o.subjectParts, [1, 2]);
});

test("selecting a paper narrows topics and years; the paper group does not narrow itself", () => {
  const o = computeFacetOptions(paperRows, { parts: [2] });
  assert.deepEqual(o.topics, ["Neurology"]);
  assert.deepEqual(o.years, [2020, 2019]);
  assert.deepEqual(o.parts, [1, 2]);
});

test("a year with only one paper narrows the paper chips but subjectParts stays complete", () => {
  const o = computeFacetOptions(paperRows, { years: [2020] });
  assert.deepEqual(o.parts, [2]);
  assert.deepEqual(o.subjectParts, [1, 2]);
});

test("single-paper subjects report one paper so the page can hide the filter", () => {
  const o = computeFacetOptions([{ year: 2020, part: 1, topic: "Ear", subtopic: "Otitis", exam: "Uni", marks: 5, type: "SAQ" }], {});
  assert.deepEqual(o.subjectParts, [1]);
  assert.deepEqual(computeFacetOptions([{ year: 2020, part: null, topic: "CNS", subtopic: "Opioids", exam: "Uni", marks: 5, type: "SAQ" }], {}).subjectParts, []);
});

const questionRows = [
  { id: "a", year: 2019, part: 1, topic: "Thorax", subtopic: "Heart", exam: "Uni", marks: 5, type: "SAQ", question: "Describe the Heart valves" },
  { id: "b", year: 2021, part: 2, topic: "Upper Limb", subtopic: "Axilla", exam: "Pre", marks: 10, type: "LAQ", question: "Axilla boundaries" },
  { id: "c", year: null, part: null, topic: "Thorax", subtopic: "Lungs", exam: "Uni", marks: 2, type: "VSQ", question: "lung root 100%_done" },
  { id: "d", year: 2021, part: 1, topic: "Thorax", subtopic: "Heart", exam: "Uni", marks: 5, type: "SAQ", question: "Coronary circulation of heart" },
];

test("local filtering ANDs every group and matches search case-insensitively", () => {
  const ids = (request) => filterAndSortQuestions(questionRows, request).map((q) => q.id);
  assert.deepEqual(ids({ topics: ["Thorax"], search: "HEART" }), ["d", "a"]);
  assert.deepEqual(ids({ years: [2021], parts: [1] }), ["d"]);
  assert.deepEqual(ids({ marks: "5", types: ["SAQ"], exams: ["Uni"] }), ["d", "a"]);
  assert.deepEqual(ids({ search: "100%_" }), ["c"]);
  assert.deepEqual(ids({ parts: [1, 2] }), ["b", "d", "a"]);
});

test("local sorting puts missing values last in both directions and ties break by id", () => {
  const ids = (request) => filterAndSortQuestions(questionRows, request).map((q) => q.id);
  assert.deepEqual(ids({ sortBy: "year", sortOrder: "desc" }), ["b", "d", "a", "c"]);
  assert.deepEqual(ids({ sortBy: "year", sortOrder: "asc" }), ["a", "b", "d", "c"]);
  assert.deepEqual(ids({ sortBy: "marks", sortOrder: "asc" }), ["c", "a", "d", "b"]);
  assert.deepEqual(ids({ sortBy: "topic", sortOrder: "asc" }), ["a", "c", "d", "b"]);
});
