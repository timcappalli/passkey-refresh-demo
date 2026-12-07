// Placeholder department pages so the header navigation goes somewhere. Nothing here is for sale.
import { api } from './api';

type Product = { name: string; price: number; was?: number };
type Department = { title: string; sub: string; hue: number; products: Product[] };

const DEPARTMENTS: Record<string, Department> = {
  new: {
    title: 'New arrivals',
    sub: 'Fresh in this week, from linen to lanterns.',
    hue: 150,
    products: [
      { name: 'Washed linen throw', price: 68 },
      { name: 'Stoneware bud vase', price: 24 },
      { name: 'Rattan pendant lamp', price: 129 },
      { name: 'Hand-poured beeswax candle', price: 18 },
      { name: 'Olive wood serving board', price: 46 },
      { name: 'Wool-blend floor cushion', price: 85 },
      { name: 'Brass bookends, pair', price: 52 },
      { name: 'Ribbed glass tumbler set', price: 32 },
    ],
  },
  home: {
    title: 'Home',
    sub: 'Quiet, well-made pieces for every room.',
    hue: 30,
    products: [
      { name: 'Oak side table', price: 219 },
      { name: 'Cotton waffle bath towel', price: 28 },
      { name: 'Jute area rug, 5×8', price: 189 },
      { name: 'Linen duvet cover', price: 158 },
      { name: 'Ceramic table lamp', price: 112 },
      { name: 'Woven storage basket', price: 39 },
      { name: 'Wall mirror, arched', price: 145 },
      { name: 'Merino knit throw', price: 96 },
    ],
  },
  garden: {
    title: 'Garden',
    sub: 'Tools, planters and seeds for patios and plots.',
    hue: 110,
    products: [
      { name: 'Terracotta planter, large', price: 44 },
      { name: 'Ash-handled trowel', price: 22 },
      { name: 'Heirloom herb seed kit', price: 16 },
      { name: 'Galvanized watering can', price: 38 },
      { name: 'Cedar raised bed', price: 175 },
      { name: 'Waxed canvas apron', price: 48 },
      { name: 'Solar string lights', price: 34 },
      { name: 'Bypass pruners', price: 29 },
    ],
  },
  kitchen: {
    title: 'Kitchen',
    sub: 'Everyday cookware and tableware that lasts.',
    hue: 15,
    products: [
      { name: 'Enameled Dutch oven', price: 165 },
      { name: 'Carbon steel skillet', price: 58 },
      { name: 'Stoneware dinner plates, set of 4', price: 72 },
      { name: 'Walnut salad servers', price: 26 },
      { name: 'Linen tea towels, set of 3', price: 30 },
      { name: 'Pour-over coffee set', price: 64 },
      { name: 'Marble mortar & pestle', price: 42 },
      { name: 'Glass storage jars, set of 3', price: 36 },
    ],
  },
  gifts: {
    title: 'Gifts',
    sub: 'Thoughtful picks for hosts, gardeners and cooks.',
    hue: 340,
    products: [
      { name: 'Candle & matches gift box', price: 36 },
      { name: 'Herb garden starter set', price: 42 },
      { name: 'Ceramic mug pair', price: 38 },
      { name: 'Leather journal', price: 45 },
      { name: 'Olive oil tasting trio', price: 54 },
      { name: 'Gift card', price: 50 },
      { name: 'Cashmere-blend scarf', price: 88 },
      { name: 'Botanical print set', price: 60 },
    ],
  },
  sale: {
    title: 'Sale',
    sub: 'Last-chance prices on favorites. While stocks last.',
    hue: 0,
    products: [
      { name: 'Linen napkins, set of 4', price: 24, was: 40 },
      { name: 'Seagrass baskets, set of 2', price: 45, was: 68 },
      { name: 'Copper saucepan', price: 99, was: 149 },
      { name: 'Wool throw pillow', price: 32, was: 54 },
      { name: 'Glazed garden pot', price: 28, was: 42 },
      { name: 'Tapered candles, set of 6', price: 12, was: 20 },
      { name: 'Teak cutting board', price: 39, was: 65 },
      { name: 'Hammered serving bowl', price: 48, was: 78 },
    ],
  },
};

const $ = (id: string) => document.getElementById(id)!;
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

const key = new URLSearchParams(location.search).get('c') ?? '';
const slug = key in DEPARTMENTS ? key : 'new';
const dept = DEPARTMENTS[slug]!;

document.title = `${dept.title} · Juniper & Co.`;
$('shop-title').textContent = dept.title;
$('shop-sub').textContent = dept.sub;

for (const link of document.querySelectorAll<HTMLAnchorElement>('.site-nav a')) {
  if (new URL(link.href).searchParams.get('c') === slug) link.setAttribute('aria-current', 'page');
}

$('products').innerHTML = dept.products
  .map(
    (p, i) => `
    <li class="product">
      <div class="product__image" style="--h: ${dept.hue + i * 12}" aria-hidden="true"></div>
      <div class="product__name">${p.name}</div>
      <div class="product__price">
        ${p.was ? `<s>${money.format(p.was)}</s> <span class="is-sale">${money.format(p.price)}</span>` : money.format(p.price)}
      </div>
    </li>`,
  )
  .join('');

// Show who's signed in (linking to their account), or a sign-in link.
const user = $('header-user') as HTMLAnchorElement;
api<{ user: { email: string } }>('/api/me')
  .then(({ user: u }) => {
    user.textContent = u.email;
    user.href = '/account';
  })
  .catch(() => {
    user.textContent = 'Sign in';
    user.href = '/';
  })
  .finally(() => (user.hidden = false));
