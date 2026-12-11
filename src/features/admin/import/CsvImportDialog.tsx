import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileUp, Link2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button, buttonClass } from '@/components/ui/Button';
import { dataService } from '@/lib/supabase/dataService';
import { parseCsvRecords, type CsvRecord } from '@/lib/import/csv';
import { DEFAULT_COUNTRY_CODE } from '@/lib/phone';
import { TEAM_COLUMNS, checkPlayers, checkTeams, playerColumnsFor, type RowIssue } from '@/lib/import/rules';
import { ImportRejected, type PlayerImportResult, type TeamImportResult } from '@/lib/import/types';
import { downloadInviteLinks } from '@/lib/import/download';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';
import { featuresOf } from '@/lib/sport/sport';

export type ImportKind = 'teams' | 'players';

interface Parsed {
  fileName: string;
  headers: string[];
  records: CsvRecord[];
  parseErrors: string[];
  errors: RowIssue[];
  warnings: RowIssue[];
}

const SAMPLE: Record<ImportKind, string> = { teams: '/samples/teams.csv', players: '/samples/players.csv' };

const RULES: Record<ImportKind, string[]> = {
  teams: [
    'name, primary_color, secondary_color (hex, e.g. #10b981) are required.',
    'short_code: optional, becomes the team slug (letters, digits, hyphens).',
    'captain_name makes that player the team captain (the same-name player on no team, or a new one) with a private sign-in link. captain_email is not kept.',
  ],
  players: [
    'full_name and position (GK, DEF, MID, FWD, ALL_ROUNDER) are required.',
    'registration_status: auction_pool (default) or pre_registered.',
    'team (name or short code) only for pre_registered; starting_bid only for auction_pool.',
    'rating 40–99 (default 75); auction order follows the file.',
    `phone: optional; spaces and dashes are fine, 10 digits without a country code get +${DEFAULT_COUNTRY_CODE}. Only admins and the player's captain see it.`,
    'A row named like a team captain updates that captain (no second player).',
  ],
};

/** Columns shown in the preview table. */
const PREVIEW: Record<ImportKind, string[]> = {
  teams: ['name', 'short_code', 'primary_color', 'secondary_color', 'captain_name', 'captain_email'],
  players: ['full_name', 'position', 'registration_status', 'team', 'player_number', 'rating', 'starting_bid', 'phone'],
};

/**
 * players.csv in a sport without squads or an auction (badminton): only the people. Who plays
 * which event is made on the Categories page (an entry per event).
 */
const PLAIN_PLAYERS = {
  sample: '/samples/badminton-players.csv',
  rules: [
    'full_name is required; position, rating and player_number are not used (leave them out).',
    'Everyone is pre-registered: there is no auction. Entries (who plays which event, and with whom) are made on the Categories page.',
    `phone: optional; spaces and dashes are fine, 10 digits without a country code get +${DEFAULT_COUNTRY_CODE}. Only admins see it.`,
  ],
  preview: ['full_name', 'nickname', 'phone', 'notes'],
};

interface Props {
  kind: ImportKind;
  isOpen: boolean;
  onClose: () => void;
  /** Called after a successful import (reload the page data). */
  onImported: () => void;
}

/**
 * CSV import: pick a file, parse it in the browser (RFC 4180), preview every row with its
 * problems, then import with one request (all-or-nothing on the server).
 */
export const CsvImportDialog: React.FC<Props> = ({ kind, isOpen, onClose, onImported }) => {
  const features = featuresOf(useOptionalTournament()?.tournament);
  const plain = kind === 'players' && !features.squads;
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<TeamImportResult | PlayerImportResult | null>(null);
  const [fileKey, setFileKey] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setParsed(null);
      setResult(null);
      setFailure(null);
      setFileKey(k => k + 1);
    }
  }, [isOpen]);

  const onFile = useCallback(
    async (file: File | undefined) => {
      setResult(null);
      setFailure(null);
      if (!file) return setParsed(null);
      if (file.size > 900 * 1024) {
        setParsed(null);
        setFailure('That file is larger than 900 KB. Split it into smaller files.');
        return;
      }
      const text = await file.text();
      const { headers, records, errors: parseErrors } = parseCsvRecords(text);
      const { tournament, settings } = await dataService.getTournament();
      let check: { errors: RowIssue[]; warnings: RowIssue[] };
      if (kind === 'teams') {
        const teams = await dataService.getTeams(tournament.id);
        check = checkTeams(headers, records, { existing: teams, maxTeams: settings.max_teams });
      } else {
        const [teams, players] = await Promise.all([dataService.getTeams(tournament.id), dataService.getPlayers(tournament.id)]);
        check = checkPlayers(headers, records, {
          teams: teams.map(t => ({ id: t.id, name: t.name, slug: t.slug, members: t.members?.length ?? 0 })),
          existingNames: players.map(p => p.full_name),
          maxSquadSize: settings.max_squad_size,
          features: featuresOf(tournament),
        });
      }
      setParsed({ fileName: file.name, headers, records, parseErrors, errors: check.errors, warnings: check.warnings });
    },
    [kind],
  );

  const issuesByLine = useMemo(() => {
    const m = new Map<number, { errors: RowIssue[]; warnings: RowIssue[] }>();
    if (!parsed) return m;
    const get = (line: number) => m.get(line) ?? (m.set(line, { errors: [], warnings: [] }), m.get(line)!);
    parsed.errors.forEach(e => get(e.line).errors.push(e));
    parsed.warnings.forEach(w => get(w.line).warnings.push(w));
    return m;
  }, [parsed]);

  const blocking = parsed ? parsed.parseErrors.length + parsed.errors.length : 0;
  const fileIssues = issuesByLine.get(1);

  const runImport = async () => {
    if (!parsed || blocking) return;
    setBusy(true);
    setFailure(null);
    try {
      const { tournament } = await dataService.getTournament();
      const r =
        kind === 'teams'
          ? await dataService.importTeams(tournament.id, parsed.headers, parsed.records)
          : await dataService.importPlayers(tournament.id, parsed.headers, parsed.records);
      setResult(r);
      onImported();
    } catch (e) {
      if (e instanceof ImportRejected) {
        setParsed({ ...parsed, errors: e.errors, warnings: e.warnings });
        setFailure(e.message);
      } else {
        setFailure((e as Error).message || 'Import failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const columns = plain ? PLAIN_PLAYERS.preview : PREVIEW[kind];
  // `kind` can change while a result from the other kind is still shown (a parent that reuses one
  // dialog flips it on close, one render before the reset effect runs): check the shape too.
  const teamResult = kind === 'teams' && result && 'invites' in result ? (result as TeamImportResult) : null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={kind === 'teams' ? 'Import teams from CSV' : 'Import players from CSV'} maxWidth="xl">
      <div className="space-y-4 text-sm">
        {!result && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <label className={`${buttonClass('secondary', 'sm')} cursor-pointer`}>
                <FileUp className="w-4 h-4" />
                {parsed ? 'Choose another file' : 'Choose CSV file'}
                <input
                  key={fileKey}
                  type="file"
                  accept=".csv,text/csv"
                  className="sr-only"
                  onChange={e => void onFile(e.target.files?.[0]).catch(err => setFailure((err as Error).message))}
                  data-testid="csv-file"
                />
              </label>
              <a href={plain ? PLAIN_PLAYERS.sample : SAMPLE[kind]} download className={buttonClass('quiet', 'sm')}>
                <Download className="w-4 h-4" />
                Download sample CSV
              </a>
              {parsed && <span className="text-xs text-muted font-mono truncate">{parsed.fileName}</span>}
            </div>
            <ul className="text-xs text-muted list-disc pl-5 space-y-0.5">
              {(plain ? PLAIN_PLAYERS.rules : RULES[kind]).map(r => (
                <li key={r}>{r}</li>
              ))}
              <li>
                Columns: <code className="font-mono">{plain ? ['full_name', 'nickname', 'photo_url', 'notes', 'phone'].join(', ') : [...(kind === 'teams' ? TEAM_COLUMNS : playerColumnsFor()).required, ...(kind === 'teams' ? TEAM_COLUMNS : playerColumnsFor()).optional].join(', ')}</code>
              </li>
            </ul>
          </>
        )}

        {failure && (
          <div className="p-3 rounded-card-sm border border-line border-l-4 border-l-bad flex gap-2 items-start" role="alert">
            <AlertTriangle className="w-4 h-4 text-bad mt-0.5 shrink-0" />
            <p className="text-ink text-xs">{failure}</p>
          </div>
        )}

        {parsed && !result && (
          <>
            <p className="text-xs" data-testid="import-summary">
              <strong className="text-ink">{parsed.records.length}</strong> row{parsed.records.length === 1 ? '' : 's'} ·{' '}
              <span className={blocking ? 'text-bad font-semibold' : 'text-good font-semibold'}>
                {blocking ? `${blocking} problem${blocking === 1 ? '' : 's'} to fix` : 'ready to import'}
              </span>
              {parsed.warnings.length > 0 && <span className="text-warn"> · {parsed.warnings.length} warning{parsed.warnings.length === 1 ? '' : 's'}</span>}
            </p>
            {(parsed.parseErrors.length > 0 || fileIssues) && (
              <ul className="text-xs space-y-0.5">
                {parsed.parseErrors.map(e => (
                  <li key={e} className="text-bad">{e}</li>
                ))}
                {fileIssues?.errors.map(e => (
                  <li key={e.message} className="text-bad">{e.message}</li>
                ))}
                {fileIssues?.warnings.map(w => (
                  <li key={w.message} className="text-warn">{w.message}</li>
                ))}
              </ul>
            )}
            {parsed.records.length > 0 && (
              <div className="max-h-80 overflow-auto border border-line rounded-card-sm">
                <table className="tf-table w-full text-xs">
                  <thead className="sticky top-0 bg-surface">
                    <tr className="text-left text-[10px] uppercase tracking-wider text-muted">
                      <th className="px-2 py-1.5">Line</th>
                      {columns.map(c => (
                        <th key={c} className="px-2 py-1.5 whitespace-nowrap">{c}</th>
                      ))}
                      <th className="px-2 py-1.5">Check</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.records.map(r => {
                      const issues = issuesByLine.get(r.line);
                      const bad = !!issues?.errors.length;
                      return (
                        <tr key={r.line} className={`border-t border-line align-top ${bad ? 'bg-bad/10' : ''}`} data-row-state={bad ? 'error' : 'ok'}>
                          <td className="px-2 py-1 font-mono text-muted">{r.line}</td>
                          {columns.map(c => (
                            <td key={c} className={`px-2 py-1 ${issues?.errors.some(e => e.field === c) ? 'text-bad font-semibold' : 'text-ink'}`}>
                              {c.endsWith('_color') && r.values[c] ? (
                                <span className="inline-flex items-center gap-1">
                                  <span className="w-3 h-3 rounded-sm border border-line" style={{ background: r.values[c].startsWith('#') ? r.values[c] : `#${r.values[c]}` }} />
                                  {r.values[c]}
                                </span>
                              ) : (
                                r.values[c] ?? ''
                              )}
                            </td>
                          ))}
                          <td className="px-2 py-1 min-w-[12rem]">
                            {issues?.errors.map(e => (
                              <div key={e.message} className="text-bad">{e.message}</div>
                            ))}
                            {issues?.warnings.map(w => (
                              <div key={w.message} className="text-warn">{w.message}</div>
                            ))}
                            {!issues && <span className="text-good">OK</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button variant="primary" onClick={runImport} disabled={blocking > 0 || !parsed.records.length} isLoading={busy} data-testid="import-run">
                Import {parsed.records.length} {kind}
              </Button>
            </div>
          </>
        )}

        {result && (
          <div className="space-y-3" data-testid="import-result">
            <div className="flex items-center gap-2 text-ink font-semibold">
              <CheckCircle2 className="w-5 h-5 text-good" />
              {kind === 'teams'
                ? `Imported ${result.created} team${result.created === 1 ? '' : 's'}${teamResult?.captains ? ` and ${teamResult.captains} captain${teamResult.captains === 1 ? '' : 's'}` : ''}.`
                : plain
                  ? `Imported ${result.created} player${result.created === 1 ? '' : 's'}.`
                  : `Imported ${result.created} player${result.created === 1 ? '' : 's'} (${(result as PlayerImportResult).auction_pool} in the auction pool, ${(result as PlayerImportResult).pre_registered} pre-registered).`}
            </div>
            {result.warnings.length > 0 && (
              <ul className="text-xs text-warn space-y-0.5">
                {result.warnings.map(w => (
                  <li key={`${w.line}-${w.message}`}>{w.line > 1 ? `Line ${w.line}: ` : ''}{w.message}</li>
                ))}
              </ul>
            )}
            {teamResult && teamResult.invites.length > 0 && (
              <div className="p-3 rounded-card-sm border border-line border-l-4 border-l-warn space-y-2">
                <p className="text-xs text-ink">
                  <Link2 className="inline w-4 h-4 mr-1 -mt-0.5" />
                  Each captain has a private invite link. <strong>Download them now</strong>: they are not shown again (you can
                  regenerate a link on the Captains page).
                </p>
                <Button variant="primary" size="sm" onClick={() => downloadInviteLinks(teamResult.invites)} data-testid="download-invites">
                  <Download className="w-4 h-4" />
                  Download invite links CSV
                </Button>
              </div>
            )}
            <div className="flex justify-end">
              <Button variant="secondary" onClick={onClose}>Done</Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default CsvImportDialog;
