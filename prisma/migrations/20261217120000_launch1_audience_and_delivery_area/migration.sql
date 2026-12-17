-- Block LAUNCH1: who an item suits (for Ask GO), and the delivery area.
-- Additive only. Every new column is empty or its default on the rows already
-- there. The one fill is the new audience column itself, pre-filled from each
-- item's category, name and description as the owner asked (item fields
-- staff set are not touched). Staff can change any value in Inventory > Items.

ALTER TABLE "accounts" ADD COLUMN "delivery_radius_miles" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN "delivery_center_zip" TEXT NOT NULL DEFAULT '06032',
ADD COLUMN "delivery_center_lat" DOUBLE PRECISION,
ADD COLUMN "delivery_center_lng" DOUBLE PRECISION,
ADD COLUMN "delivery_center_for_zip" TEXT,
ADD COLUMN "delivery_outside_message" TEXT NOT NULL DEFAULT 'It looks like you''re outside of our delivery radius, but we have your party and would love to connect you with one of our partners in your area. Can you please reach out to us at {{phone}}?';

ALTER TABLE "bookings" ADD COLUMN "delivery_miles" DOUBLE PRECISION,
ADD COLUMN "delivery_area" TEXT;

ALTER TABLE "design_requests" ADD COLUMN "delivery_miles" DOUBLE PRECISION,
ADD COLUMN "delivery_area" TEXT;

ALTER TABLE "items" ADD COLUMN "audience" TEXT NOT NULL DEFAULT 'all_ages';

-- The pre-fill, most general first; a later rule wins.
-- Bounce houses are for kids.
UPDATE "items" SET "audience" = 'kids' WHERE "category" = 'Bounce Houses';
-- Other inflatables are for kids unless the description says otherwise.
UPDATE "items" SET "audience" = 'kids'
WHERE "category" = 'Inflatables'
  AND coalesce("description", '') !~* '(adult|teen|all ages|everyone|grown|team)';
-- Games and entertainment described only for kids.
UPDATE "items" SET "audience" = 'kids'
WHERE "category" IN ('Games', 'Entertainment')
  AND coalesce("description", '') ~* 'kid'
  AND coalesce("description", '') !~* '(adult|teen|all ages|everyone|grown|every age|guests of all)';
-- Teens and adults: axe throwing, casino tables, the mechanical bull, the
-- billiards table, and anything described "for teens and adults".
UPDATE "items" SET "audience" = 'teens_adults'
WHERE "name" ~* '(axe throwing|casino|mechanical bull|^billiards table)'
   OR coalesce("description", '') ~* 'teens and adults';
-- Bar and Cigar is adults only, except the non-alcoholic drinks, coffee,
-- cups, ice, tubs and the bar furniture.
UPDATE "items" SET "audience" = 'adults_only'
WHERE "category" = 'Bar and Cigar'
  AND "name" !~* '(soft bar|coffee|cups|ice package|beverage tubs|portable bar|back bar table|light-up bar|rustic wood bar|custom bar sign)';
