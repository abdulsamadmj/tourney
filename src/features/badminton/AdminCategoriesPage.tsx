/**
 * Admin -> Categories (badminton; docs/design/BADMINTON.md section 2): the courts, the categories
 * (events: id, name, kind, singles / doubles, best of, points, cap) and each category's entries
 * (one or two players: name, phone, club), then "Draw round 1" (entries as entered or shuffled; a
 * bye for an odd count) and the round-1 fixtures it made. Mobile first.
 */
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Pencil, Plus, Shuffle, Trash2, X, ListOrdered, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Tag } from '@/components/ui/Badge';
import { PageLoader } from '@/components/ui/Loader';
import { useToast } from '@/components/ui/Toast';
import { useTournament } from '@/features/tournament/TournamentContext';
import { formatPhone } from '@/lib/phone';
import { defaultCap, rulesOf, type BadmintonCategory, type BadmintonSettings, type CategoryKind } from '@/lib/sport/badminton';
import { CATEGORY_PRESETS, advanceCategory, createEntry, deleteEntry, drawCategory, newCategory, saveBadmintonSettings, updateEntry, type EntryPlayerInput } from '@/lib/sport/badmintonApi';
import { categoryRounds, type DrawOrder } from '@/lib/sport/badmintonDraw';
import type { Match, Team } from '@/types/database.types';
import { BadmintonMatchRow, EntryFace, entryPlayers, settingsOf, useBadmintonData, useRoundLabels } from './shared';
import { rulesText } from './BadmintonDraws';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ------------------------------------------------------------------ category dialog */

const CategoryDialog: React.FC<{
  open: boolean;
  initial: BadmintonCategory | null;
  taken: string[];
  locked: boolean;
  onClose: () => void;
  onSave: (c: BadmintonCategory) => Promise<void>;
}> = ({ open, initial, taken, locked, onClose, onSave }) => {
  const [c, setC] = useState<BadmintonCategory>(() => initial ?? newCategory('MS', taken));
  const [capTouched, setCapTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [lastOpen, setLastOpen] = useState(false);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setC(initial ?? newCategory('MS', taken));
      setCapTouched(!!initial);
      setProblem(null);
    }
  }
  const set = (patch: Partial<BadmintonCategory>) => setC(x => ({ ...x, ...patch }));
  const setRules = (patch: Partial<BadmintonCategory['rules']>) =>
    setC(x => {
      const rules = { ...x.rules, ...patch };
      if (!capTouched && patch.points_to_win) rules.cap = defaultCap(patch.points_to_win);
      return { ...x, rules };
    });
  const pickKind = (kind: CategoryKind) => {
    if (initial) return set({ kind });
    const fresh = newCategory(kind, taken, c.rules);
    setC(x => ({ ...fresh, rules: x.rules }));
  };
  const save = async () => {
    const id = c.id.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,6}$/.test(id)) return setProblem('The short code is 1 to 6 capital letters or digits (MS, XD, BS2).');
    if (id !== initial?.id && taken.includes(id)) return setProblem(`${id} is already a category.`);
    if (!c.name.trim()) return setProblem('Give the category a name.');
    const rules = rulesOf(c.rules);
    if (c.rules.cap < c.rules.points_to_win) return setProblem('The cap is at least the points of a game.');
    try {
      setBusy(true);
      await onSave({ ...c, id, name: c.name.trim(), rules });
      onClose();
    } catch (e) {
      setProblem(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const seg = <T extends string | number | boolean>(value: T, options: { v: T; label: string }[], onPick: (v: T) => void, disabled = false) => (
    <div className="tf-seg" role="group">
      {options.map(o => (
        <button key={String(o.v)} type="button" className="tf-seg-btn" aria-pressed={value === o.v} disabled={disabled} onClick={() => onPick(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
  const label = 'block text-xs font-semibold text-muted uppercase tracking-wider mb-1';
  return (
    <Modal isOpen={open} onClose={onClose} title={initial ? `Edit ${initial.name}` : 'Add a category'} maxWidth="lg">
      <div className="space-y-4 text-sm" data-testid="category-dialog">
        {!initial && (
          <div>
            <span className={label}>Event</span>
            <select value={c.kind} onChange={e => pickKind(e.target.value as CategoryKind)} className="tf-input w-full" data-testid="category-kind">
              {CATEGORY_PRESETS.map(p => (
                <option key={p.kind} value={p.kind}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-3">
          <label className="block">
            <span className={label}>Code</span>
            <input value={c.id} disabled={locked} onChange={e => set({ id: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) })} className="tf-input w-full font-mono" data-testid="category-id" />
          </label>
          <label className="block">
            <span className={label}>Name</span>
            <input value={c.name} maxLength={60} onChange={e => set({ name: e.target.value })} className="tf-input w-full" data-testid="category-name" />
          </label>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <div>
            <span className={label}>Players</span>
            {seg(c.doubles, [{ v: false, label: 'Singles' }, { v: true, label: 'Doubles' }], v => set({ doubles: v }), locked)}
          </div>
          <div>
            <span className={label}>Games</span>
            {seg(c.rules.best_of, [{ v: 1, label: '1' }, { v: 3, label: 'Best of 3' }, { v: 5, label: 'Best of 5' }], v => setRules({ best_of: v }))}
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div>
            <span className={label}>Points a game</span>
            {seg(c.rules.points_to_win, [11, 15, 21].map(v => ({ v, label: String(v) })), v => setRules({ points_to_win: v }))}
          </div>
          <label className="block w-28">
            <span className={label}>Cap</span>
            <input
              type="number"
              min={c.rules.points_to_win}
              max={50}
              value={c.rules.cap}
              onChange={e => {
                setCapTouched(true);
                setRules({ cap: Number(e.target.value) || c.rules.points_to_win });
              }}
              className="tf-input w-full font-mono"
              data-testid="category-cap"
            />
          </label>
        </div>
        <p className="text-xs text-muted leading-relaxed">
          A game is won at {c.rules.points_to_win} with a two-point lead, or at {c.rules.cap} whatever the lead. Knockout: when a round leaves an odd number of winners, the closest loser (the lucky loser) joins the next round.
        </p>
        {problem && (
          <p className="text-xs text-bad" role="alert">
            {problem}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} isLoading={busy} data-testid="category-save">
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
};

/* ------------------------------------------------------------------ entry form */

const emptyPlayer = (): EntryPlayerInput => ({ name: '', phone: '', club: '' });

const EntryForm: React.FC<{
  doubles: boolean;
  initial?: EntryPlayerInput[];
  submitLabel: string;
  onSubmit: (players: EntryPlayerInput[]) => Promise<void>;
  onCancel?: () => void;
}> = ({ doubles, initial, submitLabel, onSubmit, onCancel }) => {
  const count = doubles ? 2 : 1;
  const [players, setPlayers] = useState<EntryPlayerInput[]>(() => Array.from({ length: count }, (_, i) => initial?.[i] ?? emptyPlayer()));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (i: number, patch: Partial<EntryPlayerInput>) => setPlayers(list => list.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    try {
      setBusy(true);
      await onSubmit(players);
      if (!initial) setPlayers(Array.from({ length: count }, emptyPlayer));
    } catch (err) {
      setProblem(errText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" data-testid="entry-form">
      {players.map((p, i) => (
        <div key={i} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2">
          <input
            value={p.name}
            onChange={e => set(i, { name: e.target.value })}
            placeholder={doubles ? `Player ${i + 1} name` : 'Player name'}
            maxLength={80}
            className="tf-input"
            aria-label={doubles ? `Player ${i + 1} name` : 'Player name'}
            data-testid={`entry-name-${i}`}
            autoFocus={i === 0 && !initial}
          />
          <input
            value={p.phone ?? ''}
            onChange={e => set(i, { phone: e.target.value })}
            placeholder="Phone (optional)"
            inputMode="tel"
            className="tf-input font-mono"
            aria-label={`Player ${i + 1} phone`}
            data-testid={`entry-phone-${i}`}
          />
          <input value={p.club ?? ''} onChange={e => set(i, { club: e.target.value })} placeholder="Club (optional)" maxLength={80} className="tf-input" aria-label={`Player ${i + 1} club`} data-testid={`entry-club-${i}`} />
        </div>
      ))}
      {problem && (
        <p className="text-xs text-bad" role="alert">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant="primary" size="sm" isLoading={busy} data-testid="entry-submit">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
};

/* ------------------------------------------------------------------ one category */

const CategoryCard: React.FC<{
  category: BadmintonCategory;
  teams: Team[];
  matches: Match[];
  teamById: Map<string, Team>;
  onEdit: () => void;
  onDelete: () => void;
  onChanged: () => Promise<void>;
}> = ({ category, teams, matches, teamById, onEdit, onDelete, onChanged }) => {
  const { tournament, path } = useTournament();
  const toast = useToast();
  const entries = teams.filter(t => t.category === category.id);
  const mine = matches.filter(m => m.category === category.id);
  const rounds = categoryRounds(mine, category.id);
  const labelOf = useRoundLabels(mine);
  const started = mine.some(m => m.status === 'live' || (m.status === 'completed' && m.home_team_id && m.away_team_id));
  const drawn = mine.length > 0;
  const lastRound = rounds[rounds.length - 1];
  // A finished round (not the final) whose next round is not drawn yet: the progression's nudge.
  const nextDue = !!lastRound && lastRound.matches.length > 1 && lastRound.matches.every(m => m.status === 'completed');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [order, setOrder] = useState<DrawOrder>('as_entered');
  const [drawing, setDrawing] = useState(false);
  const inDraw = (t: Team) => mine.some(m => m.home_team_id === t.id || m.away_team_id === t.id);

  const add = async (players: EntryPlayerInput[]) => {
    await createEntry({ tournamentId: tournament.id, category, players, existing: teams });
    await onChanged();
  };
  const remove = async (t: Team) => {
    if (!window.confirm(`Remove ${t.name} from ${category.name}? Their player${(t.members?.length ?? 0) > 1 ? 's go' : ' goes'} too.`)) return;
    try {
      await deleteEntry(t, matches);
      await onChanged();
    } catch (e) {
      toast.error('Could not remove the entry', errText(e));
    }
  };
  const draw = async () => {
    try {
      setDrawing(true);
      if (drawn) await advanceCategory(tournament.id, category.id);
      else await drawCategory(tournament.id, category.id, order);
      await onChanged();
      toast.success(`${category.name}: ${drawn ? 'next round' : 'round 1'} drawn`, 'Times and courts can be changed on the Fixtures page.');
    } catch (e) {
      toast.error('Could not draw', errText(e));
    } finally {
      setDrawing(false);
    }
  };

  return (
    <section className="tf-panel" aria-label={category.name} data-testid={`category-${category.id}`}>
      <header className="tf-panel-head">
        <span className="min-w-0 flex items-center gap-2.5 normal-case tracking-normal">
          <span className="font-mono font-bold text-xs px-1.5 py-0.5 border border-line rounded-sm">{category.id}</span>
          <span className="font-display font-bold text-[15px] text-ink truncate">{category.name}</span>
        </span>
        <span className="flex items-center gap-1 shrink-0">
          <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm !h-8 !px-2" onClick={onEdit} aria-label={`Edit ${category.name}`} title="Edit" data-testid="category-edit">
            <Pencil className="w-4 h-4" />
          </button>
          {!entries.length && !drawn && (
            <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm !h-8 !px-2" onClick={onDelete} aria-label={`Delete ${category.name}`} title="Delete">
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </span>
      </header>
      <div className="px-4 pt-2 pb-3 text-xs text-muted border-b border-line flex flex-wrap gap-x-4 gap-y-1">
        <span>{rulesText(category)}</span>
        <span>
          Cap {category.rules.cap} · {category.format === 'lucky_loser' ? 'Lucky loser knockout' : 'Knockout'}
        </span>
        <span className="tabular-nums">
          {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
        </span>
      </div>

      <ol className="divide-y divide-line">
        {entries.map((t, i) => {
          const players = entryPlayers(t);
          if (editing === t.id) {
            return (
              <li key={t.id} className="px-4 py-3">
                <EntryForm
                  doubles={category.doubles}
                  initial={players.map(p => ({ name: p.full_name, phone: p.phone ?? '', club: p.notes ?? '' }))}
                  submitLabel="Save"
                  onCancel={() => setEditing(null)}
                  onSubmit={async inputs => {
                    await updateEntry(t, players.map((p, k) => ({ player: p, input: inputs[k] ?? { name: p.full_name } })), teams);
                    setEditing(null);
                    await onChanged();
                  }}
                />
              </li>
            );
          }
          return (
            <li key={t.id} className="flex items-center gap-3 px-4 py-2.5" data-testid="entry-row">
              <span className="w-5 font-mono text-xs text-muted tabular-nums text-right">{i + 1}</span>
              <EntryFace team={t} size={30} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-ink truncate">{t.name}</span>
                <span className="block text-[11px] text-muted truncate">
                  {players
                    .map(p => [p.phone ? formatPhone(p.phone) : null, p.notes].filter(Boolean).join(' · '))
                    .filter(Boolean)
                    .join('  |  ') || (players.length ? 'No phone' : 'No players')}
                </span>
              </span>
              <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm !h-8 !px-2" onClick={() => setEditing(t.id)} aria-label={`Edit ${t.name}`} title="Edit">
                <Pencil className="w-4 h-4" />
              </button>
              {!inDraw(t) ? (
                <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm !h-8 !px-2" onClick={() => void remove(t)} aria-label={`Remove ${t.name}`} title="Remove" data-testid="entry-remove">
                  <X className="w-4 h-4" />
                </button>
              ) : (
                <span className="w-8" />
              )}
            </li>
          );
        })}
        {!entries.length && <li className="px-4 py-6 text-sm text-muted text-center">No entries yet.</li>}
      </ol>

      <div className="px-4 py-3 border-t border-line">
        {adding ? (
          <EntryForm doubles={category.doubles} submitLabel="Add entry" onSubmit={add} onCancel={() => setAdding(false)} />
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)} data-testid="entry-add">
            <Plus className="w-4 h-4" /> Add entry
          </Button>
        )}
      </div>

      <div className="px-4 py-3 border-t border-line flex flex-col gap-3 bg-surface-2/40">
        {!drawn ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="tf-seg" role="group" aria-label="Draw order">
              <button type="button" className="tf-seg-btn" aria-pressed={order === 'as_entered'} onClick={() => setOrder('as_entered')} data-testid="draw-order-entered">
                <ListOrdered className="w-3.5 h-3.5" /> As entered
              </button>
              <button type="button" className="tf-seg-btn" aria-pressed={order === 'shuffle'} onClick={() => setOrder('shuffle')} data-testid="draw-order-shuffle">
                <Shuffle className="w-3.5 h-3.5" /> Shuffle
              </button>
            </div>
            <Button variant="primary" size="sm" onClick={() => void draw()} isLoading={drawing} disabled={entries.length < 2} data-testid="draw-round-1">
              <Trophy className="w-4 h-4" /> Draw round 1
            </Button>
            {entries.length < 2 && <span className="text-xs text-muted">Needs two entries.</span>}
            {entries.length % 2 === 1 && entries.length > 1 && <span className="text-xs text-muted">Odd number: one entry gets a bye.</span>}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-muted">
              {started ? 'Under way: each next round is drawn as soon as a round ends.' : 'Drawn. The next round is drawn as soon as this one ends.'}{' '}
              <Link to={path('/draws')} className="underline underline-offset-2 text-ink">
                See the draw
              </Link>
            </p>
            {nextDue && (
              <Button variant="secondary" size="sm" onClick={() => void draw()} isLoading={drawing} data-testid="draw-next-round">
                <Trophy className="w-4 h-4" /> Draw the next round
              </Button>
            )}
          </div>
        )}
        {rounds.map(r => (
          <div key={r.round} className="flex flex-col gap-2" data-testid={`drawn-round-${r.round}`}>
            <span className="tf-label !text-[10px] flex items-center gap-2">
              {r.title} <Tag tone="muted">{r.matches.length}</Tag>
            </span>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
              {r.matches.map(m => (
                <BadmintonMatchRow key={m.id} match={m} teamById={teamById} label={labelOf(m)} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};

/* ------------------------------------------------------------------ courts */

const CourtsPanel: React.FC<{ courts: string[]; onSave: (courts: string[]) => Promise<void> }> = ({ courts, onSave }) => {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (next: string[]) => {
    try {
      setBusy(true);
      await onSave(next);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="tf-panel" aria-label="Courts" data-testid="courts-panel">
      <header className="tf-panel-head">
        <span>Courts</span>
        <span className="tabular-nums">{courts.length}</span>
      </header>
      <div className="p-4 flex flex-wrap items-center gap-2">
        {courts.map(c => (
          <span key={c} className="inline-flex items-center gap-1 h-9 pl-3 pr-1 border border-line rounded-card-sm text-sm font-semibold text-ink">
            {c}
            <button
              type="button"
              className="tf-btn tf-btn-quiet tf-btn-sm !h-7 !px-1.5"
              aria-label={`Remove ${c}`}
              disabled={busy || courts.length <= 1}
              onClick={() => void save(courts.filter(x => x !== c))}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        ))}
        <form
          className="flex items-center gap-2"
          onSubmit={e => {
            e.preventDefault();
            const n = name.trim() || `Court ${courts.length + 1}`;
            if (courts.includes(n)) return;
            setName('');
            void save([...courts, n]);
          }}
        >
          <input value={name} onChange={e => setName(e.target.value)} placeholder={`Court ${courts.length + 1}`} maxLength={40} className="tf-input !h-9 w-32" aria-label="New court" data-testid="court-name" />
          <Button type="submit" variant="quiet" size="sm" isLoading={busy} data-testid="court-add">
            <Plus className="w-4 h-4" /> Add
          </Button>
        </form>
      </div>
    </section>
  );
};

/* ------------------------------------------------------------------ the page */

export const AdminCategoriesPage: React.FC = () => {
  const { tournament, settings, syncSettings } = useTournament();
  const toast = useToast();
  const b = settingsOf(settings);
  const data = useBadmintonData(tournament.id);
  const [dialog, setDialog] = useState<{ open: boolean; category: BadmintonCategory | null }>({ open: false, category: null });
  const taken = useMemo(() => b.categories.map(c => c.id), [b.categories]);

  const saveSettings = async (next: BadmintonSettings) => {
    try {
      const s = await saveBadmintonSettings(tournament.id, next);
      syncSettings(s);
    } catch (e) {
      toast.error('Could not save', errText(e));
      throw e;
    }
  };
  const saveCategory = async (c: BadmintonCategory) => {
    const old = dialog.category;
    const categories = old ? b.categories.map(x => (x.id === old.id ? c : x)) : [...b.categories, c];
    await saveSettings({ ...b, categories });
  };
  const removeCategory = async (c: BadmintonCategory) => {
    if (!window.confirm(`Delete ${c.name}?`)) return;
    await saveSettings({ ...b, categories: b.categories.filter(x => x.id !== c.id) }).catch(() => undefined);
  };

  if (data.loading) return <PageLoader label="Loading categories" />;
  const editingLocked = !!dialog.category && (data.teams.some(t => t.category === dialog.category!.id) || data.matches.some(m => m.category === dialog.category!.id));

  return (
    <div className="space-y-5 max-w-4xl" data-testid="admin-categories">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="tf-page-title font-display text-ink text-2xl font-bold tracking-tight max-sm:!whitespace-normal">Categories</h1>
          <p className="text-xs sm:text-sm text-muted mt-1">Add each event’s entries, then draw its round 1. Later rounds are drawn as each round ends.</p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setDialog({ open: true, category: null })} data-testid="category-add">
          <Plus className="w-4 h-4" /> Add category
        </Button>
      </div>

      <CourtsPanel courts={b.courts} onSave={courts => saveSettings({ ...b, courts })} />

      {b.categories.length === 0 && (
        <div className="tf-panel px-4 py-10 text-center text-sm text-muted">No categories yet. Add Men’s Singles, Mixed Doubles and the rest.</div>
      )}
      {b.categories.map(c => (
        <CategoryCard
          key={c.id}
          category={c}
          teams={data.teams}
          matches={data.matches}
          teamById={data.teamById}
          onEdit={() => setDialog({ open: true, category: c })}
          onDelete={() => void removeCategory(c)}
          onChanged={data.reload}
        />
      ))}

      <CategoryDialog
        open={dialog.open}
        initial={dialog.category}
        taken={dialog.category ? taken.filter(id => id !== dialog.category!.id) : taken}
        locked={editingLocked}
        onClose={() => setDialog(d => ({ ...d, open: false }))}
        onSave={saveCategory}
      />
    </div>
  );
};

export default AdminCategoriesPage;
