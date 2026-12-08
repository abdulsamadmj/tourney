/** Results of the admin CSV imports (both backends). */
import type { RowIssue } from './rules';

export interface InviteLink {
  captain_user_id: string;
  /** The captain's player (migration 0020), when the link's account is linked to one. */
  player_id?: string | null;
  display_name: string;
  email: string | null;
  team_id: string | null;
  team_name: string | null;
  url: string;
  expires_at: string;
}

export interface TeamImportResult {
  created: number;
  captains: number;
  teams: Array<{ id: string; name: string; slug: string }>;
  /** One per captain created by the import. Shown once: the server keeps only hashes. */
  invites: InviteLink[];
  warnings: RowIssue[];
}

export interface PlayerImportResult {
  created: number;
  auction_pool: number;
  pre_registered: number;
  warnings: RowIssue[];
}

/** The import was refused (nothing written); `errors` carry CSV line numbers. */
export class ImportRejected extends Error {
  readonly errors: RowIssue[];
  readonly warnings: RowIssue[];
  constructor(message: string, errors: RowIssue[], warnings: RowIssue[] = []) {
    super(message);
    this.name = 'ImportRejected';
    this.errors = errors;
    this.warnings = warnings;
  }
}
