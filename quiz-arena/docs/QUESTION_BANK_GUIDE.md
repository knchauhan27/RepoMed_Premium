# Question bank guide

Questions are editable through `/quiz-arena/admin.html` by a user whose Auth UUID is in `arena_admins`. MCQ answer keys are JSON numbers `1`–`4`; options are JSON arrays of four strings. Short-answer answer keys are JSON arrays of `{ "canonical": "Miosis", "accepted": ["miosis", "pupillary constriction"], "marks": 1 }` objects. Each accepted variation is matched exactly after lowercasing, trimming, punctuation removal and splitting the response on commas, semicolons, or newlines.

Starter questions should be labeled `is_demo=true`; admin-created content defaults to `false`. Export produces JSON for the filtered list. Import accepts a JSON array in the same question-row format. Review all clinical content before using it in formal assessment.
