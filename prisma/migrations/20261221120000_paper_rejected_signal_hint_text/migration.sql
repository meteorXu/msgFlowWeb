-- rejected_no_target 卖出消息里的原始股票简称（供持仓消歧用）。
ALTER TABLE "PaperRejectedSignal" ADD COLUMN "hintText" TEXT;
