/** functions/products.js — Route: GET /products — crawlable product listing (see _shared/listing-page.js). */
import { listingHandler } from './_shared/listing-page.js';
export const onRequestGet = listingHandler('product');
export const onRequestHead = onRequestGet;
