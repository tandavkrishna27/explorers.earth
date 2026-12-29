import { createContext, useContext, type ReactNode } from 'react';
import { AA_CONTRAST, contrastRatio, over, parseColor } from '../../Profile/constants/profileReadability';
import { getThemeTokenStyles } from '../../Profile/constants/themePresets';
import type { ThemeSettings } from '../../Profile/types/themeTypes';
import { getAccentInk } from '../utils/accentInk';

type PublicCategoryThemeStyles = Record<string, string> | null;

const PublicCategoryThemeContext = createContext<PublicCategoryThemeStyles>(null);

export function PublicCategoryThemeProvider({ styles, children }: { styles: PublicCategoryThemeStyles; children: ReactNode }) {
  return <PublicCategoryThemeContext.Provider value={styles}>{children}</PublicCategoryThemeContext.Provider>;
}

export function usePublicCategoryThemeStyles(): PublicCategoryThemeStyles {
  return useContext(PublicCategoryThemeContext);
}

function readableCustomText(base: Record<string, string>, hoverTextPercent: number): string {
  const custom = parseColor(base['--text-primary']);
  const page = parseColor(base['--bg-page']);
  const card = parseColor(base['--bg-card']);
  const panel = parseColor(base['--public-chrome-surface']);
  if (!custom || custom.alpha !== 1 || !page || !card || !panel) return base['--public-chrome-ink'];

  const cardBackdrop = over(card.rgb, card.alpha, page.rgb);
  const hoverBackdrop = over(custom.rgb, hoverTextPercent / 100, cardBackdrop);
  const backgrounds = [page.rgb, panel.rgb, cardBackdrop, hoverBackdrop];
  return backgrounds.every(background => contrastRatio(custom.rgb, background) >= AA_CONTRAST)
    ? base['--text-primary']
    : base['--public-chrome-ink'];
}

export function getPublicCategoryThemeStyles(theme: ThemeSettings, { ensureReadableCustomText = false } = {}): Record<string, string> {
  const base = getThemeTokenStyles(theme);
  const hoverTextPercent = theme.preset === 'emerald-nature' ? 2 : 8;
  const primaryText = ensureReadableCustomText && theme.customTextColor
    ? readableCustomText(base, hoverTextPercent)
    : base['--text-primary'];

  return {
    '--public-safe-top': base['--public-safe-top'],
    '--public-header-reserved-offset': base['--public-header-reserved-offset'],
    '--category-page': base['--bg-page'],
    '--category-card': base['--bg-card'],
    '--category-panel': base['--public-chrome-surface'],
    '--category-text': primaryText,
    '--category-muted': theme.preset === 'emerald-nature'
      ? '#D1FAE5'
      : theme.preset === 'minimal-light'
        ? '#475569'
        : base['--text-secondary'],
    '--category-border': base['--border-card'],
    '--category-control-border': base['--public-chrome-border'],
    '--category-accent': base['--accent-color'],
    '--category-accent-ink': getAccentInk(base['--accent-color']),
    '--category-focus': base['--public-chrome-focus'],
    // Essential gold rating stars need an ochre shade on the light panel.
    '--category-rating': theme.preset === 'minimal-light' ? '#A16207' : '#FACC15',
    '--category-hover': `color-mix(in srgb, var(--category-text) ${hoverTextPercent}%, var(--category-card))`,
    '--category-skeleton': 'color-mix(in srgb, var(--category-text) 12%, var(--category-page))',
  };
}
