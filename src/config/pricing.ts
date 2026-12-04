import type {
  CarColorOption,
  CarModelInfo,
  CarType,
  ExtraOption,
  OccasionConfig,
  OccasionId,
  PackageTier,
} from '../types/booking';

export const CAR_MODELS: CarModelInfo[] = [
  {
    id: 'sedan',
    label: 'Sedan',
    category: 'Executive Sedan',
    examples: 'City, Virtus, C-Class',
    targetLength: 4.45,
  },
  {
    id: 'suv',
    label: 'SUV',
    category: 'Flagship SUV',
    examples: 'Creta, Fortuner, X5',
    targetLength: 4.55,
  },
  {
    id: 'tata-tiago',
    label: 'Tata Tiago',
    category: 'Compact Hatchback',
    examples: 'Tata Tiago / Altroz',
    targetLength: 3.76,
  },
  {
    id: 'wagonr',
    label: 'WagonR',
    category: 'Tall-Boy Hatchback',
    examples: 'Maruti Suzuki WagonR',
    targetLength: 3.65,
  },
  {
    id: 'suzuki-celerio-gl',
    label: 'Suzuki Celerio GL',
    category: 'City Hatchback',
    examples: 'Maruti Suzuki Celerio GL',
    targetLength: 3.69,
  },
];

export function getCarModelInfo(id: CarType): CarModelInfo {
  return CAR_MODELS.find((c) => c.id === id) ?? CAR_MODELS[0];
}

export const TRAVEL_RULES = {
  freeKm: 8,
  ratePerExtraKm: 10,
  defaultDistanceKm: 5,
} as const;

export const SURCHARGE_RATES = {
  weekend: 0.15,
  wedding: 0.15,
  urgent: 0.2,
  lateNight: 0.2,
  urgentThresholdHours: 3,
  lateNightStartHour: 22,
  lateNightEndHour: 6,
} as const;

export const CAR_COLORS: CarColorOption[] = [
  {
    id: 'pearl-white',
    name: 'Pearl White',
    hex: '#F4F1EA',
    metalness: 0.22,
    roughness: 0.24,
    clearcoat: 0.9,
  },
  {
    id: 'midnight-black',
    name: 'Midnight Black',
    hex: '#121316',
    metalness: 0.45,
    roughness: 0.2,
    clearcoat: 1.0,
  },
  {
    id: 'metallic-silver',
    name: 'Metallic Silver',
    hex: '#A7ACB3',
    metalness: 0.78,
    roughness: 0.22,
    clearcoat: 0.9,
  },
  {
    id: 'racing-red',
    name: 'Racing Red',
    hex: '#9E1B22',
    metalness: 0.42,
    roughness: 0.2,
    clearcoat: 0.95,
  },
  {
    id: 'royal-blue',
    name: 'Royal Blue',
    hex: '#16356E',
    metalness: 0.55,
    roughness: 0.2,
    clearcoat: 0.95,
  },
  {
    id: 'champagne-gold',
    name: 'Champagne Gold',
    hex: '#C7A56B',
    metalness: 0.68,
    roughness: 0.22,
    clearcoat: 0.92,
  },
];

export const OCCASIONS: OccasionConfig[] = [
  {
    id: 'birthday',
    label: 'Birthday',
    shortTag: '01 / MILESTONE SURPRISES',
    headline: 'Make the arrival unforgettable.',
    description:
      'Sculpted balloon clusters, satin bonnet ribbons, custom birthday banners and warm ambient lighting tailored for midnight or daytime surprises.',
    accentHex: '#C7A56B',
    imageUrl: '/images/occasion-birthday.jpg',
    packages: [
      {
        tier: 'tier1',
        name: 'Basic',
        subtitle: 'Clean & celebratory essential styling',
        prices: {
          sedan: 1499,
          suv: 1799,
          'tata-tiago': 1299,
          wagonr: 1299,
          'suzuki-celerio-gl': 1299,
        },
        inclusions: [
          'Satin bonnet V-ribbon & grille bow',
          '8 helium-look metallic & confetti balloons',
          'Side mirror ribbon accents',
          'Paint-safe 3M micro-suction & ribbon mounting',
        ],
      },
      {
        tier: 'tier2',
        name: 'Standard',
        subtitle: 'Balanced surprise with banner & ambient glow',
        prices: {
          sedan: 2499,
          suv: 2999,
          'tata-tiago': 2199,
          wagonr: 2199,
          'suzuki-celerio-gl': 2199,
        },
        recommended: true,
        inclusions: [
          'Everything in Basic',
          'Happy Birthday rear/windshield banner',
          '18-balloon roof & trunk bouquet',
          'Warm LED fairy-light contour',
        ],
      },
      {
        tier: 'tier3',
        name: 'Premium',
        subtitle: 'Showstopper full-vehicle celebration studio',
        prices: {
          sedan: 3999,
          suv: 4799,
          'tata-tiago': 3499,
          wagonr: 3499,
          'suzuki-celerio-gl': 3499,
        },
        inclusions: [
          'Everything in Standard',
          '30+ layered chrome & pastel balloon installation',
          'Door-handle & pillar satin bows',
          'Dual warm LED light strands & floral bonnet accent',
        ],
      },
    ],
  },
  {
    id: 'anniversary',
    label: 'Anniversary',
    shortTag: '02 / ROMANTIC EVENINGS',
    headline: 'An intimate statement on four wheels.',
    description:
      'Velvet rose arrangements, heart-shaped balloons, champagne satin ribbons and soft romantic illumination for timeless evening drives.',
    accentHex: '#B84A52',
    imageUrl: '/images/occasion-anniversary.jpg',
    packages: [
      {
        tier: 'tier1',
        name: 'Basic',
        subtitle: 'Understated romantic bonnet & mirror styling',
        prices: {
          sedan: 1799,
          suv: 2199,
          'tata-tiago': 1499,
          wagonr: 1499,
          'suzuki-celerio-gl': 1499,
        },
        inclusions: [
          'Crimson & champagne satin bonnet ribbon',
          '4 heart-shaped foil balloons',
          'Fresh rose petal bonnet centerpiece',
          'Paint-safe non-abrasive fitting',
        ],
      },
      {
        tier: 'tier2',
        name: 'Standard',
        subtitle: 'Signature rose & candlelight-inspired glow',
        prices: {
          sedan: 2999,
          suv: 3499,
          'tata-tiago': 2599,
          wagonr: 2599,
          'suzuki-celerio-gl': 2599,
        },
        recommended: true,
        inclusions: [
          'Everything in Basic',
          '8 heart-shaped balloons across roof & rear',
          '24-rose bonnet & trunk arrangement',
          'Warm amber LED fairy-light trim',
        ],
      },
      {
        tier: 'tier3',
        name: 'Premium',
        subtitle: 'Bespoke luxury floral & heart installation',
        prices: {
          sedan: 4999,
          suv: 5799,
          'tata-tiago': 4299,
          wagonr: 4299,
          'suzuki-celerio-gl': 4299,
        },
        inclusions: [
          'Everything in Standard',
          'Full sculpted rose & gypsophila bonnet garland',
          '14 heart balloons + custom anniversary plaque',
          '4-door handle rose & ribbon rosettes + dual LEDs',
        ],
      },
    ],
  },
  {
    id: 'wedding',
    label: 'Wedding',
    shortTag: '03 / ROYAL PROCESSION',
    headline: 'Crafted for the grandest entrance.',
    description:
      'Architectural floral bonnet garlands, fresh & silk botanicals, flowing organza ribbons and a bespoke Just Married board.',
    accentHex: '#D8B982',
    imageUrl: '/images/car-white-bmw-wedding.jpg',
    packages: [
      {
        tier: 'tier1',
        name: 'Classic',
        subtitle: 'Refined ceremonial floral & ribbon composition',
        prices: {
          sedan: 3999,
          suv: 4799,
          'tata-tiago': 3499,
          wagonr: 3499,
          'suzuki-celerio-gl': 3499,
        },
        inclusions: [
          'Floral bonnet V-garland (fresh & silk blend)',
          '4-door handle floral & satin bows',
          'Side mirror floral accents',
          'Paint-safe cushioned floral foam base',
        ],
      },
      {
        tier: 'tier2',
        name: 'Royal',
        subtitle: 'Signature luxury wedding car architecture',
        prices: {
          sedan: 6999,
          suv: 8499,
          'tata-tiago': 5999,
          wagonr: 5999,
          'suzuki-celerio-gl': 5999,
        },
        recommended: true,
        inclusions: [
          'Everything in Classic',
          'Dense rose, orchid & gypsophila bonnet centerpiece',
          'Roofline & rear trunk floral runner',
          'Custom "Just Married" calligraphy board',
        ],
      },
      {
        tier: 'tier3',
        name: 'Grand',
        subtitle: 'Bespoke couture floral & full-body styling',
        prices: {
          sedan: 11999,
          suv: 14499,
          'tata-tiago': 10499,
          wagonr: 10499,
          'suzuki-celerio-gl': 10499,
        },
        inclusions: [
          'Everything in Royal',
          'Full cascading bonnet & bumper floral couture',
          'All-pillar, mirror & door botanical arrangements',
          'Warm LED ceremonial glow & dedicated senior stylist',
        ],
      },
    ],
  },
  {
    id: 'new-baby',
    label: 'New Baby',
    shortTag: '04 / FIRST JOURNEY HOME',
    headline: 'A gentle welcome for their first ride.',
    description:
      'Soft pastel balloons, plush teddy bear accents, Welcome Baby banners and delicate ribbons designed for a joyful hospital-to-home arrival.',
    accentHex: '#8FB8C9',
    imageUrl: '/images/occasion-new-baby.jpg',
    packages: [
      {
        tier: 'tier1',
        name: 'Basic',
        subtitle: 'Soft pastel welcome accents',
        prices: {
          sedan: 1999,
          suv: 2399,
          'tata-tiago': 1699,
          wagonr: 1699,
          'suzuki-celerio-gl': 1699,
        },
        inclusions: [
          'Pastel blue, blush or mint satin bonnet ribbon',
          '8 pastel matte balloons',
          '1 plush teddy bear bonnet accent',
          'Gentle paint-safe mounting',
        ],
      },
      {
        tier: 'tier2',
        name: 'Standard',
        subtitle: 'Warm homecoming with banner & twin teddies',
        prices: {
          sedan: 3299,
          suv: 3899,
          'tata-tiago': 2899,
          wagonr: 2899,
          'suzuki-celerio-gl': 2899,
        },
        recommended: true,
        inclusions: [
          'Everything in Basic',
          '"Welcome Baby" custom banner',
          '16 pastel & pearl balloons',
          'Twin plush teddy bears & soft LED fairy lights',
        ],
      },
      {
        tier: 'tier3',
        name: 'Premium',
        subtitle: 'Storybook pastel arrival showcase',
        prices: {
          sedan: 4999,
          suv: 5799,
          'tata-tiago': 4299,
          wagonr: 4299,
          'suzuki-celerio-gl': 4299,
        },
        inclusions: [
          'Everything in Standard',
          '26+ pastel balloon arch & cloud-inspired accents',
          '3 plush teddy bears with floral basket',
          '4-door pastel bows & warm ambient lighting',
        ],
      },
    ],
  },
];

export const OPTIONAL_EXTRAS: ExtraOption[] = [
  {
    id: 'extra-balloon-bunch',
    name: 'Extra Balloon Bunch',
    description: '12 additional colour-matched metallic or pastel balloons',
    price: 299,
  },
  {
    id: 'photographer-1hr',
    name: 'Photographer (1 Hour)',
    description: 'Dedicated celebration photographer for reveal & portraits',
    price: 1500,
  },
  {
    id: 'cold-fire-fountain',
    name: 'Cold-Fire Fountain',
    description: 'Pair of smokeless cold-spark fountains for the reveal moment',
    price: 799,
  },
  {
    id: 'custom-banner',
    name: 'Custom Name or Photo Banner',
    description: 'Personalized printed vinyl/acrylic banner with name or photo',
    price: 499,
  },
];

export function getOccasionConfig(id: OccasionId): OccasionConfig {
  const found = OCCASIONS.find((o) => o.id === id);
  if (!found) {
    return OCCASIONS[0];
  }
  return found;
}

export function getPackageConfig(occasionId: OccasionId, tier: PackageTier) {
  const occasion = getOccasionConfig(occasionId);
  return occasion.packages.find((p) => p.tier === tier) ?? occasion.packages[0];
}
