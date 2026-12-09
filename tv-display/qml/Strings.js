.pragma library
// Fixed labels of the TV screen. Data labels (branch, services) come from the server.

var labels = {
    ticket:      { ar: "تذكرة", fr: "Ticket", en: "Ticket" },
    counter:     { ar: "الشباك", fr: "Guichet", en: "Counter" },
    waiting:     { ar: "في الانتظار", fr: "En attente", en: "Waiting" },
    minutes:     { ar: "د", fr: "min", en: "min" },
    offline:     { ar: "غير متصل", fr: "Hors ligne", en: "Offline" },
    connecting:  { ar: "جارٍ الاتصال بالخادم…", fr: "Connexion au serveur…", en: "Connecting to the server…" },
    no_branch:    { ar: "لم يتم تحديد الوكالة", fr: "Agence non configurée", en: "Branch not configured" },
    recent_calls: { ar: "آخر النداءات", fr: "Derniers appels", en: "Recent calls" },
    now_serving:  { ar: "النداء الحالي", fr: "Appel en cours", en: "Now calling" }
};

var eastern_map = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];

// Eastern Arabic digits, used only inside Arabic text (never for ticket numbers).
function digits(text, lang, eastern) {
    if (!eastern || lang !== "ar" || text === undefined || text === null)
        return text;
    return String(text).replace(/[0-9]/g, function (d) { return eastern_map[+d]; });
}

// Text of an i18n map for one language, falling back to fr, en, then any.
function pick(map, lang) {
    if (!map)
        return "";
    if (typeof map === "string")
        return map;
    return map[lang] || map.fr || map.en || map.ar || "";
}

function is_rtl(lang) {
    return lang === "ar";
}
