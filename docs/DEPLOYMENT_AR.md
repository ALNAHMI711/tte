# دليل نشر صعود

هذا الدليل يشرح النشر الآمن دون وضع أسرار في GitHub أو الواجهة. لا تفعّل التداول الحقيقي أثناء الإعداد الأول؛ ابدأ بـ Paper Trading وBinance Testnet.

## 1. إعداد Supabase

1. أنشئ مشروع Supabase خاصًا بمنصة صعود.
2. من **Authentication → Users** أنشئ مستخدم المشغّل يدويًا.
3. عطّل التسجيل العام من إعدادات المصادقة حتى لا يستطيع الزوار إنشاء حسابات.
4. امنح المشغّل دور الإدارة في `app_metadata` من SQL Editor، بعد استبدال البريد:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
where email = 'operator@example.com';
```

5. طبّق ترحيلات `supabase/migrations` بالترتيب الزمني. لا تطبّق ترحيل الأمان
   `20261212000000_secure_operator_access.sql` قبل إنشاء المشغّل الإداري، وإلا قد تُقفل اللوحة.
   طبّق ترحيل الدفتر الذري `20261215000000_paper_atomic_ledger.sql` بعده، وانشر
   الواجهة المطابقة في الوقت نفسه: بعد هذا الترحيل يصبح فتح/إغلاق/إعادة تعيين
   صفقات Paper عبر RPC فقط، والواجهات الأقدم التي تكتب مباشرة في
   `paper_positions` ستُرفض قصداً.
6. انشر Edge Functions الأربعة مع التحقق من JWT:
   - `admin-pin`
   - `market-data`
   - `platform-verify`
   - `place-order`
7. تأكد أن أسرار Edge Functions تأتي من بيئة Supabase نفسها. لا تضع
   `SUPABASE_SERVICE_ROLE_KEY` أو أسرار Binance في متغيرات `VITE_*`.

مثال بأدوات Supabase CLI، بعد تسجيل الدخول وربط المشروع محليًا:

```bash
supabase link --project-ref <project-ref>
supabase db push
supabase functions deploy admin-pin
supabase functions deploy market-data
supabase functions deploy platform-verify
supabase functions deploy place-order
```

لا تشارك ناتج أوامر يحتوي على مفاتيح في المحادثة أو GitHub.

## 2. متغيرات الواجهة

الواجهة تحتاج فقط:

```dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<public-anon-key>
```

المفتاح العام `anon` مصمم للظهور في المتصفح، لكن الحماية الحقيقية تعتمد على:

- تسجيل دخول المشغّل.
- دور `admin` في `app_metadata`.
- سياسات RLS التي ترفض الزوار والحسابات غير الإدارية.
- تحقق Edge Functions من جلسة المشغّل قبل استخدام Service Role.

## 3. النشر على GitHub Pages

موقع مستودع GitHub يُخدم عادة من مسار فرعي مثل `/tte/`، لذلك يجب ضبط
`VITE_BASE_PATH` أثناء البناء:

```bash
VITE_BASE_PATH=/tte/ \
VITE_SUPABASE_URL=https://<project-ref>.supabase.co \
VITE_SUPABASE_ANON_KEY=<public-anon-key> \
npm run build
```

ثم انشر محتويات `dist/` بالطريقة المعتمدة في المستودع. روابط الأقسام داخل
اللوحة تستخدم Hash Routing مثل `#/markets` و`#/paper`، لذلك تعمل على
الاستضافة الثابتة دون إعادة كتابة مسارات من الخادم.

عند استخدام نطاق مخصص يُخدم من الجذر، استخدم:

```bash
VITE_BASE_PATH=/ npm run build
```

لا تضع ملف `.env.local` في Git. إذا استخدمت GitHub Actions، ضع قيم الواجهة
العامة في Variables، ولا تضع Service Role أو مفاتيح Binance في بناء الواجهة.

## 4. قائمة تحقق قبل أول استخدام

- [ ] التسجيل العام معطّل في Supabase Auth.
- [ ] حساب المشغّل وحده يملك `app_metadata.role = "admin"`.
- [ ] الترحيلات مطبقة بالترتيب.
- [ ] Edge Functions منشورة وتتحقق من JWT والدور الإداري.
- [ ] تم إنشاء PIN إداري جديد من اللوحة.
- [ ] مهلة عدم النشاط مضبوطة على مدة مناسبة.
- [ ] حدود المخاطر وقاطع الدائرة ومفتاح الإيقاف مفهومة ومختبرة.
- [ ] أي مفاتيح Binance قديمة كانت مخزنة قبل تحصين RLS تم تدويرها.
- [ ] مفتاح Binance بلا صلاحية سحب نهائيًا.
- [ ] الاختبار الأول على Paper Trading ثم Binance Testnet.
- [ ] لم يتم تفعيل Live Trading إلا بعد مراجعة منفصلة واختبار كامل.

## ملاحظات البث اللحظي وPWA

- قسم الأسواق يفتح اتصال Binance WebSocket عامًا للقراءة فقط
  (`stream.binance.com`) لأسعار قائمة المراقبة وشموع الرمز المختار.
  لا مفاتيح ولا أوامر عبر هذا الاتصال؛ عند انقطاعه يعيد الاتصال تلقائيًا
  ويبقى تحديث Edge Function كل 30 ثانية بديلًا. إذا منعت شبكة المستخدم
  WebSocket ستعمل اللوحة بالتحديث الدوري وحده.
- تنبيهات الأسعار المحلية وترتيب قائمة المراقبة والاستراتيجية المخصصة
  تُحفظ في متصفح المشغّل فقط ولا تُزامَن مع Supabase؛ إشعارات المتصفح
  تتطلب HTTPS وموافقة صريحة من المشغّل، والتنبيهات المحلية تعمل فقط
  والصفحة مفتوحة والبث متصل (تنبيهات قاعدة البيانات منفصلة).
- الواجهة PWA: عند النشر على HTTPS يمكن تثبيتها على الهاتف. Service
  Worker يخزّن ملفات الواجهة الثابتة من نفس النطاق فقط، ويتجاوز كل
  طلبات Supabase/Binance والطلبات غير GET، والتنقل Network-first حتى
  يصل أي نشر جديد فورًا.

## 5. حدود حالية يجب معرفتها

- مهلة عدم النشاط وPIN الإداري مطبقان في الواجهة/الخادم بحسب الإعداد.
- خيار MFA وقائمة IP في قسم الأمان ليسا مفروضين بعد؛ الواجهة توضح ذلك وتعطّل
  تحريرهما حتى لا توحي بحماية غير موجودة. تفعيلهما الحقيقي يحتاج إعداد
  Supabase MFA وبوابة شبكة/خادم موثوقة واختبارات دخول.
- أسرار المنصات لا تُقرأ من المتصفح بعد ترحيل الأمان، لكنها ما تزال مخزنة
  داخل قاعدة البيانات لتقرأها Edge Functions. التشفير عبر Vault/KMS خارجي
  تحسين لاحق موصى به قبل أي استخدام واسع.
- نتائج Backtest تاريخية وتعتمد على الشموع المغلقة والرسوم والانزلاق
  المدخلة؛ ليست وعدًا أو ضمانًا لأداء مستقبلي.
