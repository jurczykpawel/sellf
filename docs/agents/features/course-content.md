# Course content (buyer's course screen)

A `content` delivery product whose `content_config.sections` is non-empty opens as a course
(Start page and one lesson at a time). Without sections the plain list renders, unchanged.
Model and validation: `src/lib/course/{schema,apply}.ts`.

## Data flow

1. `loadProductContentConfig` (`lib/services/product-content-config.ts`) is the only read for buyers:
   the `/p` page (server prefetch and admin preview) and `GET /api/public/products/[slug]/content`.
   It returns `buyerContentConfig()`.
2. `ProductAccessView` picks `CourseView` when `content_delivery_type = content` and the received
   config has `sections`.
3. `CourseView` reads `?lang=` and `?lesson=` and asks `courseView()` (`lib/course/view.ts`) what to show.

## Invariants

- Turned-off materials and references to them never leave the server; empty lessons and sections are
  dropped. A course whose materials are all off keeps `sections: []` and stays a course.
- A layout that fails `sectionsSchema`, or references a missing material (checked before filtering),
  sends `{ course_error: true }` and no material. A single bad address is left to the renderer.
- The admin preview goes through the same function.
- The content is already in the browser: navigation is `history.pushState` + `useSearchParams`, with no
  server request. Links are real `<a href>`, built from scratch (only `preview`, `lang`, `lesson`).
- One lesson is mounted; changing lesson unmounts the player. Sibling keys must differ (contents panel
  and lesson are both keyed by the lesson shown).
- Reference order in `item_ids` is the order on screen.
- Lesson text (`MarkdownContent course`): headings start under the material title, `##` headings form
  the lesson outline, images need `isCourseUrl`. Plain products and the panel preview pass no `course`.
- License key, renewal, tip-jar, bundle components, access date, footer, branding and preview marker
  live in `p/[slug]/components/AccessParts.tsx` for both screens.

## Tests

`tests/unit/course/view.test.ts`, `tests/course-view.spec.ts` (fixture `tests/helpers/course-fixture.ts`;
`SHOTS_DIR` and `FILM_FILE` save review screenshots).

## Seller editor

`components/ProductFormModal/sections/CourseEditor.tsx` (course) and `ContentDeliverySection.tsx` (plain list,
"Arrange into sections", redirect question). Material fields of both: `MaterialFields.tsx`.

- Every layout change is `applyCourseOps(config, ops, { draft: true })`: the operations of the API, without
  validating an unfinished course. The result sits in `formData.content_config`.
- Save: `useProductForm` runs `validateCourse` first, then the usual product save with `expected_updated_at`.
- A stored course saved without sections (back to the list, redirect) is sent with `sections: []`; the server
  removes it and stores no key. A plain list never gets the key.
- Errors (local or from a 400) are keyed by identifiers (`lib/course/editor.ts` → `fieldErrors`), switch to the
  language of the first one, open the lessons and focus the field. Typed values stay after 400 and 409.
- Lesson id is shared by translations: "Link to a translation" creates the lesson with the other language's id.

Tests: `tests/unit/course/editor.test.ts`, `tests/course-editor.spec.ts`.
