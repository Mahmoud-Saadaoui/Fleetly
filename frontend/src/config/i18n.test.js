import { afterAll, describe, expect, it } from 'vitest';
import i18n from './i18n';
import fr from '../locales/fr.json';
import en from '../locales/en.json';
import ar from '../locales/ar.json';

// Guards the real i18next configuration (not a mock), so a library upgrade
// that changes lookup, interpolation or direction is caught.
describe('i18n configuration', () => {
  afterAll(() => i18n.changeLanguage('fr'));

  it.each([
    ['fr', fr],
    ['en', en],
    ['ar', ar],
  ])('resolves %s translations from the bundled resources', async (lng, resources) => {
    await i18n.changeLanguage(lng);
    expect(i18n.language).toBe(lng);
    expect(i18n.t('nav.login')).toBe(resources.nav.login);
  });

  it('interpolates variables without HTML-escaping them', async () => {
    await i18n.changeLanguage('fr');
    expect(i18n.t('vehicles.seats', { count: 5 })).toBe('5 places');
    expect(i18n.t('vehicles.seats', { count: "<b>5</b>" })).toBe('<b>5</b> places');
  });

  it('reports right-to-left only for Arabic', () => {
    expect(i18n.dir('ar')).toBe('rtl');
    expect(i18n.dir('fr')).toBe('ltr');
    expect(i18n.dir('en')).toBe('ltr');
  });

  it('falls back to French for an unsupported language', async () => {
    await i18n.changeLanguage('de');
    expect(i18n.t('nav.login')).toBe(fr.nav.login);
  });

  it('returns the key for a missing translation', async () => {
    await i18n.changeLanguage('fr');
    expect(i18n.t('does.not.exist')).toBe('does.not.exist');
  });
});
