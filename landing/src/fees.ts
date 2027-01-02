/** Illustrative USD model; provider base rates checked on 2026-10-28. */
export interface FeeEstimate {
  key: string;
  label: string;
  rate: number;
  fee: number;
}
export function estimateFees(revenue: number): FeeEstimate[] {
  const sales = revenue / 50;
  return [
    {
      key: 'sellf',
      label: 'Sellf + Stripe',
      rate: 0.034,
      fee: revenue * 0.034,
    },
    {
      key: 'gumroad',
      label: 'Gumroad',
      rate: 0.1,
      fee: revenue * 0.1 + sales * 0.5,
    },
    {
      key: 'paddle',
      label: 'Paddle',
      rate: 0.05,
      fee: revenue * 0.05 + sales * 0.5,
    },
    {
      key: 'lemon',
      label: 'Lemon Squeezy',
      rate: 0.05,
      fee: revenue * 0.05 + sales * 0.5,
    },
  ];
}
