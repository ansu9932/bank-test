'use strict';

const { services, startWords } = require('./menu');
const site = 'https://alisterbank.online';
const labels = [
  ['Balance', 'शेष राशि'], ['Last 5 transactions', 'पिछले 5 लेनदेन'], ['30-day summary', '30 दिन का सारांश'],
  ['Card status', 'कार्ड की स्थिति'], ['Transfer limits', 'ट्रांसफ़र सीमा'], ['KYC status', 'केवाईसी की स्थिति'],
  ['Account interest rate', 'खाते की ब्याज दर'], ['Loan EMI calculator', 'लोन ईएमआई कैलकुलेटर'],
  ['Support and fraud reporting', 'सहायता और धोखाधड़ी की रिपोर्ट'], ['Sign-in security', 'लॉगिन सुरक्षा'],
  ['Saved payees', 'लाभार्थी'], ['Account type', 'खाते का प्रकार'], ['Cheque book status', 'चेक बुक की स्थिति'],
  ['Spending', 'खर्च'], ['Investment calculator', 'निवेश कैलकुलेटर'],
  ['Loan summary', 'ऋण सारांश'],
];
const statusLabels = {
  pending: ['Pending', 'लंबित'], processing: ['Processing', 'प्रक्रिया में'], success: ['Completed', 'सफल'],
  failed: ['Failed', 'विफल'], reversed: ['Reversed', 'वापस'], active: ['Active', 'सक्रिय'],
  dispatched: ['Dispatched', 'भेजा गया'], delivered: ['Delivered', 'पहुंच गया'], cancelled: ['Cancelled', 'रद्द'],
  issued: ['Issued', 'जारी'], frozen: ['Frozen', 'फ़्रीज़'], none: ['No request found', 'कोई अनुरोध नहीं'],
  savings: ['Savings', 'बचत'], current: ['Current', 'चालू'], business_elite: ['Business Elite', 'बिज़नेस एलीट'],
};
function money(value) {
  if (value == null || !Number.isFinite(Number(value))) throw Error('Invalid amount');
  return Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}
function choice(word) {
  if (['16','loan','loans','loan summary','my loans','loan status','loan details','emi due','ऋण सारांश','ऋण','लोन'].includes(word)) return 16;
  if (word === '0' || startWords.includes(word)) return 0;
  if (['balance check', 'check balance', 'balance enquiry', 'balance inquiry', 'my balance'].includes(word)) return 1;
  if (/^emi\s/.test(word)) return 8;
  if (/^sip(?:\s|$)/.test(word)) return 15;
  const n = services.findIndex((s, i) => String(i + 1) === word || s[5].split('|').includes(word) ||
    labels[i].some(title => title.toLowerCase() === word));
  return n === -1 ? -1 : n + 1;
}
function welcome(name, hi) {
  return [
    '*' + (hi ? 'स्वागत है' : 'Welcome') + (name ? ', ' + name : '') + '!*',
    hi ? 'एक नंबर भेजें। 20 मिनट तक कोई विकल्प न चुनने पर आपका सत्र समाप्त हो जाएगा।' :
      'Reply with a number. You’ll be signed out after 20 minutes of inactivity.',
    '', ...labels.map((pair, i) => (i + 1) + '. ' + pair[hi ? 1 : 0]),
    '', hi ? 'लॉगिन या भुगतान ओटीपी, पिन या दस्तावेज़ न भेजें।' : 'Never send login or payment OTPs, PINs or documents.',
    hi ? 'ENGLISH · MENU · बंद करने के लिए STOP' : 'HINDI · MENU · STOP to sign out',
  ].join('\n');
}
function unmatched(hi) {
  return hi ? 'इस WhatsApp नंबर से जुड़ा कोई सक्रिय खाता नहीं मिला। अपने पंजीकृत नंबर से HI भेजें या सहायता लें।\n' + site + '/contact' :
    'We couldn’t find an active account linked to this WhatsApp number. Send HI from your registered number or contact support.\n' + site + '/contact';
}
function emailPrompt(hi) {
  return hi ? '*ईमेल की पुष्टि करें*\nअपना पंजीकृत ईमेल पता इसी चैट में भेजें। पता मेल खाने पर हम उसी ईमेल पर चैट कोड भेजेंगे।\n\nयह सेवा आपके जवाब पढ़ सकती है। पासवर्ड, पिन या लॉगिन या भुगतान का ओटीपी कभी न भेजें।\n9 सहायता · ENGLISH · STOP' :
    '*Verify your email*\nEnter your registered email address in this chat. If it matches, we’ll send a chat code to that address.\n\nThe linked service can read your replies. Never send passwords, PINs or login or payment OTPs.\n9 for help · HINDI · STOP';
}
function instructions(hi) {
  return [hi ? '*अपना ईमेल देखें*' : '*Check your email*',
    hi ? 'पंजीकृत ईमेल पर मिला पूरा CHAT- कोड 5 मिनट के अंदर इसी चैट में भेजें।' :
      'Reply here within 5 minutes with the full code starting with CHAT- from your registered email.',
    '', hi ? 'पुष्टि के बाद आप अपना नाम, बैलेंस, हाल के लेनदेन और ऋण सिमुलेशन का सारांश देख सकते हैं। लिंक की गई सेवा इन जवाबों को पढ़ सकती है। 20 मिनट की निष्क्रियता या STOP के बाद फिर से पुष्टि के लिए HI भेजें।' :
      'Once verified, you can see your first name, balance, recent activity and loan simulations. The linked service can read these replies. After 20 minutes of inactivity or STOP, send HI to verify again.',
    '', hi ? 'लॉगिन या भुगतान ओटीपी, पिन या पासवर्ड कभी न भेजें।' :
      'Never send a login or payment OTP, PIN or password.',
    hi ? '60 सेकंड बाद RESEND · 9 सहायता · ENGLISH · STOP' : 'RESEND after 60 seconds · 9 for help · HINDI · STOP'].join('\n');
}

function calculator(word, loan, hi) {
  const inputs = word.match(/^(emi|sip) ([1-9]\d{0,7}(?:\.\d{1,2})?) (\d{1,2}(?:\.\d{1,2})?) ([1-9]\d{0,2})$/);
  if (!inputs || Number(inputs[3]) > 50 || Number(inputs[4]) > 480) {
    return loan ? (hi ? 'ऋण राशि (USD), सालाना दर (%) और महीने भेजें।\nEMI 10000 8 24' :
      'Send the loan amount in USD, annual rate (%) and months.\nEMI 10000 8 24') :
      (hi ? 'मासिक राशि (USD), अनुमानित सालाना रिटर्न (%) और महीने भेजें।\nSIP 100 6 60' :
        'Send the monthly amount in USD, estimated annual return (%) and months.\nSIP 100 6 60');
  }
  const amount = Number(inputs[2]), rate = Number(inputs[3]) / 1200, months = Number(inputs[4]);
  const factor = rate ? Math.expm1(months * Math.log1p(rate)) / rate : months;
  const estimate = loan ? amount * (rate + 1 / factor) : amount * factor * (1 + rate);
  return (loan ? (hi ? 'अनुमानित मासिक किस्त' : 'Estimated monthly payment') :
    (hi ? 'अनुमानित मूल्य (गारंटी नहीं)' : 'Estimated value, assuming payments at the start of each month. Returns vary.')) +
    '\n*' + money(estimate) + '*';
}
function answer(n, d, hi, word) {
  if (n === 0) return welcome(d.name, hi);
  const t = (a, b) => hi ? b : a;
  const label = value => Object.hasOwn(statusLabels, value) ? statusLabels[value][hi ? 1 : 0] : t('Unavailable', 'उपलब्ध नहीं');
  const footer = t('MENU · 9 for help · STOP to sign out', 'MENU · 9 सहायता · बंद करने के लिए STOP');
  if (!labels[n - 1]) return t('Send a menu number only. Never send codes or personal details.', 'केवल मेनू का नंबर भेजें। निजी जानकारी न भेजें।') + '\n' + footer;
  const out = ['*' + labels[n - 1][hi ? 1 : 0] + '*'];
  const more = (en, hindi) => out.push('', t(en, hindi), site + services[n - 1][2]);
  switch (n) {
    case 16: {
      if (d.unavailable) return out[0] + '\n' + t('Loan summaries are unavailable.', 'ऋण सारांश उपलब्ध नहीं है।') + '\n' + footer;
      if (!d.loans?.length) return out[0] + '\n' + t('No funded or scheduled loans.', 'कोई ऋण नहीं मिला।') + '\n' + footer;
      out.push(t('Loan simulation · No money is lent or owed.', 'ऋण सिमुलेशन · कोई पैसा उधार नहीं दिया गया है और कोई देनदारी नहीं है।'),
        t('Loans', 'ऋण') + ' · ' + d.count);
      const cash = amount => money(amount / 100);
      for (const l of d.loans) {
        const status = l.status === 'closed' ? t('Closed','बंद') : l.status === 'scheduled' ? t('Scheduled','निर्धारित') : t('Active','सक्रिय');
        out.push('', '*' + l.ref + '* · ' + l.type + ' · ' + status,
          cash(l.amount) + ' · ' + (l.bps / 100).toFixed(2) + '%',
          t('Outstanding ', 'बकाया ') + cash(l.outstanding) + ' · EMI ' + cash(l.emi),
          t('Last payment ', 'अंतिम भुगतान ') + (l.last ? l.last + ' · ' + cash(l.lastAmount) : '—'));
        if (l.next) out.push(t('Next unpaid ', 'अगली किस्त ') + l.next + ' · ' + cash(l.nextDue));
        out.push(t('Due ', 'देय ') + cash(l.due) + t(' · Overdue ', ' · विलंबित ') + cash(l.overdue),
          t('Returns ', 'असफल भुगतान ') + l.returns);
      }
      out.push('', t('All loans and payment dates (IST)', 'सभी ऋण और भुगतान तिथियाँ (IST)'), site + '/dashboard/loans');
      break;
    }
    case 1:
      out.push(t('Available', 'उपलब्ध') + '  *' + money(d.available) + '*');
      if (Number(d.available) !== Number(d.balance)) out.push(t('Account balance', 'खाते की राशि') + '  ' + money(d.balance));
      break;
    case 2:
      if (!d.recent.length) out.push(t('No transactions yet.', 'अभी कोई लेनदेन नहीं।'));
      for (const r of d.recent) {
        const date = new Date(r.date).toLocaleDateString(hi ? 'hi-IN' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
        out.push(date + ' · ' + (r.type === 'credit' ? '+' : '−') + money(r.amount) + ' · ' + label(r.status));
      }
      break;
    case 3:
      out.push(t('In', 'जमा') + '  ' + money(d.credits) + '  (' + d.received + ')',
        t('Out', 'निकासी') + '  ' + money(d.debits) + '  (' + d.spent + ')', t('Completed transactions only.', 'केवल सफल लेनदेन।'));
      more('Download or email a full PDF in NetBanking.', 'पीडीएफ़ डाउनलोड या ईमेल करने के लिए नेटबैंकिंग खोलें।');
      break;
    case 4:
      out.push(label(d.status));
      more('Lost your card? Freeze it now in Cards.', 'कार्ड खो गया? कार्ड पेज पर अभी फ़्रीज़ करें।');
      break;
    case 5:
      out.push(t('Daily limit', 'दैनिक सीमा') + '  ' + money(d.limit), t('Pending requests', 'लंबित अनुरोध') + '  ' + d.pending);
      more('Review and confirm a transfer in NetBanking.', 'ट्रांसफ़र की पुष्टि नेटबैंकिंग में करें।');
      break;
    case 6: out.push(t('Approved. Never send ID documents in chat.', 'स्वीकृत। चैट में पहचान दस्तावेज़ न भेजें।')); break;
    case 7: out.push(Number(d.rate).toFixed(2) + t('% per year', '% प्रति वर्ष')); break;
    case 8:
    case 15: out.push(calculator(word, n === 8, hi)); break;
    case 9:
      out.push(t('Open tickets', 'खुले टिकट') + '  ' + d.open);
      more('Report fraud immediately in Support. This chat does not file a report.', 'धोखाधड़ी की रिपोर्ट तुरंत सहायता पेज पर दर्ज करें। चैट में रिपोर्ट दर्ज नहीं होती।');
      out.push(site + '/contact');
      break;
    case 10:
      out.push(t('Two-factor authentication', 'दो चरणों में सत्यापन') + '  ' + (d.twoFactor ? t('On', 'चालू') : t('Off', 'बंद')));
      more('Review your sign-in settings.', 'लॉगिन सेटिंग देखें।');
      break;
    case 11: out.push(t('Active payees', 'सक्रिय लाभार्थी') + '  ' + d.payees); more('Manage payees.', 'लाभार्थी प्रबंधित करें।'); break;
    case 12: out.push(label(d.type) + ' · USD'); more('Review contact details.', 'संपर्क जानकारी देखें।'); break;
    case 13: out.push(label(d.status)); more('Request a cheque book.', 'चेक बुक का अनुरोध करें।'); break;
    case 14:
      out.push(t('Completed debits over 30 days', '30 दिन की कुल निकासी') + '  ' + money(d.debits),
        t('Daily average', 'दैनिक औसत') + '  ' + money(Number(d.debits) / 30));
      more('View spending trends.', 'खर्च का रुझान देखें।');
      break;
  }
  return [...out, '', footer].join('\n');
}
module.exports = { answer, choice, instructions, emailPrompt, unmatched, labels };
