import type { CartView, ConversationState, OrderView } from '../../../shared/types.ts';

type Lang = ConversationState['language'];
const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;
const pick = (l: Lang, en: string, hinglish: string, hi?: string) => (l === 'hi' ? (hi ?? hinglish) : l === 'hinglish' ? hinglish : en);

const HINGLISH = /\b(kuch|kuchh|chahiye|chahie|mujhe|mera|mere|kahan|kaha|hai|haan|nahi|andar|karo|kardo|kar do|bhej|mangwa|mangao|sasta|teekha|tikha|khana|khane|bhai|yaar|jaldi|aur|wala|wali|thoda|kya|dikhao|batao|ka|ke|ki|se)\b/gi;
/** Message language; short neutral replies such as "ok" keep the conversation's language. */
export function detectLanguage(message: string, previous: Lang): Lang {
  if (/[\u0900-\u097F]/.test(message)) return 'hi';
  if ((message.match(HINGLISH) ?? []).length >= 1) return 'hinglish';
  return message.trim().split(/\s+/).length <= 2 ? previous : 'en';
}

const STATUS: Record<OrderView['status'], [string, string]> = {
  PLACED: ['is placed and waiting for the restaurant', 'place ho gaya hai, restaurant ke accept karne ka wait hai'], ACCEPTED: ['was accepted by the restaurant', 'restaurant ne accept kar liya hai'],
  PREPARING: ['is being prepared', 'ban raha hai'], OUT_FOR_DELIVERY: ['is out for delivery', 'delivery ke liye nikal chuka hai'], DELIVERED: ['has been delivered', 'deliver ho gaya hai'], CANCELLED: ['is cancelled', 'cancel ho gaya hai'],
};

/** Fixed wording for anything about money, consent or order status, so the LLM never phrases those. */
export const say = {
  preview(l: Lang, cart: CartView, reasons: string[]): string {
    const lines = cart.items.map((i) => `- ${i.quantity} × ${i.name}: ${inr(i.lineTotalPaise)}`).join('\n');
    const head = pick(l, `Here is your order from **${cart.restaurant?.name}**:`, `Yeh raha aapka order, **${cart.restaurant?.name}** se:`, `**${cart.restaurant?.name}** से आपका ऑर्डर:`);
    const total = pick(l, `**Total ${inr(cart.totalPaise)}**, arriving in about ${cart.etaMinutes} minutes.`, `**Total ${inr(cart.totalPaise)}**, lagbhag ${cart.etaMinutes} minute mein pahunchega.`, `**कुल ${inr(cart.totalPaise)}**, लगभग ${cart.etaMinutes} मिनट में।`);
    const note = reasons.length ? `\n\n${reasons.join(' ')} ${pick(l, 'I will ask you twice for this one.', 'Isliye main do baar confirm karungi.', 'इसलिए मैं दो बार पूछूँगी।')}` : '';
    return `${head}\n${lines}\n\n${total}${note}\n\n${pick(l, 'Shall I place it?', 'Order kar doon?', 'क्या ऑर्डर कर दूँ?')}`;
  },
  second: (l: Lang, totalPaise: number, reasons: string[]) => pick(l, `One more check before I order. ${reasons.join(' ')} Do you definitely want to pay ${inr(totalPaise)}?`, `Order karne se pehle ek aur baar confirm kar dijiye. ${reasons.join(' ')} Kya pakka ${inr(totalPaise)} ka order karna hai?`, `ऑर्डर से पहले एक बार और पुष्टि करें। कुल ${inr(totalPaise)} है। क्या पक्का ऑर्डर करना है?`),
  placed: (l: Lang, o: OrderView) => pick(l, `Done! Order **${o.id}** is placed with ${o.restaurantName} for ${inr(o.totalPaise)}. It should reach you in about ${o.etaMinutes} minutes, and I will post updates here.`, `Ho gaya! Order **${o.id}** ${o.restaurantName} se place ho gaya, total ${inr(o.totalPaise)}. Lagbhag ${o.etaMinutes} minute lagenge, updates yahin milenge.`, `हो गया! ऑर्डर **${o.id}** प्लेस हो गया, कुल ${inr(o.totalPaise)}। लगभग ${o.etaMinutes} मिनट लगेंगे।`),
  rejected: (l: Lang) => pick(l, 'No problem, nothing was ordered. Your cart is still here if you want to change something.', 'Koi baat nahi, order nahi kiya. Cart waise hi hai, kuch badalna ho to bataiye.', 'कोई बात नहीं, ऑर्डर नहीं किया।'),
  status: (l: Lang, o: OrderView) => pick(l, `Order **${o.id}** from ${o.restaurantName} ${STATUS[o.status][0]}.`, `Order **${o.id}** (${o.restaurantName}) ${STATUS[o.status][1]}.`),
  cancelled: (l: Lang, o: OrderView) => pick(l, `Order **${o.id}** is cancelled.`, `Order **${o.id}** cancel kar diya hai.`, `ऑर्डर **${o.id}** रद्द कर दिया है।`),
  problem: (l: Lang, message: string) => pick(l, `I could not do that. ${message}`, `Yeh nahi ho paya. ${message}`, `यह नहीं हो पाया। ${message}`),
  notOrdered: (l: Lang) => pick(l, 'To be clear, nothing has been ordered yet.', 'Dhyan dein, abhi tak kuch order nahi hua hai.', 'ध्यान दें, अभी कुछ ऑर्डर नहीं हुआ है।'),
  livePrices: (l: Lang) => pick(l, 'Please go by the prices on the cards; those are the live ones.', 'Sahi price cards par dekhiye, wahi live hain.', 'सही कीमत कार्ड पर देखें।'),
  outage: (l: Lang) => pick(l, 'I am having trouble thinking right now. Please try again in a moment.', 'Abhi thodi dikkat aa rahi hai. Thodi der mein phir try kijiye.', 'अभी थोड़ी दिक्कत है, कृपया फिर कोशिश करें।'),
  clarify: (l: Lang) => pick(l, 'Happy to help. What are you in the mood for: something spicy, something light, or a particular dish?', 'Zaroor! Kya khane ka mann hai: kuch spicy, kuch light, ya koi khaas dish?', 'ज़रूर! क्या खाने का मन है: कुछ तीखा, कुछ हल्का, या कोई खास डिश?'),
  whichDish: (l: Lang, names: string[]) => names.length ? pick(l, `Which one do you mean: ${names.join(', ')}?`, `Kaunsa wala: ${names.join(', ')}?`) : pick(l, 'Which dish would you like, and how many?', 'Kaunsi dish chahiye, aur kitni?', 'कौन सी डिश चाहिए, और कितनी?'),
  found: (l: Lang, n: number, top: string, reason: string) => pick(l, `I found ${n} good ${n === 1 ? 'match' : 'matches'}. My pick is **${top}**${reason ? ` (${reason})` : ''}. Tell me which one to order.`, `${n} achhe options mile. Meri pick **${top}** hai${reason ? ` (${reason})` : ''}. Kaunsa order karoon?`, `${n} अच्छे विकल्प मिले। मेरी पसंद **${top}** है। कौन सा ऑर्डर करूँ?`),
  noMatch: (l: Lang, reasons: string[], hasAlternatives: boolean, note: string) => `${reasons.join(' ')} ${hasAlternatives ? pick(l, `Here are some safe alternatives. ${note} Would any of these work?`, `Yeh kuch safe alternatives hain. ${note} Inme se kuch chalega?`, `ये कुछ सुरक्षित विकल्प हैं। क्या इनमें से कुछ चलेगा?`) : pick(l, 'Try changing one of the limits.', 'Koi ek limit badal kar dekhiye.')}`.trim(),
  explored: (l: Lang, o: { label: string; restaurantName: string; totalPaise: number }[], notes: string[]) => o[0] ? pick(l, `I worked out ${o.length} ${o.length === 1 ? 'option' : 'options'}. **${o[0].label}** comes to ${inr(o[0].totalPaise)} from ${o[0].restaurantName}. Your cart has not changed. Which one should I use?`, `${o.length} option nikale. **${o[0].label}** ${o[0].restaurantName} se ${inr(o[0].totalPaise)} ka hai. Cart abhi waise hi hai. Kaunsa lagaoon?`, `${o.length} विकल्प मिले। **${o[0].label}**: ${inr(o[0].totalPaise)}। कार्ट नहीं बदला है। कौन सा लगाऊँ?`) : `${notes[0] ?? ''} ${pick(l, 'Your cart has not changed.', 'Cart waise hi hai.', 'कार्ट वैसा ही है।')}`.trim(),
  noUsual: (l: Lang) => pick(l, 'I do not know your usual yet, because I learn it from delivered orders. What would you like today?', 'Abhi mujhe aapka usual nahi pata, main delivered orders se seekhti hoon. Aaj kya chahiye?', 'मुझे अभी आपका यूज़ुअल नहीं पता। आज क्या चाहिए?'),
  cart: (l: Lang, c: CartView) => c.items.length ? pick(l, `Your cart from ${c.restaurant?.name}: ${c.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}. Total ${inr(c.totalPaise)}.`, `Aapke cart mein (${c.restaurant?.name}): ${c.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}. Total ${inr(c.totalPaise)}.`) : pick(l, 'Your cart is empty. What would you like?', 'Cart khali hai. Kya chahiye?', 'कार्ट खाली है। क्या चाहिए?'),
  cleared: (l: Lang) => pick(l, 'Your cart is empty now. What would you like instead?', 'Cart khali kar diya. Ab kya chahiye?', 'कार्ट खाली कर दिया।'),
  hello: (l: Lang) => pick(l, 'Hi! Tell me what you feel like eating, your budget, and how soon you need it.', 'Namaste! Bataiye kya khana hai, budget kitna hai, aur kitni jaldi chahiye.', 'नमस्ते! बताइए क्या खाना है और बजट कितना है।'),
  noActiveOrder: (l: Lang) => pick(l, 'There is no active order to cancel.', 'Cancel karne ke liye koi active order nahi hai.'),
};
