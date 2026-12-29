---
title: Course page
description: What a buyer of a course sees, lesson addresses, languages and images.
---

A product with content delivery type **Content Items** whose materials are arranged into sections and lessons opens as a course. A product without sections keeps the plain list of materials.

## Arranging the course

Edit the product and open **What the buyer gets**. Under **Content Delivery**, set **Content Delivery Type** to **Content Items**. This works on a phone too.

1. Add your materials to the list as usual, then click **Arrange into sections**. Choose the lesson language. You get one section and one lesson for each material; nothing changes until you confirm.
2. Name the section. Add more with **Add section**.
3. Open a lesson to change its title, its place (**Move up**, **Move down**, or pick a place under **Move to…** and click **Move**) and its materials. Pick a kind under **Add material** and click **Add**: video, text, link or file, plus **Prompt** and **Image**, which start a text with a ready Markdown fragment.
4. Turn off **Visible to the buyer** to keep a material out of the course without deleting it.
5. For a second language, switch **Lesson language**, add a section and click **Add lesson**. Pick the original under **Link to a translation** and confirm, then add at least one material. The buyer's PL/EN switch then stays in the same lesson.
6. Click **Update Product**. If a field is wrong, its lesson opens with a note next to the field.

![Course editor in the product form](../../assets/course-editor-en.png)

**Back to the list** removes the split into lessons and languages and keeps the materials in course order. Changing the delivery type to a redirect removes the course and its materials; you are asked first. If someone else (for example your AI agent) saved the product while you were editing, the save is refused and your typed text stays in the form. Copy what you need, then reopen the product.

## What the buyer sees

**Start** shows the product name and description, the access status, the end date for timed access, the license key if one was issued, a button to the first lesson and every section with its lessons. Lessons are numbered through all sections of a language. Next to a lesson is its reading time (200 words a minute), or, when the lesson has no text, the first film's duration if it was sent through the API as `config.duration`.

A **lesson** shows one lesson at a time: its materials, links to the second-level headings of its text when there are at least two, and buttons to the previous and next lesson. A material with the same title as its lesson is named once. A link shows the domain it leads to. Turned-off materials are not sent to the browser, and a lesson or section with nothing left to show is left out. The admin preview shows the same lessons and materials as the buyer's page, with sample access details.

The lesson list sits beside the lesson on a computer and folds into **Lessons** on a phone.

## Lesson addresses

```
/pl/p/<product>?lesson=<lesson id>
/pl/p/<product>?lang=en&lesson=<lesson id>
```

Without `lesson` the address opens Start. Each lesson has its own link, so you can open it in a new tab, and Back and Forward work. A visitor without access sees no lesson titles.

## Languages

`lang` is `pl` or `en` and picks the lessons; without it the language of the page is used. The PL/EN switch keeps you in the same lesson when both languages use the same lesson id. When the other language lacks that lesson, its Start page opens with a note. A course in one language shows the switch only when the page is in the other language.

## Images in lesson text

Images need an `https://` address of up to 2,048 characters and a description of 1–300 characters; otherwise the course is not saved. They load lazily and without a referrer. The server that hosts an image still sees the reader's IP address.
