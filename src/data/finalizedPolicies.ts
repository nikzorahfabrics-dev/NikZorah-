import type { PolicyDocumentDoc, PolicySlug, PublicationInfoDoc } from '../types/nikzorah';
import { OFFICIAL_WHATSAPP_INTL, OFFICIAL_WHATSAPP_LOCAL, PUBLIC_SUPPORT_EMAIL } from '../../shared/businessPolicy';

export const POLICY_ORDER: PolicySlug[] = [
  'shipping',
  'terms',
  'return',
  'privacy',
  'cancellation',
  'faq',
];

export const OFFICIAL_BUSINESS_CONTACT = {
  brand: 'NikZorah Group of Companies',
  whatsapp: OFFICIAL_WHATSAPP_INTL,
  whatsappLocal: OFFICIAL_WHATSAPP_LOCAL,
  email: PUBLIC_SUPPORT_EMAIL,
  country: 'Pakistan',
  courier: 'Available Courier Services',
  supportHours: '24/7 Online Support',
  businessModel: 'Retail Only',
  paymentMethod: 'Advance Delivery Charges + Cash on Delivery (COD) / JazzCash',
};

export const DEFAULT_PUBLICATION_INFO: PublicationInfoDoc = {
  policyId: 'publication',
  effectiveDate: 'To be confirmed before publication.',
  lastUpdatedDate: 'To be confirmed before publication.',
  legalBusinessName: 'To be confirmed.',
  registeredBusinessAddress: 'To be provided.',
  returnAddress: 'To be provided privately to eligible customers when required.',
  applicableLawEn:
    'Pakistan and the relevant provincial consumer protection laws, subject to legal review.',
  applicableLawUr:
    'پاکستان اور متعلقہ صوبائی صارفین کے تحفظ کے قوانین، قانونی جائزے سے مشروط۔',
};

export const DEFAULT_POLICIES: Record<PolicySlug, PolicyDocumentDoc> = {
  shipping: {
    policyId: 'shipping',
    titleEn: 'Shipping & Delivery Policy',
    titleUr: 'شپنگ اور ڈیلیوری پالیسی',
    bodyEn: `### 1.1 Delivery Coverage
NikZorah Group of Companies operates strictly as a Retail-Only store and currently delivers across Pakistan through trusted and available courier services.

### 1.2 Courier Service
All orders are shipped through available courier services.

### 1.3 Delivery Time
- Estimated delivery: 3–5 working days after dispatch.
- Remote locations and unforeseen circumstances may require additional time.
- Working days exclude applicable public holidays.
- Delivery estimates are not guaranteed.

### 1.4 Shipping Charges
- Standard delivery charge: PKR 300 per order when ordering fewer than 5 items total.
- Free Delivery: Orders containing 5 or more total product units qualify for Free Delivery (PKR 0) regardless of the PKR order total.
- Orders with 1 to 4 total items are charged a flat PKR 300 delivery fee.
- The final product total, delivery charges, advance delivery payment, and remaining COD amount are displayed clearly at checkout.

### 1.5 Payment (Advance Delivery + COD)
- For orders with fewer than 5 items, the PKR 300 delivery charge is paid in advance after order confirmation.
- For orders with 5 or more items qualifying for Free Delivery, the advance delivery payment is PKR 0.
- The remaining product total is payable via Cash on Delivery (COD) to the courier upon parcel receipt.

### 1.6 Order Processing
Orders may be verified before dispatch. Incorrect or incomplete delivery information may cause delays.

### 1.7 Tracking
Customers may contact support to request shipment and tracking information.

### 1.8 Delivery Problems
For delayed, missing or incorrectly delivered parcels, contact our support team within 24 hours of parcel receipt (or expected delivery date) with your order number.`,
    bodyUr: `### 1.1 ڈیلیوری کا دائرہ
نک زورا گروپ آف کمپنیز خالصتاً ایک ریٹیل اسٹور ہے اور فی الحال پورے پاکستان میں قابلِ اعتماد کورئیر سروسز کے ذریعے ڈلیوری فراہم کرتا ہے۔

### 1.2 کورئیر سروس
تمام آرڈرز دستیاب کورئیر سروسز کے ذریعے ارسال کیے جاتے ہیں۔

### 1.3 ڈیلیوری کا وقت
- متوقع ڈیلیوری: ڈسپیچ کے بعد 3 سے 5 کاروباری دن۔
- دور دراز علاقوں یا غیر معمولی حالات میں مزید وقت لگ سکتا ہے۔
- سرکاری تعطیلات کاروباری دنوں میں شامل نہیں ہوں گی۔
- ڈیلیوری کا وقت متوقع ہے، ضمانت شدہ نہیں۔

### 1.4 شپنگ چارجز
- معیاری ڈیلیوری چارجز: 5 سے کم آئٹمز کے آرڈر پر 300 روپے فی آرڈر۔
- مفت ڈیلیوری: آرڈر کی کل رقم (PKR) سے قطع نظر، 5 یا اس سے زائد مصنوعات/آئٹمز کے آرڈر پر ڈیلیوری بالکل مفت (0 روپے) ہوگی۔
- 1 سے 4 آئٹمز والے آرڈر پر 300 روپے معیاری ڈیلیوری فیس لاگو ہوگی۔
- چیک آؤٹ پر پروڈکٹس کی کل رقم، ڈیلیوری چارجز، پیشگی ڈیلیوری ادائیگی اور باقی کیش آن ڈیلیوری (COD) رقم واضح طور پر دکھائی جاتی ہے۔

### 1.5 ادائیگی (پیشگی ڈیلیوری + کیش آن ڈیلیوری)
- 5 سے کم آئٹمز کے آرڈر پر 300 روپے ڈیلیوری چارجز آرڈر کی تصدیق کے بعد پیشگی ادا کیے جاتے ہیں۔
- 5 یا اس سے زائد آئٹمز پر مشتمل مفت ڈیلیوری آرڈرز کے لیے پیشگی ڈیلیوری ادائیگی 0 روپے ہوگی۔
- باقی پروڈکٹ کی رقم پارسل وصول کرتے وقت کورئیر کو Cash on Delivery (COD) کے ذریعے ادا کی جاتی ہے۔

### 1.6 آرڈر کی تصدیق
ڈسپیچ سے پہلے آرڈر کی تصدیق کی جا سکتی ہے۔ غلط یا نامکمل ڈیلیوری معلومات کی وجہ سے تاخیر ہو سکتی ہے۔

### 1.7 ٹریکنگ
پارسل کی ٹریکنگ کے لیے آرڈر نمبر کے ساتھ ہماری سپورٹ ٹیم سے رابطہ کریں۔

### 1.8 ڈیلیوری کے مسائل
تاخیر، گمشدہ پارسل یا غلط ڈیلیوری کی صورت میں پارسل وصول ہونے کے 24 گھنٹوں کے اندر آرڈر نمبر کے ساتھ ہماری سپورٹ ٹیم سے رابطہ کریں۔`,
  },

  terms: {
    policyId: 'terms',
    titleEn: 'Terms & Conditions',
    titleUr: 'شرائط و ضوابط',
    bodyEn: `### 2.1 Acceptance
By accessing the NikZorah Fabric website or placing an order, customers agree to these Terms & Conditions.

### 2.2 Customer Information
Customers must provide accurate names, phone numbers, email addresses and delivery addresses.

### 2.3 Products and Descriptions
We make reasonable efforts to display accurate product descriptions, photographs, fabric specifications and prices.

Actual colors may vary slightly due to lighting, photography and screen settings.

All product specifications are based on the information displayed in the relevant product listing.

### 2.4 Pricing & Delivery Calculation
- All prices are displayed in Pakistani Rupees (PKR).
- Standard delivery charges are PKR 300 for orders with fewer than 5 total product units.
- Orders with 5 or more total product units qualify for Free Delivery regardless of PKR order total.
- Prices and promotions may change.
- The checkout breakdown displays the product total, delivery charges, advance delivery payment, and remaining Cash on Delivery (COD) amount.

### 2.5 Orders and Availability
All orders are subject to product availability and verification.

NikZorah Fabric may contact customers to confirm orders before dispatch.

If an item becomes unavailable after an order is placed, customers will be informed and offered an appropriate resolution.

### 2.6 Payment
- NikZorah Fabric follows an Advance Delivery Charges + Cash on Delivery (COD) payment model.
- Standard delivery charges (PKR 300 when ordering fewer than 5 items) are payable in advance upon order confirmation; orders with 5 or more items have PKR 0 advance delivery fee.
- The remaining product total must be paid in cash to the courier upon parcel delivery.

### 2.7 Retail-Only Store
NikZorah Fabric serves retail customers directly across Pakistan.

- All catalog listings, promotions, and pricing shown on the website apply uniformly to retail shoppers.
- Minimum or bulk wholesale accounts are not offered on this storefront.

### 2.8 Intellectual Property
Website branding, logos, original photographs, graphics and content belonging to NikZorah Fabric may not be reproduced or commercially used without permission.

### 2.9 Website Availability
We aim to maintain website availability but cannot guarantee uninterrupted access at all times.

### 2.10 Policy Changes
These Terms & Conditions may be updated when necessary. Updated versions will be published on the website.

### 2.11 Consumer Rights
Nothing in these Terms & Conditions is intended to exclude rights or remedies that customers are entitled to under applicable law.`,
    bodyUr: `### 2.1 شرائط سے اتفاق
NikZorah Fabric کی ویب سائٹ استعمال کرنے یا آرڈر دینے سے صارف ان شرائط و ضوابط سے اتفاق کرتا ہے۔

### 2.2 صارف کی معلومات
صارف کو اپنا درست نام، فون نمبر، ای میل اور ڈیلیوری کا پتہ فراہم کرنا ہوگا۔

### 2.3 مصنوعات کی تفصیلات
ہم مصنوعات کی تصاویر، کپڑے، تفصیلات اور قیمتیں درست دکھانے کی کوشش کرتے ہیں۔

روشنی، فوٹوگرافی اور اسکرین کی وجہ سے اصل رنگ میں معمولی فرق ہو سکتا ہے۔

### 2.4 قیمتیں اور ڈیلیوری کا حساب
- تمام قیمتیں پاکستانی روپے (PKR) میں ہوں گی۔
- 5 سے کم آئٹمز کے آرڈر پر معیاری ڈیلیوری چارجز 300 روپے ہوں گے۔
- آرڈر کی کل رقم (PKR) سے قطع نظر، 5 یا اس سے زیادہ آئٹمز والے آرڈر پر مفت ڈیلیوری ہوگی۔
- قیمتوں اور پروموشنز میں تبدیلی ممکن ہے۔
- چیک آؤٹ پر پروڈکٹس کی رقم، ڈیلیوری چارجز، پیشگی ڈیلیوری ادائیگی اور باقی کیش آن ڈیلیوری (COD) رقم دکھائی جائے گی۔

### 2.5 آرڈرز اور دستیابی
تمام آرڈرز اسٹاک اور تصدیق سے مشروط ہوں گے۔

اگر آرڈر کے بعد کوئی پروڈکٹ دستیاب نہ رہے تو صارف کو مطلع کیا جائے گا۔

### 2.6 ادائیگی
- NikZorah Fabric میں پیشگی ڈیلیوری چارجز + باقی کیش آن ڈیلیوری (COD) ادائیگی کا نظام نافذ ہے۔
- 5 سے کم آئٹمز کے آرڈر پر 300 روپے ڈیلیوری چارجز آرڈر کی تصدیق کے وقت پیشگی ادا کیے جاتے ہیں، جبکہ 5 یا زائد آئٹمز پر پیشگی ڈیلیوری فیس 0 روپے ہے۔
- باقی رقم پارسل وصول کرتے وقت کورئیر کو ادا کرنا ضروری ہے۔

### 2.7 خالصتاً ریٹیل اسٹور
NikZorah Fabric پورے پاکستان میں براہِ راست ریٹیل صارفین کو خدمات فراہم کرتا ہے۔

- ویب سائٹ پر موجود تمام مصنوعات، قیمتیں اور پروموشنز یکساں طور پر ریٹیل صارفین کے لیے ہیں۔
- اس اسٹور پر ہول سیل یا ری سیلر اکاؤنٹس فراہم نہیں کیے جاتے۔

### 2.8 دانشورانہ ملکیت
برانڈ کا لوگو، تصاویر، گرافکس اور اصل مواد اجازت کے بغیر نقل یا تجارتی طور پر استعمال نہیں کیا جا سکتا۔

### 2.9 ویب سائٹ کی دستیابی
ہم ویب سائٹ کی دستیابی برقرار رکھنے کی کوشش کرتے ہیں، تاہم مسلسل دستیابی کی ضمانت نہیں دیتے۔

### 2.10 صارفین کے قانونی حقوق
یہ شرائط صارفین کے ان قانونی حقوق کو ختم نہیں کرتیں جو قابلِ اطلاق قوانین کے تحت حاصل ہیں۔`,
  },

  return: {
    policyId: 'return',
    titleEn: 'Return & Refund Policy',
    titleUr: 'واپسی اور ریفنڈ پالیسی',
    bodyEn: `### 3.1 Eligible Returns
Returns are accepted only if:
- The product arrives damaged.
- The product is defective.
- The wrong product is delivered.

Change-of-mind returns and returns based solely on personal preference are not accepted.

### 3.2 Reporting Deadline (24 Hours)
Customers must report the issue within 24 hours of receiving the parcel.

### 3.3 Required Evidence
Customers should provide:
- Order number.
- Clear photographs of the product.
- Photographs of packaging, where relevant.
- Video evidence where available.
- A description of the problem.

### 3.4 Product Condition
The product must remain unused and unwashed.

Customers should not stitch, alter, wash or otherwise use a disputed product before the complaint is reviewed.

Original packaging and tags should be retained where possible.

### 3.5 Sale Items
Sale and discounted items are not eligible for change-of-mind returns.

However, defective, damaged or incorrectly delivered sale products can still be reported within 24 hours and reviewed under applicable consumer rights.

### 3.6 Exchange
Exchange is available only for damaged, defective or incorrectly delivered products, subject to verification and availability.

### 3.7 Return Shipping Charges
Return courier charges depend directly on responsibility for the issue:
- Customer Change-of-Mind Exception: If a return is approved strictly as a change-of-mind or customer-preference exception, the customer is responsible for paying the return courier charges.
- Verified NikZorah Mistake: If the complaint is confirmed to be a mistake from NikZorah (such as a damaged, defective, or wrong item delivered), NikZorah covers and bears the return courier charges.

### 3.8 Refund Method
After a return is approved:
- Refunds will be made through the original payment method where applicable.
- For COD orders, refunds may be issued by bank transfer.
- Customers will be asked to provide bank details securely after refund approval.
- Customers should never share PINs, passwords, OTPs or card security codes.

### 3.9 Refund Processing Time
Approved refunds are generally processed within 3–5 working days after approval.

Bank processing times may vary.

### 3.10 Non-Eligible Reasons
Returns are not accepted solely because of:
- Change of mind.
- Personal preference.
- Incorrect selection by the customer.
- Minor color differences caused by lighting or screen settings.
- Products that have been washed, used or altered.

These exclusions do not remove rights relating to defective or incorrectly supplied goods under applicable law.

### 3.11 Contact
WhatsApp: +92 306 5257564
Email: ${PUBLIC_SUPPORT_EMAIL}`,
    bodyUr: `### 3.1 ریٹرن کی اجازت
صرف درج ذیل صورتوں میں ریٹرن کی درخواست قبول کی جائے گی:
- پروڈکٹ خراب حالت میں موصول ہو۔
- پروڈکٹ میں کوئی نقص ہو۔
- غلط پروڈکٹ ڈیلیور کی گئی ہو۔

ذاتی پسند تبدیل ہونے کی بنیاد پر ریٹرن قبول نہیں ہوگا۔

### 3.2 شکایت کی مدت (24 گھنٹے)
پارسل وصول ہونے کے 24 گھنٹوں کے اندر شکایت درج کروانا ضروری ہے۔

### 3.3 ضروری ثبوت
صارف درج ذیل معلومات فراہم کرے:
- آرڈر نمبر۔
- پروڈکٹ کی واضح تصاویر۔
- ضرورت کے مطابق پیکنگ کی تصاویر۔
- دستیاب ہونے کی صورت میں ویڈیو۔
- مسئلے کی تفصیل۔

### 3.4 پروڈکٹ کی حالت
پروڈکٹ استعمال شدہ یا دھلی ہوئی نہیں ہونی چاہیے۔

شکایت کے جائزے سے پہلے پروڈکٹ کی سلائی، تبدیلی یا استعمال نہ کریں۔

### 3.5 سیل کی مصنوعات
سیل اور ڈسکاؤنٹ والی مصنوعات ذاتی پسند کی تبدیلی پر واپس نہیں ہوں گی۔

تاہم خراب، ناقص یا غلط ڈیلیور کی گئی سیل مصنوعات کی شکایت 24 گھنٹوں کے اندر کی جا سکتی ہے۔

### 3.6 ایکسچینج
صرف خراب، ناقص یا غلط ڈیلیور کی گئی پروڈکٹ کا ایکسچینج ممکن ہوگا، بشرطیکہ تصدیق اور اسٹاک دستیاب ہو۔

### 3.7 ریٹرن کورئیر چارجز
ریٹرن کورئیر چارجز کا دارومدار غلطی کی نوعیت پر ہوگا:
- صارف کی ذاتی پسند / تبدیلی کی صورت میں (استثنائی منظوری پر): واپسی کے کورئیر چارجز صارف خود ادا کرے گا۔
- نک زورا کی غلطی ثابت ہونے پر: اگر پروڈکٹ خراب، ناقص یا غلط آئٹم نک زورا کی غلطی سے موصول ہوا ہو، تو ریٹرن کورئیر کے تمام چارجز نک زورا خود برداشت کرے گا۔

### 3.8 ریفنڈ کا طریقہ
ریٹرن منظور ہونے کے بعد:
- جہاں ممکن ہو اصل ادائیگی کے طریقے سے رقم واپس ہوگی۔
- COD آرڈر کی صورت میں بینک ٹرانسفر کے ذریعے ریفنڈ دیا جا سکتا ہے۔
- منظوری کے بعد صارف سے بینک کی ضروری معلومات محفوظ طریقے سے لی جائیں گی۔
- صارف اپنا PIN، پاس ورڈ، OTP یا کارڈ سیکیورٹی کوڈ کسی کو فراہم نہ کرے۔

### 3.9 ریفنڈ کا وقت
منظوری کے بعد عام طور پر 3 سے 5 کاروباری دن میں ریفنڈ پروسیس کیا جائے گا۔

### 3.10 رابطہ
WhatsApp: +92 306 5257564
Email: ${PUBLIC_SUPPORT_EMAIL}`,
  },

  privacy: {
    policyId: 'privacy',
    titleEn: 'Privacy Policy',
    titleUr: 'پرائیویسی پالیسی',
    bodyEn: `### 4.1 Introduction
NikZorah Fabric respects customer privacy and takes reasonable steps to protect personal information.

### 4.2 Information We Collect
Depending on website usage, we may collect:

Personal Information
- Name.
- Phone number.
- Email address.
- Delivery address.

Order Information
- Purchased products.
- Order history.
- Order status.
- Advance delivery payment and COD delivery status.

Technical Information
- Browser and device information.
- IP address where collected.
- Pages visited.
- Website interaction and usage information.
- Cookie and analytics information, subject to consent where applicable.

### 4.3 How We Use Information
Information may be used to:
- Process and deliver orders.
- Verify orders.
- Provide customer support.
- Manage customer accounts.
- Manage retail orders.
- Send order updates.
- Send promotional messages.
- Improve website performance and security.

### 4.4 Sharing Information
Necessary information may be shared with:
- TCS Courier for order delivery.
- Website hosting providers.
- Authorized technical and analytics providers.
- Authorized staff responsible for order processing and support.

We do not sell customers' personal information.

### 4.5 Cookies
We may use essential cookies to operate the website and maintain customer sessions.

Optional analytics cookies will be activated only after the required consent has been obtained.

Customers can manage cookies through available website controls and browser settings.

### 4.6 Data Security
We use reasonable technical and organizational safeguards to protect customer information.

However, no internet-based system can guarantee absolute security.

### 4.7 Data Retention
Customer information will be retained for as long as reasonably necessary for business operations, order records, customer support, security and applicable legal requirements.

### 4.8 Customer Requests
Customers may contact us to request access to, correction of, or deletion of their personal information, subject to applicable legal and record-retention requirements.

### 4.9 Marketing Communications
We may send order updates and promotional communications.

Customers can request to stop promotional messages through our official support channels.

### 4.10 Third-Party Services
Third-party service providers may process limited information to provide their services. Their own privacy policies may also apply.

### 4.11 Contact
WhatsApp: +92 306 5257564
Email: ${PUBLIC_SUPPORT_EMAIL}`,
    bodyUr: `### 4.1 تعارف
NikZorah Fabric صارفین کی پرائیویسی کا احترام کرتا ہے اور ذاتی معلومات کی حفاظت کے لیے مناسب اقدامات کرتا ہے۔

### 4.2 جمع کی جانے والی معلومات
ہم درج ذیل معلومات جمع کر سکتے ہیں:

ذاتی معلومات
- نام۔
- فون نمبر۔
- ای میل۔
- ڈیلیوری کا پتہ۔

آرڈر کی معلومات
- خریدی گئی مصنوعات۔
- آرڈر کی ہسٹری۔
- آرڈر کا اسٹیٹس۔
- پیشگی ڈیلیوری ادائیگی اور COD ڈیلیوری کی معلومات۔

تکنیکی معلومات
- براؤزر اور ڈیوائس کی معلومات۔
- جہاں جمع کیا جائے وہاں IP ایڈریس۔
- وزٹ کیے گئے صفحات۔
- ویب سائٹ کے استعمال کی معلومات۔
- کوکیز اور اینالیٹکس کی معلومات۔

### 4.3 معلومات کا استعمال
معلومات کو ریٹیل آرڈر مکمل کرنے، ڈیلیوری، تصدیق، کسٹمر سپورٹ، اکاؤنٹس، مارکیٹنگ اور ویب سائٹ بہتر بنانے کے لیے استعمال کیا جا سکتا ہے۔

### 4.4 معلومات شیئر کرنا
ضرورت کے مطابق معلومات TCS، ویب ہوسٹنگ، اینالیٹکس سروسز اور مجاز عملے کے ساتھ شیئر کی جا سکتی ہیں۔

ہم صارفین کی ذاتی معلومات فروخت نہیں کرتے۔

### 4.5 کوکیز
ویب سائٹ چلانے کے لیے ضروری کوکیز استعمال کی جا سکتی ہیں۔

اختیاری اینالیٹکس کوکیز مطلوبہ اجازت حاصل کرنے کے بعد فعال ہوں گی۔

### 4.6 معلومات کی حفاظت
ہم معلومات کو محفوظ رکھنے کے لیے مناسب تکنیکی اور انتظامی اقدامات کرتے ہیں، تاہم انٹرنیٹ پر مکمل حفاظت کی ضمانت ممکن نہیں۔

### 4.7 معلومات محفوظ رکھنے کی مدت
معلومات کاروباری ضروریات، آرڈر ریکارڈ، کسٹمر سپورٹ، سیکیورٹی اور قانونی تقاضوں کے مطابق محفوظ رکھی جائیں گی۔

### 4.8 صارف کے حقوق
صارف اپنی معلومات دیکھنے، درست کروانے یا قانونی طور پر ممکن ہونے کی صورت میں حذف کروانے کی درخواست دے سکتا ہے۔

### 4.9 مارکیٹنگ
صارفین کو آرڈر اپ ڈیٹس اور پروموشنل پیغامات بھیجے جا سکتے ہیں۔ پروموشنل پیغامات بند کروانے کے لیے سپورٹ سے رابطہ کیا جا سکتا ہے۔

### 4.10 رابطہ
WhatsApp: +92 306 5257564
Email: ${PUBLIC_SUPPORT_EMAIL}`,
  },

  cancellation: {
    policyId: 'cancellation',
    titleEn: 'Cancellation Policy',
    titleUr: 'آرڈر منسوخی کی پالیسی',
    bodyEn: `### 5.1 Cancellation Before Dispatch
Customers may request cancellation before their order is dispatched.

### 5.2 After Dispatch
Orders cannot normally be cancelled through the website after dispatch.

Customers should contact support if they have an issue with an already dispatched order.

This does not affect applicable consumer rights.

### 5.3 How to Request Cancellation
Provide:
- Order number.
- Customer name.
- Registered phone number.
- Cancellation request.

### 5.4 Confirmation
Cancellation requests are subject to verification of the current order status.

### 5.5 Seller-Initiated Cancellation
An order may be cancelled if the product is unavailable or if order details cannot be verified. Customers will be informed of the cancellation.`,
    bodyUr: `### 5.1 ڈسپیچ سے پہلے کینسلیشن
صارف آرڈر ڈسپیچ ہونے سے پہلے اسے کینسل کرنے کی درخواست دے سکتا ہے۔

### 5.2 ڈسپیچ کے بعد
ڈسپیچ ہونے کے بعد عام طور پر ویب سائٹ سے آرڈر کینسل نہیں کیا جا سکے گا۔

کسی مسئلے کی صورت میں سپورٹ سے رابطہ کریں۔

### 5.3 کینسلیشن کی درخواست
درج ذیل معلومات فراہم کریں:
- آرڈر نمبر۔
- صارف کا نام۔
- رجسٹرڈ فون نمبر۔
- کینسلیشن کی درخواست۔

### 5.4 تصدیق
کینسلیشن آرڈر کے موجودہ اسٹیٹس کی تصدیق سے مشروط ہوگی۔

### 5.5 کاروبار کی جانب سے کینسلیشن
اسٹاک دستیاب نہ ہونے یا معلومات کی تصدیق نہ ہونے کی صورت میں آرڈر کینسل کیا جا سکتا ہے اور صارف کو مطلع کیا جائے گا۔`,
  },

  faq: {
    policyId: 'faq',
    titleEn: 'Frequently Asked Questions (FAQ)',
    titleUr: 'اکثر پوچھے جانے والے سوالات (FAQ)',
    bodyEn: `### Orders and Shopping
**Q1. Where do you deliver?**
We deliver across Pakistan, subject to TCS courier coverage.

**Q2. Can I order without an account?**
Yes, guest checkout is available for retail purchases, or you can sign in to track your orders.

**Q3. Can I track my order?**
Yes, use the Track Order page or contact support with your order number.

### Shipping
**Q4. Which courier do you use?**
TCS Courier.

**Q5. How long does delivery take?**
Usually 3–5 working days after dispatch.

**Q6. What are the delivery charges?**
Standard delivery is PKR 300 for orders with fewer than 5 total product units.

**Q7. When is Free Delivery available?**
Delivery is Free (PKR 0) when your order contains 5 or more total product units, regardless of the total PKR order amount.

### Payments
**Q8. How does payment work?**
Orders use Advance Delivery Charges (PKR 300 if under 5 items, PKR 0 advance if 5+ items) upon confirmation, with the remaining product total payable via Cash on Delivery (COD) on receipt.

### Store Model
**Q9. Do you sell wholesale or retail?**
NikZorah Fabric is strictly a Retail-Only store. Every customer receives clear retail pricing directly on the website.

### Returns and Refunds
**Q10. Can I return an item?**
Only damaged, defective or incorrectly delivered products are eligible.

**Q11. How soon should I report a return or parcel issue?**
Within 24 hours of receiving the parcel.

**Q12. Who pays the return courier charges?**
If a change-of-mind return is ever approved as an exception, the customer pays return courier charges. If the mistake is confirmed to be from NikZorah (damaged, defective, or wrong item delivered), NikZorah pays the return courier charges.

**Q13. What proof is required?**
Clear product photographs and video evidence where available.

**Q14. Can I exchange a product?**
Only damaged, defective or incorrectly supplied products may qualify for exchange.

**Q15. How long does a refund take?**
Usually 3–5 working days after approval.

**Q16. Are sale items returnable?**
Not for change of mind. Defective or incorrectly supplied sale items may still be reported within 24 hours.

### Cancellation
**Q17. Can I cancel my order?**
Yes, before dispatch.

**Q18. Can I change my address?**
Contact support as soon as possible. Changes depend on dispatch status.

### Privacy and Support
**Q19. Is my personal information protected?**
We use reasonable security measures to protect customer information.

**Q20. Do you use cookies?**
Essential cookies and optional analytics cookies with consent may be used.

**Q21. How do I stop promotional messages?**
Contact our support team to request an opt-out.

**Q22. How can I contact NikZorah Fabric?**
WhatsApp: +92 306 5257564
Email: ${PUBLIC_SUPPORT_EMAIL}`,
    bodyUr: `### آرڈرز اور خریداری
**سوال 1: کیا آپ پورے پاکستان میں ڈیلیوری کرتے ہیں؟**
جی ہاں، TCS کورئیر سروس کی دستیابی کے مطابق پورے پاکستان میں ڈیلیوری کرتے ہیں۔

**سوال 2: کیا اکاؤنٹ کے بغیر آرڈر دے سکتا ہوں؟**
جی ہاں، آپ بغیر اکاؤنٹ بنائے بھی ریٹیل آرڈر دے سکتے ہیں۔

**سوال 3: کیا آرڈر ٹریک کر سکتا ہوں؟**
جی ہاں، آرڈر نمبر کے ساتھ ٹریک آرڈر صفحے یا سپورٹ سے رابطہ کریں۔

### شپنگ
**سوال 4: کون سی کورئیر سروس استعمال ہوتی ہے؟**
TCS Courier۔

**سوال 5: ڈیلیوری میں کتنا وقت لگتا ہے؟**
عام طور پر ڈسپیچ کے بعد 3 سے 5 کاروباری دن۔

**سوال 6: ڈیلیوری چارجز کتنے ہیں؟**
5 سے کم مصنوعات کے آرڈر پر معیاری ڈیلیوری چارجز 300 روپے ہیں۔

**سوال 7: مفت ڈیلیوری کب ملے گی؟**
جب آپ کے آرڈر میں کل 5 یا اس سے زائد آئٹمز شامل ہوں (چاہے آرڈر کی کل قیمت کچھ بھی ہو)، تو ڈیلیوری بالکل مفت (0 روپے) ہوگی۔

### ادائیگی
**سوال 8: ادائیگی کا طریقہ کار کیا ہے؟**
5 سے کم آئٹمز پر 300 روپے ڈیلیوری چارجز آرڈر کی تصدیق کے بعد پیشگی ادا کیے جاتے ہیں (5 یا زائد آئٹمز پر پیشگی ادائیگی 0 روپے ہے)، اور پروڈکٹس کی باقی رقم پارسل وصول کرتے وقت کیش آن ڈیلیوری (COD) کے ذریعے ادا کی جاتی ہے۔

### اسٹور کا ماڈل
**سوال 9: کیا یہ ریٹیل اسٹور ہے یا ہول سیل؟**
NikZorah Fabric خالصتاً ایک ریٹیل اسٹور ہے۔ تمام صارفین کو ویب سائٹ پر براہِ راست شفاف ریٹیل قیمتیں فراہم کی جاتی ہیں۔

### واپسی اور ریفنڈ
**سوال 10: کیا پروڈکٹ واپس ہو سکتی ہے؟**
صرف خراب، ناقص یا غلط ڈیلیور شدہ پروڈکٹ۔

**سوال 11: شکایت کب تک کرنی ہوگی؟**
پارسل وصول ہونے کے 24 گھنٹوں کے اندر۔

**سوال 12: ریٹرن کورئیر چارجز کون ادا کرے گا؟**
اگر ذاتی پسند کی تبدیلی پر کوئی استثنائی واپسی منظور ہو تو کورئیر چارجز صارف ادا کرے گا۔ اگر غلطی نک زورا کی جانب سے ثابت ہو (خراب، ناقص یا غلط آئٹم موصول ہونے پر)، تو واپسی کے کورئیر چارجز نک زورا خود ادا کرے گا۔

**سوال 13: ریٹرن کے لیے کیا ثبوت چاہیے؟**
واضح تصاویر اور دستیاب ہونے کی صورت میں ویڈیو۔

**سوال 14: کیا ایکسچینج ہو سکتا ہے؟**
صرف خراب، ناقص یا غلط بھیجی گئی پروڈکٹ کا۔

**سوال 15: ریفنڈ کتنے دن میں ملتا ہے؟**
منظوری کے بعد عام طور پر 3 سے 5 کاروباری دن۔

**سوال 16: کیا سیل کی مصنوعات واپس ہو سکتی ہیں؟**
ذاتی پسند کی تبدیلی پر نہیں، لیکن خراب یا غلط پروڈکٹ کی شکایت 24 گھنٹوں کے اندر کی جا سکتی ہے۔

### کینسلیشن
**سوال 17: کیا آرڈر کینسل ہو سکتا ہے؟**
جی ہاں، ڈسپیچ سے پہلے۔

**سوال 18: کیا ڈیلیوری کا پتہ تبدیل ہو سکتا ہے؟**
جلد از جلد سپورٹ سے رابطہ کریں۔ یہ آرڈر کے اسٹیٹس پر منحصر ہے۔

### پرائیویسی اور سپورٹ
**سوال 19: کیا میری معلومات محفوظ ہیں؟**
جی ہاں، ہم معلومات کی حفاظت کے لیے مناسب اقدامات کرتے ہیں۔

**سوال 20: کیا ویب سائٹ کوکیز استعمال کرتی ہے؟**
جی ہاں، ضروری کوکیز اور اجازت کے بعد اختیاری اینالیٹکس کوکیز استعمال ہو سکتی ہیں۔

**سوال 21: پروموشنل پیغامات کیسے بند کروائیں؟**
سپورٹ ٹیم سے رابطہ کرکے درخواست دیں۔

**سوال 22: NikZorah Fabric سے کیسے رابطہ کریں؟**
واٹس ایپ: +92 306 5257564
ای میل: ${PUBLIC_SUPPORT_EMAIL}`,
  },
};

export interface ParsedPolicySection {
  heading: string;
  blocks: Array<{ type: 'paragraph'; text: string } | { type: 'list'; items: string[] } | { type: 'subheading'; text: string }>;
}

export function parsePolicyBody(raw: string): ParsedPolicySection[] {
  const lines = raw.split(/\r?\n/);
  const sections: ParsedPolicySection[] = [];
  let current: ParsedPolicySection = { heading: '', blocks: [] };
  let listBuffer: string[] = [];

  const flushList = () => {
    if (listBuffer.length > 0) {
      current.blocks.push({ type: 'list', items: listBuffer });
      listBuffer = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    if (line.startsWith('### ')) {
      flushList();
      if (current.heading || current.blocks.length > 0) {
        sections.push(current);
      }
      current = { heading: line.replace(/^###\s+/, '').trim(), blocks: [] };
      continue;
    }

    if (line.startsWith('- ')) {
      listBuffer.push(line.replace(/^-\s+/, '').trim());
      continue;
    }

    flushList();
    if (line.startsWith('**') && line.endsWith('**') && line.length > 4) {
      current.blocks.push({ type: 'subheading', text: line.slice(2, -2).trim() });
    } else {
      current.blocks.push({ type: 'paragraph', text: line });
    }
  }

  flushList();
  if (current.heading || current.blocks.length > 0) {
    sections.push(current);
  }

  return sections;
}
