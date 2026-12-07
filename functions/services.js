/** functions/services.js — Route: GET /services — crawlable service listing (see _shared/listing-page.js). */
import { listingHandler } from './_shared/listing-page.js';
export const onRequestGet = listingHandler('service');
export const onRequestHead = onRequestGet;
