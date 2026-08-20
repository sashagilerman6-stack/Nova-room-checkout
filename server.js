// Nova Room Co. — Checkout backend (PayPal)
// This server creates real PayPal orders and returns the approval URL to redirect to.
// Prices are looked up server-side from PRODUCTS below — never trust prices sent from the browser.

const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID;
const PAYPAL_SECRET = process.env.PAYPAL_SECRET;
// Sandbox for testing, api-m.paypal.com for real payments
const PAYPAL_API_BASE = process.env.PAYPAL_API_BASE || 'https://api-m.sandbox.paypal.com';

// Keep these in sync with SHIPPING_FLAT and TAX_RATE in the storefront HTML —
// this is the real source of truth for what gets charged.
const SHIPPING_FLAT = 5.99;
const TAX_RATE = 0.07; // placeholder flat rate — replace with your actual state sales tax rate(s)

// Keep this list in sync with the product list in the storefront HTML.
const PRODUCTS = {
  2: { name: 'Nova Orb Lamp', price: 34.00 },
  3: { name: 'Solstice Wake Clock', price: 24.00 },
  4: { name: 'Helix Twist Lamp', price: 32.00 },
  5: { name: 'Cash Money Rug', price: 19.00 },
  7: { name: 'Ember String Lights', price: 16.00 },
  11: { name: 'Stacked Cash Rug', price: 21.00 },
  12: { name: 'Magic 8-Ball Rug', price: 19.00 },
  13: { name: 'Nova Drip Clock', price: 27.00 },
};

async function getAccessToken() {
  const auth = Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_SECRET}`).toString('base64');
  const res = await fetch(`${PAYPAL_API_BASE}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  const data = await res.json();
  if (!data.access_token) {
    console.error('PayPal token request failed. Status:', res.status);
    console.error('PayPal response body:', JSON.stringify(data));
    console.error('CLIENT_ID length:', (PAYPAL_CLIENT_ID || '').length, 'starts with:', (PAYPAL_CLIENT_ID || '').slice(0, 6));
    console.error('SECRET length:', (PAYPAL_SECRET || '').length);
    throw new Error('Could not get PayPal access token');
  }
  return data.access_token;
}

// cart = { "1": 2, "5": 1 }  -> { id: quantity }
app.post('/create-checkout-session', async (req, res) => {
  try {
    const cart = req.body.cart || {};
    const ids = Object.keys(cart);

    if (ids.length === 0) {
      return res.status(400).json({ error: 'Cart is empty.' });
    }

    let subtotal = 0;
    const items = ids.map((id) => {
      const product = PRODUCTS[id];
      if (!product) throw new Error('Unknown product id: ' + id);
      const qty = Math.max(1, Math.min(20, Number(cart[id]) || 1)); // basic sanity clamp
      subtotal += product.price * qty;
      return {
        name: product.name,
        unit_amount: { currency_code: 'USD', value: product.price.toFixed(2) },
        quantity: String(qty),
      };
    });

    const shipping = SHIPPING_FLAT;
    const tax = subtotal * TAX_RATE;
    const total = subtotal + shipping + tax;

    const accessToken = await getAccessToken();

    const orderRes = await fetch(`${PAYPAL_API_BASE}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            amount: {
              currency_code: 'USD',
              value: total.toFixed(2),
              breakdown: {
                item_total: { currency_code: 'USD', value: subtotal.toFixed(2) },
                shipping: { currency_code: 'USD', value: shipping.toFixed(2) },
                tax_total: { currency_code: 'USD', value: tax.toFixed(2) },
              },
            },
            items,
          },
        ],
        application_context: {
          brand_name: 'Nova Room Co.',
          return_url: process.env.SUCCESS_URL || 'https://example.com/success',
          cancel_url: process.env.CANCEL_URL || 'https://example.com/cancel',
          user_action: 'PAY_NOW',
        },
      }),
    });

    const order = await orderRes.json();
    const approveLink = (order.links || []).find((l) => l.rel === 'approve');
    if (!approveLink) throw new Error('No approval link returned from PayPal');

    res.json({ url: approveLink.href });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not create PayPal order.' });
  }
});

// Call this from your success page after PayPal redirects back with ?token=ORDER_ID
// This is the step that actually finalizes payment — without it, the order stays authorized but uncharged.
app.post('/capture-order', async (req, res) => {
  try {
    const { orderID } = req.body;
    if (!orderID) return res.status(400).json({ error: 'orderID is required.' });

    const accessToken = await getAccessToken();
    const captureRes = await fetch(`${PAYPAL_API_BASE}/v2/checkout/orders/${orderID}/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    });
    const data = await captureRes.json();
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not capture PayPal order.' });
  }
});

app.get('/', (req, res) => res.send('Nova Room Co. checkout API (PayPal) is running.'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Server running on port ' + PORT));
