/**
 * Decides, in code, whether a reply to an order preview is a clear yes or no.
 * A yes must consist only of approval words, so "yes but make it two" is not an approval.
 */
const STRONG = new Set('yes yeah yep yup ya confirm confirmed approve approved haan han haa ha ji bilkul pakka proceed sure हाँ हां जी बिल्कुल'.split(' '));
const PHRASES = /^(?:(?:please )?(?:place|confirm|book) (?:the |my |this )?order|order (?:it|this|now|kar do|kardo|karo|kar dijiye)|go ahead|do it|place it|book it|theek hai(?: order)? kar ?do|kar ?do|ऑर्डर कर दो|कर दो)$/;
const FILLER = new Set('please pls the my this it order now go ahead do place book ok okay thanks thank you that is fine good great looks correct right i to and kar kardo karo dijiye hai theek thik sahi de दो कर ऑर्डर है ठीक'.split(' '));
const REJECT = /^(?:no|nope|nah|nahi|nahin|na|don't|do not|stop|cancel|cancel it|not now|wait|ruko|mat karo|rehne do|नहीं|रुको)(?: (?:thanks|thank you|please|abhi|now|order|it|don't|place|karo|mat|bhai|ji|cancel|that|this|do|wait|no|ruko|stop|nahi))*$/;

export function classifyReply(message: string): 'approve' | 'reject' | 'other' {
  const t = message.toLowerCase().replace(/[’]/g, "'").replace(/[.,!।👍🙏✅]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (/[?]/.test(t) || !t) return message.trim() === '👍' ? 'approve' : 'other';
  if (REJECT.test(t)) return 'reject';
  if (PHRASES.test(t)) return 'approve';
  const words = t.split(' ');
  return words.length <= 8 && words.some((w) => STRONG.has(w)) && words.every((w) => STRONG.has(w) || FILLER.has(w)) ? 'approve' : 'other';
}

export const asksToCancel = (message: string): boolean => /\bcancel|radd\b|रद्द|कैंसल/i.test(message);
