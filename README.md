# What broke first: a 2026 engineering archive

Eighteen things that broke, or turned out to be broken, in what I worked on or studied between 17 November and 28 December 2026, filed by how they failed. Each page has what I expected, what broke, what changed, the numbers, what those numbers do not show, and links to the public code.

It is a static page. There is a search for finding the right page, and it only ever shows text that is already in the archive.

## The search only quotes

You describe a problem and get up to three pages. Each comes with the one passage that fits best (or none, if only the title or stack matched), cut out of the entry as it stands, and the commit behind it. If no page is close enough, it says so and shows nothing.

There is no written answer because an earlier version had one, and I could not check it well enough. On its last round of 32 fresh test answers, the checker, by then a local 4B model, let through 14 of 16 true ones and stopped 15 of 16 false ones. That was not good enough for a page about being honest, so the answers came out and the quotes stayed.

- `src/find.ts` splits entries into passages with `slice` and picks one. It has no way to write a sentence.
- `test/find.test.ts` runs 51 searches by words and one search for every stored vector, and checks that each shown passage is an exact piece of the ledger.
- `npm run verify:ledger` downloads the source of every code excerpt from GitHub at its pinned commit and compares it line by line.

## Google AI: EmbeddingGemma

Search by meaning uses `onnx-community/embeddinggemma-300m-ONNX` (4-bit). Vectors for every entry, every passage and five example questions ship with the page, so the examples work at once. For your own words the browser loads the model when you ask for it: a 218 MB download and well over 1 GB of memory while it runs. What you type stays in the tab. Without the model, the same box searches by words.

A separate AI agent wrote 18 questions from the entry texts, without seeing the search code, and they were run once. Of the 12 the archive can answer, search by meaning had the right page in the top three for 12 and search by words for 9. Of the 6 it cannot answer, search by meaning correctly showed nothing for 4 and search by words for 3. So a result means a page is close, not that it answers the question.

## Build yours

The page can also compile an archive from any public GitHub and DEV name. It keeps the pull requests, commits and articles from 2026 that contain words common in failure reports, so some routine work gets in. It guesses the kind of failure from the wording and says so, and it writes "Not recorded" where the public record has no answer. Common patterns for email addresses, international phone numbers, keys and home folders are removed, but some can slip through.

## Run it

Node.js 22.12 or newer. No key needed.

```bash
npm ci
npm run dev            # the page
npm test
npm run build          # static files in dist/
npm run verify:ledger  # compares every excerpt with GitHub
npm run embed          # rebuilds the vectors after a ledger edit
npm run cli -- search "token refresh ran twice"
npm run cli -- compile --github <name> --devto <name> --out mine.json
```

## Limits

- Six weeks, not the whole year.
- Page dates follow the work or its write-up. A linked commit can be from another day.
- Anonymous GitHub requests are limited to 60 an hour. One compile uses up to 26, so it reads at most 10 merged pull requests and 14 commits.
- The only browser the model has been run in is desktop Chrome, never on a phone. The stored vectors and the 18-question test were run in Node.
- AI tools helped write the code and the entries. The numbers in the entries come from the linked repositories and articles.

The code is MIT. EmbeddingGemma is covered by Google's Gemma terms.
