/**
 * <RouteMeta />: keeps the document's title and tags in step with the route (useRouteMeta).
 * Mounted once in App (site pages; it leaves /t/* alone) and inside TournamentProvider with the
 * loaded tournament (every /t/<slug>/... page: public pages, auction, Wrapped, replay, admin, captain).
 */
import React from 'react';
import { useRouteMeta } from './useDocumentMeta';
import type { SeoTournament } from './meta';

export const RouteMeta: React.FC<{ tournament?: SeoTournament | null }> = ({ tournament }) => {
  useRouteMeta(tournament);
  return null;
};
