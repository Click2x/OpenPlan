import type { Item } from './schema';
// Typical sizes (inches) so a layout can start before anyone has measured the real piece. Always marked low confidence.
const P = (id: string, name: string, w: number, d: number, h: number, extra: Partial<Item> = {}): Item => ({ id, name, parts: [{ x: 0, y: 0, w, d }], height: h, source: { src: 'default', conf: 0.4, note: 'typical size, replace with the real product' }, ...extra });
export const PRESETS: Item[] = [
  P('twin-bed', 'Twin bed', 39, 75, 24), P('full-bed', 'Full bed', 54, 75, 24), P('queen-bed', 'Queen bed', 60, 80, 24), P('king-bed', 'King bed', 76, 80, 24),
  P('nightstand', 'Nightstand', 20, 16, 24), P('dresser', 'Dresser', 60, 18, 32), P('tall-dresser', 'Tall dresser', 32, 18, 52), P('wardrobe', 'Wardrobe', 36, 24, 72),
  P('desk', 'Desk', 48, 24, 30), P('desk-chair', 'Desk chair', 24, 24, 38),
  { ...P('l-desk', 'L desk', 60, 24, 30), parts: [{ x: 0, y: 0, w: 60, d: 24 }, { x: 36, y: 24, w: 24, d: 36 }] },
  P('sofa', 'Sofa (3 seat)', 84, 36, 34), P('loveseat', 'Loveseat', 60, 36, 34), P('armchair', 'Armchair', 34, 34, 34),
  { ...P('sectional', 'L sectional', 100, 36, 34), parts: [{ x: 0, y: 0, w: 100, d: 36 }, { x: 0, y: 36, w: 36, d: 40 }] },
  P('coffee-table', 'Coffee table', 48, 24, 18), P('tv-stand', 'TV stand', 54, 16, 24), P('bookshelf', 'Bookshelf', 30, 12, 72), P('wide-bookshelf', 'Wide bookshelf', 36, 12, 72),
  P('dining-table-4', 'Dining table (4)', 48, 30, 30), P('dining-table-6', 'Dining table (6)', 72, 36, 30), P('dining-chair', 'Dining chair', 18, 20, 36),
  P('fridge', 'Refrigerator', 33, 30, 69), P('washer', 'Washer', 27, 28, 38), P('dryer', 'Dryer', 27, 28, 38), P('crib', 'Crib', 28, 53, 40),
  P('treadmill', 'Treadmill', 36, 72, 56), P('piano-upright', 'Upright piano', 58, 25, 48), P('bike', 'Bicycle (stored)', 66, 24, 40),
];
