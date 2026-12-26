export function filterWishes(items, {query='',category='',priority=false,received=false,sort='priority'} = {}) {
  const q = query.trim().toLocaleLowerCase();
  return items.filter(i => Boolean(i.fulfilled) === received && (!category || i.category === category) && (!priority || i.priority) && (!q || [i.title,i.description,i.category].some(v=>String(v || '').toLocaleLowerCase().includes(q)))).sort((a,b)=>{
    if (sort === 'title') return String(a.title).localeCompare(String(b.title));
    if (sort === 'price-asc' || sort === 'price-desc') {
      if (a.price == null) return b.price == null ? 0 : 1;
      if (b.price == null) return -1;
      return String(a.currency).localeCompare(String(b.currency)) || (sort === 'price-asc' ? a.price-b.price : b.price-a.price);
    }
    return Number(Boolean(b.priority))-Number(Boolean(a.priority));
  });
}
export function formatPrice(price, currency='USD') {
  if (price == null || !Number.isFinite(price)) return 'Price not listed';
  try { return new Intl.NumberFormat('en-US',{style:'currency',currency,minimumFractionDigits:2,maximumFractionDigits:2}).format(price); } catch { return 'Price not listed'; }
}
export function reservationLabel(status) {
  if (status === 'hidden') return 'Surprise protected';
  return status === 'mine' ? 'Reserved by you' : status === 'reserved' ? 'Already reserved' : 'Available to gift';
}

export function safeUrl(value) {
  if (!value || typeof value !== 'string') return '';
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password ? u.href : ''; } catch { return ''; }
}
export function safeImageUrl(value) {
  if (typeof value !== 'string') return '';
  // Compare the entire match: JavaScript's $ can also match before a final newline.
  if (/^\/wishlist\/api\/images\/[0-9a-f]{64}\.jpg$/.exec(value)?.[0] === value) return value;
  return safeUrl(value);
}
