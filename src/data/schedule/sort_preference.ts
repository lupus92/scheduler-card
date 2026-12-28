import { CardConfig } from '../../types';

// Sorting chosen in the card menu is remembered per browser. The key covers the options
// which tell cards apart, and sort_by so that a changed card config takes effect again.
const storageKey = (config: CardConfig) =>
  'scheduler-card:sort:' +
  JSON.stringify([config.title, config.include, config.exclude, config.tags, config.exclude_tags, config.sort_by]);

export const loadSortPreference = (config: CardConfig): string[] | undefined => {
  try {
    const value = JSON.parse(window.localStorage.getItem(storageKey(config)) || 'null');
    return Array.isArray(value) && value.every((e) => typeof e == 'string') ? value : undefined;
  } catch (e) {
    return undefined;
  }
};

export const saveSortPreference = (config: CardConfig, sortBy?: string[]) => {
  try {
    if (sortBy) window.localStorage.setItem(storageKey(config), JSON.stringify(sortBy));
    else window.localStorage.removeItem(storageKey(config));
  } catch (e) {
    // storage is unavailable, the selection then lasts until the page is reloaded
  }
};
