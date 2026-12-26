---
title: "How to protect digital downloads after a sale"
keyword: "how to protect digital downloads"
description: "Learn how to protect digital downloads, limit printing in Google Drive and replace a shared PDF link without making customers buy the pattern again."
topic: products
cover:
  product: "Sweater pattern"
  price: "$12"
  button: "Download"
  result: "Second edition"
draft: true
---

Wondering how to protect digital downloads once someone buys your PDF? You can’t prevent every copy, but you can show the link only to buyers and turn off downloading and printing in Google Drive. If someone shares the address, replace it in the product and stop sharing the original file.

## How to protect digital downloads when customers need a printout?

Suppose you sell a sweater pattern for $12, like Betty in this example. Your customer prints the chart and crosses off each row as she knits. Taking away the print option makes the pattern harder to use. What can you do instead?

1. **Keep the file link behind the checkout.** Share the product page in your knitting group. Put the PDF link where customers go after they pay.
2. **Restrict printing and downloading** for material people can read on screen. Betty could do that for a guide to choosing yarn and still let customers print the chart.
3. **Give customers one place to find updates.** Email them the product page address. If you fix the sleeve instructions next month, they can use that same address to get the corrected pattern.

<figure class="film">
<player-stack src="/assets/blog/bezpieczne-pliki-do-pobrania/film-en.mp4" poster="/assets/blog/bezpieczne-pliki-do-pobrania/film-en.webp" title="Sweater pattern"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/bezpieczne-pliki-do-pobrania/film-en.webp" src="/assets/blog/bezpieczne-pliki-do-pobrania/film-en.mp4"></video></noscript>
<figcaption>Betty replaces a link. A customer who bought the first edition refreshes the page. All data is fictional.</figcaption>
</figure>

## Where does the file link go in Sellf?

1. Upload your PDF to Google Drive. Click **Share**, choose **Anyone with the link** and set the role to **Viewer**. Copy the link.
2. Edit the product in Sellf. Under **What the buyer gets**, click **Add Content Item**.
3. Choose **Download Link**, enter a title, paste the file address and save the product. This works on [the free version of Sellf](/en/#pricing).

<figure><img src="/assets/blog/bezpieczne-pliki-do-pobrania/en/krok-1.webp" alt="Download Link with the title Sweater pattern 2 and a new Google Drive address" width="934" height="406" loading="lazy" class="phone"></figure>

Open the product page in a private browser window. You’ll see the description and price. Only a signed-in buyer with current access sees **Download**. Anyone who gets the underlying Google Drive link can still open the PDF.

<figure><img src="/assets/blog/bezpieczne-pliki-do-pobrania/en/krok-2.webp" alt="Sweater pattern 2 with the Download button on the customer’s page" width="1027" height="235" loading="lazy" class="phone"></figure>

For help setting up the checkout, see [how to sell files and e-books](/en/blog/sprzedaz-plikow-i-ebookow/).

## How do I turn off downloads and printing in Google Drive?

Open **Share**, then **Settings**. Under “People who can download, copy, print, and access”, uncheck the option for viewers. [Google’s sharing guide](https://support.google.com/drive/answer/2494893?hl=en) also explains how to revoke access.

In Sellf, choose **External link** and enter “Read online” under **Button label**. That tells customers they’ll be reading the guide on screen.

A reader can always take a screenshot. A PDF password can travel with the file too. Sellf doesn’t stamp the buyer’s name on each copy, limit downloads or issue links that expire automatically.

## What if someone has already shared the link?

Betty spots her pattern in a knitting group. First she checks the address. If it opens the $12 sales page, she can leave it alone. If it opens the PDF directly, here’s what to do.

1. Upload the pattern as a new file and copy its new address.
2. Replace the address in the existing content item. Change the title to “Sweater pattern 2” and save the product.
3. Delete the old file or stop sharing it. Open the group’s link in a private window to check that it no longer works.

The original buyer refreshes the product page and sees the second edition without spending another $12.

After a [refund](/en/blog/przyjmowanie-zwrotow/) or when [timed access](/en/blog/dostep-na-czas/) ends, the buyer loses sight of the link in Sellf. Even after a refund, any copy already downloaded stays on the buyer’s device.

## Where should I keep each file?

| Material | Storage and delivery |
|---|---|
| Printable chart | Google Drive or Dropbox with **Download Link** |
| Reading guide | Google Drive with downloads disabled and **External link** |
| Large video for editing | Bunny, Cloudflare R2 or Amazon S3 with **Download Link** |
| Weekly plan | Upload a new file to Google Drive each week and replace one link in the product |
