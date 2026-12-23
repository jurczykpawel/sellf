---
title: "How to sell ebooks on your own website, simply"
keyword: "sell ebooks on your own website"
description: "How to sell an ebook from your own site with access after payment: where the file lives, what the buyer sees and what is left after Stripe fees."
topic: products
cover:
  product: "PDF e-book"
  price: "$19"
  button: "Buy and download"
  result: "File access after payment"
draft: true
---

To sell ebooks on your own website you give the reader a buy button, and after payment the product with a **Download** button opens for their email. In Sellf the file stays on your cloud drive and you paste a link to it into the product. The money goes to your own Stripe account.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-plikow-i-ebookow/film-en.mp4" poster="/assets/blog/sprzedaz-plikow-i-ebookow/film-en.webp" title="Selling an e-book with Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-plikow-i-ebookow/film-en.webp" src="/assets/blog/sprzedaz-plikow-i-ebookow/film-en.mp4"></video></noscript>
<figcaption>From adding the file to a product to the buyer’s Download button, with sample data.</figcaption>
</figure>

## How do you sell ebooks on your own website?

You need three things: the file, a page that describes it and a checkout. Sellf gives you the product page and the checkout. You can send readers straight to that page or embed the checkout on your own. You run Sellf on your own cloud accounts or a VPS, so somebody has to set it up and keep it updated.

Where does the file live? Not in Sellf. Upload it to Google Drive, Dropbox, OneDrive or Cloudflare R2, for example, and copy its HTTPS address. Then:

1. Add a product and set the price.
2. In **What the buyer gets**, click **Add Content Item**.
3. Choose **Download Link**, type a title and paste the file address.

   <figure><img src="/assets/blog/sprzedaz-plikow-i-ebookow/en/krok-1-plik.webp" alt="Content item of a product: a download link with a title and a file address" width="1440" height="900" loading="lazy"></figure>

4. Save the product and make a test purchase.

## What the buyer sees after paying

A buyer without an account gets a sign-in link at the email they typed. One click opens the product page, where they download the file. A signed-in buyer has the product right away. The purchase also stays under **My Products**, so nobody has to dig for an old attachment.

<figure><img src="/assets/blog/sprzedaz-plikow-i-ebookow/en/krok-2-pobierz.webp" alt="The purchased e-book page with a Download button" width="1440" height="900" loading="lazy"></figure>

The sign-in emails are sent by the authentication service (Supabase), so set up its email sending before launch and check that the message arrives.

## What is left from a $19 e-book

Example: Olivia sells a template e-book for $19. Sellf takes no commission on the sale. You pay Stripe, which charges a US account 2.9% plus 30 cents for a domestic card ([Stripe pricing](https://stripe.com/pricing), checked on 23 December 2026).

- fee: 2.9% of $19 is $0.55, plus $0.30, so $0.85,
- left: $18.15 from one sale,
- after 100 sales: $1,814.90.

Other countries and foreign cards have their own rates. Add hosting, which can be free at the start. Sales tax, VAT, invoices and your business registration are the seller’s job, so settle them before the first sale.

## What to watch out for

Sellf shows the link only to someone with access to the product. The buyer can still copy the address and pass it on, because the file itself sits with your storage provider. Sellf does not stamp PDFs or count downloads. If that matters to you, choose a tool that does.

Wondering what else to offer with the e-book? A set of templates as a cheaper add-on works as an example. Read [how to add a second product at checkout](/en/blog/jak-zwiekszyc-wartosc-zamowienia/).

See [what the free version of Sellf and Pro include](/en/#pricing).
