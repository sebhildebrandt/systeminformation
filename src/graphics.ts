import type { GraphicsData } from './common/types';
import { displays } from './displays';
import { gpu } from './gpu';

/** @deprecated use gpu() and displays() - v5 compatible wrapper */
export const graphics = async (): Promise<GraphicsData> => {
  const [controllers, displayList] = await Promise.all([gpu(), displays()]);
  return { controllers, displays: displayList };
};
