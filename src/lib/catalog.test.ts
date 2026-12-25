import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PackagesSection } from '../components/PackagesSection';
import {
  SUPPORTED_VEHICLES,
  adaptPackageCatalog,
  getPackagePriceForVehicle,
  getStartingPriceForOccasion,
} from './catalog';
import type { ApiPackageCatalogResponse } from '../types/api';

const DB_CATALOG_RESPONSE: ApiPackageCatalogResponse = {
  source: 'database',
  packages: [
    {
      id: 'cpkg-bday-1',
      occasion: 'birthday',
      tier: 'tier1',
      name: 'Basic',
      subtitle: 'Essential birthday styling',
      inclusions: ['Bonnet ribbon', '8 balloons'],
      recommended: false,
      prices: {
        sedan: 1499,
        suv: 1799,
        'tata-tiago': 1299,
      },
    },
    {
      id: 'cpkg-bday-2',
      occasion: 'birthday',
      tier: 'tier2',
      name: 'Standard',
      subtitle: 'Balanced birthday surprise',
      inclusions: ['Everything in Basic', 'LED lights'],
      recommended: true,
      prices: {
        sedan: 2499,
        suv: 2999,
        'tata-tiago': 2199,
      },
    },
  ],
  extras: [
    {
      id: 'extra-balloon-bunch',
      dbId: 'cext-1',
      name: 'Extra Balloon Bunch',
      description: '12 extra metallic balloons',
      price: 299,
    },
    {
      id: 'photographer-1hr',
      dbId: 'cext-2',
      name: 'Photographer (1 Hour)',
      description: 'Dedicated celebration photographer',
      price: 1500,
    },
  ],
};

const DEFAULTS_CATALOG_RESPONSE: ApiPackageCatalogResponse = {
  source: 'defaults',
  occasions: [
    {
      id: 'wedding',
      label: 'Wedding',
      shortTag: '03 / ROYAL PROCESSION',
      headline: 'Grand entrance',
      description: '',
      accentHex: '#D8B982',
      packages: [
        {
          tier: 'tier1',
          name: 'Classic',
          subtitle: 'Refined ceremonial floral styling',
          prices: {
            sedan: 3999,
            suv: 4799,
          },
          inclusions: ['Floral bonnet garland'],
          recommended: false,
        },
        {
          tier: 'tier2',
          name: 'Royal',
          subtitle: 'Signature luxury wedding car',
          prices: {
            sedan: 6999,
            suv: 8499,
          },
          inclusions: ['Rose & orchid centerpiece'],
          recommended: true,
        },
      ],
    },
  ],
  extras: [
    {
      id: 'cold-fire-fountain',
      name: 'Cold-Fire Fountain',
      description: 'Pair of smokeless cold-spark fountains',
      price: 799,
    },
  ],
};

describe('Phase 6.2 — Live Package Catalog & Vehicle Adapter', () => {
  it('adapts and renders database-backed catalog with Record<string, number> prices and extras', () => {
    const view = adaptPackageCatalog(DB_CATALOG_RESPONSE);
    expect(view.source).toBe('database');
    expect(view.packages).toHaveLength(2);
    expect(view.packages[0].id).toBe('cpkg-bday-1');
    expect(view.packages[1].recommended).toBe(true);
    expect(view.extras[0].dbId).toBe('cext-1');
    expect(view.supportedCarTypes).toEqual(['sedan', 'suv', 'tata-tiago']);
    expect(getPackagePriceForVehicle(view.packages[0], 'sedan')).toBe(1499);
    expect(getPackagePriceForVehicle(view.packages[0], 'wagonr')).toBeNull();
    expect(getStartingPriceForOccasion(view.occasions[0], 'tata-tiago')).toBe(1299);

    const html = renderToStaticMarkup(
      createElement(PackagesSection, {
        occasion: 'birthday',
        onOccasionChange: vi.fn(),
        carType: 'sedan',
        onCarTypeChange: vi.fn(),
        onSelectPackage: vi.fn(),
        catalog: view,
        catalogLoading: false,
        catalogError: null,
        onRetryCatalog: vi.fn(),
      })
    );

    expect(html).toContain('Basic');
    expect(html).toContain('Standard');
    expect(html).toContain('Most Chosen');
    expect(html).toContain('1,499');
    expect(html).toContain('2,499');
    expect(html).toContain('Extra Balloon Bunch');
    expect(html).toContain('Photographer (1 Hour)');
  });

  it('adapts and renders defaults catalog shape with occasions', () => {
    const view = adaptPackageCatalog(DEFAULTS_CATALOG_RESPONSE);
    expect(view.source).toBe('defaults');
    expect(view.occasions).toHaveLength(1);
    expect(view.occasions[0].id).toBe('wedding');
    expect(view.packages[0].id).toBeUndefined();
    expect(view.packages[1].recommended).toBe(true);
    expect(view.supportedCarTypes).toEqual(['sedan', 'suv']);

    const html = renderToStaticMarkup(
      createElement(PackagesSection, {
        occasion: 'wedding',
        onOccasionChange: vi.fn(),
        carType: 'suv',
        onCarTypeChange: vi.fn(),
        onSelectPackage: vi.fn(),
        catalog: view,
        catalogLoading: false,
        catalogError: null,
        onRetryCatalog: vi.fn(),
      })
    );

    expect(html).toContain('Classic');
    expect(html).toContain('Royal');
    expect(html).toContain('4,799');
    expect(html).toContain('8,499');
    expect(html).toContain('Cold-Fire Fountain');
  });

  it('renders empty state without fabricating hardcoded prices when catalog is empty', () => {
    const emptyView = adaptPackageCatalog({
      source: 'database',
      packages: [],
      extras: [],
    });
    expect(emptyView.packages).toHaveLength(0);

    const html = renderToStaticMarkup(
      createElement(PackagesSection, {
        occasion: 'birthday',
        onOccasionChange: vi.fn(),
        carType: 'sedan',
        onCarTypeChange: vi.fn(),
        onSelectPackage: vi.fn(),
        catalog: emptyView,
        catalogLoading: false,
        catalogError: null,
        onRetryCatalog: vi.fn(),
      })
    );

    expect(html).toContain('No decoration packages are currently active');
    expect(html).not.toContain('1,499');
  });

  it('renders error state with retry action and never falls back to hardcoded prices on API failure', () => {
    const html = renderToStaticMarkup(
      createElement(PackagesSection, {
        occasion: 'birthday',
        onOccasionChange: vi.fn(),
        carType: 'sedan',
        onCarTypeChange: vi.fn(),
        onSelectPackage: vi.fn(),
        catalog: null,
        catalogLoading: false,
        catalogError: 'Database temporarily unavailable',
        onRetryCatalog: vi.fn(),
      })
    );

    expect(html).toContain('Unable to load live package catalog');
    expect(html).toContain('Database temporarily unavailable');
    expect(html).toContain('Retry');
    expect(html).not.toContain('1,499');
  });

  it('only exposes backend-supported vehicle types and disables unconfigured vehicles', () => {
    expect(SUPPORTED_VEHICLES.map((v) => v.id)).toEqual([
      'sedan',
      'suv',
      'tata-tiago',
      'wagonr',
      'suzuki-celerio-gl',
    ]);

    const view = adaptPackageCatalog(DEFAULTS_CATALOG_RESPONSE);
    const html = renderToStaticMarkup(
      createElement(PackagesSection, {
        occasion: 'wedding',
        onOccasionChange: vi.fn(),
        carType: 'wagonr',
        onCarTypeChange: vi.fn(),
        onSelectPackage: vi.fn(),
        catalog: view,
        catalogLoading: false,
        catalogError: null,
        onRetryCatalog: vi.fn(),
      })
    );

    expect(html).toContain('Not available for WagonR');
    expect(html).toContain('Unavailable for Vehicle');
  });
});
