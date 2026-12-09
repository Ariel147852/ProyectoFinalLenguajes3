import { model, Schema } from 'mongoose';

const schema = new Schema({
  slug: { type: String, required: true, unique: true },
  label: { type: String, required: true },
  active: { type: Boolean, default: true }
}, { timestamps: true });
export const Category = model('Category', schema);

const defaults = [
  ['electricas', 'Eléctricas'], ['manuales', 'Manuales'], ['jardineria', 'Jardinería'],
  ['fontaneria', 'Fontanería'], ['pintura', 'Pintura'], ['construccion', 'Construcción'], ['otros', 'Otros']
];

export async function listCategories() {
  const saved = await Category.find().select('slug label active -_id').lean();
  const categories = new Map(defaults.map(([slug, label]) => [slug, { slug, label, active: true }]));
  for (const item of saved) categories.set(item.slug, item);
  return [...categories.values()];
}

export async function canPublishCategory(slug: unknown): Promise<boolean> {
  return typeof slug === 'string' && (await listCategories()).some(category => category.slug === slug && category.active);
}
