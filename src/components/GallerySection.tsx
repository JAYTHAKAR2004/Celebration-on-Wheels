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
    title: 'Midnight Pearl Sedan — Birthday Styling',
    category: 'birthday',
    carType: 'sedan',
    caption: 'Editorial concept: Champagne & chrome balloon cluster with warm fairy lights.',
    imageUrl:
      'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=80',
  },
  {
    id: 'g2',
    title: 'Grand SUV — Wedding Procession',
    category: 'wedding',
    carType: 'suv',
    caption: 'Editorial concept: Architectural floral bonnet garland & satin organza ribbons.',
    imageUrl:
      'https://images.unsplash.com/photo-1511919884226-fd3cad34687c?auto=format&fit=crop&w=1200&q=80',
  },
  {
    id: 'g3',
    title: 'Crimson Evening — Anniversary Drive',
    category: 'anniversary',
    carType: 'sedan',
    caption: 'Editorial concept: Deep rose accents, heart balloons & soft amber glow.',
    imageUrl:
      'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=1200&q=80',
  },
  {
    id: 'g4',
    title: 'Pastel Welcome — New Baby SUV',
    category: 'new-baby',
    carType: 'suv',
    caption: 'Editorial concept: Soft pastel balloon arch & plush teddy bonnet centerpiece.',
    imageUrl:
      'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=1200&q=80',
  },
  {
    id: 'g5',
    title: 'Executive Sedan — Royal Floral',
    category: 'wedding',
    carType: 'sedan',
    caption: 'Editorial concept: Fresh rose & gypsophila V-garland with Just Married plaque.',
    imageUrl:
      'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=1200&q=80',
  },
  {
    id: 'g6',
    title: 'Flagship SUV — Milestone Birthday',
    category: 'birthday',
    carType: 'suv',
    caption: 'Editorial concept: Roofline balloon bouquet & personalized name banner.',
    imageUrl:
      'https://images.unsplash.com/photo-1519641471654-76ce0107ad1b?auto=format&fit=crop&w=1200&q=80',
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
              Curated automotive lookbook concepts (representative styling inspiration).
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

