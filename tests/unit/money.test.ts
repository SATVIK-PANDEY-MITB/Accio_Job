import { describe, expect, it } from 'vitest';
import { amountsIn } from '../../server/src/agent/genie.ts';
import { rs } from '../../server/src/commerce/guardrails.ts';

describe('rupees in text', () => {
  it('are written the Indian way and read back exactly', () => {
    expect([9200, 109000, 12345600, 27250].map(rs)).toEqual(['₹92', '₹1,090', '₹1,23,456', '₹272.5']);
    expect(amountsIn(`The total of ${rs(109000)} is above ${rs(90000)}, or ₹ 1,23,456 and ₹272.5.`)).toEqual([1090, 900, 123456, 272.5]);
  });
});
