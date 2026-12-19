import { byLanguage } from "./language.ts";
import { greetingName } from "../shared/greeting-name.ts";

type Greeting = (name: string, person?: string) => string;

/** The first bot's seeded line is created by the server before the UI exists. */
const GREETINGS: { en: Greeting } & Record<string, Greeting> = {
  en: (name, person) => `Hello${person ? ` ${person}` : ""}, I’m ${name}. What can we work on together?`,
  ar: (name, person) => `أهلًا${person ? ` ${person}` : ""}، أنا ${name}. ما الذي يمكننا العمل عليه معًا؟`,
  de: (name, person) => `Hallo${person ? ` ${person}` : ""}, ich bin ${name}. Woran können wir zusammen arbeiten?`,
  es: (name, person) => `Hola${person ? ` ${person}` : ""}, soy ${name}. ¿En qué podemos trabajar juntos?`,
  fr: (name, person) => `Bonjour${person ? ` ${person}` : ""}, je suis ${name}. Sur quoi pouvons-nous travailler ensemble ?`,
  hi: (name, person) => `नमस्ते${person ? ` ${person}` : ""}, मैं ${name} हूँ। हम मिलकर किस काम पर आगे बढ़ें?`,
  it: (name, person) => `Ciao${person ? ` ${person}` : ""}, sono ${name}. Su cosa possiamo lavorare insieme?`,
  ja: (name, person) => `${person ? `${person}さん、` : ""}こんにちは。${name}です。一緒にどんなことに取り組みましょうか？`,
  ko: (name, person) => `안녕하세요${person ? `, ${person}님` : ""}. 저는 ${name}입니다. 어떤 일을 함께 해볼까요?`,
  pl: (name, person) => `Cześć${person ? ` ${person}` : ""}, jestem ${name}. Nad czym możemy razem popracować?`,
  "pt-br": (name, person) => `Olá${person ? ` ${person}` : ""}, sou ${name}. Em que podemos trabalhar juntos?`,
  ru: (name, person) => `Здравствуйте${person ? `, ${person}` : ""}! Я ${name}. Над чем мы можем поработать вместе?`,
  tr: (name, person) => `Merhaba${person ? ` ${person}` : ""}, ben ${name}. Birlikte ne üzerinde çalışabiliriz?`,
  uk: (name, person) => `Вітаю${person ? `, ${person}` : ""}! Я ${name}. Над чим можемо попрацювати разом?`,
  vi: (name, person) => `Xin chào${person ? ` ${person}` : ""}, tôi là ${name}. Chúng ta có thể cùng làm việc gì?`,
  zh: (name, person) => `你好${person ? ` ${person}` : ""}，我是 ${name}。我们可以一起做些什么？`,
  "zh-tw": (name, person) => `你好${person ? ` ${person}` : ""}，我是 ${name}。我們可以一起做些什麼？`,
};

/** What the bot says the moment Set me up is pressed: no model is asked, so it is written here. */
const SETUP_REQUEST_LINES: { en: string } & Record<string, string> = {
  en: "Describe the task you have in mind, and I’ll begin setting myself up to help.",
  ar: "صف المهمة التي تفكر فيها، وسأبدأ بإعداد نفسي لمساعدتك فيها.",
  es: "Describe la tarea que tienes en mente y empezaré a prepararme para ayudarte.",
  "pt-br": "Descreva a tarefa que você tem em mente e começarei a me preparar para ajudar.",
  ko: "생각하신 일을 설명해 주시면 도와드릴 수 있도록 설정을 시작할게요.",
  "zh-tw": "描述你想做的事，我會開始設定自己來協助你。",
};

/** The answers a blank bot's greeting offers on its setup card. Picking one sets the bot up for its words, as
 * `/setup <words>` would; the client sends the words, never a position, so these may change freely. */
const SETUP_CHOICES: { en: readonly string[] } & Record<string, readonly string[]> = {
  en: ["Research and digging into topics", "Keeping an eye on things for me", "Email, calendar and messages",
    "Bookings, shopping and errands", "Data, spreadsheets and reports"],
  ar: ["البحث والتعمق في الموضوعات", "متابعة الأمور نيابةً عني ومراقبتها", "البريد الإلكتروني والتقويم والرسائل",
    "الحجوزات والتسوق والمهام اليومية", "البيانات وجداول البيانات والتقارير"],
  de: ["Recherchieren und Themen vertiefen", "Für mich Dinge im Blick behalten", "E-Mails, Kalender und Nachrichten",
    "Buchungen, Einkäufe und Besorgungen", "Daten, Tabellen und Berichte"],
  es: ["Investigar y profundizar en temas", "Estar pendiente de cosas por mí", "Correo, calendario y mensajes",
    "Reservas, compras y recados", "Datos, hojas de cálculo e informes"],
  fr: ["Faire des recherches et approfondir des sujets", "Garder un œil sur les choses pour moi", "E-mails, agenda et messages",
    "Réservations, achats et courses", "Données, feuilles de calcul et rapports"],
  hi: ["विषयों पर शोध और गहराई से पड़ताल", "मेरे लिए चीज़ों पर नज़र रखना", "ईमेल, कैलेंडर और संदेश",
    "बुकिंग, खरीदारी और रोज़मर्रा के काम", "डेटा, स्प्रेडशीट और रिपोर्ट"],
  it: ["Fare ricerche e approfondire argomenti", "Tenere d’occhio le cose per me", "Email, calendario e messaggi",
    "Prenotazioni, acquisti e commissioni", "Dati, fogli di calcolo e report"],
  ja: ["調べ物とテーマの深掘り", "気になることの見守り", "メール、カレンダー、メッセージ",
    "予約、買い物、用事", "データ、スプレッドシート、レポート"],
  ko: ["리서치와 주제 깊이 파고들기", "이것저것 지켜보기", "이메일, 캘린더, 메시지",
    "예약, 쇼핑, 심부름", "데이터, 스프레드시트, 보고서"],
  pl: ["Wyszukiwanie informacji i zgłębianie tematów", "Pilnowanie różnych spraw w moim imieniu", "E-maile, kalendarz i wiadomości",
    "Rezerwacje, zakupy i załatwianie spraw", "Dane, arkusze kalkulacyjne i raporty"],
  "pt-br": ["Pesquisar e aprofundar temas", "Ficar de olho nas coisas para mim", "E-mail, agenda e mensagens",
    "Reservas, compras e tarefas", "Dados, planilhas e relatórios"],
  ru: ["Поиск информации и изучение тем", "Следить за тем, что для меня важно", "Почта, календарь и сообщения",
    "Бронирование, покупки и поручения", "Данные, таблицы и отчёты"],
  tr: ["Araştırma ve konuları derinlemesine inceleme", "Benim için gelişmeleri takip etme", "E-posta, takvim ve mesajlar",
    "Rezervasyonlar, alışveriş ve günlük işler", "Veriler, elektronik tablolar ve raporlar"],
  uk: ["Пошук інформації та поглиблене вивчення тем", "Стежити за тим, що для мене важливо", "Пошта, календар і повідомлення",
    "Бронювання, покупки й доручення", "Дані, таблиці та звіти"],
  vi: ["Tìm hiểu và nghiên cứu sâu các chủ đề", "Theo dõi những việc tôi quan tâm", "Email, lịch và tin nhắn",
    "Đặt chỗ, mua sắm và việc vặt", "Dữ liệu, bảng tính và báo cáo"],
  zh: ["调研和深挖各种主题", "帮我盯着一些事情", "邮件、日历和消息",
    "预订、购物和跑腿", "数据、表格和报告"],
  "zh-tw": ["研究與深入探討主題", "幫我留意各種事情", "電子郵件、行事曆和訊息",
    "預約、購物和跑腿", "資料、試算表和報告"],
};

export function setupChoices(language?: string): string[] {
  return [...byLanguage(SETUP_CHOICES, language)];
}

/** The fixed answers exist in this language, not only the English stand-in. */
export function hasSetupChoices(language?: string): boolean {
  return byLanguage(SETUP_CHOICES, language) !== SETUP_CHOICES.en || /^en(?:-|$)/i.test(language?.trim() || "en");
}

/** `person`: the name the person gave, greeted by greetingName; absent or blank, the greeting names no one. */
export function initialGreeting(name: string, language?: string, person?: string): string {
  return byLanguage(GREETINGS, language)(name, greetingName(person) || undefined);
}

export function setupRequestLine(language?: string): string {
  return byLanguage(SETUP_REQUEST_LINES, language);
}

/** The seeded message; a function language is read now, so a language changed in Settings reaches the next new bot.
 * `offerSetup`: the bot has no role or instructions yet, so its greeting carries the setup card and its answers. */
export function initialGreetingMessage(name: string, language: string | (() => string), offerSetup = false, person?: string) {
  const spoken = typeof language === "function" ? language() : language;
  const text = initialGreeting(name, spoken, person);
  return { role: "bot", kind: "text", text, ...(offerSetup ? { setupOffer: true as const, setupChoices: setupChoices(spoken) } : {}) } as const;
}
