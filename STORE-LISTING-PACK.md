# Saint Angels Stories — Google Play store listing pack

**Prepared:** 17 December 2026
**Product:** Saint Angels Stories
**Package:** `com.saintangelsstories.app`
**Staging status:** This pack is for pre-launch preparation. It does not enable production billing or deploy production services.

**Registered business:** [INSERT_UK_LTD_NAME]
**Companies House number:** [INSERT_COMPANY_NUMBER]
**Support email:** [INSERT_SUPPORT_EMAIL]

## Before submitting

Replace the legal business name, registered address, support URL, and final production URLs after the UK company is registered. Confirm every Data Safety answer against the exact production build, enabled SDKs, retention settings, and Google Play Billing configuration before submitting. The answers below describe the current application design and are a submission draft, not legal advice.

## Google Play Data Safety — prepared answers

| Play Console question | Prepared answer |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes, collects. No third-party advertising sharing.** |
| Is all collected user data encrypted in transit? | **Yes.** App and API traffic use HTTPS/TLS. |
| Do you provide a way for users to request deletion of their data? | **Yes.** In-app account deletion and public web instructions at `/delete-account.html`. |
| Is data encrypted at rest? | **Yes for Firebase-managed stored data**, subject to Google Cloud/Firebase service configuration. |
| Is data used for advertising or advertising measurement? | **No.** No ad network, ad ID, or third-party ad tracking is intended. |
| Is data sold to third parties? | **No.** |
| Is data shared with service providers? | **Yes, service-provider processing only.** Firebase Authentication/Firestore, Google Cloud Run, Google Gemini/Vertex AI, Google Play Billing, and operational infrastructure process data to provide the service. |
| Is data collected optionally? | **Account data: required to create and secure an account. Child profile and interests: optional but required for personalised stories. Saved stories: optional. Purchase data: optional and collected only when a purchase is made.** |
| Is data collected by the app or shared with a third party? | **Both, depending on the category.** The app sends authenticated requests to the Saint Angels Stories backend; the backend uses Firebase, Google Cloud, Gemini/Vertex AI, and Google Play services. |

### Data types to declare

| Data type | Collected/shared | Purpose | Optional/required | Handling |
|---|---|---|---|---|
| Email address | Collected | Account management and authentication | Required for account creation | Encrypted in transit and stored in Firebase Authentication/account records |
| User IDs | Collected | Account security, ownership, rate limits, and deletion | Required | Firebase Auth UID and server-side records |
| Child first name | Collected | Personalised story generation | Optional profile field; needed for personalised stories | Sent to the backend and story-generation provider as needed |
| Child age or age band | Collected | Age-appropriate story generation | Optional profile field; needed for age tailoring | Sent to the backend and story-generation provider as needed |
| Child interests and preferences | Collected | Personalised story generation and continuity | Optional | Sent to the backend and story-generation provider as needed |
| Child gender/appearance description | Collected if supplied | Character personalisation | Optional | Sent to the backend and story-generation provider as needed |
| User-generated story context | Collected when submitted | Generate the requested story | Optional | Processed by the backend and AI provider for generation |
| Generated and saved stories | Collected if saved or needed for continuity | Library, reading, and Everlasting Story continuity | Optional for saved library; continuity requires the feature | Stored in user-scoped records or local library as configured |
| Purchase history, entitlement, and purchase token metadata | Collected when purchasing | Verify purchases and grant access | Optional | Google Play and server-side entitlement records; no card number stored by the app |
| App diagnostics and crash information | Collected through configured crash reporting, if enabled in the release build | Stability and error diagnosis | Automatic when the SDK is enabled | Review the final Crashlytics configuration before submission |
| Device or app information | Collected only where required by Firebase, Play Billing, App Check, or crash reporting SDKs | Security, compatibility, billing, and diagnostics | Automatic where SDK-required | Declare only the fields actually present in the release build |
| Location, contacts, photos, microphone, health, advertising ID | Not collected | Not applicable | Not applicable | Do not select these categories unless a future release adds them |

### Google Play Billing declaration

Declare purchase history and purchase/subscription information when the live Billing Library is enabled. The app uses Google Play Billing to verify the monthly subscription and the 3-story starter pack. The app does not receive or store full payment-card details. Google Play processes the payment.

### Families Policy answers

- **Target age:** Parents and guardians use the app to create stories for children. The final target-audience selections must match the release's actual age targeting and Google Play Families requirements.
- **Children's interaction:** Children do not create accounts or independently submit personal information. A parent or guardian controls the account and child profiles.
- **Ads:** No ads.
- **Advertising ID:** Not used for advertising.
- **Social features:** No public social network, public chat, or child-to-child messaging.
- **Location:** Not requested.
- **Purchases:** Purchases are controlled by Google Play and should be protected by the account-holder's device and Play settings.
- **AI-generated content:** Stories are generated for family reading, filtered by server-side safety rules, and should be reviewed by the parent or guardian.
- **Privacy links:** Publish `https://YOUR_PRODUCTION_HOST/privacy.html` and `https://YOUR_PRODUCTION_HOST/delete-account.html` before submission.
- **Support contact:** [INSERT_SUPPORT_EMAIL]

## Store listing limits

- App title: 30 characters maximum.
- Short description: 80 characters maximum.
- Full description: 4,000 characters maximum.

The copy below is intentionally shorter than the maximum so it can be pasted and refined in Play Console.

## English (UK) — `en-GB`

**Title:** Saint Angels Stories

**Short description:** Magical bedtime stories where your child is the hero.

**Full description:**
Saint Angels Stories creates personal bedtime adventures starring your child. Each story is designed for calm family reading, with age-appropriate language, gentle safety checks, and your child's interests woven into the adventure.

Build an Everlasting Story that grows night after night. Begin in a magical world, discover something new, and return to the next chapter with familiar characters, family choices, and warm doorway discoveries.

Features:
- Personalised stories with your child as the hero
- Everlasting Story continuity that remembers the adventure
- 30 bedtime stories each month with the monthly plan
- A 99p 3-story starter pack for trying the experience
- Dyslexia Mode with clearer spacing and easier reading
- Neurodivergent Mode with calmer pacing and gentler sensory writing
- Family Stories for parents, siblings, grandparents, pets, and favourite animals
- Private family accounts with no third-party advertising

A parent or guardian creates and controls the account. Saint Angels Stories is made for shared reading, quiet routines, and memorable nights together.

## English (US) — `en-US`

**Title:** Saint Angels Stories

**Short description:** Magical bedtime stories where your child is the hero.

**Full description:**
Saint Angels Stories creates personalized bedtime adventures starring your child. Stories are made for calm family reading, with age-appropriate language, gentle safety checks, and your child's interests woven into every adventure.

Build an Everlasting Story that grows night after night. Start in a magical world, discover something new, and return to the next chapter with familiar characters, family choices, and warm doorway discoveries.

Features include personalized stories, Everlasting Story continuity, 30 bedtime stories each month, a 99p 3-story starter pack, Dyslexia Mode, Neurodivergent Mode, Family Stories, private family accounts, and no third-party advertising.

A parent or guardian creates and controls the account. Saint Angels Stories is made for shared reading, quiet routines, and memorable nights together.

## Español — `es`

**Título:** Saint Angels Stories

**Descripción breve:** Cuentos mágicos para dormir en los que tu hijo es el héroe.

**Descripción completa:**
Saint Angels Stories crea aventuras personalizadas para la hora de dormir, con tu hijo como protagonista. Los cuentos usan un lenguaje adecuado para su edad, controles de seguridad y sus intereses favoritos.

Crea una Historia Eterna que crece cada noche. Vuelve a cada capítulo con personajes conocidos, decisiones familiares y finales cálidos que abren la puerta a la próxima aventura.

Incluye 30 cuentos al mes con el plan mensual, un paquete inicial de 3 cuentos por 99p, Modo dislexia, Modo neurodivergente, Historias familiares y cuentas privadas sin publicidad de terceros. Un padre o tutor controla la cuenta para disfrutar de una lectura tranquila y compartida.

## Français — `fr`

**Titre :** Saint Angels Stories

**Description courte :** Des histoires magiques où votre enfant devient le héros.

**Description complète :**
Saint Angels Stories crée des aventures personnalisées pour le coucher, avec votre enfant comme héros. Chaque histoire utilise un langage adapté à l’âge, des contrôles de sécurité et les centres d’intérêt de votre enfant.

Créez une Histoire éternelle qui grandit chaque soir. Retrouvez les personnages, les choix de la famille et de douces découvertes qui ouvrent la prochaine aventure.

L’application propose 30 histoires par mois avec l’offre mensuelle, un pack de 3 histoires pour 99p, le Mode dyslexie, le Mode neurodivergent, les Histoires de famille et des comptes privés sans publicité tierce. Le compte est créé et contrôlé par un parent ou un tuteur.

## Português — `pt`

**Título:** Saint Angels Stories

**Descrição curta:** Histórias mágicas para dormir, com o seu filho como herói.

**Descrição completa:**
Saint Angels Stories cria aventuras personalizadas para a hora de dormir, com o seu filho como herói. Cada história usa linguagem adequada à idade, verificações de segurança e os interesses favoritos da criança.

Crie uma História Eterna que cresce todas as noites. Continue cada capítulo com personagens conhecidas, escolhas da família e descobertas acolhedoras que conduzem à próxima aventura.

Inclui 30 histórias por mês no plano mensal, um pacote inicial de 3 histórias por 99p, Modo dislexia, Modo neurodivergente, Histórias de família e contas privadas sem publicidade de terceiros. A conta é criada e controlada por um pai, mãe ou responsável.

## Deutsch — `de`

**Titel:** Saint Angels Stories

**Kurzbeschreibung:** Magische Gute-Nacht-Geschichten, in denen Ihr Kind der Held ist.

**Vollständige Beschreibung:**
Saint Angels Stories erstellt persönliche Gute-Nacht-Abenteuer, in denen Ihr Kind die Hauptrolle spielt. Die Geschichten sind altersgerecht, werden auf Sicherheit geprüft und greifen die Interessen Ihres Kindes auf.

Erstellen Sie eine Everlasting Story, die jede Nacht weiterwächst. Kehren Sie mit vertrauten Figuren, Familienentscheidungen und warmen Entdeckungen zum nächsten Kapitel zurück.

Enthalten sind 30 Geschichten pro Monat mit dem Monatsplan, ein Starterpaket mit 3 Geschichten für 99p, der Dyslexie-Modus, der neurodivergente Modus, Familiengeschichten und private Konten ohne Werbung von Drittanbietern. Ein Elternteil oder Vormund erstellt und verwaltet das Konto.

## Italiano — `it`

**Titolo:** Saint Angels Stories

**Descrizione breve:** Storie magiche della buonanotte con il tuo bambino come eroe.

**Descrizione completa:**
Saint Angels Stories crea avventure personalizzate della buonanotte con il tuo bambino come protagonista. Le storie sono adatte all’età, controllate per la sicurezza e arricchite con gli interessi del bambino.

Crea una Storia senza fine che cresce ogni sera. Ritrova personaggi familiari, scelte della famiglia e scoperte rassicuranti che conducono al capitolo successivo.

Include 30 storie al mese con il piano mensile, un pacchetto iniziale di 3 storie a 99p, Modalità dislessia, Modalità neurodivergente, Storie di famiglia e account privati senza pubblicità di terze parti. L’account è gestito da un genitore o tutore.

## 日本語 — `ja`

**タイトル:** Saint Angels Stories

**短い説明:** お子さまが主人公になる、魔法のようなおやすみ物語。

**詳しい説明:**
Saint Angels Storiesは、お子さまが主人公になる、年齢に合ったおやすみの冒険を作ります。お子さまの好きなことを物語に取り入れ、安心して家族で読めるように安全性を確認します。

毎晩続いていく「Everlasting Story」では、登場人物や家族の選択を覚えながら、次の章へ進めます。月30話のプラン、99pの3話スターターパック、読みやすいディスレクシアモード、落ち着いたニューロダイバージェントモード、ファミリーストーリーに対応しています。第三者広告はありません。

## 简体中文 — `zh-CN`

**标题：** Saint Angels Stories

**简短描述：** 让孩子成为主角的魔法睡前故事。

**完整描述：**
Saint Angels Stories为孩子创作专属睡前冒险故事，让孩子成为故事主角。内容适合年龄，经过安全检查，并融入孩子喜欢的兴趣。

开启会一晚一晚延续的“Everlasting Story”，带着熟悉的角色、家庭选择和温暖的新发现进入下一章。月度方案每月包含30个睡前故事，也可用99便士体验3故事入门包。应用提供阅读障碍模式、神经多样性模式和家庭故事功能，不含第三方广告。账户由家长或监护人创建和管理。

## العربية — `ar`

**العنوان:** Saint Angels Stories

**الوصف المختصر:** حكايات سحرية قبل النوم يكون طفلك بطلها.

**الوصف الكامل:**
ينشئ Saint Angels Stories مغامرات مخصصة لوقت النوم يكون طفلك بطلها. تستخدم القصص لغة مناسبة للعمر، وتخضع لفحوصات السلامة، وتضم اهتمامات طفلك المفضلة.

أنشئ قصة أبدية تستمر في النمو كل ليلة. عُد إلى كل فصل مع شخصيات مألوفة واختيارات العائلة واكتشافات دافئة تقود إلى المغامرة التالية.

يتضمن التطبيق 30 قصة قبل النوم شهريًا مع الخطة الشهرية، وحزمة بداية من 3 قصص بسعر 99 بنسًا، ووضع عسر القراءة، ووضع التنوع العصبي، وقصص العائلة، وحسابات عائلية خاصة بلا إعلانات من جهات خارجية. ينشئ الوالد أو الوصي الحساب ويديره.

## हिन्दी — `hi`

**शीर्षक:** Saint Angels Stories

**संक्षिप्त विवरण:** जादुई bedtime कहानियाँ, जिनमें आपका बच्चा नायक है।

**पूरा विवरण:**
Saint Angels Stories आपके बच्चे को नायक बनाकर व्यक्तिगत bedtime adventures तैयार करता है। हर कहानी उम्र के अनुसार होती है, सुरक्षा जाँच से गुजरती है और बच्चे की पसंद को शामिल करती है।

Everlasting Story के साथ रोमांच हर रात आगे बढ़ता है। परिचित पात्रों, परिवार के चुनावों और गर्मजोशी भरी नई खोजों के साथ अगला अध्याय शुरू करें। मासिक योजना में हर महीने 30 कहानियाँ, 99p में 3-कहानी starter pack, Dyslexia Mode, Neurodivergent Mode और Family Stories मिलती हैं। तीसरे पक्ष के विज्ञापन नहीं हैं। खाता माता-पिता या अभिभावक के नियंत्रण में रहता है।

## اردو — `ur`

**عنوان:** Saint Angels Stories

**مختصر وضاحت:** جادوئی سونے سے پہلے کی کہانیاں، جن میں آپ کا بچہ ہیرو ہے۔

**مکمل وضاحت:**
Saint Angels Stories آپ کے بچے کو ہیرو بنا کر ذاتی نوعیت کی سونے سے پہلے کی مہمات تیار کرتا ہے۔ ہر کہانی عمر کے مطابق ہوتی ہے، حفاظتی جانچ سے گزرتی ہے اور بچے کی پسند شامل کرتی ہے۔

Everlasting Story کے ساتھ مہم ہر رات آگے بڑھتی ہے۔ مانوس کرداروں، خاندان کے فیصلوں اور پُرسکون نئی دریافتوں کے ساتھ اگلا باب شروع کریں۔ ماہانہ منصوبے میں ہر ماہ 30 کہانیاں، 99p کا 3 کہانیوں والا starter pack، Dyslexia Mode، Neurodivergent Mode اور Family Stories شامل ہیں۔ تیسرے فریق کے اشتہارات نہیں ہیں۔ اکاؤنٹ والدین یا سرپرست کے کنٹرول میں رہتا ہے۔

## Final Play submission checklist

- Replace `YOUR_PRODUCTION_HOST` with the final HTTPS website.
- Confirm the legal entity name and support/privacy email.
- Confirm the final release build's SDK and data collection behavior.
- Upload the privacy policy and deletion URL in Play Console.
- Complete the Data Safety form and Families Policy questionnaire.
- Add the final app icon, screenshots, content rating, target audience, and store countries.
- Add `monthly_subscription_599` and the active 99p starter-pack product only after Google Play products and billing credentials are ready.
