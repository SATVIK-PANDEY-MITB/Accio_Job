import { takeCraving } from './cravings.ts';
import { CUISINES, type Allergen, type City, type Diet, type Meal, type OrderConstraints } from '../../../shared/types.ts';

/** Word lists for English, Hindi and Hinglish. Shared by search, profile validation and the agent. */

const CITY_ALIASES: Record<string, City> = {
  bengaluru: 'Bengaluru', bangalore: 'Bengaluru', blr: 'Bengaluru', banglore: 'Bengaluru', bengalooru: 'Bengaluru',
  mumbai: 'Mumbai', bombay: 'Mumbai', delhi: 'Delhi', 'new delhi': 'Delhi', dilli: 'Delhi', 'delhi ncr': 'Delhi',
  hyderabad: 'Hyderabad', hyd: 'Hyderabad', secunderabad: 'Hyderabad', chennai: 'Chennai', madras: 'Chennai', pune: 'Pune', poona: 'Pune',
};
export const normalizeCity = (raw: string): City | null => CITY_ALIASES[raw.trim().toLowerCase().replace(/\s+/g, ' ')] ?? null;

const ALLERGEN_ALIASES: Record<Allergen, string[]> = {
  dairy: ['dairy', 'milk', 'lactose', 'lactose intolerance', 'lactose intolerant', 'cheese', 'paneer', 'butter', 'ghee', 'curd', 'yogurt', 'yoghurt', 'cream', 'doodh', 'dahi', 'makhan', 'दूध'],
  egg: ['egg', 'eggs', 'anda', 'ande', 'अंडा'],
  gluten: ['gluten', 'wheat', 'maida', 'atta', 'celiac', 'coeliac', 'gehu', 'gehun', 'flour'],
  peanut: ['peanut', 'peanuts', 'groundnut', 'groundnuts', 'ground nut', 'ground nuts', 'moongphali', 'mungfali', 'mungphali', 'moongfali', 'singdana', 'मूंगफली'],
  shellfish: ['shellfish', 'shell fish', 'prawn', 'prawns', 'shrimp', 'shrimps', 'crab', 'crabs', 'lobster', 'crustacean', 'crustaceans', 'jhinga', 'seafood'],
  soy: ['soy', 'soya', 'soybean', 'soybeans', 'soya bean', 'tofu', 'soy sauce'],
  tree_nut: ['tree_nut', 'tree nut', 'tree nuts', 'treenut', 'treenuts', 'tree_nuts', 'cashew', 'cashews', 'kaju', 'almond', 'almonds', 'badam', 'pistachio', 'pistachios', 'pista', 'walnut', 'walnuts', 'akhrot', 'hazelnut', 'hazelnuts', 'काजू', 'बादाम'],
};
const ALLERGEN_LOOKUP = new Map<string, Allergen[]>();
for (const [key, words] of Object.entries(ALLERGEN_ALIASES) as [Allergen, string[]][]) for (const w of words) ALLERGEN_LOOKUP.set(w, [key]);
// "nuts" is ambiguous, so it blocks both kinds.
for (const w of ['nut', 'nuts', 'dry fruits', 'dry fruit']) ALLERGEN_LOOKUP.set(w, ['peanut', 'tree_nut']);

/** Splits user-supplied allergens into ones the catalogue tracks and ones it has no data for. */
export function normalizeAllergens(raw: readonly string[]): { tracked: Allergen[]; untracked: string[] } {
  const tracked = new Set<Allergen>();
  const untracked = new Set<string>();
  for (const item of raw) {
    const word = item.trim().toLowerCase().replace(/[-\s]+/g, ' ').replace(/ (allergy|allergies|allergic)$/, '');
    if (!word || word === 'none') continue;
    // The catalogue tracks shellfish but not fish, so a seafood allergy also blocks fish by name.
    if (word === 'seafood' || word === 'sea food') { tracked.add('shellfish'); untracked.add('fish'); continue; }
    const hit = ALLERGEN_LOOKUP.get(word) ?? ALLERGEN_LOOKUP.get(word.replace(/ /g, '_'));
    if (hit) hit.forEach((a) => tracked.add(a)); else untracked.add(word);
  }
  return { tracked: [...tracked].sort(), untracked: [...untracked].sort() };
}

const DIET_ALIASES: Record<string, Diet> = {
  veg: 'veg', vegetarian: 'veg', 'pure veg': 'veg', shakahari: 'veg', jain: 'jain', eggetarian: 'eggetarian', egg: 'eggetarian', 'veg egg': 'eggetarian',
  nonveg: 'nonveg', 'non veg': 'nonveg', 'non vegetarian': 'nonveg', nonvegetarian: 'nonveg', any: 'nonveg',
};
export const normalizeDiet = (raw: string): Diet | null => DIET_ALIASES[raw.trim().toLowerCase().replace(/[-_\s]+/g, ' ')] ?? null;

const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };
/** Diets nest (jain ⊂ veg ⊂ eggetarian ⊂ nonveg), so the stricter one always satisfies both. */
export const stricterDiet = (a: Diet, b?: Diet): Diet => (b && STRICTNESS[b] > STRICTNESS[a] ? b : a);

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, dozen: 12, couple: 2,
  ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5,
};
const toNumber = (w: string | undefined): number | undefined => (w === undefined ? undefined : /^\d+$/.test(w) ? Number(w) : NUMBER_WORDS[w]);

const clean = (text: string) => text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
const NUM = String.raw`(\d+(?:\.\d+)?)(k\b)?`;
const NOT_TIME = String.raw`(?!\s*(?:-\s*)?(?:min|minute|minat|hour|hr|km|star|\d))`;
const amount = (n: string, k?: string) => Math.round(Number(n) * (k ? 1000 : 1) * 100);

const BUDGET_PATTERNS = [
  new RegExp(String.raw`(?:under|below|less than|within|up ?to|at most|max(?:imum)?(?: of)?|not more than|budget(?: of| is| to| hai)?|keep it to)\s*(?:₹|rs\.?|inr)?\s*${NUM}${NOT_TIME}`),
  new RegExp(String.raw`(?:₹|rs\.?|inr)?\s*${NUM}\s*(?:rs\.?|rupees|rupaye|rupay|bucks|₹)?\s*(?:ke|k|se)?\s*(?:andar|under|neeche|niche|kam|tak|max|or less|के अंदर|अंदर|से कम|तक)(?![a-z])`),
  new RegExp(String.raw`(?:₹|rs\.?|inr)\s*${NUM}\s*(?:budget)?`),
  new RegExp(String.raw`${NUM}\s*(?:rs|rupees|rupaye)?\s*(?:budget|ka budget)`),
];

const DESCRIPTORS = { spicy: String.raw`spicy|spicey|teekh?a|teekhi|tikha|tikhi|chatpata|chatpati|masaledar|hot and spicy|तीखा|मसालेदार` };

export interface TextFacts {
  constraints: OrderConstraints;
  clears: ('maxPaise' | 'maxEtaMinutes' | 'spice' | 'diet')[];
  untracked: string[];
  quantity?: number;
  perItemBudget: boolean;
  lessSpicy: boolean;
  cheaper: boolean;
  faster: boolean;
  /** "increase my budget by ₹50", "10 minutes earlier": measured from the cart, never a limit by themselves. */
  budgetByPaise?: number; minutesEarlier?: number;
  /** A question about a different meal. Limits in it are tried out, not remembered. */
  exploring: boolean;
  /** "add something sweet under ₹80": the price limits the extra dish, not the order. */
  addOn?: 'any' | 'side' | 'sweet';
}

/**
 * Pulls hard limits out of the user's own words. This runs in code on every user message, so a limit
 * reaches the backend even if the LLM forgets to pass it.
 */
export function extractFacts(input: string): TextFacts {
  let t = clean(input);
  const c: OrderConstraints = {};
  const by = /(?:increase|raise|extend|stretch|up|badha(?:o|du|un)?)\b[^.?!]*?\bby (?:₹|rs\.?|inr)?\s*(\d+)|(?:₹|rs\.?|inr)?\s*(\d+)\s*(?:rs|rupees)?\s*(?:more|extra|zyada|aur)\b(?=.*\b(?:budget|spend|kharch)|$)/.exec(t);
  const budgetBy = Number(by?.[1] ?? by?.[2]) || undefined;
  const sooner = /(\d{1,2})\s*(?:min|mins|minutes?)\s*(?:earlier|sooner|faster|quicker|less|pehle|jaldi)/.exec(t);
  // Relative amounts are taken out first, so "by ₹50" is never read as a ₹50 limit.
  if (budgetBy) t = t.replace(by![0], ' ');
  if (sooner) t = t.replace(sooner[0], ' faster ');
  const addOn = /\b(?:add|include|throw in|aur|saath)\b[^.?!]*\b(?:sweet|dessert|meetha|mithai)\b/.test(t) ? 'sweet' as const : /\b(?:add|include)\b[^.?!]*\b(?:a side|starter|snack on the side)\b/.test(t) ? 'side' as const : /\bcomplete (?:my|the|this) (?:meal|plate|thali|order)\b|\b(?:meal|plate|thali|khana) (?:complete|poora) kar/.test(t) ? 'any' as const : undefined;
  const clears: TextFacts['clears'] = [];

  if (/\b(any budget|no budget|budget (is )?no|price (doesn't|does not|dont|don't) matter|kitna bhi|paisa no issue|ignore (the )?budget)\b/.test(t)) clears.push('maxPaise');
  else for (const re of BUDGET_PATTERNS) { const m = re.exec(t); if (m?.[1] && Number(m[1]) >= (m[2] ? 0.1 : 20)) { c.maxPaise = amount(m[1], m[2]); break; } }

  const mins = /(\d{1,3})\s*-?\s*(?:min\b|mins\b|minutes?\b|minat\b|मिनट)/.exec(t);
  const bareWithin = /\bwithin (\d{2})(?!\d|\s*(?:rs|rupee|₹))/.exec(t);
  if (mins?.[1]) c.maxEtaMinutes = Number(mins[1]);
  else if (bareWithin?.[1]) { c.maxEtaMinutes = Number(bareWithin[1]); delete c.maxPaise; }
  else if (/\b(half an hour|half hour|aadhe ghante|aadha ghanta)\b/.test(t)) c.maxEtaMinutes = 30;
  else if (/\b(an hour|one hour|1 hour|ek ghante)\b/.test(t)) c.maxEtaMinutes = 60;
  else if (/\b(no rush|no hurry|take your time|koi jaldi nahi|time doesn't matter)\b/.test(t)) clears.push('maxEtaMinutes');

  const lessSpicy = /\b(less|not (?:too |so |that |very )?|no|non|kam|bina|without|un)[- ]?(?:spicy|spice|teekha|tikha|mirch|mirchi|masala)\b|\bmild(er)?\b|\bnot (?:too )?hot\b/.test(t);
  if (/\bspice (doesn't|does not) matter\b/.test(t)) clears.push('spice');
  else if (lessSpicy) c.maxSpice = 2;
  else if (new RegExp(String.raw`(?:very|extra|super|really|bahut|bohot|zyada|full)\s*(?:${DESCRIPTORS.spicy})`).test(t)) c.minSpice = 4;
  else if (new RegExp(String.raw`(?:^|[^a-z])(?:${DESCRIPTORS.spicy})`).test(t)) c.minSpice = 3;

  const rating = /(\d(?:\.\d)?)\s*(?:\+|plus)?\s*(?:star|stars|rating|rated)|(?:rating|rated)\s*(?:above|over|of)?\s*(\d(?:\.\d)?)/.exec(t);
  const r = Number(rating?.[1] ?? rating?.[2]);
  if (r >= 1 && r <= 5) c.minRating = r;

  const excluded: string[] = [];
  if (/\bjain\b|जैन/.test(t) || /\bno onion|without onion|bina pyaa?z|no garlic|bina lehsun\b/.test(t)) c.diet = 'jain';
  else if (/\bvegan\b/.test(t)) { c.diet = 'veg'; excluded.push('dairy', 'egg'); }
  else if (/\beggetarian\b/.test(t)) c.diet = 'eggetarian';
  else if (/\b(non[- ]?veg(etarian)?|nonveg) (is )?(fine|ok|okay|chalega|allowed|too|also|bhi)\b/.test(t)) clears.push('diet');
  else if (!/\bnon[- ]?veg/.test(t) && /\b(vegetarian|veggie|pure veg|only veg|veg only|sirf veg|shakahari|i'?m veg|i am veg|main veg|veg food|veg khana|something veg|veg chahiye)\b|शाकाहारी/.test(t)) c.diet = 'veg';

  // Everything after "allergic to" / "without" / "no", split on commas and "and".
  for (const re of [
    /(?:allerg(?:ic|y) (?:to|from|of)|allergies?:|avoid|can't (?:eat|have)|cannot (?:eat|have)|intolerant to)\s+([a-z ,&/_-]+?)(?=[.;!?\d]|$| (?:please|but|so|which|that|for|under|within|i am|i'm|find|order|give|get|show)\b)/g,
    /\b(?:no|without|bina|minus|sans|exclude|excluding)\s+([a-z_ -]+?)(?=[.,;!?\d]|$| (?:please|but|and|or|under|within|for|in|ke|wala|wali|vala)\b)/g,
  ]) for (const m of t.matchAll(re)) excluded.push(...(m[1] ?? '').split(/,|&|\/| and | or | aur /));
  for (const m of t.matchAll(/([a-z_]+(?: nuts?)?)[- ](?:free|allergy|allergic|se allergy|ki allergy|nahi chahiye|mat dalna|mat daalna|nahi khata|nahi khati)\b/g)) excluded.push(m[1] ?? '');
  for (const m of t.matchAll(/(\S+) (?:से एलर्जी|नहीं चाहिए)/g)) excluded.push(m[1] ?? '');
  const statedAllergy = /allerg/.test(t);
  const { tracked, untracked } = normalizeAllergens(excluded.map((w) => w.replace(/^(?:any|the|all|added) /, '')));
  if (tracked.length) c.allergens = tracked;

  let quantity: number | undefined;
  const qWord = String.raw`(\d{1,2}|${Object.keys(NUMBER_WORDS).join('|')})`;
  for (const re of [
    new RegExp(String.raw`(?:make (?:it|that|them)|change (?:it )?to|quantity(?: to)?|qty|for|x)\s*${qWord}(?:$|[^\d%a-z])(?!\s*(?:min|rs|rupee|hour|star))`),
    new RegExp(String.raw`(?:order|get(?: me)?|add|want|need|chahiye|bhej do|mangwa do|mangao|send|give me)\s+(?:a |me )?${qWord}\s+(?!min|rs|rupee|star|hour|k\b)[a-zऀ-ॿ]`),
    new RegExp(String.raw`(?:^|\s)${qWord}\s*(?:plates?|portions?|servings?|people|persons?|log|logon|x\b|kar do|kardo|kar dijiye|of (?:them|these|those|it)|more\b)`),
    new RegExp(String.raw`^${qWord}\s+(?!min|rs|rupee|star|hour|ke\b|k\b|se\b|something)[a-z]`),
  ]) { const n = toNumber(re.exec(t)?.[1]); if (n) { quantity = n; break; } }
  if (!quantity && /(?:^|\s)do (?:plates?|log|logon|kar do|kardo|biryani|dosa|thali|naan|coffee|chai)|\bisko do\b|\bdouble (?:it|kar)/.test(t)) quantity = 2;

  return {
    constraints: c, clears, untracked: statedAllergy ? untracked : [], ...(quantity ? { quantity } : {}),
    ...(budgetBy ? { budgetByPaise: budgetBy * 100 } : {}), ...(sooner ? { minutesEarlier: Number(sooner[1]) } : {}), ...(addOn ? { addOn } : {}),
    exploring: /\b(what if|what about if|suppose|agar)\b|\b(cheapest|closest) similar\b|\bdifferent (restaurant|kitchen)\b/.test(t),
    perItemBudget: /\b(each|per (?:person|plate|head|dish|item)|ek ka)\b/.test(t), lessSpicy,
    cheaper: /\b(cheaper|cheapest|less expensive|sasta|saste|sasti|lower price|kam price|budget friendly)\b|सस्ता/.test(t),
    faster: /\b(fast|faster|fastest|quick|quicker|quickest|jaldi|asap|sooner|hurry)\b|जल्दी/.test(t),
  };
}

const CUISINE_ALIASES: [RegExp, (typeof CUISINES)[number]][] = [
  [/\b(chinese|indo[- ]chinese|chinees)\b|चाइनीज/, 'Chinese'], [/\bsouth indian\b/, 'South Indian'], [/\b(north indian|punjabi|mughlai)\b/, 'North Indian'],
  [/\b(street food|chaat|chat)\b(?! with)/, 'Street Food'], [/\b(seafood|sea food|coastal)\b/, 'Seafood'], [/\b(healthy|diet food|low calorie|protein)\b/, 'Healthy'],
];
/** Spoken words mapped to the words used in dish names. */
const DISH_SYNONYMS: Record<string, string> = {
  murgh: 'chicken', murg: 'chicken', chiken: 'chicken', gosht: 'mutton', lamb: 'mutton', machhi: 'fish', machli: 'fish', fishes: 'fish', jhinga: 'prawn', shrimp: 'prawn', prawns: 'prawn', anda: 'egg', ande: 'egg', eggs: 'egg',
  chawal: 'rice', briyani: 'biryani', biriyani: 'biryani', biriani: 'biryani', dosas: 'dosa', chowmein: 'noodles', noodle: 'noodles', momo: 'momos', golgappa: 'pani puri', golgappe: 'pani puri', puchka: 'pani puri', brownies: 'brownie', salads: 'salad',
  parantha: 'paratha', kachumber: 'salad', wada: 'vada', roll: 'roll', rolls: 'roll', pakora: 'pakora', पनीर: 'paneer', बिरयानी: 'biryani', डोसा: 'dosa', चिकन: 'chicken', चावल: 'rice', अंडा: 'egg',
};
const STOPWORDS = new Set(('a an the some something anything any nice good best great tasty yummy food meal dish dishes item items eat eating order get me i want would like need find show give please pls for of with in on at to from and or my is it that this these those can you could what have has was are do does ' +
  'under below less than within up max budget rs inr rupees rupaye minutes mins min arrives arrive arriving delivery deliver delivered hungry khana khaana kuch kuchh chahiye chahie mujhe mere liye ke ka ki ko hai andar neeche se kam tak bhej mangwa mangao dikhao batao dedo de do karo kar wala wali acha accha achha bhi aur ek ' +
  'spicy spicey teekha tikha chatpata masaledar mild veg vegetarian vegan jain eggetarian nonveg non pure healthy light halka cheap cheaper cheapest sasta quick fast jaldi hot fresh allergic allergy free no without bina people person persons two three four one plate plates portion am im i\'m not too very extra today tonight now aaj abhi around near nearby here ' +
  'breakfast lunch dinner snack snacks nashta supper dessert desserts sweet meetha mithai late night evening morning tired hungry craving feel feeling suggest suggestion recommend recommendation recommended option options else other another more show whatever they their restaurant restaurants place let lets us we favourite favorite usual add cart put swap replace change instead make it\'s office party team kids family yes yeah yep nope but not okay thanks thank hello hey hi please just really actually maybe then also too only more less much many how why when who which there here above over around cost price total bill doesn matter fine sure great haan nahi theek usual same again than wrong cancel remove delete checkout confirm approve different').split(' '));

export interface QueryIntent { terms: string[]; cuisine?: (typeof CUISINES)[number]; meal?: Meal; light?: boolean; minSpice?: number; diet?: Diet; craving?: string; cravingWords?: string }

/** Reads a free-text food query into dish words plus structured hints. */
export function understandQuery(query: string): QueryIntent {
  const { key: craving, words: cravingWords, rest } = takeCraving(clean(query));
  let t = rest;
  const out: QueryIntent = { terms: [], ...(craving ? { craving, cravingWords } : {}) };
  for (const [re, cuisine] of CUISINE_ALIASES) if (re.test(t)) { out.cuisine = cuisine; t = t.replace(re, ' '); break; }
  if (/\b(dessert|desserts|sweet dish|something sweet|meetha|mithai|sweets?)\b|मीठा/.test(t)) out.meal = 'dessert';
  else if (/\b(breakfast|nashta|naashta)\b|नाश्ता/.test(t)) out.meal = 'breakfast';
  else if (/\blunch\b/.test(t)) out.meal = 'lunch';
  else if (/\b(late night|midnight)\b/.test(t)) out.meal = 'late_night';
  else if (/\b(dinner|supper|raat ka khana)\b/.test(t)) out.meal = 'dinner';
  else if (/\b(snacks?|chai time|evening bite)\b/.test(t)) out.meal = 'snack';
  if (/\b(light|halka|halki|healthy)\b/.test(t)) out.light = true;
  const facts = extractFacts(t);
  if (facts.constraints.minSpice) out.minSpice = facts.constraints.minSpice;
  if (facts.constraints.diet) out.diet = facts.constraints.diet;
  t = t.replace(/\b(?:allergic to|allergy to|no|without|bina)\s+[a-z]+/g, ' ').replace(/[a-z_]+[- ]free\b/g, ' ');
  for (const raw of t.split(/[^a-z\p{Script=Devanagari}']+/u)) {
    if (raw.length < 3 || STOPWORDS.has(raw)) continue;
    const word = DISH_SYNONYMS[raw] ?? raw;
    for (const w of word.split(' ')) { const s = singular(w); if (!STOPWORDS.has(s) && !out.terms.includes(s)) out.terms.push(s); }
  }
  // "veg biryani" and "egg rice" carry the word in the dish name itself.
  if (/\bveg (?!only|food|khana|chahiye)[a-z]+/.test(t) && out.terms.length) out.diet ??= 'veg';
  return out;
}

/** Plural handling that leaves words like "noodles" matching either way. */
export const singular = (w: string): string => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** True when every query term starts a word in the dish or cuisine name. */
export function matchesTerms(terms: string[], haystack: string): boolean {
  const words = haystack.toLowerCase().split(/[^a-z]+/).map(singular);
  return terms.every((t) => words.some((w) => w === t || (t.length >= 4 && w.startsWith(t))));
}
