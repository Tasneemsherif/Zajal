-- Exhibition prices from the 25 December 2026 sheet.
-- The bold figure is the selling price after the 10% discount.
-- Sizes marked unavailable on the sheet keep their previous price.
-- طرف and ربيع are absent from the sheet, so their prices stay as they are.
-- Oil packages, gift wrap, and the keychain are also absent from the perfume rows.

update product_variants v
set price_egp = prices.price_egp
from products p
join (
  values
    ('sultan', '3 مل', 62), ('sultan', '10 مل', 161), ('sultan', '20 مل', 296), ('sultan', '30 مل', 449), ('sultan', '50 مل', 765),
    ('ostura', '3 مل', 59), ('ostura', '10 مل', 153), ('ostura', '20 مل', 279), ('ostura', '30 مل', 423), ('ostura', '50 مل', 720),
    ('mahraja', '50 مل', 855),
    ('mashreqy', '50 مل', 810),
    ('entlaq-oud', '3 مل', 62), ('entlaq-oud', '10 مل', 161), ('entlaq-oud', '20 مل', 296), ('entlaq-oud', '30 مل', 449), ('entlaq-oud', '50 مل', 765),
    ('fares-al-zel', '50 مل', 540),
    ('sanad', '3 مل', 62), ('sanad', '10 مل', 161), ('sanad', '20 مل', 296), ('sanad', '30 مل', 449), ('sanad', '50 مل', 765),
    ('abu-dhabi', '50 مل', 720),
    ('hayba', '3 مل', 72), ('hayba', '10 مل', 189), ('hayba', '20 مل', 347), ('hayba', '30 مل', 527), ('hayba', '50 مل', 900),
    ('mutafarred', '50 مل', 810),
    ('entlaq', '3 مل', 59), ('entlaq', '10 مل', 153), ('entlaq', '20 مل', 279), ('entlaq', '30 مل', 423), ('entlaq', '50 مل', 720),
    ('rahhal', '3 مل', 63), ('rahhal', '10 مل', 171), ('rahhal', '20 مل', 311), ('rahhal', '30 مل', 473), ('rahhal', '50 مل', 810),
    ('leqaa', '50 مل', 765),
    ('esheq', '50 مل', 900),
    ('morouj', '50 مل', 540),
    ('lailty', '50 مل', 585),
    ('tajaly', '3 مل', 54), ('tajaly', '10 مل', 140), ('tajaly', '20 مل', 261), ('tajaly', '30 مل', 396), ('tajaly', '50 مل', 675),
    ('shaghaf', '3 مل', 59), ('shaghaf', '10 مل', 149), ('shaghaf', '20 مل', 279), ('shaghaf', '30 مل', 423), ('shaghaf', '50 مل', 720),
    ('falaky', '50 مل', 765),
    ('def', '3 مل', 68), ('def', '10 مل', 180), ('def', '20 مل', 329), ('def', '30 مل', 504), ('def', '50 مل', 855),
    ('naseem', '50 مل', 675),
    ('ewiessy', '50 مل', 720),
    ('dalal', '3 مل', 59), ('dalal', '10 مل', 153), ('dalal', '20 مل', 279), ('dalal', '30 مل', 423), ('dalal', '50 مل', 720),
    ('watehq', '50 مل', 855)
) as prices(slug, size_label, price_egp) on prices.slug = p.slug
where v.product_id = p.id
  and v.size_label = prices.size_label;

update products p
set price_egp = coalesce((
  select min(v.price_egp)
  from product_variants v
  where v.product_id = p.id
), p.price_egp);
