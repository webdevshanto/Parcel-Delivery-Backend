# Postman দিয়ে সম্পূর্ণ API পরীক্ষা

এই folder-এর collection-এ sender registration থেকে parcel delivery confirmation পর্যন্ত request সাজানো আছে। সব request চালাতে **শুধু disposable local/test MongoDB database** ব্যবহার করুন—production database নয়।

## ১. API চালু করুন

`.env`-এ `DB_URL`-কে local test database-এ দিন:

```env
DB_URL=mongodb://127.0.0.1:27017/parcel_delivery_test
PORT=3000
```

এই project Google OAuth ব্যবহার না করলেও `.env`-এর সব required variable চায়। Collection বা environment-এ database URL, `.env` secret, Super Admin password রাখবেন না।

MongoDB চালু করে API শুরু করুন:

```bash
pnpm dev
```

## ২. Postman-এ import ও প্রস্তুতি

1. `Parcel-Delivery-Backend.postman_collection.json` এবং `Parcel-Delivery-Backend-Local.postman_environment.json` import করুন।
2. **Parcel Delivery Backend - Local** environment select করুন এবং `baseUrl` আপনার `PORT` অনুযায়ী মিলিয়ে নিন।
3. Collection-এর **02 - Admin** folder-এ `03 - Login Super Admin` request খুলুন। Body-র placeholder-গুলো স্থানীয় `.env`-এর `SUPER_ADMIN_EMAIL` ও `SUPER_ADMIN_PASSWORD` দিয়ে বদলান। এগুলো environment variable-এ রাখবেন না, collection export/share করার আগে placeholder ফিরিয়ে দিন।
4. **00 - Server health**-এর দুই request চালান। `/live` ও `/ready` দুটিই সফল না হলে পরের ধাপ নয়।

## ৩. প্রথমবার পুরো workflow চালানো

Collection Runner-এ collection select করে request order-এ চালান:

1. **01 - Sender**: sender register/login, profile check, parcel তৈরি এবং sender list-এ parcel verify।
2. **02 - Admin**: delivery person ও receiver register, Super Admin login, account ID খোঁজা, role দেওয়া, parcel approve ও assign।
3. **03 - Delivery**: assigned delivery person login করে `PICKED` → `IN_TRANSIT`; receiver login করে parcel দেখে `DELIVERED` confirmation দেয়। শেষে sender list-এ final status যাচাই হয়।
4. **04 - Additional checks**: sender-এর নিজের role বাড়ানোর চেষ্টা `403` হওয়া যাচাই, আলাদা parcel cancel, refresh token ও logout।

Request body-র test email/password-গুলো fake `example.test` account-এর জন্য নির্দিষ্ট করে দেওয়া আছে; এগুলো `.env` বা Postman variable-এ রাখা হয়নি। Delivery flow-তে receiver account-এর email parcel-এর receiver email-এর সঙ্গে মিলে। Sender, driver ও receiver-এর জন্য একই local test database ব্যবহার করুন।

## ৪. পরেরবার চালানো

Register request-গুলো প্রতি email/database-এ একবারই সফল হবে। Account আগে থাকলে Runner-এ এই তিনটি request uncheck/skip করুন:

- `01 - Register sender (first run only)`
- `01 - Register delivery person (first run only)`
- `02 - Register receiver (first run only)`

প্রতিবার login requests চালালে token ও account ID আবার save হবে। Admin folder-এর “Find ... account ID” requests বিদ্যমান account খুঁজে role-update ধাপের ID variables তৈরি করে।

## ৫. Environment variables

Collection ID, token ও তারিখগুলো স্বয়ংক্রিয়ভাবে environment-এ রাখে:

| Variable | ব্যবহার |
|---|---|
| `baseUrl` | Local API address |
| `senderId`, `deliveryManId`, `receiverId` | Test account IDs |
| `trackingId`, `cancellationTrackingId` | মূল ও cancellation-test parcel |
| `expectedDeliveryDate` | Parcel তৈরির সময় ভবিষ্যৎ তারিখ |
| `accessToken`, `refreshToken` | Sender session |
| `adminAccessToken`, `deliveryAccessToken`, `receiverAccessToken` | Role-specific session |

Token variable-গুলো secret type। Environment export/share করার আগে token মুছে দিন। কোনো email/password environment variable নেই। Protected request-গুলো `Authorization: Bearer <token>` ব্যবহার করে।

## ৬. সাধারণ সমস্যা

- **Connection refused:** `pnpm dev`, `baseUrl` ও `.env`-এর `PORT` পরীক্ষা করুন।
- **`/ready` 503:** MongoDB চালু আছে এবং `.env`-এর `DB_URL` local test database-এ নির্দেশ করছে কি না দেখুন।
- **Registration-এ duplicate email:** সংশ্লিষ্ট register request skip করে login চালান।
- **401:** সঠিক login request চালিয়ে সংশ্লিষ্ট token variable save হয়েছে কি না দেখুন।
- **403 admin request:** Super Admin login সফল হয়েছে, `adminAccessToken` আছে এবং আগে account lookup চালানো হয়েছে কি না নিশ্চিত করুন।
- **Parcel assignment/status ব্যর্থ:** Admin approval/assignment-এর পর driver-এর `PICKED`, `IN_TRANSIT` ক্রমে চালান। Sender শুধু `REQUESTED` parcel cancel করতে পারে।
- **Super Admin login ব্যর্থ:** `.env`-এর credential-এর সঙ্গে request body মিলিয়ে নিন; credentials কখনো collection/environment-এ রেখে share করবেন না।
