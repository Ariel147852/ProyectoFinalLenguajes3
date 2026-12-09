function normalize(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function matchesAdminSearch(query: string, ...fields: (string | number | undefined)[]): boolean {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const searchable = fields.map(field => normalize(String(field ?? ''))).join(' ');
  return terms.every(term => searchable.includes(term));
}
