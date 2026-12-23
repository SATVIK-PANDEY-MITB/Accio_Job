import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hindiWords } from '../../evals/extra-cases.ts';

describe('the Hinglish check of the evaluation', () => {
  it('accepts every Hinglish reply recorded so far', () => {
    for (const f of readdirSync('evals/history')) {
      const run = JSON.parse(readFileSync(`evals/history/${f}`, 'utf8')) as { results: { id: string; turns: { genie: string }[] }[] };
      expect(hindiWords(run.results.find((r) => r.id === 'x-hinglish')!.turns[0]!.genie), f).toBeGreaterThanOrEqual(3);
    }
  });
  it('rejects English, even with a Hindi word in it', () => {
    expect(hindiWords('Here are some spicy options under ₹250. Which one should I order?')).toBe(0);
    expect(hindiWords('Accha! Kuch options for you: Kadai Paneer and Pav Bhaji.')).toBeLessThan(3);
  });
});
