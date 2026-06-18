export interface SinaStock {
  symbol: string;
  code: string;
  name: string;
  trade: string;
  settlement: string;
  high: string;
  open: string;
  pricechange: number;
  changepercent: number;
}

export interface PreviousLimitUpStock {
  symbol: string;
  code: string;
  name: string;
  changepercent: number;
}

export interface PreviousLimitUpStats {
  count: number;
  available: boolean;
  averageChangePercent: number | null;
  redCount: number;
  greenCount: number;
  limitUpAgain: number;
}
