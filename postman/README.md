# Postman দিয়ে API পরীক্ষা

এই folder-এ API চালানোর জন্য একটি Postman collection ও একটি local environment আছে। Collection-টি ধাপে ধাপে সাজানো, তাই request-এর নামের নম্বর অনুযায়ী চালান।

## ১. আগে যা লাগবে

- Node.js ও dependencies ইনস্টল করা
- MongoDB চালু থাকা
- `.env`-এ MongoDB-এর **আলাদা local/test database**-এর `DB_URL` দেওয়া
- Google OAuth না চালালেও `.env`-এ project-এর সব required variable দেওয়া

উদাহরণ:

```env
DB_URL=mongodb://127.0.0.1:27017/parcel_delivery_test
PORT=3000
```

`.env`-এর secret বা database URL Postman collection-এ রাখবেন না। Production database দিয়ে এই collection চালাবেন না। Collection-এ test sender-এর email ও password Register/Login request-এর body-তে fixed দেওয়া আছে।

API চালু করুন:

```bash
pnpm dev
```

## ২. Postman-এ import করুন

1. Postman খুলে **Import** চাপুন।
2. `Parcel-Delivery-Backend.postman_collection.json` import করুন।
3. `Parcel-Delivery-Backend-Local.postman_environment.json` import করুন।
4. Environment selector থেকে **Parcel Delivery Backend - Local** বেছে নিন।
5. `baseUrl` আপনার server address/port-এর সঙ্গে মিলিয়ে নিন। Default: `http://localhost:3000`।

## ৩. Request চালানোর ক্রম

### ধাপ ০ — Server health

Collection-এর **00 - Server health** folder:

| Request | কী যাচাই করে | প্রত্যাশিত ফল |
|---|---|---|
| `01 - Check server is running` | API process সাড়া দিচ্ছে কি না | `200`, `status: alive` |
| `02 - Check database is ready` | MongoDB connected কি না | `200`, `database: connected` |

দ্বিতীয় request ব্যর্থ হলে account বা parcel flow চালাবেন না। MongoDB চালু আছে কি না এবং local `.env`-এর `DB_URL` ঠিক কি না দেখুন।

### ধাপ ১ — Sender ও parcel flow

Collection-এর **01 - Sender account and parcel journey** folder-এ request-গুলো উপর থেকে নিচে চালান:

1. `01 - Register a new sender` — fixed email দিয়ে test sender account তৈরি করে। প্রতি database-এ একবার চালান; account আগে থাকলে এই ধাপ skip করুন।
2. `02 - Login and save tokens` — login করে access ও refresh token রাখে।
3. `03 - Read my profile` — token দিয়ে নিজের profile পড়ে।
4. `04 - Update my profile` — test account-এর নাম বদলায়।
5. `05 - Create a test parcel` — parcel তৈরি করে tracking ID রাখে।
6. `06 - List my parcels` — sender-এর parcel list করে।
7. `07 - Cancel the test parcel` — সদ্য তৈরি `REQUESTED` parcel cancel করে।
8. `08 - Refresh access token` — refresh token দিয়ে নতুন access token নেয়।
9. `09 - Logout and clear saved tokens` — শেষে token variables মুছে দেয়।

**Collection Runner** খুলে collection select করুন, request order ঠিক আছে দেখে **Run** চাপুন। আলাদা করে চালালে আগের request-এর environment variables আগে তৈরি থাকতে হবে।

## ৪. Environment variables

| Variable | কাজ |
|---|---|
| `baseUrl` | API address |
| `senderId` | Register response থেকে স্বয়ংক্রিয়ভাবে সংরক্ষিত ID |
| `accessToken` | Login/refresh response থেকে সংরক্ষিত token |
| `refreshToken` | Login response থেকে সংরক্ষিত refresh token |
| `trackingId` | Create parcel response থেকে সংরক্ষিত tracking ID |
| `expectedDeliveryDate` | Parcel create-এর জন্য ভবিষ্যতের তারিখ |

Token variable-গুলো secret type-এ রাখা হয়েছে। Postman-এ এগুলো share বা export করার আগে পরীক্ষা করুন।

Test email ও password Register/Login request-এর body-তে আছে; এগুলো environment variables নয়। নতুন test account চাইলে দুই request-এর body-তে একই নতুন email/password দিন।

## ৫. Authentication-এর নোট

Protected API-তে `Authorization` header-এ raw access token যায়—বর্তমান middleware `Bearer ` prefix আশা করে না। Collection-এ header আগে থেকেই set করা আছে.

Refresh request refresh token-টি cookie-তে পাঠায়। Google OAuth ও Admin-only request এই basic sender workflow-তে নেই; সেগুলোর জন্য আলাদা test account/configuration লাগবে।

## ৬. সাধারণ সমস্যা

- **Connection refused:** `pnpm dev` চলছে কি না, `baseUrl` এবং `PORT` মিলেছে কি না দেখুন।
- **Readiness 503:** MongoDB চালু আছে কি না এবং `.env`-এর `DB_URL` যাচাই করুন।
- **401/403:** Login request সফল হয়েছে কি না এবং `accessToken` environment-এ আছে কি না দেখুন।
- **Validation error:** Request body-র field, email, Bangladesh phone format, password rules ও delivery date যাচাই করুন।
- **Duplicate email:** Test sender আগে register করা থাকলে Register request skip করে Login থেকে শুরু করুন। আলাদা account চাইলে Register ও Login—দুই request-এই একই নতুন email/password দিন।
- **Parcel cancel ব্যর্থ:** Parcel-এর বর্তমান status `REQUESTED` থাকতে হবে।
