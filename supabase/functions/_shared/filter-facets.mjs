// Faceted filter options for the subject page.
//
// Each filter group only offers values that still have questions given the
// selections in the *other* groups. A group never narrows itself, so several
// values in it can still be multi-selected (e.g. picking 2019 does not hide
// 2020 from the year chips, but it does hide topics with no 2019 questions).
// Currently selected values are always kept so they can be deselected.

const FACETS = [
  { key: "years", field: "year", numeric: true },
  { key: "parts", field: "part", numeric: true },
  { key: "topics", field: "topic" },
  { key: "subtopics", field: "subtopic" },
  { key: "exams", field: "exam" },
  { key: "marks", field: "marks", numeric: true },
  { key: "types", field: "type" },
];

const isBlank = (value) => value === null || value === undefined || value === "";

export function computeFacetOptions(rows, filters = {}) {
  const selected = {};
  for (const { key, numeric } of FACETS) {
    if (key === "marks") {
      selected.marks = isBlank(filters.marks) ? null : Number(filters.marks);
    } else {
      selected[key] = new Set((filters[key] ?? []).map((value) => (numeric ? Number(value) : value)));
    }
  }

  const passes = (row, facet) => {
    if (facet.key === "marks") {
      return selected.marks === null || Number(row.marks) === selected.marks;
    }
    const chosen = selected[facet.key];
    if (!chosen.size) return true;
    const value = facet.numeric ? Number(row[facet.field]) : row[facet.field];
    return chosen.has(value);
  };

  const options = {};
  for (const facet of FACETS) {
    const others = FACETS.filter((other) => other !== facet);
    const values = new Set();
    for (const row of rows) {
      const value = row[facet.field];
      if (isBlank(value)) continue;
      if (others.every((other) => passes(row, other))) values.add(facet.numeric ? Number(value) : value);
    }
    if (facet.key === "marks") {
      if (selected.marks !== null) values.add(selected.marks);
    } else {
      for (const value of selected[facet.key]) values.add(value);
    }
    options[facet.key] = [...values].sort(
      facet.numeric ? (a, b) => a - b : (a, b) => String(a).localeCompare(String(b)),
    );
  }
  options.years.reverse(); // newest first, as the page expects
  // Every paper the subject has, ignoring filters: the page only shows the
  // Paper filter for subjects with more than one paper.
  options.subjectParts = [...new Set(rows.map((row) => row.part).filter((part) => !isBlank(part)).map(Number))]
    .sort((a, b) => a - b);
  return options;
}

// Filters and sorts a subject's questions in the browser, matching what
// get-questions does on the server: every filter group is ANDed, search is a
// case-insensitive substring of the question text, and sorting puts missing
// values last, then breaks ties by id.
export function filterAndSortQuestions(rows, request = {}) {
  const years = new Set((request.years ?? []).map(Number));
  const parts = new Set((request.parts ?? []).map(Number));
  const topics = new Set(request.topics ?? []);
  const subtopics = new Set(request.subtopics ?? []);
  const exams = new Set(request.exams ?? []);
  const types = new Set(request.types ?? []);
  const marks = isBlank(request.marks) ? null : Number(request.marks);
  const search = (request.search ?? "").trim().toLowerCase();

  const matches = rows.filter((row) =>
    (!years.size || (!isBlank(row.year) && years.has(Number(row.year)))) &&
    (!parts.size || (!isBlank(row.part) && parts.has(Number(row.part)))) &&
    (!topics.size || topics.has(row.topic)) &&
    (!subtopics.size || subtopics.has(row.subtopic)) &&
    (!exams.size || exams.has(row.exam)) &&
    (!types.size || types.has(row.type)) &&
    (marks === null || Number(row.marks) === marks) &&
    (!search || String(row.question ?? "").toLowerCase().includes(search))
  );

  const sortBy = ["year", "marks", "topic", "subtopic"].includes(request.sortBy) ? request.sortBy : "year";
  const direction = request.sortOrder === "asc" ? 1 : -1;
  const numeric = sortBy === "year" || sortBy === "marks";
  return matches.sort((a, b) => {
    const aMissing = isBlank(a[sortBy]);
    const bMissing = isBlank(b[sortBy]);
    if (aMissing !== bMissing) return aMissing ? 1 : -1;
    if (!aMissing) {
      const order = numeric
        ? Number(a[sortBy]) - Number(b[sortBy])
        : String(a[sortBy]).localeCompare(String(b[sortBy]));
      if (order) return order * direction;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
