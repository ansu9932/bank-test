'use strict';

// Public, deterministic help only. The relay has no banking credentials or database access.
// No URLs or customer details from inbound messages are ever reflected in a reply.
const origin = 'https://alisterbank.online';
const services = [
  ['Balance', 'शेष राशि', '/dashboard', 'Sign in and tap the eye beside Available Balance on the dashboard. Tap it again to hide the amount.', 'साइन इन करके उपलब्ध राशि देखें।', 'balance|bal|account balance|बैलेंस|शेष राशि'],
  ['Recent transactions', 'हाल के लेनदेन', '/dashboard/transactions', 'Review your latest transactions and their status.', 'अपने हाल के लेनदेन और उनकी स्थिति देखें।', 'transactions|recent transactions|mini statement|mini|history|मिनी स्टेटमेंट'],
  ['Account statement', 'खाता विवरण', '/dashboard/statement', 'Choose Last 30 Days or your own date range. Select Download Now for a PDF or email it to your registered address.', 'स्टेटमेंट में तारीखें चुनें और वहीं से फ़ाइल डाउनलोड करें।', 'statement|statements|account statement|pdf|स्टेटमेंट'],
  ['Cards and card freeze', 'कार्ड और कार्ड फ़्रीज़', '/dashboard/cards', 'If your card is missing, open Cards now. Select Freeze Card and confirm in NetBanking. This chat cannot freeze it.', 'कार्ड खो गया है तो तुरंत कार्ड पेज पर जाकर फ़्रीज़ करें। चैट में कार्ड फ़्रीज़ नहीं होता।', 'cards|card|block card|freeze|freeze card|lost card|debit card|कार्ड'],
  ['Transfers and payees', 'ट्रांसफ़र और लाभार्थी', '/dashboard/transfer', 'Start and confirm transfers only inside NetBanking. Verify the payee and amount before confirming.', 'ट्रांसफ़र केवल नेटबैंकिंग में करें। पुष्टि से पहले प्राप्तकर्ता और राशि जाँचें।', 'transfer|transfers|pay|payments|neft|swift|ट्रांसफर|ट्रांसफ़र'],
  ['Opening an account and KYC', 'खाता खोलना और केवाईसी', '/account-guide', 'Watch the account-opening guide. Complete verification on the website. Never send identity documents or selfies here.', 'खाता खोलने की प्रक्रिया देखें। पहचान की पुष्टि वेबसाइट पर करें। यहाँ दस्तावेज़ या सेल्फ़ी न भेजें।', 'kyc|open account|account opening|video kyc|केवाईसी|खाता'],
  ['Deposits and rates', 'जमा और ब्याज दरें', '/accounts', 'Review account options and terms. Never send money or payment details to a WhatsApp contact.', 'खाते के विकल्प और शर्तें देखें। व्हाट्सऐप पर किसी को पैसे या भुगतान विवरण न भेजें।', 'deposits|deposit|rates|fd|interest|interest rates|जमा|ब्याज'],
  ['Loans and EMI', 'ऋण और ईएमआई', '/loans', 'Review loan options and estimate your monthly payment using the EMI calculator.', 'ऋण विकल्प देखें और कैलकुलेटर से मासिक किस्त का अनुमान लगाएँ।', 'loan|loans|emi|emi calculator|ऋण|लोन'],
  ['Report fraud or get support', 'धोखाधड़ी की रिपोर्ट और सहायता', '/dashboard/support', 'Contact support immediately about unfamiliar activity. Sign in, choose New Ticket and select the priority. This chat does not file a report.', 'संदिग्ध गतिविधि पर तुरंत सहायता लें। साइन इन करके टिकट बनाएँ। चैट में रिपोर्ट दर्ज नहीं होती।', 'help|fraud|agent|support|dispute|ticket|contact|complaint|सहायता|मदद|धोखाधड़ी'],
  ['Security and password', 'सुरक्षा और पासवर्ड', '/dashboard/security', 'Review your security settings in NetBanking. Never give a caller or chat your OTP, PIN or password.', 'नेटबैंकिंग में अपनी सुरक्षा सेटिंग देखें। अपना ओटीपी, पिन या पासवर्ड कभी साझा न करें।', 'security|password|pin|सुरक्षा'],
  ['Beneficiaries', 'लाभार्थी', '/dashboard/beneficiaries', 'Manage saved payees in NetBanking.', 'नेटबैंकिंग में सहेजे गए लाभार्थियों को प्रबंधित करें।', 'payees|payee|beneficiary|beneficiaries|लाभार्थी'],
  ['Profile and contacts', 'प्रोफ़ाइल', '/dashboard/profile', 'Check your profile and contact details after signing in.', 'साइन इन करके अपना प्रोफ़ाइल और संपर्क विवरण देखें।', 'profile|contact details|प्रोफ़ाइल'],
  ['Cheque book', 'चेक बुक', '/dashboard/profile', 'Open your profile and select Request Cheque Book. Check delivery details before submitting.', 'प्रोफ़ाइल में चेक बुक अनुरोध चुनें और पता जाँचें।', 'cheque|cheque book|chequebook|check book|चेक बुक'],
  ['Spending insights', 'खर्च का विवरण', '/dashboard/analytics', 'Review spending and account trends in Analytics.', 'एनालिटिक्स में खर्च का विवरण देखें।', 'insights|analytics|spending|खर्च'],
  ['Investments', 'निवेश', '/investments', 'Review available investment information. Never send payments in chat.', 'निवेश की जानकारी देखें। चैट में भुगतान न करें।', 'investments|investment|निवेश'],
];
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
const startWords = ['hi', 'hello', 'start', 'menu', 'hi alister', 'namaste', 'नमस्ते', 'मेनू', 'हिंदी', 'हिन्दी', 'hindi', 'english'];
const stopWords = ['stop', 'unsubscribe', 'cancel', 'logout', 'sign out', 'बंद', 'रोकें'];

function menu(hi) {
  const title = hi ? 'व्हाट्सऐप बैंकिंग • स्वचालित सहायता\nएक नंबर भेजें।' : 'Automated WhatsApp guide · 2 min\nReply with a number. Open the matching page to continue.';
  const privacy = hi ? 'खाता विवरण केवल नेटबैंकिंग में देखें। ओटीपी, पिन, कार्ड नंबर या पहचान पत्र न भेजें।' :
    'Account details stay in NetBanking. Never send OTPs, PINs, card numbers or ID documents.';
  return ['*Alister Bank*', title, '', ...services.map((s, i) => (i + 1) + '. ' + s[hi ? 1 : 0]),
    '', privacy, hi ? 'English · MENU · बंद करने के लिए STOP' : 'हिंदी के लिए HINDI · MENU · STOP to end'].join('\n');
}

function reply(word, language = 'en') {
  const hi = language === 'hi';
  if (word === '0' || startWords.includes(word)) return menu(hi);
  const n = services.findIndex((s, i) => String(i + 1) === word || s[5].split('|').includes(word));
  if (n < 0) return hi ? 'केवल मेनू का विकल्प भेजें। कोई निजी जानकारी न भेजें।\nMENU · 9 सहायता · STOP' :
    'Please send a menu choice only. Keep personal and payment details out of chat.\nMENU · 9 for support · STOP';
  const s = services[n];
  const extra = n === 4 ? '\n' + (hi ? 'लाभार्थी के लिए 11 भेजें।' : 'Reply 11 for saved payees.') :
    n === 8 ? '\n' + (hi ? 'साइन इन नहीं हो रहा? ' : 'Cannot sign in? ') + origin + '/contact' : '';
  return ['*' + s[hi ? 1 : 0] + '*', s[hi ? 4 : 3], origin + s[2] + extra, '',
    hi ? 'MENU · 9 सहायता · STOP' : 'MENU · 9 for support · STOP'].join('\n');
}
module.exports = { normalize, startWords, stopWords, reply, services };
