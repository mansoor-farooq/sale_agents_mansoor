# QA Report aur Claude Handoff

**Tareekh:** 18 Dec 2026 | **Zaban:** Roman Urdu | **Scope:** Internal browser, fresh campaign, runtime aur source-code review.

## Jo live test mein dekha
- Fresh one-company campaign: Karachi / Sindh / SITE, Food & Beverage, Custom ERP; purane lead records open nahi kiye, outreach/approval nahi ki.
- Campaign `FAILED`: discovered 0, researched 0, qualified 0, linked leads 0; 2 error entries.
- Saved errors: Overpass primary endpoint HTTP 502; fallback endpoint se JSON decode failure. App result ko public search se independently match karne ke liye koi campaign company mili hi nahi; is liye 100% real-data claim verify nahi hua.
- Independent internal-browser search par Karachi food companies ke public results mile, magar exact SITE location aur app-campaign match confirm nahi hua; inhein lead ke taur par import nahi kiya.
- Pichle live QA ka city mismatch: Hyderabad target ke bawajood Lahore candidate aaya. Is turn mein purana lead khola nahi.

## Confirmed gaps / bugs
1. **Discovery gate:** `apps/agent/agents/a1_discovery.py` pehle kisi bhi source error + zero candidates ko total-source failure samajh kar run rokta tha, chahe doosra source valid `EMPTY` response de. Is se partial provider outage aur complete outage mix ho rahe the.
2. **OSM dependency:** do public Overpass endpoints fail hue; source outage ki wajah se is run mein koi company nahi aayi. Endpoint outage app ke control mein nahi, lekin fallback/reporting aur retry behavior ko resilient hona chahiye.
3. **Evidence visibility:** current run config mein Wikidata enabled tha, lekin saved stage result se yeh prove nahi hota ke usne valid empty jawab diya ya skip hua. Run report ko har source ka `OK / EMPTY / ERROR / SKIPPED` aur endpoint evidence rakhna chahiye.
4. **Geography/data mismatch:** pichle Hyderabad run mein Lahore company aayi; city/province/area ko candidate evidence par hard gate aur mismatch ko rejected reason banana zaroori hai.
5. **Campaign counts mismatch:** dashboard reconciliation mein ek purane run ke 0 qualified vs 1 linked row ka variance dikhaya. Purane record ki detail yahan jaan-boojh kar inspect nahi ki.
6. **Contact score mismatch:** pichle UI QA mein 0 decision makers/0 verified emails ke bawajood DM Reachability 90% dikh rahi thi; score aur visible contacts ko ek hi source-of-truth se calculate/refresh karna hai.
7. **Login/refresh QA gap:** Claude ke live-browser handoff mein Cherish page sign-in par redirect hui; Claude ne password enter nahi kiya. Is liye us session ka Refresh/Enrich retest complete nahi hua.
8. **Dev launcher/runtime:** ek `npm run dev` run API health ke 90-second gate par fail hua aur launcher ne web/agent bhi band kar diye. API ko alag start karne par compile clean, routes start aur `/api/health` HTTP 200 mila; baad ke root launch mein teeno services ready hue. Pehle timeout ka exact root cause abhi conclusive nahi.
9. **Extraction flags vs tests:** Claude ke mutabiq `.env` mein saat extraction switches ON kiye; sirf count/state check ki, koi secret/value report nahi ki. Is config ke saath full suite mein 562 pass / 4 fail hue; failures purani OFF-mode expectations se related the. Test process mein switches OFF override karke full suite 566/566 pass hui; ON-mode ka full-suite acceptance abhi define/verify karna baqi hai.

## Is workspace mein ab tak ka status
- A1 gate ab `OK/EMPTY` source provenance dekh kar total failure decide karta hai; regression tests: partial outage + valid empty = continue, all sources fail = review-required fail. Focused result 2/2 pass.
- Root launcher ka web probe timeout 45 seconds kiya; `node --check` / `git diff --check` chalaye. Root `npm run dev` baad mein “all services are ready” par pahuncha; ports 5000, 5001, 5002 ne HTTP 200 diya.
- Full agent suite: process-only OFF overrides ke saath 566 passed. All-ON config par 4 test failures ka isolation/fix aur ON-mode full validation abhi baqi hai.
- Latest internal-browser login / post-fix campaign rerun nahi kiya—owner ne is handoff mein sirf report manga. Changes push nahi kiye. `.env`, `.gravitas/` aur pehle se maujood `bugs/` ko edit/stage nahi kiya.

## Claude ke liye copy-ready prompt
Is report aur current repository state ko review karo; apne/owner ke existing changes overwrite mat karo. Roman Urdu mein implementation se pehle root causes confirm karo. A1 discovery ko source provenance ke mutabiq classify karo: all-failed, partial outage, valid-empty aur successful candidates alag hon; har source ka `OK/EMPTY/ERROR/SKIPPED` reason visible ho. Geography mismatch par city/province/area evidence gate lagao; dashboard totals, campaign-linked rows aur DM reachability score ko reconcile karo. Root `npm run dev` ko cold start, slow compile, API delay aur kisi ek child ke exit par safely verify karo; partial stack aur false “healthy” detection na rahe. `.env` ke secrets/values print na karo; owner ke ON flags preserve karo aur tests ko ON/OFF dono modes mein valid tareeqe se chalao—assertions weaken na karo. Internal browser mein sirf ek nayi one-company campaign chalao, purane leads na kholo, result ko official/public source se field-by-field cross-check karo; source URL/evidence ke baghair kisi field ko verified mat bolo. Login ke liye owner ke pehle diye credentials sirf app session mein use karo, file/prompt/log mein nahi. Tests, typecheck/build, security/reliability review aur live health results exact commands/output ke saath report karo; approval/outreach na karo; sab checks pass hone ke baad hi owner-authorized Git backup/push karo.
