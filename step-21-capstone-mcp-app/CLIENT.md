# CLIENT.md — Stockroom, for a neighbourhood grocery store

**Client:** Altaf bhai, owner of a grocery store in my own neighbourhood. This is a real small business, not a role-play. He is happy to be named here.

**Who would use it:** only two people, the owner and one supervisor.

**Dates:** interview 09/12/2026; live demo and acceptance tests at the same time.

His answers are in his own words, in Urdu as he said them, with my English translation under each.


## Discovery notes (interview)

**1. How do you track stock today?**
> "Ek register hai aur kuch cheezein WhatsApp group me likh deta hoon. Mahine ke end me munshi ginti karta hai. Beech me koi cheez khatam ho jaye to tab pata chalta hai jab customer maangta hai."

There is a register, and he writes some things in a WhatsApp group. At the end of the month the
munshi counts. In between, if something runs out he only finds out when a customer asks for it.

**2. What is the single biggest pain point?**
> "Cheezein achanak khatam ho jati hain, khaaskar cooking oil, chawal aur chini. Dusri taraf kuch maal dher laga rehta hai aur expire hone ke qareeb pahunch jata hai. Pata hi nahi chalta kya kam hai aur kya zyada."

Things run out suddenly, especially cooking oil, rice and sugar. On the other side some stock
piles up and gets close to expiry. He cannot tell what is low and what is too much.

**3. How many purchase orders and products?**
> "Taqreeban 25 se 30 orders, 8 se 10 suppliers ko. Products koi 400 ke aas paas hain, lekin asli kaam 60 se 70 cheezon par chalta hai."

About 25 to 30 orders a month, to 8 to 10 suppliers. About 400 products, but the real work happens
on 60 to 70 of them.

**4. What would make you say "yes, I'd pay for this"?**
> "Agar ye mujhe subah bata de ke aaj kya mangwana hai, aur supplier ko order bhi khud bhej de, to paise dunga. Mahine ka 3 se 5 hazaar rupay theek lagta hai. Isse zyada tab, jab saaf dikhe ke nuqsan kam hua."

If it tells him in the morning what to order today, and also sends the order to the supplier
itself, he would pay. Rs 3,000 to 5,000 a month seems fine to him. More only if it is clear that
his losses went down.

### Follow-up answers

- **Ordering today:** he orders from suppliers on WhatsApp, and the supplier's people deliver the
  goods to the shop.
- **Payment:** For a large amount he pays by bank transfer; otherwise he pays cash, up to Rs 50,000. He would also pay for our subscription by bank transfer.
- **Language:** he and his supervisor would chat in Urdu.
- **How he wants orders to work:** the app should make the order, then the owner verifies it and
  sends it himself.
- **Expired stock:** expired products are returned to the supplier.
- **Price:** He said he does not want to pay our full list price every month. We have not agreed a price yet.
- **Cost of the problem:** Altaf bhai said he loses about Rs 30,000 a month because items run out or stay unsold.

## Proposal

**Scope (in), and how it matches what he said:**
- See which products are running low against each product's reorder point, in plain language,
  instead of finding out when a customer asks. This is his "things run out suddenly" pain.
- Make a purchase order from chat. The supervisor can create it, and approving it is an admin-only
  action (the owner), which asks for confirmation first, because it changes stock on hand.
  This matches "order bana de, then malik verify karke send kar dega". The owner then sends the
  order to the supplier himself, the way he does today on WhatsApp.
- One sign-in per person with roles, so only the owner can approve orders or change company
  settings. He has exactly two users, an owner and a supervisor.
- Search supplier terms and return policies by meaning, with a cited answer.
- A dashboard of what is low, what is pending and what the stock is worth.

**Scope (out, for this pass), and why:**
- **Expiry dates and returning expired stock to the supplier.** This is one of his two biggest
  problems, and the app has no expiry date or return record on a product. A real gap, planned for
  the next version, not hidden.
- **A morning "what to order today" message.** The app answers when asked. It does not send a
  message by itself every morning.
- **Sending the order to the supplier from the app.** The app records the order; the owner sends it
  on WhatsApp himself. He said he wants to verify it before it goes, so this is a deliberate
  human step, but sending it automatically is not built.
- **Paying through Stripe.** The plan upgrade uses Stripe card checkout, but he pays by bank
  transfer or cash. For this client the billing flow does not fit.
- **Urdu support is not ready yet.** Altaf bhai and his supervisor want to chat in Urdu. In the live session the app answered an Urdu question in Urdu, but the answer was not clear or correct, so that acceptance test failed. Until this works well, I will not promise full Urdu support. The product data and tool results are in English.
- Product-description semantic search, a real identity provider for single sign-on, and a live
  stock-count import from a warehouse scanner, as in the earlier proposal. None of these were asked
  for, and none are built for this client.

**Price:**
- Our list price is **$29/month** (Pro, 2,000 tool calls/month) and **$99/month** (Team, 10,000 calls/month). At 25 to 30 purchase orders a month plus a daily stock check, this client fits inside Pro. The free tier (100 calls/month) would run out quickly if he checks stock every day.
- Altaf bhai said Rs 3,000 to 5,000 a month felt fine. At about 280 rupees to the dollar, that is roughly $11 to $18. Our $29 price is about Rs 8,100, which is **above what he said he is comfortable with**.
- He told me he loses about Rs 30,000 a month. Rs 3,000 to 5,000 is about 10% to 17% of that loss, and $29 is about 27% of it.
- The cost behind our price is very small (Cloudflare and Neon at this volume are close to zero; see NOTES.md, "Suggested price"), so the price is about the value to him, not the compute.

**Decision:** We have not agreed a price yet. Our list price is $29 a month, which is above what he said he is comfortable with. I will not claim he accepted it.

## Demo notes

Recorded demo of the product (2:37): https://youtu.be/6_nD7FbAdeM. This is my own walkthrough of the
build, not the session with the client.

**Live session with the client:** This took place in his store and lasted about 20 minutes. I used the app while Altaf bhai watched the screen.

**His feedback:** He said the app was good and useful.

## Acceptance tests

| # | Test (in the client's words) | Result |
| --- | --- | --- |
| 1 | "Mujhe dikhao kaun si cheezein kam hain." (what is running low) | pass |
| 2 | Supervisor makes a purchase order, then the owner approves it. | pass |
| 3 | Ask what a supplier's return terms say for damaged stock. | fail in the live session |
| 4 | "How is the stock doing overall?" (dashboard) | pass |
| 5 | Ask one question in Urdu. | fail |

**Summary:** 3 of 5 acceptance tests passed in the live session. Test 5 failed, and test 3 was not completed. Here is why.

**Test 3:** It was not completed during the live session because I could not remember the exact question Altaf bhai wanted to ask, which was about damaged stock, so the test was not completed. 

**Test 5:** The answer came in Urdu, but it was not clear or correct. 