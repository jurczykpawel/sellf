---
title: "AI agent for online store tasks and sales reports"
keyword: "AI agent for online store"
description: "Use an AI agent for online store tasks in Sellf. Copy three prompts to draft a product, check weekly sales and see which links brought in your buyers."
topic: integrations
cover:
  product: "Winter Soups"
  price: "$9"
  button: "Create draft"
  result: "Ready to review"
draft: true
---

You can use an AI agent for online store tasks like drafting a product and checking sales. Give Claude or Codex a key to your Sellf store, ask for a draft and publish it yourself after a quick read.

Sellf works with Claude Code, Claude Desktop, Codex and Cursor. You can’t connect it this way from a browser chat on Claude.ai or ChatGPT yet. The connection comes built into Sellf. It uses MCP, a common way for AI apps to talk to other tools.

<figure class="film">
<player-stack src="/assets/blog/agent-ai-w-sklepie/film-en.mp4" poster="/assets/blog/agent-ai-w-sklepie/film-en.webp" title="Winter Soups"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/agent-ai-w-sklepie/film-en.webp" src="/assets/blog/agent-ai-w-sklepie/film-en.mp4"></video></noscript>
<figcaption>Sample data. A script runs the request on the note through the same connection an agent uses.</figcaption>
</figure>

## How do I use an AI agent for online store tasks?

Say Kate has a PDF of soup recipes ready to sell for $9. She sends her newsletter on Monday and posts a photo of the tomato soup on Instagram on Wednesday. By Friday she wants to know where to share her next collection. Here are three prompts you can copy.

**1. Draft a product**

> Prepare a draft: Winter Soups, $9, 12 recipes in a PDF. Create an inactive product and keep it off the storefront list. Write two sentences of description. Don’t publish it.

<figure><img src="/assets/blog/agent-ai-w-sklepie/en/draft.webp" alt="Winter Soups marked inactive in Kate’s product list" width="1090" height="146" loading="lazy"></figure>

Kate opens **Products** and checks the price, currency and description. If the agent promises a photo for every recipe and the book only has three, she edits that line. She [adds the file](/en/blog/pierwszy-produkt-z-podpowiedziami/) before putting the book on sale.

**2. Check sales**

> What sold best in the last seven days? Show the product name, number of sales and amount for each. Don’t change anything in the store.

Ten copies at $9 each give Kate $90 in sales. That figure won’t tell her how much she kept after refunds or what she earned after expenses.

**3. Find out where buyers came from**

> Show purchase sources for the last seven days. Compare the newsletter with Instagram. Keep purchases with an unknown source in a separate row. Don’t guess.

[Tag your links](/en/blog/skad-przychodza-kupujacy/) before sending the email. If you paste the same address in both places you may never find out which link led to a sale.

## How do I connect my agent?

Register your Sellf installation for free to create a key. Choosing permissions in the dashboard takes [Pro, a one-time $59 purchase](/en/#pricing). Without Pro a key from the dashboard gives full access, including refunds. Set an expiry date and keep approval prompts on for every change in your AI app.

1. Open **API Keys** and click **Create API Key**.
2. Enter “Kate’s drafts” under **Key Name**. In Pro choose **Products Only**.
3. Open **Show Advanced Options** and set an expiry date.
4. Create the key and copy it now. You’ll only see it once.
5. Follow the [instructions for your app](https://docs.sellf.app/connect-ai-agent/). Put the key in the app’s private configuration. Keep it out of chat.

<figure><img src="/assets/blog/agent-ai-w-sklepie/en/key.webp" alt="Kate’s drafts key with Products Only selected" width="1027" height="576" class="phone" loading="lazy"></figure>

## Which permissions should I give the agent?

| Task | Pro preset | Who takes the last step? |
|---|---|---|
| Draft a product | Products Only | You put it on sale |
| Weekly sales | Read Only | The agent displays the numbers |
| Purchase sources | Read Only | You decide where to share the link |

**Products Only** also allows publishing. Check each change before approving it. You can revoke the key on the same page when you finish. Make a separate key for reports.

## Can other stores do this too?

Yes. [Kajabi](https://www.kajabi.com/pricing) also supports MCP. [systeme.io](https://help.systeme.io/article/9489-how-to-use-systeme-ios-mcp) connects directly to Claude and ChatGPT. It’s an easier option if you want to work in a browser chat.
