-- Persist paper-trading prices and money as exact decimal values.
--
-- Float was acceptable for research calculations, but a money ledger must not
-- acquire binary floating-point drift while values are stored and replayed.
-- Ratios (winRate, profitFactor, expectancy, maxDrawdown) stay Float because
-- they are display/statistical values, not account balances.
ALTER TABLE "PaperOrder"
  ALTER COLUMN "anchorPrice" TYPE DECIMAL(18,3) USING "anchorPrice"::numeric(18,3),
  ALTER COLUMN "fetchPrice" TYPE DECIMAL(18,3) USING "fetchPrice"::numeric(18,3),
  ALTER COLUMN "nextBarOpen" TYPE DECIMAL(18,3) USING "nextBarOpen"::numeric(18,3),
  ALTER COLUMN "fillPrice" TYPE DECIMAL(18,3) USING "fillPrice"::numeric(18,3),
  ALTER COLUMN "fee" TYPE DECIMAL(18,2) USING "fee"::numeric(18,2);

ALTER TABLE "PaperLot"
  ALTER COLUMN "entryPrice" TYPE DECIMAL(18,3) USING "entryPrice"::numeric(18,3),
  ALTER COLUMN "entryFeeRemaining" TYPE DECIMAL(18,2) USING "entryFeeRemaining"::numeric(18,2);

ALTER TABLE "PaperTrade"
  ALTER COLUMN "entryPrice" TYPE DECIMAL(18,3) USING "entryPrice"::numeric(18,3),
  ALTER COLUMN "exitPrice" TYPE DECIMAL(18,3) USING "exitPrice"::numeric(18,3),
  ALTER COLUMN "grossPnl" TYPE DECIMAL(18,2) USING "grossPnl"::numeric(18,2),
  ALTER COLUMN "buyFee" TYPE DECIMAL(18,2) USING "buyFee"::numeric(18,2),
  ALTER COLUMN "sellFee" TYPE DECIMAL(18,2) USING "sellFee"::numeric(18,2),
  ALTER COLUMN "pnl" TYPE DECIMAL(18,2) USING "pnl"::numeric(18,2);

ALTER TABLE "PaperPosition"
  ALTER COLUMN "avgCost" TYPE DECIMAL(18,3) USING "avgCost"::numeric(18,3),
  ALTER COLUMN "lastPrice" TYPE DECIMAL(18,3) USING "lastPrice"::numeric(18,3);

ALTER TABLE "PaperNav"
  ALTER COLUMN "cash" TYPE DECIMAL(18,2) USING "cash"::numeric(18,2),
  ALTER COLUMN "marketValue" TYPE DECIMAL(18,2) USING "marketValue"::numeric(18,2),
  ALTER COLUMN "totalValue" TYPE DECIMAL(18,2) USING "totalValue"::numeric(18,2),
  ALTER COLUMN "dayPnl" TYPE DECIMAL(18,2) USING "dayPnl"::numeric(18,2),
  ALTER COLUMN "cumPnl" TYPE DECIMAL(18,2) USING "cumPnl"::numeric(18,2);

ALTER TABLE "PaperScore"
  ALTER COLUMN "totalPnl" TYPE DECIMAL(18,2) USING "totalPnl"::numeric(18,2);
