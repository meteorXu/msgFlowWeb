-- rejected_no_target sell: raw stock abbreviation for position disambiguation.
ALTER TABLE "PaperRejectedSignal" ADD COLUMN "hintText" TEXT;
