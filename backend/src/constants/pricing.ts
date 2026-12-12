// Pricing Constants - Matches frontend exactly
// All amounts in INR (whole rupees)

export const TRAVEL_RULES = {
  FREE_KM: 8,
  RATE_PER_EXTRA_KM: 10,
  DEFAULT_DISTANCE_KM: 5,
} as const;

export const SURCHARGE_RATES = {
  WEEKEND: 0.15,
  WEDDING: 0.15,
  URGENT: 0.20,
  LATE_NIGHT: 0.20,
  URGENT_THRESHOLD_HOURS: 3,
  LATE_NIGHT_START_HOUR: 22, // 10 PM
  LATE_NIGHT_END_HOUR: 6,    // 6 AM
} as const;

export const ADVANCE_PERCENT = 0.30;

// Package prices by occasion, tier, and car type
// These match the frontend config exactly
export const PACKAGE_PRICES: Record<string, Record<string, Record<string, number>>> = {
  birthday: {
    tier1: {
      sedan: 1499,
      suv: 1799,
      'tata-tiago': 1299,
      wagonr: 1299,
      'suzuki-celerio-gl': 1299,
    },
    tier2: {
      sedan: 2499,
      suv: 2999,
      'tata-tiago': 2199,
      wagonr: 2199,
      'suzuki-celerio-gl': 2199,
    },
    tier3: {
      sedan: 3999,
      suv: 4799,
      'tata-tiago': 3499,
      wagonr: 3499,
      'suzuki-celerio-gl': 3499,
    },
  },
  anniversary: {
    tier1: {
      sedan: 1799,
      suv: 2199,
      'tata-tiago': 1499,
      wagonr: 1499,
      'suzuki-celerio-gl': 1499,
    },
    tier2: {
      sedan: 2999,
      suv: 3499,
      'tata-tiago': 2599,
      wagonr: 2599,
      'suzuki-celerio-gl': 2599,
    },
    tier3: {
      sedan: 4999,
      suv: 5799,
      'tata-tiago': 4299,
      wagonr: 4299,
      'suzuki-celerio-gl': 4299,
    },
  },
  wedding: {
    tier1: {
      sedan: 3999,
      suv: 4799,
      'tata-tiago': 3499,
      wagonr: 3499,
      'suzuki-celerio-gl': 3499,
    },
    tier2: {
      sedan: 6999,
      suv: 8499,
      'tata-tiago': 5999,
      wagonr: 5999,
      'suzuki-celerio-gl': 5999,
    },
    tier3: {
      sedan: 11999,
      suv: 14499,
      'tata-tiago': 10499,
      wagonr: 10499,
      'suzuki-celerio-gl': 10499,
    },
  },
  'new-baby': {
    tier1: {
      sedan: 1999,
      suv: 2399,
      'tata-tiago': 1699,
      wagonr: 1699,
      'suzuki-celerio-gl': 1699,
    },
    tier2: {
      sedan: 3299,
      suv: 3899,
      'tata-tiago': 2899,
      wagonr: 2899,
      'suzuki-celerio-gl': 2899,
    },
    tier3: {
      sedan: 4999,
      suv: 5799,
      'tata-tiago': 4299,
      wagonr: 4299,
      'suzuki-celerio-gl': 4299,
    },
  },
};

export const EXTRA_SERVICE_PRICES: Record<string, number> = {
  'extra-balloon-bunch': 299,
  'photographer-1hr': 1500,
  'cold-fire-fountain': 799,
  'custom-banner': 499,
};

export const EXTRA_SERVICE_NAMES: Record<string, string> = {
  'extra-balloon-bunch': 'Extra Balloon Bunch',
  'photographer-1hr': 'Photographer (1 Hour)',
  'cold-fire-fountain': 'Cold-Fire Fountain',
  'custom-banner': 'Custom Name or Photo Banner',
};

export const EXTRA_SERVICE_DESCRIPTIONS: Record<string, string> = {
  'extra-balloon-bunch': '12 additional colour-matched metallic or pastel balloons',
  'photographer-1hr': 'Dedicated celebration photographer for reveal & portraits',
  'cold-fire-fountain': 'Pair of smokeless cold-spark fountains for the reveal moment',
  'custom-banner': 'Personalized printed vinyl/acrylic banner with name or photo',
};

// Package tier display names by occasion
export const PACKAGE_TIER_NAMES: Record<string, Record<string, string>> = {
  birthday: {
    tier1: 'Basic',
    tier2: 'Standard',
    tier3: 'Premium',
  },
  anniversary: {
    tier1: 'Basic',
    tier2: 'Standard',
    tier3: 'Premium',
  },
  wedding: {
    tier1: 'Classic',
    tier2: 'Royal',
    tier3: 'Grand',
  },
  'new-baby': {
    tier1: 'Basic',
    tier2: 'Standard',
    tier3: 'Premium',
  },
};

// Package tier subtitles by occasion
export const PACKAGE_TIER_SUBTITLES: Record<string, Record<string, string>> = {
  birthday: {
    tier1: 'Clean & celebratory essential styling',
    tier2: 'Balanced surprise with banner & ambient glow',
    tier3: 'Showstopper full-vehicle celebration studio',
  },
  anniversary: {
    tier1: 'Understated romantic bonnet & mirror styling',
    tier2: 'Signature rose & candlelight-inspired glow',
    tier3: 'Bespoke luxury floral & heart installation',
  },
  wedding: {
    tier1: 'Refined ceremonial floral & ribbon composition',
    tier2: 'Signature luxury wedding car architecture',
    tier3: 'Bespoke couture floral & full-body styling',
  },
  'new-baby': {
    tier1: 'Soft pastel welcome accents',
    tier2: 'Warm homecoming with banner & twin teddies',
    tier3: 'Storybook pastel arrival showcase',
  },
};

// Package inclusions by occasion and tier
export const PACKAGE_INCLUSIONS: Record<string, Record<string, string[]>> = {
  birthday: {
    tier1: [
      'Satin bonnet V-ribbon & grille bow',
      '8 helium-look metallic & confetti balloons',
      'Side mirror ribbon accents',
      'Paint-safe 3M micro-suction & ribbon mounting',
    ],
    tier2: [
      'Everything in Basic',
      'Happy Birthday rear/windshield banner',
      '18-balloon roof & trunk bouquet',
      'Warm LED fairy-light contour',
    ],
    tier3: [
      'Everything in Standard',
      '30+ layered chrome & pastel balloon installation',
      'Door-handle & pillar satin bows',
      'Dual warm LED light strands & floral bonnet accent',
    ],
  },
  anniversary: {
    tier1: [
      'Crimson & champagne satin bonnet ribbon',
      '4 heart-shaped foil balloons',
      'Fresh rose petal bonnet centerpiece',
      'Paint-safe non-abrasive fitting',
    ],
    tier2: [
      'Everything in Basic',
      '8 heart-shaped balloons across roof & rear',
      '24-rose bonnet & trunk arrangement',
      'Warm amber LED fairy-light trim',
    ],
    tier3: [
      'Everything in Standard',
      'Full sculpted rose & gypsophila bonnet garland',
      '14 heart balloons + custom anniversary plaque',
      '4-door handle rose & ribbon rosettes + dual LEDs',
    ],
  },
  wedding: {
    tier1: [
      'Floral bonnet V-garland (fresh & silk blend)',
      '4-door handle floral & satin bows',
      'Side mirror floral accents',
      'Paint-safe cushioned floral foam base',
    ],
    tier2: [
      'Everything in Classic',
      'Dense rose, orchid & gypsophila bonnet centerpiece',
      'Roofline & rear trunk floral runner',
      'Custom "Just Married" calligraphy board',
    ],
    tier3: [
      'Everything in Royal',
      'Full cascading bonnet & bumper floral couture',
      'All-pillar, mirror & door botanical arrangements',
      'Warm LED ceremonial glow & dedicated senior stylist',
    ],
  },
  'new-baby': {
    tier1: [
      'Pastel blue, blush or mint satin bonnet ribbon',
      '8 pastel matte balloons',
      '1 plush teddy bear bonnet accent',
      'Gentle paint-safe mounting',
    ],
    tier2: [
      'Everything in Basic',
      '"Welcome Baby" custom banner',
      '16 pastel & pearl balloons',
      'Twin plush teddy bears & soft LED fairy lights',
    ],
    tier3: [
      'Everything in Standard',
      '26+ pastel balloon arch & cloud-inspired accents',
      '3 plush teddy bears with floral basket',
      '4-door pastel bows & warm ambient lighting',
    ],
  },
};

// Car type display info
export const CAR_TYPE_INFO: Record<string, { label: string; category: string; examples: string }> = {
  sedan: {
    label: 'Sedan',
    category: 'Executive Sedan',
    examples: 'City, Virtus, C-Class',
  },
  suv: {
    label: 'SUV',
    category: 'Flagship SUV',
    examples: 'Creta, Fortuner, X5',
  },
  'tata-tiago': {
    label: 'Tata Tiago',
    category: 'Compact Hatchback',
    examples: 'Tata Tiago / Altroz',
  },
  wagonr: {
    label: 'WagonR',
    category: 'Tall-Boy Hatchback',
    examples: 'Maruti Suzuki WagonR',
  },
  'suzuki-celerio-gl': {
    label: 'Suzuki Celerio GL',
    category: 'City Hatchback',
    examples: 'Maruti Suzuki Celerio GL',
  },
};

// Occasion display info
export const OCCASION_INFO: Record<string, { label: string; shortTag: string; headline: string; accentHex: string }> = {
  birthday: {
    label: 'Birthday',
    shortTag: '01 / MILESTONE SURPRISES',
    headline: 'Make the arrival unforgettable.',
    accentHex: '#C7A56B',
  },
  anniversary: {
    label: 'Anniversary',
    shortTag: '02 / ROMANTIC EVENINGS',
    headline: 'An intimate statement on four wheels.',
    accentHex: '#B84A52',
  },
  wedding: {
    label: 'Wedding',
    shortTag: '03 / ROYAL PROCESSION',
    headline: 'Crafted for the grandest entrance.',
    accentHex: '#D8B982',
  },
  'new-baby': {
    label: 'New Baby',
    shortTag: '04 / FIRST JOURNEY HOME',
    headline: "A gentle welcome for their first ride.",
    accentHex: '#8FB8C9',
  },
};

// Car colors (matching frontend)
export const CAR_COLORS = [
  { id: 'pearl-white', name: 'Pearl White', hex: '#F4F1EA', metalness: 0.22, roughness: 0.24, clearcoat: 0.9 },
  { id: 'midnight-black', name: 'Midnight Black', hex: '#121316', metalness: 0.45, roughness: 0.2, clearcoat: 1.0 },
  { id: 'metallic-silver', name: 'Metallic Silver', hex: '#A7ACB3', metalness: 0.78, roughness: 0.22, clearcoat: 0.9 },
  { id: 'racing-red', name: 'Racing Red', hex: '#9E1B22', metalness: 0.42, roughness: 0.2, clearcoat: 0.95 },
  { id: 'royal-blue', name: 'Royal Blue', hex: '#16356E', metalness: 0.55, roughness: 0.2, clearcoat: 0.95 },
  { id: 'champagne-gold', name: 'Champagne Gold', hex: '#C7A56B', metalness: 0.68, roughness: 0.22, clearcoat: 0.92 },
];

// Validation constants
export const VALIDATION = {
  PASSWORD_MIN_LENGTH: 8,
  NAME_MIN_LENGTH: 2,
  ADDRESS_MIN_LENGTH: 10,
  MAX_DISTANCE_KM: 100,
  BOOKING_ID_PREFIX: 'COW-',
  BOOKING_ID_LENGTH: 6,
  INDIAN_MOBILE_REGEX: /^[6-9]\d{9}$/,
} as const;