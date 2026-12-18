# Free Contact Extractor: Plan

Date: 2026-12-16. Status: plan only, koi code change nahi hua.

## Maqsad

Company website ka URL do, aur paid API ke baghair yeh milay: public emails, phones, decision-makers
(naam + title), aur har cheez ke saath source page aur excerpt.

## Kya pehle se bana hua hai

| Kaam | Kahan | Halat |
|---|---|---|
| Multi-page crawl, robots.txt, rate limit | `apps/agent/tools/crawler.py`, `scraper.py` | Bana hua |
| mailto, tel, JSON-LD, visible text extraction | `apps/agent/tools/page_facts.py` | Bana hua |
| Naam + title extraction | `extract_contact_evidence` (same file) | Bana hua |
| Preview endpoint | `apps/agent/main.py`, `/internal/website/preview` | Bana hua, sirf email/phone deta hai |
| DNS MX check | `apps/agent/tools/email_verify.py` | Bana hua |
| UI card | `apps/web/app/(dashboard)/companies/page.tsx` | Bana hua |
| SMTP mailbox check | | Nahi hai |
| Email pattern generation | | Nahi hai |

Is liye naya tool nahi banana. Existing preview ko theek aur upgrade karna hai.

## Code padhne se mile gaps

1. Preview decision-makers ko phenk deta hai: `main.py` sirf `{"email", "phone"}` filter karta hai.
2. UI `contact.fetched_at` aur `contact.passage` padhta hai, jabke agent `observed_at` aur `excerpt`
   bhejta hai.
3. `PHONE_REGEX` area code ka pehla digit sirf 2 ya 3 leta hai. Is liye Lahore (042), Islamabad (051),
   Faisalabad (041) ke landline visible text se miss hote hain. `tel:` links phir bhi mil jate hain.
4. `guess_paths` sirf tab chalte hain jab homepage par koi naya same-site link na ho. Preview
   `sitemap.xml` nahi padhta, aur `careers` priority list mein nahi.
5. Cloudflare se chupaye emails (`data-cfemail`) aur `info [at] domain` wale emails decode nahi hote.

## Phases

### Phase 1: jo data pehle se nikal raha hai, woh sahi dikhao

- Preview mein `person` records bhi return karo (naam, title, block mein mila email/phone).
- UI field names theek karo aur "Decision-makers" section add karo.
- Phone regex mein Pakistan ke baqi area codes, tests ke saath. Yeh regex campaign pipeline bhi
  use karti hai, is liye poora agent test suite chalana zaroori hai.

Done: 042/051 number text se milta hai; team page wala naam aur title UI mein source link ke saath
dikhta hai.

### Phase 2: crawl coverage

- Preview mein `/contact`, `/about`, `/team`, `/careers`, `/sitemap.xml` ko hamesha queue karo
  (`official_paths`), 8 pages ki limit ke andar.
- Cloudflare aur `[at]` emails decode karo. Excerpt mein page ka asal text hi rahe.

Done: in cases ke offline HTML fixtures par tests pass hon.

### Phase 3: mailbox verification (SMTP)

- Naya `tools/smtp_verify.py`: MX lookup, phir `RCPT TO`. `DATA` kabhi nahi, yani koi mail nahi jati.
- Pehle ek random address test karo. Server usay bhi accept kare to `CATCH_ALL`.
- Alag button aur endpoint: preview ka API timeout 35s hai aur crawl 30s tak le sakta hai.
- Per-domain rate limit, chhota timeout, aur MX host public IP hona chahiye.

| SMTP jawab | Status |
|---|---|
| 250, aur random address reject | `VERIFIED` |
| 250, aur random address bhi accept | `CATCH_ALL` |
| 550 user unknown | `INVALID` |
| 4xx, timeout, policy block | `UNVERIFIED` |

### Phase 4: pattern emails (sirf aapki approval ke baad)

`AGENTS.md` kehta hai: email kabhi invent nahi karni. Pattern se banaya address (`ahmed.khan@`)
andaza hai, jab tak server usay confirm na kare.

Tajweez:

- Candidate sirf memory mein. Database ya UI mein tabhi aaye jab SMTP `VERIFIED` de.
- Label `GENERATED_PATTERN` ho, "website par mila" wale emails se alag.
- Catch-all domain par koi guess nahi.
- Ek person ke liye zyada se zyada 3 patterns.

Zaroori: `verify_email` MX milne par `LIKELY_VALID` deta hai. Guessed address is function se guzra
to har andaza "likely valid" lagega. Guess ke liye yeh raasta use nahi hoga.

## Hadein

- Is machine se Gmail MX ke port 25 par TCP connection chala (2026-12-16). Server par deploy karein
  to wahan dobara check karna hoga; kai hosting providers port 25 band rakhte hain.
- Port khula hona yeh sabit nahi karta ke mail server sahi jawab dega. Kuch servers sab accept karte
  hain, kuch probe block karte hain.
- Bohat zyada probing se aapka IP blocklist ho sakta hai. Office ke mail wale IP se bulk probing na karein.
- LinkedIn scrape is plan mein nahi.
- Website par team page na ho to decision-maker nahi milega. Khali rahega.
- Jo site JavaScript se render hoti hai uske liye `SCRAPER_BROWSER_FALLBACK` chahiye (default off).

## Constraints

Koi nayi dependency nahi (`dnspython` pehle se hai, `smtplib` standard library). Tests network mock
karenge. Koi DB migration nahi (Phase 1 se 3 preview tak hain). Working tree mein pehle se uncommitted
changes hain, unhe nahi chherna.
