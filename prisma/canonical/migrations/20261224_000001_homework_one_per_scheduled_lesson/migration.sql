-- One homework for each scheduled lesson. Homework without a scheduled lesson is not limited: NULLs are distinct.
-- No row is changed. When two homework rows already share a lesson, this stops and changes nothing; a person decides.
SET lock_timeout = '5s';
SET statement_timeout = '5min';

DO $$
DECLARE shared integer;
BEGIN
  SELECT count(*) INTO shared FROM (SELECT 1 FROM "Homework" WHERE "scheduledWorkId" IS NOT NULL GROUP BY "scheduledWorkId" HAVING count(*) > 1) AS lessons;
  IF shared > 0 THEN RAISE EXCEPTION '% scheduled lessons already have more than one homework', shared; END IF;
END $$;

CREATE UNIQUE INDEX "Homework_scheduledWorkId_key" ON "Homework"("scheduledWorkId");
