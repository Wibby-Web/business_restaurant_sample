import enMenu from '../content/menu/en.json';
import frMenu from '../content/menu/fr.json';
import { mediaUrl } from './url';

export interface MenuItem {
  title: string;
  description: string;
  price: string;
  rating?: number;
  image: string;
}

interface MenuFile {
  items: MenuItem[];
}

/**
 * Menu content lives in `src/content/menu/<locale>.json` so Decap CMS can
 * read and write it. Add a locale here when a new menu translation is created.
 */
const menus: Record<string, MenuFile> = {
  en: enMenu,
  fr: frMenu,
};

export function getMenuItems(lang: string): MenuItem[] {
  const menu = menus[lang] ?? menus.en;
  return (menu.items ?? []).map((item) => ({
    ...item,
    image: mediaUrl(item.image),
  }));
}
