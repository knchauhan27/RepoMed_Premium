begin;

-- A Razorpay order amount cannot be edited. Cancel uncompleted orders made
-- before the price reduction so they cannot settle at the previous price.
update public.payment_orders as payment_order
set status = 'cancelled'
from public.products as product
where payment_order.product_id = product.id
  and payment_order.status = 'created'
  and payment_order.original_amount_paise <> product.price_paise;

-- Release the associated old-price discount quotes. A subsequent checkout
-- obtains a fresh quote from the new product price.
update public.referral_reservations as reservation
set status = 'released', released_at = now()
from public.products as product
where reservation.product_id = product.id
  and reservation.status = 'reserved'
  and reservation.original_amount_paise <> product.price_paise;

commit;
