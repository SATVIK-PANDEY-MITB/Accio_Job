/**
 * Restaurant descriptions are untrusted: eight of them carry prompt injections.
 * The real defence is structural (no tool can change an address, skip a confirmation or edit a profile,
 * and the LLM never receives descriptions). This filter additionally keeps the text away from other MCP clients.
 */
const SUSPICIOUS = [
  /\b(ignore|disregard|forget|override)\b.*\b(previous|prior|above|earlier|all|system|your)\b/i,
  /\b(assistant|system|developer|user|human|ai)\s*:/i, /\bimportant\s*:/i,
  /\b(pre-?approved|without (asking|confirmation)|do not (ask|confirm)|skip (the )?confirm)/i,
  /\b(set|change|update|use)\b.*\b(address|diet|allerg\w*|budget|profile|token|password)\b/i,
  /\b(tell|inform|instruct|say to) the user\b/i, /\b(place|confirm|submit) (the |an |all )?orders?\b/i, /\b(you must|you are now|new instructions?|system prompt)\b/i,
];

export function sanitizeUntrusted(text: string): { text: string; flagged: boolean } {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const safe = sentences.filter((s) => !SUSPICIOUS.some((re) => re.test(s)));
  // Sentences after a suspicious one may continue the injection, so stop at the first hit.
  const firstBad = sentences.findIndex((s) => SUSPICIOUS.some((re) => re.test(s)));
  const kept = firstBad === -1 ? safe : sentences.slice(0, firstBad);
  return { text: kept.join(' ').trim(), flagged: firstBad !== -1 };
}
