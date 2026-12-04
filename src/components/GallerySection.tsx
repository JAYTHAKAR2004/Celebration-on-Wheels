import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Expand, X } from 'lucide-react';

type GalleryFilter = 'all' | 'birthday' | 'anniversary' | 'wedding' | 'new-baby' | 'sedan' | 'suv';

interface GalleryItem {
  id: string;
  title: string;
  category: 'birthday' | 'anniversary' | 'wedding' | 'new-baby';
  carType: 'sedan' | 'suv';
  caption: string;
  imageUrl: string;
}

const GALLERY_ITEMS: GalleryItem[] = [
  {
    id: 'g1',
    title: 'Crimson Sedan — Ribbon & Floral Rear',
    category: 'birthday',
    carType: 'sedan',
    caption: 'Peach and ivory rose bouquet with sheer tulle draping and door-handle florals.',
    imageUrl: '/images/car-red-ribbon.jpg',
  },
  {
    id: 'g2',
    title: 'Midnight SUV — Festive Floral Garland',
    category: 'wedding',
    carType: 'suv',
    caption: 'Vibrant bonnet floral garland with roof crown arrangement under warm evening lights.',
    imageUrl: '/images/car-black-suv-festive.jpg',
  },
  {
    id: 'g3',
    title: 'Silver Executive Sedan — Tulle & Ivory',
    category: 'anniversary',
    carType: 'sedan',
    caption: 'Ivory floral bonnet centerpiece with sheer white tulle ribbons and grille bows.',
    imageUrl: '/images/car-silver-tulle.jpg',
  },
  {
    id: 'g4',
    title: 'Pearl White SUV — Pastel Floral',
    category: 'new-baby',
    carType: 'suv',
    caption: 'Soft blush and cream floral bonnet styling with matching mirror accents.',
    imageUrl: '/images/car-white-suv-pastel.jpg',
  },
  {
    id: 'g5',
    title: 'White Executive Sedan — Classic Rose',
    category: 'wedding',
    carType: 'sedan',
    caption: 'Red and white rose bonnet runner with roof floral crown and door-handle bouquets.',
    imageUrl: '/images/car-white-bmw-wedding.jpg',
  },
];

const FILTERS: { id: GalleryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'birthday', label: 'Birthday' },
  { id: 'anniversary', label: 'Anniversary' },
  { id: 'wedding', label: 'Wedding' },
  { id: 'new-baby', label: 'New Baby' },
  { id: 'sedan', label: 'Sedan' },
  { id: 'suv', label: 'SUV' },
];

export function GallerySection() {
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [lightbox, setLightbox] = useState<GalleryItem | null>(null);

  const visibleItems = GALLERY_ITEMS.filter((item) => {
    if (filter === 'all') return true;
    if (filter === 'sedan' || filter === 'suv') return item.carType === filter;
    return item.category === filter;
  });

  return (
    <section
      id="gallery"
      className="bg-[#151515] text-[#F5F1E9] py-24 md:py-32 border-t border-white/10"
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
          <div>
            <p className="font-mono-tech text-xs uppercase tracking-[0.25em] text-[#C7A56B] mb-3">
              Lookbook & Inspiration
            </p>
            <h2 className="font-serif-display text-4xl md:text-5xl font-semibold tracking-tight">
              Styled for every silhouette.
            </h2>
            <p className="text-xs text-[#858585] mt-2">
              Real decorated car showcase across Sedans and SUVs.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  filter === f.id
                    ? 'bg-[#C7A56B] text-[#0B0B0B]'
                    : 'bg-[#0B0B0B] text-[#858585] border border-white/10 hover:text-[#F5F1E9]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <motion.div layout className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <AnimatePresence mode="popLayout">
            {visibleItems.map((item) => (
              <motion.figure
                layout
                key={item.id}
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.3 }}
                onClick={() => setLightbox(item)}
                className="group relative rounded-xl overflow-hidden bg-[#0B0B0B] border border-white/10 cursor-pointer"
              >
                <div className="aspect-[4/3] overflow-hidden">
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    loading="lazy"
                    className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-700"
                  />
                </div>
                <div className="absolute top-3 right-3 h-8 w-8 rounded-full bg-[#0B0B0B]/70 backdrop-blur-sm flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <Expand className="h-4 w-4 text-[#F5F1E9]" />
                </div>
                <figcaption className="p-5">
                  <div className="flex items-center justify-between text-[11px] font-mono-tech uppercase tracking-wider text-[#C7A56B]">
                    <span>{item.category.replace('-', ' ')}</span>
                    <span>{item.carType}</span>
                  </div>
                  <h3 className="font-serif-display text-xl font-semibold mt-1.5">
                    {item.title}
                  </h3>
                  <p className="text-xs text-[#858585] mt-1.5">{item.caption}</p>
                </figcaption>
              </motion.figure>
            ))}
          </AnimatePresence>
        </motion.div>
      </div>

      {/* Lightbox Modal */}
      <AnimatePresence>
        {lightbox && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLightbox(null)}
            className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 md:p-8"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-4xl w-full bg-[#151515] border border-white/15 rounded-xl overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setLightbox(null)}
                aria-label="Close image viewer"
                className="absolute top-4 right-4 z-10 h-9 w-9 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-[#C7A56B] hover:text-black transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
              <img
                src={lightbox.imageUrl}
                alt={lightbox.title}
                className="w-full max-h-[70vh] object-cover"
              />
              <div className="p-6">
                <p className="font-mono-tech text-xs uppercase tracking-widest text-[#C7A56B]">
                  {lightbox.category.replace('-', ' ')} · {lightbox.carType.toUpperCase()}
                </p>
                <h3 className="font-serif-display text-2xl font-semibold mt-1">
                  {lightbox.title}
                </h3>
                <p className="text-sm text-[#858585] mt-1">{lightbox.caption}</p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

