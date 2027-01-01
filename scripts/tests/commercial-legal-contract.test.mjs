import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { COMMERCIAL_LEGAL_CATALOG } from '../../public/modules/commercial-legal-catalog.js';
import { RUNTIME_CATALOG } from '../../public/modules/runtime-catalog.js';
import { UI_STRINGS, SUPPORTED_LANGUAGES, getCurrentLanguage, setCurrentLanguage, t, applyUILanguage } from '../../public/modules/i18n.js';

// Only pure local catalogs are imported. Extract the real gated functions rather
// than importing auth.js/app.js (which would boot SDKs, listeners or network calls).
const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const privacy = read('public/privacy.html');
const terms = read('public/terms.html');
const authSource = read('public/modules/auth.js');
const appSource = read('public/app.js');
const i18nSource = read('public/modules/i18n.js');
const legalSource = read('public/modules/commercial-legal-catalog.js');
const locales = ['en-GB', 'en-US', 'es', 'fr', 'pt', 'de', 'it', 'ja', 'zh-CN', 'ar', 'hi', 'ur'];
const availabilityKey = 'static_index_we_aim_to_provide_a_reliable_service_but_cannot_guarantee_uninterr';
const governingLawKey = 'static_index_these_terms_are_governed_by_the_laws_of_england_and_wales_any_disp';
const starterPackKey = 'static_index_a_paid_subscription_is_required_to_generate_stories_you_can_also_p';
const refundKey = 'legal_refund_reconciliation';
const expectedKeys = Object.keys(COMMERCIAL_LEGAL_CATALOG['en-GB']).sort();
const plain = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const decode = value => value.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>');

// Native anchors guard against reintroducing unconditional restoration, automatic
// fallback stories, or exclusive English/Welsh courts through translated copy.
const nativeSafeguards = {
  'en-GB': {
    availability: ['not guaranteed', 'Provider outages', 'safety or quality checks', 'budget limits', 'an eligible story credit under the applicable purchase and refund rules', 'no automatic fallback story is promised'],
    law: ['mandatory consumer rights that apply where you live', 'Nothing in these terms removes statutory rights', 'a court permitted by applicable consumer law'],
    refund: ['full refund or purchase revocation is confirmed', 'automatically remove the remaining unused credits attributable to that purchase', 'partial or prorated refunds', 'proportionally', 'cumulative amount refunded', 'earlier adjustments to the same purchase', 'repeat confirmations do not remove credits twice', 'subscriptions and the one-time 99p starter pack', 'past starter-pack purchases', 'credit balance cannot become negative', 'No chargeback debt', 'stories already used are not reclaimed', 'Ordinary cancellation keeps access until the paid period expires', 'published support address for review', 'Google Play', 'statutory rights still apply'],
  },
  'en-US': {
    availability: ['not guaranteed', 'Provider outages', 'safety or quality checks', 'budget limits', 'an eligible story credit under the applicable purchase and refund rules', 'no automatic fallback story is promised'],
    law: ['mandatory consumer rights that apply where you live', 'Nothing in these terms removes statutory rights', 'a court permitted by applicable consumer law'],
    refund: ['full refund or purchase revocation is confirmed', 'automatically remove the remaining unused credits attributable to that purchase', 'partial or prorated refunds', 'proportionally', 'cumulative amount refunded', 'earlier adjustments to the same purchase', 'repeat confirmations do not remove credits twice', 'subscriptions and the one-time 99p starter pack', 'past starter-pack purchases', 'credit balance cannot become negative', 'No chargeback debt', 'stories already used are not reclaimed', 'Ordinary cancellation keeps access until the paid period expires', 'published support address for review', 'Google Play', 'statutory rights still apply'],
  },
  es: {
    availability: ['no se garantizan', 'interrupciones de los proveedores', 'comprobaciones de seguridad o calidad', 'límites presupuestarios', 'un crédito de cuento que cumpla los requisitos según las reglas de compra y reembolso aplicables', 'no se promete un cuento alternativo automático'],
    law: ['derechos imperativos de los consumidores', 'donde vives', 'Nada en estas condiciones elimina tus derechos legales', 'un tribunal permitido por la legislación de consumo aplicable'],
    refund: ['confirmado un reembolso total o la revocación de una compra', 'retiramos automáticamente los créditos restantes sin usar atribuibles a esa compra', 'reembolsos parciales o prorrateados confirmados', 'forma proporcional', 'importe acumulado reembolsado', 'ajustes anteriores de la misma compra', 'confirmaciones repetidas no retiran créditos dos veces', 'suscripciones y al paquete inicial de compra única por 99 peniques', 'compras anteriores de ese paquete', 'saldo de créditos no puede ser negativo', 'No se genera deuda por contracargo', 'ni se retiran cuentos ya utilizados', 'cancelación ordinaria mantiene el acceso hasta que vence el periodo pagado', 'dirección de soporte publicada para solicitar una revisión', 'Google Play', 'tus derechos legales'],
  },
  fr: {
    availability: ['ne sont garanties', 'interruptions chez les prestataires', 'contrôles de sécurité ou de qualité', 'limites budgétaires', "un crédit de récit admissible est rétabli selon les règles d'achat et de remboursement applicables", "aucun récit de remplacement automatique n'est promis"],
    law: ['droits impératifs des consommateurs', 'votre lieu de résidence', 'ne supprime vos droits légaux', 'un tribunal autorisé par le droit de la consommation applicable'],
    refund: ["remboursement intégral ou la révocation d'un achat est confirmé", 'retirons automatiquement les crédits restants non utilisés attribuables à cet achat', 'remboursements partiels ou au prorata confirmés', 'proportionnellement', 'montant cumulé remboursé', 'ajustements précédents pour le même achat', 'confirmations répétées ne retirent pas les crédits deux fois', 'abonnements et au pack de démarrage à achat unique de 99 pence', 'achats antérieurs de ce pack', 'solde de crédits ne peut pas devenir négatif', "Aucune dette de rétrofacturation n'est créée", 'récits déjà utilisés ne sont pas retirés', "résiliation ordinaire conserve l'accès jusqu'à l'expiration de la période payée", "adresse d'assistance publiée pour demander un examen", 'Google Play', 'vos droits légaux restent applicables'],
  },
  pt: {
    availability: ['não são garantidas', 'interrupções dos prestadores', 'verificações de segurança ou qualidade', 'limites orçamentais', 'um crédito de história elegível segundo as regras de compra e reembolso aplicáveis', 'não é prometida uma história alternativa automática'],
    law: ['direitos imperativos dos consumidores', 'seu local de residência', 'Nada nestas condições retira os seus direitos legais', 'um tribunal permitido pela legislação de consumo aplicável'],
    refund: ['confirmação de um reembolso total ou da revogação de uma compra', 'removemos automaticamente os créditos restantes não usados atribuíveis a essa compra', 'reembolsos parciais ou calculados proporcionalmente confirmados', 'forma proporcional', 'montante acumulado reembolsado', 'ajustes anteriores da mesma compra', 'confirmações repetidas não removem créditos duas vezes', 'subscrições e ao pacote inicial de compra única por 99 pence', 'compras anteriores desse pacote', 'saldo de créditos não pode ficar negativo', 'Não se cria dívida por estorno', 'nem se retiram histórias já utilizadas', 'cancelamento normal mantém o acesso até ao fim do período pago', 'endereço de apoio publicado para pedir uma análise', 'Google Play', 'seus direitos legais'],
  },
  de: {
    availability: ['nicht garantiert', 'Ausfälle bei Anbietern', 'Sicherheits- oder Qualitätsprüfungen', 'Budgetgrenzen', 'ein berechtigtes Geschichtenguthaben nach den geltenden Kauf- und Erstattungsregeln', 'eine automatische Ersatzgeschichte wird nicht zugesagt'],
    law: ['zwingenden Verbraucherrechte', 'Ihrem Wohnort', 'Nichts in diesen Bedingungen entzieht Ihnen gesetzliche Rechte', 'einem nach dem geltenden Verbraucherrecht zulässigen Gericht'],
    refund: ['vollständige Erstattung oder die Aufhebung eines Kaufs bestätigt', 'automatisch das verbleibende ungenutzte Geschichtenguthaben aus diesem Kauf', 'Bestätigte teilweise oder anteilige Erstattungen', 'automatisch proportional', 'insgesamt erstatteten Betrag', 'frühere Anpassungen desselben Kaufs', 'wiederholte Bestätigungen Guthaben nicht doppelt entfernen', 'Abos und das einmalig gekaufte Starterpaket für 99 Pence', 'früherer Käufe dieses Pakets', 'Guthabensaldo kann nicht negativ werden', 'keine Rückbuchungsschulden', 'bereits genutzte Geschichten werden nicht zurückgefordert', 'gewöhnlicher Kündigung bleibt der Zugang bis zum Ende des bezahlten Zeitraums', 'Prüfung an die veröffentlichte Supportadresse', 'Google Play', 'Ihre gesetzlichen Rechte gelten weiterhin'],
  },
  it: {
    availability: ['non sono garantite', 'interruzioni dei fornitori', 'controlli di sicurezza o qualità', 'limiti di budget', 'un credito per una storia che soddisfi i requisiti previsti dalle regole di acquisto e rimborso applicabili', 'non è promessa alcuna storia sostitutiva automatica'],
    law: ['diritti inderogabili dei consumatori', 'luogo in cui risiedi', 'Nulla in queste condizioni elimina i tuoi diritti previsti dalla legge', 'un tribunale consentito dalla normativa sui consumatori applicabile'],
    refund: ['confermato un rimborso totale o la revoca di un acquisto', "rimuoviamo automaticamente i crediti rimanenti non utilizzati attribuibili a quell'acquisto", 'rimborsi parziali o proporzionali confermati', 'in proporzione', 'importo cumulativo rimborsato', 'rettifiche precedenti per lo stesso acquisto', 'conferme ripetute non rimuovono i crediti due volte', 'abbonamenti e per il pacchetto iniziale acquistabile una tantum a 99 pence', 'acquisti precedenti del pacchetto', 'saldo dei crediti non può diventare negativo', 'Non si creano debiti da contestazione di addebito', 'non si ritirano storie già utilizzate', "annullamento ordinario mantiene l'accesso fino alla scadenza del periodo pagato", 'indirizzo di assistenza pubblicato per una verifica', 'Google Play', 'tuoi diritti legali'],
  },
  ja: {
    availability: ['保証されません', '事業者側の障害', '安全性や品質の確認', '予算の上限', '適用される購入・返金規則に従い、復元対象となる物語クレジット1回分', '自動的な代替物語の提供を約束するものではありません'],
    law: ['お住まいの地域', '強行法規に基づく消費者の権利', '法令上の権利', '適用される消費者法が認める裁判所に訴えを提起する権利を奪うものではありません'],
    refund: ['全額返金または購入の取消が確認', 'その購入に由来する残りの未使用クレジットを自動的に取り除きます', '一部返金や日割りなどの比例返金が確認', '累計返金額に応じて', '自動的に比例して減らします', '同じ購入の過去の調整', '同じ確認が繰り返されても', '二重に取り除きません', '定期購入と99ペンスの買い切りスターターパック', '過去に購入したスターターパック', 'クレジット残高はマイナスになりません', 'チャージバック債務は生じず', 'すでに使用した物語を回収しません', '通常の解約では支払済み期間の終了までアクセスが続きます', '公開されているサポート連絡先', 'Google Play', '法令上の権利は引き続き適用されます'],
  },
  'zh-CN': {
    availability: ['不保证', '服务商故障', '安全或质量检查', '预算限制', '依据适用的购买和退款规则恢复符合条件的一次故事额度', '不承诺自动提供备用故事'],
    law: ['您居住地', '强制性消费者权利保障', '不剥夺您的法定权利', '适用的消费者法律向获准受理的法院提起诉讼的权利'],
    refund: ['全额退款或购买撤销一经确认', '自动移除该笔购买对应的剩余未使用额度', '经确认的部分退款或按比例退款', '累计退款金额', '自动按比例减少', '该笔购买之前的调整', '重复确认不会重复扣除额度', '订阅和一次性购买的99便士入门包', '过去购买的入门包', '额度余额不会变为负数', '不会形成拒付债务', '不会追回已使用的故事', '普通取消后，访问权限持续至已付费期间结束', '请联系公开的支持地址', 'Google Play', '您的法定权利仍然适用'],
  },
  ar: {
    availability: ['غير مضمونين', 'أعطال المزودين', 'فحوص السلامة أو الجودة', 'حدود الميزانية', 'رصيد قصة مستوفٍ لشروط الاستحقاق وفق قواعد الشراء واسترداد الأموال المطبقة', 'لا نعد بتوفير قصة بديلة تلقائياً'],
    law: ['حقوق المستهلك الإلزامية', 'مكان إقامتك', 'لا يلغي أي حكم في هذه الشروط حقوقك المقررة قانوناً', 'محكمة يسمح بها قانون حماية المستهلك المطبق'],
    refund: ['تأكيد استرداد المبلغ كاملاً أو إلغاء استحقاق الشراء', 'نزيل تلقائياً أرصدة القصص المتبقية غير المستخدمة المرتبطة بذلك الشراء', 'المبالغ المستردة جزئياً أو المحسوبة بالتناسب بعد تأكيدها', 'خفض تلك الأرصدة تلقائياً بنسبة', 'إجمالي المبلغ المسترد', 'التعديلات السابقة للشراء نفسه', 'التأكيدات المتكررة إلى خصم الأرصدة مرتين', 'الاشتراكات وحزمة البداية التي تُشترى مرة واحدة بسعر 99 بنساً', 'المشتريات السابقة للحزمة', 'لا يصبح رصيد القصص سالباً', 'لا ينشأ دين بسبب الاعتراض على الدفع', 'ولا تُسترد القصص المستخدمة بالفعل', 'يبقي الإلغاء العادي الوصول حتى انتهاء الفترة المدفوعة', 'عنوان الدعم المنشور لطلب المراجعة', 'Google Play', 'حقوقك القانونية سارية'],
  },
  hi: {
    availability: ['सुनिश्चित नहीं हैं', 'प्रदाताओं की सेवाओं में बाधाएँ', 'सुरक्षा या गुणवत्ता जाँच', 'बजट सीमाएँ', 'लागू खरीद और रिफंड नियमों के तहत बहाली के लिए पात्र एक कहानी क्रेडिट', 'अपने आप कोई वैकल्पिक कहानी देने का वादा नहीं किया जाता'],
    law: ['आपके निवास स्थान', 'अनिवार्य उपभोक्ता अधिकारों', 'आपके वैधानिक अधिकारों', 'लागू उपभोक्ता कानून द्वारा अनुमत किसी अदालत में दावा दायर करने के अधिकार को नहीं हटाती'],
    refund: ['पूरे रिफंड या खरीद के अधिकार रद्द होने की पुष्टि', 'उस खरीद से जुड़े शेष अप्रयुक्त क्रेडिट अपने आप हटा देते हैं', 'पुष्टि किए गए आंशिक या आनुपातिक रिफंड', 'कुल लौटाई गई राशि के अनुपात में', 'अप्रयुक्त क्रेडिट अपने आप घटते हैं', 'उसी खरीद के पिछले समायोजन', 'दोबारा पुष्टि होने पर क्रेडिट दो बार नहीं कटते', 'सदस्यताओं और 99 पेंस के एक बार खरीदे जाने वाले शुरुआती पैक', 'पहले खरीदे गए शुरुआती पैक', 'क्रेडिट का शेष ऋणात्मक नहीं होता', 'चार्जबैक का कर्ज नहीं बनता', 'पहले उपयोग की गई कहानियाँ वापस नहीं ली जातीं', 'सामान्य रद्दीकरण में भुगतान की गई अवधि समाप्त होने तक पहुँच बनी रहती है', 'प्रकाशित सहायता पते पर संपर्क करें', 'Google Play', 'आपके वैधानिक अधिकार लागू रहते हैं'],
  },
  ur: {
    availability: ['ضمانت نہیں ہے', 'فراہم کنندگان کی سروس میں تعطل', 'حفاظت یا معیار کی جانچ', 'بجٹ کی حدود', 'متعلقہ خریداری اور رقم واپسی کے قواعد کے تحت بحالی کا اہل ایک کہانی کریڈٹ', 'خودکار متبادل کہانی کا وعدہ نہیں کیا جاتا'],
    law: ['آپ کی رہائش کے مقام', 'صارفین کے لازمی حقوق', 'آپ کے قانونی حقوق', 'صارفین کے متعلقہ قانون کے تحت اجازت یافتہ کسی عدالت میں دعویٰ دائر کرنے کا حق ختم نہیں کرتی'],
    refund: ['مکمل رقم واپسی یا خریداری کے حق کی منسوخی کی تصدیق', 'اس خریداری سے متعلق باقی غیر استعمال شدہ کریڈٹ خودکار طور پر ہٹا دیتے ہیں', 'تصدیق شدہ جزوی یا تناسب سے حساب کی گئی رقم واپسی', 'مجموعی واپس شدہ رقم کے تناسب سے', 'خودکار طور پر کم ہوتے ہیں', 'اسی خریداری کی پچھلی تبدیلیاں', 'بار بار تصدیق ہونے سے کریڈٹ دو مرتبہ نہیں کٹتے', 'سبسکرپشن اور 99 پنس کے ایک بار خریدے جانے والے ابتدائی پیک', 'پہلے خریدے گئے ابتدائی پیک', 'کریڈٹ کا بیلنس منفی نہیں ہوتا', 'چارج بیک کا قرض نہیں بنتا', 'پہلے استعمال شدہ کہانیاں واپس نہیں لی جاتیں', 'عام منسوخی میں ادا شدہ مدت ختم ہونے تک رسائی رہتی ہے', 'شائع شدہ مدد کے پتے پر رابطہ کریں', 'Google Play', 'آپ کے قانونی حقوق لاگو رہتے ہیں'],
  },
};

function realFunction(source, name) {
  const start = source.search(new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`));
  assert.ok(start >= 0, `${name}: real function missing`);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, `${name}: real function unterminated`);
  return source.slice(start, end + 2).replace(/^export\s+/, '');
}
const deleteFunction = realFunction(authSource, 'deleteAccount');
const navigationFunction = realFunction(appSource, 'navigateTo');

for (const locale of locales) {
  test(`${locale}: all commercial legal overrides are native plain text and win the runtime merge`, () => {
    const catalog = COMMERCIAL_LEGAL_CATALOG[locale];
    assert.deepEqual(Object.keys(catalog).sort(), expectedKeys);
    for (const [key, value] of Object.entries(catalog)) {
      assert.equal(typeof value, 'string', key);
      assert.ok(value.trim(), key);
      assert.doesNotMatch(value, /<\/?[a-z][^>]*>|\{\{|\}\}/i, key);
      assert.equal(UI_STRINGS[locale][key], value, `${locale}.${key}: stale runtime value won`);
      if (!locale.startsWith('en-')) assert.notEqual(value, COMMERCIAL_LEGAL_CATALOG['en-GB'][key], `${key}: English leakage`);
    }
    assert.ok(catalog[refundKey]);
    for (const anchor of nativeSafeguards[locale].refund) assert.ok(catalog[refundKey].includes(anchor), `${locale}: refund disclosure missing ${anchor}`);
    assert.ok(catalog.static_index_you_may_cancel_your_subscription_at_any_time_through_your_device_s.endsWith(catalog[refundKey]));
    assert.match(catalog.static_privacy_if_you_subscribe_or_purchase_a_story_pack_payment_is_processed_by, /Google Play/);
    assert.match(catalog.static_privacy_if_you_subscribe_or_purchase_a_story_pack_payment_is_processed_by, /Stripe/);
    assert.match(catalog.static_privacy_we_use_no_advertising_networks_no_social_media_sdks_no_analytics_p, /Firebase Crashlytics/);
    assert.match(catalog.static_privacy_as_confirmed_in_their_enterprise_data_processing_terms_story_conte, /90/);
    assert.match(catalog.static_privacy_we_do_not_retain_backups_of_deleted_accounts_deletion_cannot_be_re, /PITR/);
    assert.match(catalog.static_privacy_we_do_not_retain_backups_of_deleted_accounts_deletion_cannot_be_re, /7/);
  });

  test(`${locale}: generation failure restores only eligible credit and promises no automatic fallback`, () => {
    const value = COMMERCIAL_LEGAL_CATALOG[locale][availabilityKey];
    for (const anchor of nativeSafeguards[locale].availability) assert.ok(value.includes(anchor), `${locale}: missing ${anchor}`);
    assert.notEqual(value, RUNTIME_CATALOG[locale][availabilityKey], 'stale outage fallback promise');
  });

  test(`${locale}: governing law preserves mandatory local consumer rights and permitted courts`, () => {
    const value = COMMERCIAL_LEGAL_CATALOG[locale][governingLawKey];
    for (const anchor of nativeSafeguards[locale].law) assert.ok(value.includes(anchor), `${locale}: missing ${anchor}`);
    assert.notEqual(value, RUNTIME_CATALOG[locale][governingLawKey], 'stale unconditional court restriction');
  });

  test(`${locale}: purchase access offers exactly 30 monthly stories and a 99p 3-story starter pack, not 10`, () => {
    const value = COMMERCIAL_LEGAL_CATALOG[locale][starterPackKey];
    assert.deepEqual(value.match(/\d+/g), ['30', '99', '3']);
    assert.doesNotMatch(value, /10|١٠|۱۰|१०|十/);
    assert.match(value, /Google Play/);
    assert.notEqual(value, RUNTIME_CATALOG[locale][starterPackKey], 'stale 10-story top-up promise');
  });

  test(`${locale}: standalone page bindings and business labels resolve without losing placeholders`, () => {
    const previous = getCurrentLanguage();
    try {
      setCurrentLanguage(locale);
      for (const html of [privacy, terms]) {
        for (const [, key] of html.matchAll(/data-i18n(?:-content)?="([^"]+)"/g)) {
          assert.ok(Object.hasOwn(UI_STRINGS[locale], key), key);
          assert.notEqual(t(key), key, key);
        }
        for (const key of ['legal_registered_business', 'legal_company_number', 'legal_support']) {
          assert.ok(html.includes(`data-i18n="${key}"`));
          assert.ok(t(key));
        }
        for (const placeholder of ['[INSERT_UK_LTD_NAME]', '[INSERT_COMPANY_NUMBER]', '[INSERT_SUPPORT_EMAIL]']) assert.ok(html.includes(placeholder));
      }
      assert.equal(t(refundKey), COMMERCIAL_LEGAL_CATALOG[locale][refundKey]);
    } finally { setCurrentLanguage(previous); }
  });

  test(`${locale}: commercial additions preserve existing RTL/LTR language handling`, () => {
    const previousLanguage = getCurrentLanguage();
    const previousDocument = globalThis.document;
    try {
      globalThis.document = { documentElement: {}, querySelectorAll: () => [], getElementById: () => null };
      setCurrentLanguage(locale);
      applyUILanguage();
      assert.equal(document.documentElement.lang, locale);
      assert.equal(document.documentElement.dir, ['ar', 'ur'].includes(locale) ? 'rtl' : 'ltr');
    } finally {
      setCurrentLanguage(previousLanguage);
      if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
    }
  });
}

test('override module contains all 12 locales and introduces exactly one new legal key', () => {
  assert.deepEqual(SUPPORTED_LANGUAGES, locales);
  assert.deepEqual(Object.keys(COMMERCIAL_LEGAL_CATALOG).sort(), [...locales].sort());
  assert.deepEqual(expectedKeys.filter(key => !Object.hasOwn(RUNTIME_CATALOG['en-GB'], key)), [refundKey]);
  assert.equal(expectedKeys.length, 48);
  for (const locale of locales) {
    for (const key of [availabilityKey, governingLawKey, starterPackKey]) assert.ok(Object.hasOwn(RUNTIME_CATALOG[locale], key), `${locale}.${key}: must remain an existing runtime key`);
  }
  const union = [...new Set(Object.values(UI_STRINGS).flatMap(Object.keys))].sort();
  assert.equal(union.length, 945);
  for (const key of ['story_offline_generate', 'story_sign_in_retry', 'story_integrity_retry', 'story_request_retry', 'story_quality_retry', 'story_retry_action', 'story_dismiss_action']) {
    for (const locale of locales) assert.ok(Object.hasOwn(RUNTIME_CATALOG[locale], key), `${locale}.${key}: new phone-error key`);
  }
  for (const locale of locales) assert.deepEqual(Object.keys(UI_STRINGS[locale]).sort(), union);
  console.log(`Commercial legal catalog: ${expectedKeys.length} overrides per locale; ${union.length} union keys; ${locales.length} locales`);
  assert.match(i18nSource, /import \{ COMMERCIAL_LEGAL_CATALOG \} from "\.\/commercial-legal-catalog\.js"/);
  assert.ok(i18nSource.indexOf('Object.assign(UI_STRINGS[locale], COMMERCIAL_LEGAL_CATALOG[locale])') > i18nSource.indexOf('Object.assign(UI_STRINGS[locale], RUNTIME_CATALOG[locale])'));
  assert.doesNotMatch(legalSource, /\b(?:fetch|require|addEventListener|setInterval|initializeApp)\s*\(|^import\s/m);
});

test('English HTML fallbacks match corrected legal keys instead of stale policy promises', () => {
  let corrected = 0;
  for (const [, key, value] of privacy.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)) {
    if (!Object.hasOwn(COMMERCIAL_LEGAL_CATALOG['en-GB'], key)) continue;
    assert.equal(decode(value), COMMERCIAL_LEGAL_CATALOG['en-GB'][key], key);
    corrected++;
  }
  assert.ok(corrected >= 20);
  const visible = plain(privacy);
  assert.doesNotMatch(visible, /payment is processed by Stripe|processed transiently|not retained by Google Gemini|including us|Deletion is immediate and complete|We hold no backup|We do not retain backups|no analytics platforms|COPPA|GDPR-K/);
  assert.doesNotMatch(privacy + terms, /<strong>(?:Registered business|Companies House number|Support):<\/strong>/);
  assert.match(terms, /data-i18n="legal_refund_reconciliation"/);
  assert.match(visible, /Google Play/);
  assert.match(visible, /Firebase Crashlytics/);
  assert.match(visible, /up to 90 days/);
  assert.match(visible, /existing backups are not erased/);
  assert.match(visible, /up to 7 days/);
});

test('English refund disclosure is order-scoped, nonnegative, non-debt and not an instant payout promise', () => {
  const value = COMMERCIAL_LEGAL_CATALOG['en-GB'][refundKey];
  assert.match(value, /full refund or purchase revocation is confirmed/);
  assert.match(value, /automatically remove the remaining unused credits attributable to that purchase/);
  assert.match(value, /Confirmed partial or prorated refunds automatically reduce those unused credits proportionally/);
  assert.match(value, /cumulative amount refunded/);
  assert.match(value, /earlier adjustments to the same purchase/);
  assert.match(value, /repeat confirmations do not remove credits twice/);
  assert.match(value, /subscriptions and the one-time 99p starter pack, including past starter-pack purchases/);
  assert.match(value, /credit balance cannot become negative/);
  assert.match(value, /No chargeback debt/);
  assert.match(value, /stories already used are not reclaimed/);
  assert.match(value, /Ordinary cancellation keeps access until the paid period expires/);
  assert.match(value, /published support address for review/);
  assert.match(value, /Google Play and other payment-provider refund rules/);
  assert.match(value, /statutory rights still apply/);
  assert.doesNotMatch(value, /instant|immediate payout|consumable|all purchases|lawyer.approved|certified|live.proof|provider.verified|automati(?:c|cally).{0,30}approv/i);
  const fallback = terms.match(/<p data-i18n="legal_refund_reconciliation">([^<]*)<\/p>/);
  assert.ok(fallback, 'standalone refund fallback missing');
  assert.equal(decode(fallback[1]), value);
});

test('both English locales retain exact final legal copy and qualified credit restoration', () => {
  for (const locale of ['en-GB', 'en-US']) {
    const catalog = COMMERCIAL_LEGAL_CATALOG[locale];
    assert.equal(catalog[availabilityKey], 'We aim to provide a reliable service, but availability and successful story generation are not guaranteed. Provider outages, safety or quality checks, and budget limits may prevent a story. A failed generation restores an eligible story credit under the applicable purchase and refund rules; no automatic fallback story is promised.');
    assert.equal(catalog[governingLawKey], 'These terms are governed by the laws of England and Wales, subject to mandatory consumer rights that apply where you live. Nothing in these terms removes statutory rights or any right to bring a claim in a court permitted by applicable consumer law.');
    assert.equal(catalog[starterPackKey], 'Story generation requires available story credits. The monthly subscription provides 30 stories per paid month. The one-time 99p starter pack provides 3 stories without a subscription; prices and availability are shown by Google Play before purchase.');
    assert.equal(catalog[refundKey], COMMERCIAL_LEGAL_CATALOG['en-GB'][refundKey]);
    assert.match(catalog[refundKey], /full refund or purchase revocation is confirmed.*automatically remove the remaining unused credits attributable to that purchase/);
    assert.match(catalog[refundKey], /partial or prorated refunds.*cumulative amount refunded/);
    assert.doesNotMatch(catalog[availabilityKey], /restores (?:all|any|every|revoked)|guaranteed fallback|lawyer.approved|certified/i);
    assert.doesNotMatch(catalog[governingLawKey], /exclusive|any disputes shall|lawyer.approved|certified/i);
    assert.doesNotMatch(catalog[starterPackKey], /single story|top.up|10 stories|one.off stor(?:y|ies)/i);
  }
});

const blockedGates = [
  ['absent', undefined], ['null', null], ['non-callable', true],
  ['false/cancel', () => false], ['null result', () => null],
  ['undefined result', () => undefined], ['truthy number', () => 1],
  ['truthy string', () => 'true'], ['promise result', () => Promise.resolve(true)],
];

function deletionHarness(gate, user = {}) {
  const changes = [];
  const context = vm.createContext({
    window: { requireParentalGate: gate }, state: { currentUser: user },
    t: key => key, showToast: (...args) => changes.push(['toast', ...args]),
    document: { getElementById: id => { changes.push(['dom', id]); return { value: '', dataset: {}, classList: { remove: value => changes.push(['remove', id, value]), add: () => {} } }; } },
    setTimeout: () => changes.push(['timer']),
  });
  vm.runInContext(deleteFunction, context);
  vm.runInContext('deleteAccount()', context);
  return changes;
}
for (const [name, gate] of blockedGates) test(`account deletion fails closed for ${name}`, () => assert.deepEqual(deletionHarness(gate), []));
test('account deletion opens the existing modal only on exactly true', () => {
  const calls = [];
  const changes = deletionHarness(action => { calls.push(action); return true; });
  assert.deepEqual(calls, ['static_gate_action_deletion']);
  assert.ok(changes.some(entry => entry[0] === 'remove' && entry[1] === 'deleteModal'));
});
test('account deletion keeps the logged-in prerequisite ahead of the parental gate', () => {
  let called = false;
  const changes = deletionHarness(() => { called = true; return true; }, null);
  assert.equal(called, false);
  assert.deepEqual(changes, [['toast', 'alert_delete_logged_in', 'error']]);
});

function navigationHarness(page, gate) {
  const state = { currentPage: 'unchanged', previousPage: 'older' };
  const changes = [];
  const window = { requireParentalGate: gate, location: { href: 'unchanged' } };
  const context = vm.createContext({
    window, state, ALL_PAGES: [], $: () => null,
    document: { getElementById: () => null },
    applyUILanguage: () => changes.push('translate'), refreshDynamicLabels: () => changes.push('refresh'),
  });
  vm.runInContext(realFunction(appSource, 'dismissStoryRequestNotice'), context);
  vm.runInContext(navigationFunction, context);
  context.page = page;
  vm.runInContext('navigateTo(page)', context);
  return { state, changes, href: window.location.href };
}
for (const page of ['privacy', 'terms', 'trust']) {
  for (const [name, gate] of blockedGates) test(`${page} navigation fails closed for ${name}`, () => {
    assert.deepEqual(navigationHarness(page, gate), { state: { currentPage: 'unchanged', previousPage: 'older' }, changes: [], href: 'unchanged' });
  });
  test(`${page} navigation is allowed only on exactly true`, () => {
    const calls = [];
    const result = navigationHarness(page, action => { calls.push(action); return true; });
    assert.deepEqual(calls, ['open legal information']);
    if (page === 'trust') assert.equal(result.href, '/trust.html');
    else { assert.equal(result.state.currentPage, page); assert.deepEqual(result.changes, ['translate', 'refresh']); }
  });
}
test('ungated navigation remains unchanged when the gate is absent', () => assert.equal(navigationHarness('auth', undefined).state.currentPage, 'auth'));

test('recent reauthentication and App Check remain intact in the deletion submission path', () => {
  const confirmation = realFunction(authSource, 'confirmDeleteAccount');
  const reauth = confirmation.indexOf('reauthenticateWithCredential');
  const attestation = confirmation.indexOf('getAppCheckToken');
  const request = confirmation.indexOf('await fetch(');
  assert.ok(reauth >= 0 && reauth < request);
  assert.ok(attestation >= 0 && attestation < request);
  assert.match(confirmation, /if \(!appCheckToken\) throw new Error\("APP_CHECK_REQUIRED"\)/);
  assert.match(confirmation, /method: "DELETE"/);
  assert.match(confirmation, /Authorization: `Bearer \$\{idToken\}`/);
  assert.match(confirmation, /"X-Firebase-AppCheck": appCheckToken/);
});
