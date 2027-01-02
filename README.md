# Mail Sender

Email bhejne ka tool: leads daalo, har lead ko alag mail jaye, reply yahin save ho.

(Pehle iska naam "Lead Desk" tha. Database ka naam `lead_desk` jaan-boojh kar wahi hai, usme aapka purana data hai. Use mat badalna.)

Kabhi bhi password ya key chat, GitHub ya screenshot me mat dalna. Sab sirf `.env` (computer) ya Render ke **Environment** me.

## 1. Computer par chalao

```bash
npm install
cp .env.example .env
npm start
```

`.env` me kam se kam `MONGODB_URI` bharo. Scraper wala Atlas cluster chalega, data alag database `lead_desk` me jata hai.
Phir kholo: http://localhost:5000

**Login:** apne computer par login nahi hai, tool sirf isi computer se khulta hai. Wapas chahiye to `.env` me `LOGIN=on` aur `ADMIN_PASSWORD`. Render par login hamesha on rehta hai, warna link wala koi bhi tumhare Gmail se mail bhej sakta hai. Wahan `ADMIN_PASSWORD` zaroori hai.

## 2. Render par dalo (optional, par stop-link ke liye zaroori)

1. GitHub repo banao, code push karo (`.env` push nahi hoga).
2. Render: New > Web Service > repo chuno. Build: `npm install`, Start: `npm start`.
3. Environment me `.env` wali values dalo. `PORT` aur `PUBLIC_URL` mat dalo, Render khud deta hai.
4. Atlas > Network Access me `0.0.0.0/0` hona chahiye.

Free Render server bina use ke so jata hai. Jab wo sota hai tab mail nahi jate. Jagne par queue wahin se chalti hai aur beech ke replies bhi aa jate hain. Jagaye rakhne ke liye kisi free uptime service se `https://TUMHARA-APP.onrender.com/healthz` ko 9 se 19 baje tak har 10 minute khulwao. Free ghante tumhari sabhi Render services me bante hain.

## 3. Gmail accounts jodo (Gmail accounts page se)

Google ki Client ID sirf **ek baar** banani hai, usi se jitne chaho Gmail jud jate hain.

1. https://console.cloud.google.com kholo. Upar **New project**, naam "Mail Sender".
2. **APIs & Services > Library**: "Gmail API" dhundho, **Enable**.
3. **OAuth consent screen** ("Google Auth Platform"): app name, apna email, audience **External**. Save.
4. **Clients > Create client**: type **Web application**. **Authorized redirect URIs** me wo address dalo jo **Gmail accounts** page ke **Google keys** box me likha hai (`https://TUMHARA-DOMAIN/api/gmail/callback`).
5. **Audience > Publish app** dabao, status "In production" ho jaye. **Ye step mat chhodna**: "Testing" me login 7 din me khatam ho jata hai. Google privacy page mange to `https://TUMHARA-DOMAIN/privacy` do.
6. Tool me admin se login > **Gmail accounts** page: Client ID aur secret dalo, **Save keys**.
7. **Add Gmail account** dabao, Gmail chuno, dono box (send, read) tick karo. "Google hasn't verified this app" aaye to **Advanced > Go to (your app name)**. Har naye account ke liye yahi button phir se.

Har account se din me **30 mail** (kam kar sakte ho: **Sending rules**). 3 account = 90, 10 account = 300. Ek lead ka reminder aur jawab usi account se jata hai jisse pehla mail gaya tha.

Unverified app me Google lagbhag 100 account tak hi judne deta hai.

## 4. Pehla test (zaroor karo)

1. **E-mail** page: From me apna naam, Subject aur text likho, **Save e-mail**. Side me dikhta hai ki mail kaisa pahunchega.
2. **Send a test to yourself**: apna email dalo, **Send test**. Inbox aur Spam dono dekho.
3. Reply test ke liye **Add lead** me apna doosra email dalo aur **Send to 1 lead** dabao. Us email se reply karo: 1-2 minute me **Replies** me dikhega.

## Roz ka kaam

1. **Leads** page > **Upload a file**: koi bhi Excel sheet (.xlsx) waise hi dalo, format set karne ki zaroorat nahi. Tool khud pehchanta hai ki kaunsa column naam, company, email, phone, city hai (heading galat ho ya ho hi na, tab bhi), ek insaan ke saare email ek lead me jodta hai, aur save se pehle dikhata hai ki kya samjha. Word file (.docx), .csv aur ek saath kai files bhi chalti hain. Purani `.xls` ko Excel me **Save as > .xlsx** karo. Ek-ek karke dalna ho to **Add one lead**.
2. **Send to all** dabao. Bas. Jinko ja chuka hai unko dobara nahi jata.

| Page | Matlab |
|---|---|
| Leads | saare leads ek jagah: upload, add, **Send to all**, ya har lead ke saamne **Send** |
| Not sent | abhi mail nahi gaya. "In line" = line me hai. Kuch leads tick karke sirf unko bhi bhej sakte ho |
| Sent | mail gaya, reply nahi aaya. "Not delivered" = address galat |
| Replies | jinka reply aaya, naya wala peela aur upar. Yahin se jawab do |

- **Subject ya text badla?** Save karo: jo line me hain unko naya text jayega.
- Naam ya company na ho to mail me "there" / "your company" aata hai.
- Upload me jo pehle se hai, ya jiska email aur number dono nahi, wo khud chhoot jata hai. Scraper me "Other" wale rows tabhi aate hain jab tum tick karo.
- **Pause** sab rok deta hai, **Take all back** line khali kar deta hai.
- **Dashboard > Auto mail** on karo: jo "Not sent" me hain aur jo naye lead daaloge, sabko mail khud jata hai. Off karo: line khali ho jati hai, wo leads wapas "Not sent" me aate hain. Reminder ka alag switch **Sending rules** me hai.
- Dashboard ke numbers: **Leads** = saare leads, **E-mails sent** = kul mail (reminder aur jawab bhi), **Replies** = kitne leads ne jawab diya. Delete kiye leads ginti se hat jate hain.
- Computer par chala rahe ho to computer aur `npm start` wali window on rakho. Band ho to mail ruk jate hain, phir wahin se chalte hain.
- Mail ek-ek karke jate hain, har account ke do mail ke beech 20 second (**Dashboard > Sending rules** se badlo), 9 se 19 baje.
- Har Gmail account: roz 30 mail (pehla mail + reminder). Ek lead ke 2-3 email hon to har email par alag mail jata hai, aur har ek 30 me ginta hai. Reminder sirf ek email par. Haath se diya jawab rukta nahi, par ginti me aata hai. Test mail nahi ginte.
- Account **off** karo to usse mail nahi jata, replies aate rehte hain. **Remove** karo to uske replies bhi band.
- 4 din baad ek hi reminder. Reply aate hi sab ruk jata hai.
- **Allowed** sirf unko karo jinhone haan bola. Kaise haan bola, wo likhna padta hai.
- Koi "stop" likhe ya mail ka stop-link dabaye to use kuch nahi jayega.
- **Stop link in e-mails** (Sending rules) band rehta hai: mail saada jata hai, aam personal mail jaisa. Niche "Reply STOP" likha rehta hai.
- "Not sure if it was sent" dikhe to Gmail ka Sent folder dekho. Tool aise mail khud dobara nahi bhejta.
- Gmail me seedha diya hua jawab bhi conversation me aa jata hai.

## 5. Mail spam me na jaye

Koi bhi tool inbox ki guarantee nahi de sakta. Jo tool khud karta hai:

- Har account se roz 30 tak. Mail spam me jane lage to **Sending rules** me gap badhao (180 se 480 second = 3-8 minute). Lead delete karne se ye ginti wapas nahi ghatti.
- Jis address ka domain hi nahi hai, use mail nahi jata ("Not delivered" me dikhta hai). Band karna ho to `.env` me `MX_CHECK=off`.
- Google ki limit aa jaye to wo account 24 ghante ruk jata hai. **Gmail accounts** page par wajah dikhti hai.
- "STOP" aate hi us lead ko kuch nahi jata.
- **E-mail** page par **Spam check** batata hai ki text me kya badalna chahiye.

Jo aapko karna hai:

1. Naya Gmail account ho to pehle hafte **E-mails per account per day** 5-10 rakho, phir dheere badhao.
2. Pehle mail me link aur photo mat daalo. Chhota text, ek sawaal.
3. Test mail Gmail ke alawa Outlook / Yahoo par bhi bhejo aur Spam folder dekho.
4. "Refused as spam" dikhne lage to **Pause** karo aur text badlo.
5. Sirf unhe bhejo jinke kaam ki baat ho. Log "Report spam" dabayenge to account kharab hota hai.

## 6. WhatsApp (abhi chhupa hua hai)

Wapas chahiye to `.env` / Railway / Render me `WHATSAPP=on` daalo aur restart karo. Number, templates aur purani chat sab waise hi milenge.

**Free, 1 click:** WhatsApp page > **Open WhatsApp** > wahan send dabao > **Sent, next**. Reply aaye to lead kholo > **Save their answer**. 20 naye logon se zyada roz mat karo.

**Meta ki official API (optional):** replies khud save, auto-reply, Allowed leads ko bulk.

1. https://developers.facebook.com > Create app > WhatsApp use case. Naya number jodo. Jo number abhi WhatsApp Business app me chal raha hai use seedha mat jodo: dono sath chalane ke liye aam taur par Meta ka partner chahiye.
2. Ye values Render me dalo: `WA_TOKEN` (System user ka permanent token), `WA_PHONE_NUMBER_ID`, `WA_APP_SECRET` (App settings > Basic), `WA_VERIFY_TOKEN` (koi bhi lamba word khud banao).
3. Meta > WhatsApp > Configuration > Webhook: callback `https://TUMHARA-APP.onrender.com/hooks/whatsapp`, wahi verify token, field **messages** subscribe karo.
4. Bulk ke liye Meta me template approve karao, phir WhatsApp page par uska naam dalo. Marketing message ka Meta paisa leta hai. Meta ki current price list dekh lo.

QR scan wale "free bulk WhatsApp" tools isme nahi hain: unse number ban hota hai.

## Tests

`npm test` (poora test: `TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test`). Tests nakli Gmail aur nakli Meta server se chalte hain, koi asli mail nahi jata.

## Railway par deploy

1. **Variables** me dalo: `MONGODB_URI`, `ADMIN_USER`, `ADMIN_PASSWORD`, `SECRET_KEY` (koi bhi lambi random line; Gmail logins isi se lock hote hain, baad me badli to accounts dobara jodne padenge). `PORT` mat dalo, Railway khud deta hai.
2. **Settings > Networking > Generate Domain**, phir dobara deploy karo.
3. Gmail accounts step 3 ke hisaab se **Gmail accounts** page se jodo. Pehle se juda account apne aap list me aa jata hai. (Pehle wale `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` rehne do.)
4. MongoDB Atlas > Network Access: `0.0.0.0/0`.
5. Server par login hamesha on rehta hai.

## AI rewrite

E-mail page > **AI rewrite**: free key daalo (Google AI Studio ya Groq), switch on, Save. Har 30 mail ke baad subject aur text naye shabdon me likhe jate hain; {placeholders}, link aur number wahi rehte hain. AI fail ho to pichhla text jata hai. AI ko sirf aapka template jata hai, leads ka data nahi.
